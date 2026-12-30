// Account arithmetic and validation depend only on the supplied profile,
// ledger and calendar. This module must never import persistence or actions.
import type { BankAccountSnapshot, FinanceManualCardPatch, FinanceManualCardValues, FinanceAssetAccount, FinanceAccountTransfer, FinanceDebt, Transaction, User } from '../types';
import type { BankRecord } from './bankImportState';
import { localDateKey, validDate } from './localDate';

// Visit each cash movement once. A statement line consumes its part of the
// transaction, and only the remaining cents may flow to the fallback account.
function visitLedger(
  rows: readonly Transaction[],
  userId: string,
  transfers: readonly FinanceAccountTransfer[],
  bankRecords: readonly BankRecord[],
  post: (id: string, date: string, cents: number, incoming: boolean) => void,
) {
  for (const tx of rows) {
    if (tx.userId !== userId || (!tx.assetAccountId && !tx.statementLines?.length)) continue;
    const incoming = tx.type === 'income';
    let remaining = Math.round(tx.amount * 100);
    if (tx.statementLines) {
      for (const line of tx.statementLines) {
        post(line.accountId, line.date, line.amountCents, incoming);
        remaining -= line.amountCents;
      }
    }
    if (tx.assetAccountId && (!tx.statementLines?.length || remaining > 0)) {
      post(tx.assetAccountId, tx.assetDate || tx.date.slice(0, 10), remaining, incoming);
    }
  }
  // A confirmed receipt only credits its recipient. The sender needs a
  // separate bank debit. Keep confirmed evidence even during a recheck.
  for (const {ownTransferReceipt: credit, ownTransferDebit: debit} of bankRecords) {
    const evidence = (credit || debit)?.evidence;
    const accountId = credit?.toAccountId || debit?.accountId;
    if (accountId && evidence?.postedDate) post(accountId, evidence.postedDate, evidence.cents, !!credit);
  }
  // The two legs can settle on different dates. Neither creates a ledger row.
  for (const t of transfers) {
    post(t.toAccountId, t.toDate || t.date, t.amountCents, true);
    if (t.fromAccountId !== t.toAccountId) post(t.fromAccountId, t.fromDate || t.date, t.amountCents, false);
  }
}

export function accountTotals(
  account: FinanceAssetAccount,
  rows: Transaction[],
  userId: string,
  start: string,
  end: string,
  today = localDateKey(),
  transfers: FinanceAccountTransfer[] = [],
  bankRecords: readonly BankRecord[] = [],
) {
  let income = 0, expense = 0, balance = account.openingBalanceCents;
  visitLedger(rows, userId, transfers, bankRecords, (id, date, cents, incoming) => {
    if (account.id !== id) return;
    if (date >= start && date <= end) {
      if (incoming) income += cents;
      else expense += cents;
    }
    if (date >= account.openingDate && date <= today) balance += incoming ? cents : -cents;
  });
  return { income: income / 100, expense: expense / 100, balance: balance / 100 };
}

/** Bank balances are reported snapshots. Keep the ledger calculation separately for reconciliation. */
export function accountBankState(account: FinanceAssetAccount) {
  if (!account.bankSynced) return null;
  const stored = account.bankSnapshots || [];
  const expected = account.bankExpectedSourceIds;
  // Reconnected source IDs share one canonical bank account. Only currently bound
  // sources count, and a missing source must keep a merged balance unknown.
  const snapshots = expected === undefined ? stored : expected.flatMap(id => stored
    .filter(snapshot => (snapshot.canonicalSourceAccountId || snapshot.sourceAccountId) === id)
    .sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt)).slice(0,1));
  const complete = expected === undefined || expected.length > 0 && snapshots.length === expected.length;
  const total = (field: 'currentCents' | 'availableCents' | 'limitCents' | 'pendingCents') => {
    if (!complete || !snapshots.length || snapshots.some(snapshot => snapshot[field] == null)) return null;
    return snapshots.reduce((sum, snapshot) => sum + snapshot[field]!, 0);
  };
  return {
    snapshots,
    complete,
    // A later export can omit current while keeping the old observation for reconciliation.
    previousCurrent: snapshots.some(snapshot => snapshot.currentCents != null && snapshot.currentObservedAt &&
      Date.parse(snapshot.currentObservedAt) < Date.parse(snapshot.observedAt)),
    currentCents: total('currentCents'),
    availableCents: total('availableCents'),
    limitCents: total('limitCents'),
    pendingCents: total('pendingCents'),
    updatedAt: snapshots.map(snapshot => snapshot.currentUpdatedAt || snapshot.currentObservedAt || snapshot.balanceUpdatedAt || snapshot.balanceObservedAt || snapshot.observedAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0],
  };
}

function syncFailed(account: FinanceAssetAccount) {
  return account.bankSyncStatus === 'failed' || account.bankSyncStatus === 'partial';
}

/** A failed attempt never advances the time of a successful bank observation. */
export function accountSyncState(account: FinanceAssetAccount, bank: ReturnType<typeof accountBankState>) {
  const unbound = account.bankExpectedSourceIds?.length === 0;
  const status = unbound ? 'disconnected' : syncFailed(account) ? 'failed'
    : !bank ? 'disconnected' : !bank.snapshots.length ? 'waiting'
    : !bank.complete ? 'incomplete' : 'success';
  // Disconnected cards retain a history, but no amount from the old binding is current.
  const history = unbound ? account.bankSnapshots : bank?.snapshots;
  let lastSuccessAt: string | undefined;
  for (const {observedAt} of history || []) {
    if (Number.isFinite(Date.parse(observedAt)) && (!lastSuccessAt || Date.parse(observedAt) > Date.parse(lastSuccessAt))) {
      lastSuccessAt = observedAt;
    }
  }
  return {status, lastSuccessAt};
}

/** Aggregate bank fields are all-or-unknown. A manual total never fills an individual source. */
export function accountCardAmounts(account: FinanceAssetAccount, bank: ReturnType<typeof accountBankState>, ledgerBalanceCents: number) {
  const manual = account.manualCardValues;
  const limitCents = bank?.limitCents ?? account.creditLimitCents ?? null;
  // A first sync can fail before bankSynced is set. Neither opening values nor
  // a credit-limit gap can replace a failed bank observation.
  const failed = syncFailed(account);
  const ledger = failed || account.openingBalanceKnown === false ? null : ledgerBalanceCents;
  const current = bank && !failed && !bank.previousCurrent ? bank.currentCents : null;
  // Do not revive an older manual override when a reported amount becomes stale.
  const fallback = bank?.currentCents == null ? manual : undefined;
  const balanceCents = bank ? current ?? fallback?.balanceCents ?? null : ledger;
  const availableCents = bank ? (failed ? null : bank.availableCents ?? manual?.availableCents ?? null) : ledger;
  let debt: number | null = null;
  if (account.accountType === 'credit') {
    if (bank) debt = current ?? fallback?.debtCents ?? null;
    else if (limitCents !== null && availableCents !== null) debt = limitCents - availableCents;
    else if (manual?.debtCents !== undefined) {
      // Only subsequent changes to the manual ledger increase or repay this debt.
      const movement = ledgerBalanceCents - account.openingBalanceCents;
      debt = manual.debtCents + (account.manualDebtLedgerCents ?? 0) - movement;
    }
  }
  return {balanceCents, availableCents, limitCents, debtCents: debt === null ? null : Math.max(0, debt)};
}

export function accountBankDueDates(account: FinanceAssetAccount, bank: ReturnType<typeof accountBankState>) {
  const sourceDates = bank?.snapshots.map(snapshot => snapshot.statement?.dueDate) || [];
  const dates = [...new Set(sourceDates.filter(validDate))].sort();
  const expected = account.bankExpectedSourceIds?.length ?? sourceDates.length;
  return {dates, missing: !sourceDates.length || sourceDates.length < expected || sourceDates.some(date => !validDate(date))};
}

/** Read each ledger once, even when the UI requests every card and both subtotals.
 * Bank snapshots remain authoritative. Never infer a missing bank field from cash flow. */
export function accountCardStates(
  user: User, rows: readonly Transaction[], today: string, accounts = user.financeAccounts || [],
) {
  const balances = new Map<string, { openingDate: string; cents: number }>();
  for (const account of accounts) {
    if (!account.bankSynced) {
      balances.set(account.id, { openingDate: account.openingDate, cents: account.openingBalanceCents });
    }
  }
  if (balances.size) {
    visitLedger(rows, user.id, user.financeAccountTransfers || [], user.bankImport?.records || [], (id, date, cents, incoming) => {
      const balance = balances.get(id);
      if (balance && date >= balance.openingDate && date <= today) balance.cents += incoming ? cents : -cents;
    });
  }
  return accounts.map(account => {
    const bank = accountBankState(account);
    const amounts = accountCardAmounts(account, bank, balances.get(account.id)?.cents ?? 0);
    return { account, bank, amounts };
  });
}

export function currentCardAmounts(account: FinanceAssetAccount, user: User, rows: Transaction[], today: string) {
  return accountCardStates(user, rows, today, [account])[0].amounts;
}

export type AccountSubtotal = { amount: number | null; missingCount: number };

/** Keep a known zero distinct from an account whose current amount is unavailable. */
function subtotal(cards: ReturnType<typeof accountCardStates>, userId: string, liabilities: boolean, debts: FinanceDebt[]): AccountSubtotal {
  let cents = 0;
  let knownCount = 0;
  let missingCount = 0;
  if (liabilities) {
    for (const debt of debts) {
      if (debt.userId !== userId) continue;
      cents += Math.round(debt.balance * 100);
      knownCount++;
    }
  }
  for (const { account, amounts } of cards) {
    if ((account.accountType === 'credit') !== liabilities) continue;
    const amount = liabilities ? amounts.debtCents : amounts.balanceCents;
    if (amount === null) missingCount++;
    else {
      cents += amount;
      knownCount++;
    }
  }
  return {amount: missingCount && !knownCount ? null : cents / 100, missingCount};
}

export function accountReport(user: User, rows: Transaction[], debts: FinanceDebt[], today = localDateKey()) {
  const accounts = (user.financeAccounts || []).filter(account => !account.deleted);
  const cards = accountCardStates(user, rows, today, accounts);
  return {cards, assets: subtotal(cards, user.id, false, debts), liabilities: subtotal(cards, user.id, true, debts)};
}

export function accountSubtotal(user: User, rows: Transaction[], side: 'assets' | 'liabilities', debts: FinanceDebt[], today = localDateKey()): AccountSubtotal {
  const liabilities = side === 'liabilities';
  const accounts = (user.financeAccounts || []).filter(a => !a.deleted && (a.accountType === 'credit') === liabilities);
  return subtotal(accountCardStates(user, rows, today, accounts), user.id, liabilities, debts);
}

export function totalAccountBalance(user: User, rows: Transaction[], today = localDateKey()): number | null {
  const subtotal = accountSubtotal(user, rows, 'assets', [], today);
  return subtotal.missingCount ? null : subtotal.amount;
}

export function totalAccountLiabilities(user: User, rows: Transaction[], debts: FinanceDebt[], today = localDateKey()) {
  const subtotal = accountSubtotal(user, rows, 'liabilities', debts, today);
  return subtotal.missingCount ? null : subtotal.amount;
}

export function creditBillState(snapshot: BankAccountSnapshot, today: string) {
  const bill = snapshot.statement;
  const remaining = bill?.status === 'paid' && bill.remainingDueCents == null ? 0 : bill?.remainingDueCents;
  const hasCredit = remaining != null && remaining < 0;
  const days = bill?.dueDate
    ? Math.round((Date.parse(bill.dueDate + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
    : null;
  const paid = bill?.status === 'paid' || remaining === 0;
  // An old positive balance cannot confirm that a bill remains unpaid today.
  const sourceFresh = ['fresh','current'].includes(snapshot.sourceFreshness || '');
  const confirmedAt = bill?.status === 'paid' ? bill.statusUpdatedAt : remaining != null ? bill?.remainingDueUpdatedAt : bill?.statusUpdatedAt;
  const verifiedToday = !!confirmedAt && sourceFresh && localDateKey(new Date(confirmedAt)) >= today;
  const overdue = days !== null && days < 0 && remaining != null && remaining > 0 && verifiedToday;
  const tone = hasCredit ? 'normal' : paid ? 'paid' : overdue ? 'overdue' : days !== null && days >= 0 && days <= 7 ? 'near' : 'normal';
  let label = '账单待获取';
  if (bill) {
    if (hasCredit) label = '银行剩余应还为负';
    else if (paid) label = verifiedToday ? '本期已结清' : '上次账单已结清';
    else if (overdue) label = '已逾期 ' + Math.abs(days!) + ' 天';
    else if (days !== null && days < 0) label = '到期已过 · 待核实还款';
    else if (days === 0) label = '今天到期';
    else if (days !== null) label = '还剩 ' + days + ' 天';
    else label = '到期日待获取';
  }
  return { bill, remaining, hasCredit, days, paid, tone, label, confirmedAt };
}

// A manually entered bill is tied to one due date. Avoid assigning it to
// another period, adding it to bank balances, or reviving stale card data.
function statementDateForEntry(account: FinanceAssetAccount, bank: ReturnType<typeof accountBankState>, manual?: string) {
  if (bank && (account.bankExpectedSourceIds?.length ?? bank.snapshots.length) > 1) return undefined;
  return bank?.snapshots[0]?.statement?.dueDate || manual;
}

export function creditStatementSummary(account: FinanceAssetAccount, bank: ReturnType<typeof accountBankState>, today: string) {
  const credit = account.accountType === 'credit';
  const reliable = accountSyncState(account, bank).status === 'success';
  const bills = credit && reliable ? bank!.snapshots.map(s => creditBillState(s, today)) : [];
  // Signed credits belong only to the reporting source. Preserve them in
  // bills without turning them into a payment or netting them against debt.
  const payable = bills.filter(b => !b.hasCredit);
  const onlyCredits = bills.length > 0 && !payable.length;
  const complete = payable.length > 0 && payable.every(b => b.remaining != null);
  const bankDue = complete ? payable.reduce((sum, b) => sum + (b.remaining ?? 0), 0) : null;
  const first = payable.filter(b => !b.paid && b.bill?.dueDate)
    .sort((a, b) => a.bill!.dueDate!.localeCompare(b.bill!.dueDate!))[0];
  const date = first?.bill?.dueDate || (!onlyCredits && bankDue !== 0 ? account.manualCardValues?.dueDate : undefined);
  const manual = account.manualStatement;
  const manualDue = credit && manual && manual.dueDate === date && (!bank || reliable) &&
    statementDateForEntry(account, bank, account.manualCardValues?.dueDate) === date &&
    !bills.some(b => b.remaining != null) ? manual.remainingDueCents : null;
  const due = bankDue ?? manualDue;
  const reminder = account.repaymentDay ? '每月 ' + account.repaymentDay + ' 日提醒' : '';
  const billNote = !reliable && bank ? '同步待核实'
    : manualDue !== null ? (manualDue > 0 && date! < today ? '手填 · 到期待核实' : '手填账单')
    : onlyCredits ? bills[0].label : due === 0 ? payable[0].label : first?.label || reminder || payable[0]?.label || '账单待补';
  return { bills, due, date, billNote, billSource: bankDue !== null || onlyCredits ? 'bank' : manualDue !== null ? 'manual' : 'unknown' };
}

export function applyManualCardPatch(account: FinanceAssetAccount, patch: FinanceManualCardPatch, user: User, rows: Transaction[]) {
  const manual: FinanceManualCardValues = {...account.manualCardValues};
  const credit = account.accountType === 'credit';
  if (credit || !account.bankSynced) delete manual.balanceCents;
  if (!credit || !account.bankSynced) delete manual.availableCents;
  if (!credit) {
    delete manual.debtCents;
    delete manual.dueDate;
    delete account.manualStatement;
  }
  for (const key of ['balanceCents','debtCents','availableCents'] as const) {
    const amount = patch[key];
    if (amount === undefined) continue;
    if (amount === null) { delete manual[key]; continue; }
    if (!Number.isSafeInteger(amount) || (key === 'debtCents' && amount < 0))
      throw new Error('手填金额必须是有效的整数分，消费欠款不能为负数');
    const allowed = key === 'balanceCents' ? account.bankSynced && !credit
      : key === 'availableCents' ? account.bankSynced && credit : credit;
    if (!allowed)
      throw new Error('该账户不支持此手填字段');
    manual[key] = amount;
  }
  if (patch.dueDate === null) delete manual.dueDate;
  else if (patch.dueDate !== undefined) {
    if (!credit || !validDate(patch.dueDate)) throw new Error('请填写有效的信用卡还款日期');
    manual.dueDate = patch.dueDate;
  }
  const amount = patch.remainingDueCents;
  if (amount === null) delete account.manualStatement;
  if (amount != null) {
    if (!credit || !Number.isSafeInteger(amount) || amount < 0)
      throw new Error('账单剩余应还须为信用卡的非负整数分。');
    const bank = accountBankState(account);
    const date = statementDateForEntry(account, bank, manual.dueDate);
    if (!date) throw new Error('请先明确这期账单唯一的还款日期。');
    if (bank?.snapshots.some(s => s.statement?.remainingDueCents != null || s.statement?.status === 'paid'))
      throw new Error('已有银行账单金额或结清记录，请核对银行来源。');
    account.manualStatement = { dueDate: date, remainingDueCents: amount };
  } else if (account.manualStatement && patch.dueDate !== undefined &&
    account.manualStatement.dueDate !== statementDateForEntry(account, accountBankState(account), manual.dueDate)) {
    throw new Error('日期已变更，请重新输入这期的剩余应还，或清空旧金额。');
  }
  if (manual.debtCents === undefined || account.bankSynced) delete account.manualDebtLedgerCents;
  else if (patch.debtCents != null) {
    const today = localDateKey();
    const ledger = accountTotals(account, rows, user.id, today, today, today, user.financeAccountTransfers, user.bankImport?.records);
    account.manualDebtLedgerCents = Math.round(ledger.balance * 100) - account.openingBalanceCents;
  }
  if (Object.keys(manual).length) account.manualCardValues = manual;
  else delete account.manualCardValues;
}

/** Existing entries may still refer to a deleted card. New manual selections cannot. */
export function assertAccountSelection(user: User, accountId?: string, previousId?: string) {
  if (accountId && accountId !== previousId && user.financeAccounts?.some(a => a.id === accountId && a.deleted))
    throw new Error('该资产账户已删除，请重新选择');
}

export function validateAccountLink(
  tx: Pick<Transaction, "assetAccountId" | "assetDate"> &
    Partial<Pick<Transaction, "statementLines" | "amount">>,
  user: User,
) {
  if (tx.statementLines?.length) {
    const keys = new Set<string>();
    let cents = 0;
    for (const line of tx.statementLines) {
      if (
        !line.key ||
        keys.has(line.key) ||
        !validDate(line.date) ||
        !Number.isSafeInteger(line.amountCents) ||
        line.amountCents < 0 ||
        !user.financeAccounts?.some((a) => a.id === line.accountId)
      )
        throw new Error("关联银行分笔无效，请重新核对");
      keys.add(line.key);
      cents += line.amountCents;
    }
    if (tx.amount === undefined || cents > Math.round(tx.amount * 100))
      throw new Error("金额小于已关联银行分笔，请先核对流水");
  }
  if (
    tx.assetAccountId &&
    !user.financeAccounts?.some((a) => a.id === tx.assetAccountId)
  )
    throw new Error("银行卡账户不存在，请重新选择");
  if (tx.assetDate && (!tx.assetAccountId || !validDate(tx.assetDate)))
    throw new Error("请选择账户和有效的到账 / 扣款日期");
}

type ManualMovement = Pick<FinanceAccountTransfer,'fromAccountId'|'toAccountId'|'date'|'amountCents'>;
export function manualTransferBankCandidates(user:User, input:ManualMovement) {
  if(!input.fromAccountId||!input.toAccountId||!validDate(input.date)||!Number.isSafeInteger(input.amountCents)||input.amountCents<=0)return [];
  const records=user.bankImport?.records||[];
  const sender=user.financeAccounts?.find(a=>a.id===input.fromAccountId);
  const name=(text?:string)=>text?.normalize('NFKC').trim().toLowerCase();
  const near=(day?:string)=>!!day&&Math.abs(Date.parse(input.date)-Date.parse(day))<=3*86400000;
  return records.flatMap(r=>{
    const receipt=r.ownTransferReceipt;
    if(!receipt||receipt.toAccountId!==input.toAccountId||receipt.evidence.cents!==input.amountCents)return [];
    const debit=receipt.counterpartKey?records.find(other=>other.key===receipt.counterpartKey)?.ownTransferDebit:undefined;
    const from=receipt.fromAccountId||debit?.accountId;
    // A confirmed name can raise a question when the account has not yet been bound. It never links rows.
    if(from?from!==input.fromAccountId:!sender||name(sender.name)!==name(receipt.fromName))return [];
    if(![receipt.evidence.date,receipt.evidence.postedDate,debit?.evidence.date,debit?.evidence.postedDate].some(near))return [];
    return [{key:r.key,sourceId:receipt.evidence.id,date:receipt.evidence.date,postedDate:receipt.evidence.postedDate,fromName:receipt.fromName}];
  });
}

export function assertManualTransfer(user: User, transfer: FinanceAccountTransfer) {
  if (bankOwnsTransfer(user, transfer)) throw new Error('银行核对转账必须通过银行核对处理。');
}

/** Desktop and assistant commands may edit manual movements only. */
export function validateManualTransfer(user:User, input:FinanceAccountTransfer, previous?:FinanceAccountTransfer):FinanceAccountTransfer {
  if (previous) assertManualTransfer(user, previous);
  assertManualTransfer(user, input);
  const from = user.financeAccounts?.find(a => a.id === input.fromAccountId);
  const to = user.financeAccounts?.find(a => a.id === input.toAccountId);
  if (!from || !to || from.id === to.id) throw new Error('请选择两个不同的账户');
  if (!validDate(input.date) || input.date > localDateKey() || input.date < from.openingDate || input.date < to.openingDate)
    throw new Error('转账日期应在两个账户起始日期之后，且不晚于今天');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw new Error('请输入大于零、最多两位小数的金额');
  assertAccountSelection(user, from.id, previous?.fromAccountId);
  assertAccountSelection(user, to.id, previous?.toAccountId);
  const matches=manualTransferBankCandidates(user,input);
  const keys=input.distinctBankReceiptKeys||[];
  if(!Array.isArray(keys)||new Set(keys).size!==keys.length||keys.some(k=>typeof k!=='string'))throw new Error('独立转账确认须逐笔指定来源键');
  if(matches.some(r=>!keys.includes(r.key)))
    throw new Error('附近日期已有相同方向和金额的银行转入。若确属另一笔，请核对并以 distinctBankReceiptKeys 确认：'+
      JSON.stringify(matches.map(r=>r.key)));
  const saved={...input,note:input.note?.trim().slice(0,200)};
  // No caller may create an exemption for a future receipt by guessing its key.
  const matchingKeys=new Set(matches.map(r=>r.key));
  if(keys.some(k=>!matchingKeys.has(k)&&!previous?.distinctBankReceiptKeys?.includes(k)))throw new Error('确认的银行来源与当前候选不一致');
  const activeKeys=keys.filter(k=>matchingKeys.has(k));
  if(activeKeys.length)saved.distinctBankReceiptKeys=activeKeys;
  else delete saved.distinctBankReceiptKeys;
  return saved;
}

/** Scope the lookup to one profile snapshot. The UI and assistant can label
 * every movement without walking all bank evidence for each transfer. */
export function bankTransferOwnership(records: NonNullable<User['bankImport']>['records'] = []) {
  const linked = new Set<string>();
  for (const record of records) {
    if (record.transferId) linked.add(record.transferId);
    if (record.appliedTransfer?.id) linked.add(record.appliedTransfer.id);
  }
  return (transfer: FinanceAccountTransfer) => transfer.id.startsWith('bank-transfer:') ||
    !!(transfer.sourceKeys?.length || transfer.fromDate || transfer.toDate || linked.has(transfer.id));
}

export function bankOwnsTransfer(user: User, transfer: FinanceAccountTransfer): boolean {
  return bankTransferOwnership(user.bankImport?.records)(transfer);
}

export { validateManualTransfer as validateAssistantTransfer };
