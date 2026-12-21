import {BANK_CLASSIFICATION_PRESETS, californiaPostedDate, classificationAnchor, classificationDescription} from './bankClassificationRules';
import type {BankBinding} from './bankImportState';
import {sourceCents, sourceKey, type SourceTransaction} from './bankSourceAdapter';
import {withinPostingWindow} from './bankConfirmedWeeklyDeposit';
import type {UBState} from './ub-ledger/state';
import {validDate} from './ub-ledger/state';
import {incomeWeekStart} from './ub-ledger/weeklyIncome';
import type {User} from '../types';
import type {WeeklyCardIncomeEntry} from './ub-ledger/types';

export interface BankUberCardDepositEvidence {
  userId: string;
  platform: 'uber';
  entryId: string;
  date: string;
  accountId: string;
  cents: number;
  sourceKey: string;
  sourceFingerprint: string;
  /** Only written by a user's confirmed pairing. The ordinary wage matcher never emits this. */
  confirmation?: {postedDate:string; beforeEntry:WeeklyCardIncomeEntry};
}

export interface WeeklyDepositFilter {
  entryId?:string; week?: string; date?: string; platform?: 'uber'|'lyft'; accountId?: string; matched?: boolean; limit?: number; offset?: number;
}

function sameCents(amount:number, cents:number) {
  try { return amount>0 && sourceCents(amount)===cents; }
  catch { return false; }
}

function verifiedInflow(source:SourceTransaction) {
  const {raw,cents}=source;
  return source.pending===false && source.direction==='inflow' && Number.isSafeInteger(cents) && cents>0 &&
    !!source.id && !!source.accountId && source.key===sourceKey(source.accountId,source.id) &&
    raw.account_id===source.accountId && raw.transaction_id===source.id && raw.iso_currency_code==='USD' &&
    (raw.pending===undefined||raw.pending===false) &&
    (raw.amount===undefined||typeof raw.amount==='number'&&sameCents(-raw.amount,cents)) &&
    (raw.normalized_amount==null||typeof raw.normalized_amount==='number'&&sameCents(raw.normalized_amount,cents));
}

function postingMatches(entry:WeeklyCardIncomeEntry, source:SourceTransaction, evidence:BankUberCardDepositEvidence) {
  const posted=californiaPostedDate(source);
  if(!posted || !verifiedInflow(source) || source.cents!==evidence.cents || source.key!==evidence.sourceKey)return false;
  if(!evidence.confirmation)return posted===entry.date && isWageDescription(source);
  const {postedDate,beforeEntry}=evidence.confirmation;
  return posted===postedDate && withinPostingWindow(entry.date,posted) && entry.bankSourceKey===source.key &&
    beforeEntry?.id===entry.id && beforeEntry.date===entry.date && beforeEntry.amount===entry.amount &&
    beforeEntry.platform===entry.platform && (!beforeEntry.accountId||beforeEntry.accountId===entry.accountId) &&
    (!beforeEntry.bankSourceKey||beforeEntry.bankSourceKey===source.key);
}

/** A scoped projection for assistants. A selected source key alone does not confirm a bank match. */
export function queryUberCardDeposits(user: User, ledger: Pick<UBState,'userId'|'weeklyCardIncome'>|undefined, filter: WeeklyDepositFilter = {}) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)
    || Object.keys(filter).some(k => !['entryId','week','date','platform','accountId','matched','limit','offset'].includes(k))
    || (filter.entryId !== undefined && (typeof filter.entryId !== 'string' || !filter.entryId.trim() || filter.entryId.length>200))
    || (filter.week !== undefined && !validDate(filter.week)) || (filter.date !== undefined && !validDate(filter.date))
    || (filter.platform !== undefined && !['uber','lyft'].includes(filter.platform))
    || (filter.accountId !== undefined && (typeof filter.accountId !== 'string' || !filter.accountId.trim()))
    || (filter.matched !== undefined && typeof filter.matched !== 'boolean')) throw new Error('周入卡查询条件无效');
  const limit = filter.limit ?? 100, offset = filter.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error('周入卡分页无效，每次最多 200 笔');
  if (ledger && ledger.userId !== user.id) throw new Error('工作入卡资料不属于当前用户');
  const week = filter.week && incomeWeekStart(filter.week);
  const bank = user.bankImport;
  const all=ledger?.weeklyCardIncome || [];
  // Check uniqueness before any query filters or pagination can hide conflicting rows.
  const cards=new Map<string,string>();
  for(const b of bank?.bindings || []) {
    const stale=b.canonicalSourceAccountId && b.canonicalSourceAccountId!==b.sourceAccountId;
    cards.set(b.sourceAccountId,stale||cards.has(b.sourceAccountId)?'':b.accountId);
  }
  const entryCount=new Map<string,number>(), sourceCount=new Map<string,number>(), selected=new Map<string,string>();
  for(const e of all) {
    entryCount.set(e.id,(entryCount.get(e.id)||0)+1);
    if(e.bankSourceKey)selected.set(e.bankSourceKey,selected.has(e.bankSourceKey)?'':e.id);
  }
  const deposits = all.filter(e => (!filter.entryId || e.id === filter.entryId) && (!filter.date || e.date === filter.date)
    && (!filter.platform || e.platform === filter.platform) && (!filter.accountId || e.accountId === filter.accountId) && (!week || incomeWeekStart(e.date) === week));
  const byEntry = new Map<string, NonNullable<typeof bank>['records']>();
  for (const r of bank?.records || []) {
    sourceCount.set(r.key,(sourceCount.get(r.key)||0)+1);
    if(!r.weeklyCardIncomeLink)continue;
    const key = r.weeklyCardIncomeLink.entryId;
    if (!byEntry.has(key)) byEntry.set(key, []);
    byEntry.get(key)!.push(r);
  }
  const entries = deposits.map(e => {
    const links = byEntry.get(e.id) || [], r = links[0], evidence = r?.weeklyCardIncomeLink;
    const cents = Math.round(e.amount*100);
    const matched = links.length === 1 && !!e.id?.trim() && entryCount.get(e.id)===1 && sourceCount.get(r.key)===1 &&
      r.state === 'applied' && evidence.userId === user.id && evidence.platform === 'uber' && e.platform === 'uber' &&
      !!e.accountId && cards.get(r.source.accountId)===e.accountId && evidence.accountId === e.accountId &&
      sameCents(e.amount,evidence.cents) && evidence.date === e.date &&
      evidence.sourceKey === r.key && (!e.bankSourceKey || e.bankSourceKey === r.key) &&
      (!selected.has(r.key)||selected.get(r.key)===e.id) && postingMatches(e,r.source,evidence) &&
      classificationAnchor(r.source).fingerprint === evidence.sourceFingerprint;
    return {entryId:e.id,date:e.date,platform:e.platform,accountId:e.accountId,cents,matched,
      ...(matched ? {sourceKey:r.key} : {}),
      ...(matched && evidence.confirmation ? {matchedBy:'owner' as const,postedDate:evidence.confirmation.postedDate} : {}),
      ...(e.bankSourceKey ? {bankSourceKey:e.bankSourceKey} : {})};
  }).filter(e => filter.matched === undefined || e.matched === filter.matched)
    .sort((a,b) => b.date.localeCompare(a.date) || a.entryId.localeCompare(b.entryId));
  return {records:entries.slice(offset,offset+limit), total:entries.length,offset,limit,ledgerChanged:false as const};
}
interface DepositMatchInput {
  userId: string;
  ledger?: Pick<UBState,'userId'|'weeklyCardIncome'>;
  source: SourceTransaction;
  binding?: BankBinding;
  bindings: readonly BankBinding[];
  relatedSources: readonly SourceTransaction[];
  claimed?: readonly {entryId:string;sourceKey:string}[];
}
type DepositMatch = {matched:true;evidence:BankUberCardDepositEvidence;reason:string} | {matched:false;reason:string};
const wageDescriptions = new Set(BANK_CLASSIFICATION_PRESETS.find(p => p.id === 'uber-wage')!.descriptions.map(s => s.toLowerCase()));
const rewardDescriptions = new Set(BANK_CLASSIFICATION_PRESETS.find(p => p.id === 'uber-reward')!.descriptions.map(s => s.toLowerCase()));
export function isWageDescription(s:SourceTransaction) {
  const labels=(['description','name','merchant_name'] as const)
    .map(field=>classificationDescription(s,field).trim().replace(/\s+/gu,' ').toLowerCase());
  return labels.some(label=>wageDescriptions.has(label)) && !labels.some(label=>rewardDescriptions.has(label));
}

/** Read-only. Callers must authorize a rule, an exact preselected bank key, or an explicit review. */
export function matchUberCardDeposit({userId,ledger,source,binding,bindings,relatedSources,claimed=[]}:DepositMatchInput):DepositMatch {
  const hold = (reason:string):DepositMatch => ({matched:false, reason});
  if (!ledger || !userId || ledger.userId !== userId) return hold('当前资料缺少可核对的工作入卡记录');
  const sameBindings = bindings.filter(b => b.sourceAccountId === source.accountId);
  if (!binding || !binding.accountId || sameBindings.length !== 1 || binding.sourceAccountId !== source.accountId
    || binding.accountId !== sameBindings[0].accountId || [binding,sameBindings[0]].some(b => b.canonicalSourceAccountId && b.canonicalSourceAccountId !== source.accountId))
    return hold('入卡来源的账户绑定不唯一或已重连');
  const date = californiaPostedDate(source);
  if (!date || !verifiedInflow(source) || !isWageDescription(source))
    return hold('缺少可核实的正式工资来源、入卡日期或分值');
  const entries = ledger.weeklyCardIncome || [];
  const exactSourceEntries = entries.filter(e => e.bankSourceKey === source.key);
  const candidates = entries.filter(e => e.platform === 'uber' && e.date === date && (e.accountId === binding.accountId || !e.accountId)
    && sameCents(e.amount,source.cents));
  if (exactSourceEntries.length && (exactSourceEntries.length !== 1 || !candidates.includes(exactSourceEntries[0])))
    return hold('已登记的银行来源编号与工作入卡日期、卡或金额冲突');
  const eligible = exactSourceEntries.length ? exactSourceEntries : candidates.filter(e => !e.bankSourceKey);
  if (eligible.length !== 1 || !eligible[0].accountId)
    return hold(eligible.length > 1 ? '同日同额的工作入卡记录不唯一' : '找不到已明确登记同一卡、当地日期和金额的工作入卡记录');
  const entry = eligible[0];
  if (!entry.id?.trim() || entries.filter(e => e.id === entry.id).length !== 1) return hold('工作入卡记录标识不唯一');
  if (claimed.some(link => (link.entryId === entry.id && link.sourceKey !== source.key) || (link.sourceKey === source.key && link.entryId !== entry.id)))
    return hold('工作入卡或银行来源已有其他关联');
  const competing = relatedSources.some(s => s.key !== source.key && !s.pending && s.direction === 'inflow' && isWageDescription(s)
    && bindings.some(b => b.sourceAccountId === s.accountId && b.accountId === binding.accountId)
    && californiaPostedDate(s) === date && s.cents === source.cents);
  if (competing && !entry.bankSourceKey) return hold('有多笔银行工资来源竞争同一工作入卡记录，请逐笔核对来源编号');
  return {matched:true, reason:'银行工资已对应本周入卡记录',
    evidence:{userId,platform:'uber',entryId:entry.id,accountId:binding.accountId,date,cents:source.cents,
      sourceKey:source.key,sourceFingerprint:classificationAnchor(source).fingerprint}};
}
