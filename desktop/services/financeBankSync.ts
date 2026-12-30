import {v5 as uuid} from 'uuid';
import {cardDisplayName} from './cardDisplayName';
import type {BankAccountSnapshot, BankCreditStatement, FinanceAssetAccount, User} from '../types';
import type {SourceAccount, SourceBatch} from './bankSourceAdapter';
import type {BankBinding, BankImportState} from './bankImportState';

const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const identity = (value: string) => value.trim().toLocaleLowerCase();
const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0,10) === value;
const timestamp = (value: unknown): value is string => typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function cents(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('银行金额必须是明确的数字或 null');
  const parts = String(Math.abs(value)).match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!parts) throw new Error('银行金额必须精确到分');
  const result = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2,'0'));
  if (!Number.isSafeInteger(result)) throw new Error('银行金额超出安全范围');
  return value < 0 ? -result : result;
}

function validateStatement(statement: BankCreditStatement) {
  // The bank can report signed credits, even for the minimum on a positive
  // statement. Only the separate remaining balance speaks to unpaid debt.
  const remaining = statement.remainingDueCents;
  if (remaining == null) return;
  if (statement.status === 'paid' && remaining > 0) throw new Error('账单已还清与待还金额矛盾');
  if (remaining < 0 && (statement.status === 'unpaid' || statement.status === 'partial'))
    throw new Error('账单未还清与负的剩余应还金额矛盾');
}

/** All values come from explicit bank fields. Missing fields are kept distinct from null. */
export function parseBankSnapshot(source: SourceAccount, observedAt: string): BankAccountSnapshot {
  const raw = source.raw;
  if (!['credit','depository','debit','checking','savings','cash'].includes(source.type)) throw new Error('账户类型暂不支持自动同步');
  const snapshot: BankAccountSnapshot = {sourceAccountId:source.id,provider:'finances',institution:source.institution,observedAt,currency:'USD',accountType:source.type === 'credit' ? 'credit' : 'debit'};
  for (const [from,to] of [['mask','mask'],['persistent_account_id','persistentId']] as const) {
    if (raw[from] != null) {
      if (typeof raw[from] !== 'string' || !raw[from].trim() || raw[from].length > 2000) throw new Error('银行账户身份字段无效');
      snapshot[to] = raw[from].trim();
    }
  }
  if (own(raw,'balances') && raw.balances === null) {
    snapshot.balanceObservedAt = observedAt;
    snapshot.currentObservedAt = observedAt;
    Object.assign(snapshot,{currentCents:null,availableCents:null,limitCents:null,pendingCents:null});
  } else if (raw.balances != null) {
    snapshot.balanceObservedAt = observedAt;
    if (!object(raw.balances)) throw new Error('银行余额快照无效');
    const balances = raw.balances;
    if (balances.iso_currency_code !== 'USD') throw new Error('余额币种缺失或暂不支持');
    for (const [from,to] of [['current','currentCents'],['available','availableCents'],['limit','limitCents'],['pending','pendingCents']] as const) {
      if (own(balances,from)) snapshot[to] = cents(balances[from]);
    }
    if (snapshot.limitCents != null && snapshot.limitCents < 0) throw new Error('信用额度不能为负');
    if (balances.last_updated_datetime != null) {
      if (!timestamp(balances.last_updated_datetime) || Date.parse(balances.last_updated_datetime) > Date.parse(observedAt)) throw new Error('银行余额更新时间无效');
      snapshot.balanceUpdatedAt = balances.last_updated_datetime;
    }
    if (own(balances,'current')) {
      snapshot.currentObservedAt = observedAt;
      if(snapshot.balanceUpdatedAt)snapshot.currentUpdatedAt=snapshot.balanceUpdatedAt;
    }
  }
  if (own(raw,'credit_statement')) {
    if (snapshot.accountType !== 'credit') throw new Error('信用卡账单与账户类型不符');
    if (raw.credit_statement === null) snapshot.statement = null;
    else {
      if (!object(raw.credit_statement)) throw new Error('信用卡账单格式无效');
      const input = raw.credit_statement, statement: BankCreditStatement = {updatedAt:observedAt};
      if (input.updated_at != null) {
        if (!timestamp(input.updated_at) || Date.parse(input.updated_at) > Date.parse(observedAt)) throw new Error('账单更新时间无效');
        statement.updatedAt = input.updated_at;
      }
      for (const [from,to] of [['statement_date','statementDate'],['due_date','dueDate']] as const) {
        if (own(input,from)) {
          if (input[from] !== null && !validDate(input[from])) throw new Error('信用卡账单日期无效');
          statement[to] = input[from] as string | null;
        }
      }
      for (const [from,to] of [['statement_balance','statementBalanceCents'],['minimum_due','minimumDueCents'],['remaining_due','remainingDueCents']] as const) {
        if (own(input,from)) statement[to] = cents(input[from]);
      }
      if (own(input,'status')) {
        const status = input.status === null ? 'unknown' : input.status;
        if (typeof status !== 'string' || !['paid','unpaid','partial','unknown'].includes(status)) throw new Error('信用卡账单状态无效');
        statement.status = status as BankCreditStatement['status'];
      }
      validateStatement(statement);
      if(own(input,'remaining_due'))statement.remainingDueUpdatedAt=statement.updatedAt;
      if(own(input,'status'))statement.statusUpdatedAt=statement.updatedAt;
      snapshot.statement = statement;
    }
  }
  return snapshot;
}

export interface BankAccountSyncIssue {sourceAccountId:string; accountId?:string; message:string; blocksTransactions?:boolean;}
export interface BankAccountSyncResult {accountsCreated:number; accountsUpdated:number; accountsLinked:number; issues:BankAccountSyncIssue[];}

function mergeSnapshot(previous: BankAccountSnapshot | undefined, next: BankAccountSnapshot) {
  if (!previous) return next;
  if (Date.parse(next.observedAt) < Date.parse(previous.observedAt)) return previous;
  const merged = {...previous,...next};
  if (next.balanceObservedAt) {
    const previousTime = previous.balanceUpdatedAt || previous.balanceObservedAt || previous.observedAt;
    const nextTime = next.balanceUpdatedAt || next.balanceObservedAt;
    if (Date.parse(nextTime) < Date.parse(previousTime)) {
      // Balance and statement timestamps are independent bank facts.
      for (const key of ['availableCents','limitCents','pendingCents','balanceUpdatedAt','balanceObservedAt'] as const) {
        if (own(previous,key)) (merged as any)[key] = previous[key];
        else delete merged[key];
      }
    } else if (!next.balanceUpdatedAt) delete merged.balanceUpdatedAt;
  }
  if(next.currentObservedAt) {
    const prior=previous.currentUpdatedAt||previous.currentObservedAt||previous.balanceUpdatedAt||previous.observedAt;
    const latest=next.currentUpdatedAt||next.currentObservedAt;
    if(Date.parse(latest)<Date.parse(prior)) {
      for(const key of ['currentCents','currentObservedAt','currentUpdatedAt'] as const) {
        if(own(previous,key))(merged as any)[key]=previous[key];else delete merged[key];
      }
    } else if(!next.currentUpdatedAt)delete merged.currentUpdatedAt;
  }
  if (next.statement && previous.statement) {
    if (Date.parse(next.statement.updatedAt || next.observedAt) < Date.parse(previous.statement.updatedAt || previous.observedAt)) merged.statement=previous.statement;
    else {
      const changedPeriod = (['statementDate','dueDate'] as const).some(key=>next.statement![key]!=null && next.statement![key]!==previous.statement![key]);
      merged.statement = changedPeriod ? next.statement : {...previous.statement,...next.statement};
      if(!changedPeriod) {
        // A newly supplied status must not revive an incompatible older amount (or vice versa).
        if(own(next.statement,'status') && !own(next.statement,'remainingDueCents') && next.statement.status!==previous.statement.status) {
          delete merged.statement.remainingDueCents;delete merged.statement.remainingDueUpdatedAt;
        }
        if(own(next.statement,'remainingDueCents') && !own(next.statement,'status') && next.statement.remainingDueCents!==previous.statement.remainingDueCents) {
          delete merged.statement.status;delete merged.statement.statusUpdatedAt;
        }
      }
      validateStatement(merged.statement);
    }
  }
  if (Date.parse(next.observedAt) === Date.parse(previous.observedAt) && JSON.stringify({...merged,sourceAccountId:previous.sourceAccountId}) !== JSON.stringify(previous)) throw new Error('同一抓取时间的账户快照矛盾');
  return merged;
}

function distinctIdentity(old: {persistentId?:unknown;mask?:unknown}, next: BankAccountSnapshot) {
  return typeof old.persistentId === 'string' && !!next.persistentId && old.persistentId !== next.persistentId
    || typeof old.mask === 'string' && !!next.mask && old.mask !== next.mask;
}

function cardName(source:SourceAccount, snapshot:BankAccountSnapshot) {
  const institution=cardDisplayName(source.institution),name=cardDisplayName(source.name,snapshot.mask);
  const title=identity(name).includes(identity(institution))?name:[institution,name].filter(Boolean).join(' · ');
  return title.slice(0,60).trim() || (snapshot.accountType==='credit'?'信用卡':'借记卡');
}

/** Include every bound source in coverage, even if this export returned only one pocket. */
export function bankSourceCoverage(accounts:FinanceAssetAccount[],bindings:BankBinding[]) {
  return accounts.map(account=>account.bankSynced?{...account,bankExpectedSourceIds:[...new Set(bindings.filter(binding=>binding.accountId===account.id).map(binding=>binding.canonicalSourceAccountId||binding.sourceAccountId))]}:account);
}

/** Mutates only the caller's staged import state; the caller saves all results together. */
export function syncBankAccounts(user: User, state: BankImportState, batch: SourceBatch, discover = false) {
  const financeAccounts = structuredClone(user.financeAccounts || []);
  const result: BankAccountSyncResult = {accountsCreated:0,accountsUpdated:0,accountsLinked:0,issues:[]};
  const sourceMap = new Map(state.accounts.map(source => [source.id, source]));
  for (const source of batch.accounts) {
    let blocksTransactions=false;
    const unsafeIdentity=(message:string):never=>{blocksTransactions=true;throw new Error(message);};
    let binding = state.bindings.find(item => item.sourceAccountId === source.id);
    let account = financeAccounts.find(item => item.id === binding?.accountId);
    const knownSource = sourceMap.get(source.id);
    if (knownSource?.observedAt && Date.parse(batch.fetchedAt) < Date.parse(knownSource.observedAt)) continue;
    sourceMap.set(source.id,{...structuredClone(source),observedAt:batch.fetchedAt});
    try {
      if(knownSource && (identity(knownSource.institution)!==identity(source.institution) || (knownSource.type==='credit')!==(source.type==='credit') || knownSource.raw.persistent_account_id && source.raw.persistent_account_id && knownSource.raw.persistent_account_id!==source.raw.persistent_account_id)) unsafeIdentity('同一来源编号的银行账户身份发生变化');
      const snapshot = parseBankSnapshot(source,batch.fetchedAt);
      snapshot.sourceFreshness = batch.coverage.freshness;
      if (!binding && discover) {
        const localId = uuid(`${user.id}:finances:${source.id}`,uuid.DNS);
        // An explicitly removed binding must not recreate its deleted local card.
        if (financeAccounts.some(item => item.deleted && (item.id === localId || item.bankSnapshots?.some(old => old.sourceAccountId === source.id)))) continue;
        const matchingSource=(old:SourceAccount|undefined)=>!!old && !!snapshot.persistentId && old.raw.persistent_account_id===snapshot.persistentId && identity(old.institution)===identity(snapshot.institution) && (old.type==='credit')===(snapshot.accountType==='credit');
        const matches = financeAccounts.filter(item => item.bankSnapshots?.some(old => snapshot.persistentId && old.persistentId === snapshot.persistentId && identity(old.institution) === identity(snapshot.institution) && old.accountType === snapshot.accountType) || state.bindings.some(binding=>binding.accountId===item.id && matchingSource(sourceMap.get(binding.sourceAccountId))));
        if (matches.length > 1) throw new Error('多个本地账户拥有相同银行身份');
        if (matches.length === 1) {
          account = matches[0];
          const previous = account.bankSnapshots?.find(old => old.persistentId === snapshot.persistentId && identity(old.institution) === identity(snapshot.institution));
          const original = state.bindings.find(item => item.accountId === account!.id && (item.sourceAccountId === previous?.sourceAccountId || matchingSource(sourceMap.get(item.sourceAccountId))));
          if (!original) throw new Error('原银行身份缺少绑定记录');
          binding = {sourceAccountId:source.id,accountId:account.id,startDate:original.startDate,canonicalSourceAccountId:original.canonicalSourceAccountId || original.sourceAccountId};
          state.bindings.push(binding);result.accountsLinked++;
        } else {
          const ambiguousSource = [...sourceMap.values()].some(old => old.id !== source.id && identity(old.institution) === identity(source.institution) && (old.type === 'credit') === (source.type === 'credit') && !distinctIdentity({persistentId:old.raw.persistent_account_id,mask:old.raw.mask},snapshot) && (identity(old.name) === identity(source.name) || !!snapshot.mask && old.raw.mask === snapshot.mask));
          const ambiguousLocal = financeAccounts.some(old => {
            if (old.accountType !== snapshot.accountType || identity(old.name) !== identity(source.name)) return false;
            const identities = [...(old.bankSnapshots || []), ...state.bindings.filter(item => item.accountId === old.id).flatMap(item => {
              const prior = sourceMap.get(item.sourceAccountId);
              return prior ? [{persistentId:prior.raw.persistent_account_id,mask:prior.raw.mask}] : [];
            })];
            return !identities.length || identities.some(prior => !distinctIdentity(prior,snapshot));
          });
          const ambiguous = ambiguousSource || ambiguousLocal;
          if (ambiguous) throw new Error('疑似既有账户重新连接，缺少可靠的持久账户编号');
          account = {id:localId,walletReviewRequested:true,name:cardName(source,snapshot),accountType:snapshot.accountType,active:true,openingBalanceCents:0,openingDate:batch.coverage.from,openingBalanceKnown:false,bankSynced:true,bankSnapshots:[]};
          financeAccounts.push(account);
          binding = {sourceAccountId:source.id,accountId:account.id,startDate:batch.coverage.from};
          state.bindings.push(binding);result.accountsCreated++;
        }
      }
      if (!account || !binding) continue;
      snapshot.canonicalSourceAccountId=binding.canonicalSourceAccountId||binding.sourceAccountId;
      if (account.accountType !== snapshot.accountType) unsafeIdentity('银行账户类型与本地卡片不一致');
      const snapshots = account.bankSnapshots || [];
      const index = snapshots.findIndex(old => old.sourceAccountId === source.id || !!snapshot.persistentId && old.persistentId === snapshot.persistentId && identity(old.institution) === identity(source.institution));
      const previous = index >= 0 ? snapshots[index] : undefined;
      if (previous?.persistentId && snapshot.persistentId && previous.persistentId !== snapshot.persistentId) unsafeIdentity('同一来源编号的银行账户身份发生变化');
      const merged = mergeSnapshot(previous,snapshot);
      const meaningful = !!previous || own(source.raw,'balances') || own(source.raw,'credit_statement') || account.bankSynced;
      if (meaningful) {
        account.bankSynced = true;
        account.bankSnapshots = index >= 0 ? snapshots.map((old,i) => i === index ? merged : old) : [...snapshots,merged];
        account.bankSyncStatus = 'success';account.bankSyncAttemptedAt = batch.fetchedAt;delete account.bankSyncError;
        result.accountsUpdated++;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '银行账户同步失败';
      result.issues.push({sourceAccountId:source.id,...(account ? {accountId:account.id} : {}),message,...(blocksTransactions?{blocksTransactions:true}:{})});
      if(blocksTransactions && knownSource)sourceMap.set(source.id,knownSource);
      if (account && (!account.bankSyncAttemptedAt || Date.parse(batch.fetchedAt) >= Date.parse(account.bankSyncAttemptedAt))) {
        account.bankSyncStatus='failed';account.bankSyncAttemptedAt=batch.fetchedAt;account.bankSyncError=message;
      }
    }
  }
  for (const account of financeAccounts) {
    const errors=result.issues.filter(issue=>issue.accountId===account.id).map(issue=>issue.message);
    if(errors.length && (!account.bankSyncAttemptedAt || Date.parse(batch.fetchedAt)>=Date.parse(account.bankSyncAttemptedAt))){
      account.bankSyncStatus=account.bankSnapshots?.length?'partial':'failed';
      account.bankSyncAttemptedAt=batch.fetchedAt;account.bankSyncError=errors.join('；');
    }
  }
  state.accounts=[...sourceMap.values()];
  state.accountSync={...result,at:batch.fetchedAt};
  return {financeAccounts:bankSourceCoverage(financeAccounts,state.bindings),result};
}
