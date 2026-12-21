import type {FinanceRecurring, StatementLine, Transaction, User} from '../types';
import {financeChanged, profileEntries, readCollection} from './financeCatalog';
import {financeWrite} from './financeWriteQueue';
import {isSubscriptionDueDate} from './requiredSubscriptions';
import {storageGetRaw, storageSetBatch} from './storage';
import {subscriptionBrand} from './subscriptionPresentation';

export type TransactionDisplayIcon = 'category' | 'openai' | 'apple' | 'tesla';
export interface TransactionDisplayOverride {
  transactionId: string;
  sourceKey: string;
  fingerprint: string;
  accountId: string;
  amountCents: number;
  planId: string;
  name: string;
  icon: TransactionDisplayIcon;
}
type Display = Pick<TransactionDisplayOverride,'name'|'icon'|'planId'>;

function singleCharge(tx: Transaction): StatementLine | undefined {
  if (tx.type !== 'expense' || tx.statementLines?.length !== 1) return;
  const line = tx.statementLines[0];
  if (!line.key || !line.fingerprint || !line.accountId || !Number.isSafeInteger(line.amountCents) || line.amountCents<=0 ||
      Math.abs(tx.amount*100-line.amountCents)>1e-7 || (tx.assetAccountId && tx.assetAccountId!==line.accountId)) return;
  return line;
}

export function displayCandidates(tx: Transaction, plans: readonly FinanceRecurring[]) {
  const line = singleCharge(tx);
  if (!line) return [];
  const owned = plans.filter(plan=>plan.userId===tx.userId && plan.type==='expense');
  const links = owned.flatMap(plan=>(plan.expenseLinks||[]).filter(link=>link.transactionId===tx.id).map(link=>({plan,link})));
  if (links.length>1) return [];
  const paid = links[0];
  if (paid && (!isSubscriptionDueDate(paid.plan,paid.link.dueDate) ||
      paid.plan.expenseLinks!.filter(link=>link.dueDate===paid.link.dueDate).length!==1)) return [];
  return (paid?[paid.plan]:owned).filter(plan=>plan.description.trim() &&
    (!plan.paymentAccountId || plan.paymentAccountId===line.accountId) && Math.abs(plan.amount*100-line.amountCents)<1e-7);
}

export function planDisplay(plan: FinanceRecurring): Display {
  const brand=subscriptionBrand(plan);
  return {name:plan.description,planId:plan.id,icon:brand==='openai'||brand==='apple'||brand==='tesla'?brand:'category'};
}

export function transactionDisplay(tx: Transaction, plans: readonly FinanceRecurring[], overrides: readonly TransactionDisplayOverride[] = []): Display | undefined {
  const line=singleCharge(tx);
  if (!line) return;
  const candidates=displayCandidates(tx,plans);
  const override=overrides.find(row=>row.transactionId===tx.id);
  if (override) return matchesLine(override,line) && candidates.some(plan=>plan.id===override.planId) ? override : undefined;
  const confirmed=candidates.find(plan=>plan.expenseLinks?.some(link=>link.transactionId===tx.id));
  if (confirmed && subscriptionBrand(confirmed)==='openai') return planDisplay(confirmed);
}

function matchesLine(row:TransactionDisplayOverride,line:StatementLine) {
  return row.sourceKey===line.key && row.fingerprint===line.fingerprint && row.accountId===line.accountId && row.amountCents===line.amountCents;
}

/** Explicit per-charge confirmation; never changes a transaction, payment link or import receipt. */
export function saveTransactionDisplay(selected: Transaction, choice: Display | null) {
  return financeWrite(async()=>{
    const user=readCollection<User>('chronos_users').find(row=>row.id===selected.userId);
    if (!user || JSON.parse(storageGetRaw('chronos_current_user')||'null')?.id!==user.id) throw new Error('当前资料已变更，请重新打开交易');
    const fresh=readCollection<Transaction>('chronos_transactions').find(row=>row.userId===user.id && row.id===selected.id);
    const line=fresh && singleCharge(fresh), old=singleCharge(selected);
    if (!fresh || !line || !old || line.key!==old.key || line.fingerprint!==old.fingerprint || line.accountId!==old.accountId ||
        line.amountCents!==old.amountCents || fresh.description!==selected.description || fresh.date!==selected.date) throw new Error('银行来源已变更，请重新核对');
    const entries=(user.transactionDisplay||[]).filter(row=>row.transactionId!==selected.id);
    if (choice) {
      const plans=readCollection<FinanceRecurring>('chronos_finance_recurring');
      if (!displayCandidates(fresh,plans).some(plan=>plan.id===choice.planId) || !choice.name.trim() || choice.name.trim().length>80 ||
          !['category','openai','apple','tesla'].includes(choice.icon)) throw new Error('请重新核对单笔订阅和显示名称');
      entries.push({name:choice.name.trim(),icon:choice.icon,planId:choice.planId,transactionId:fresh.id,
        sourceKey:line.key,fingerprint:line.fingerprint,accountId:line.accountId,amountCents:line.amountCents});
    }
    await storageSetBatch(profileEntries({...user,transactionDisplay:entries}));
    financeChanged();
  });
}
