import type {Transaction, User} from '../types';
import {californiaPostedDate, classificationAnchor, validBankClassificationRule} from './bankClassificationRules';
import type {BankImportState, BankRecord, BankWeeklyCardLedger} from './bankImportState';
import {legacyIdentityIndex, legacySourceKeys} from './bankLegacyIdentity';
import type {BankReviewDecision} from './bankReview';
import {matchesOriginalTransaction,sourceCents, sourceKey, type SourceTransaction} from './bankSourceAdapter';
import type {BankUberCardDepositEvidence} from './bankUberCardDeposit';
import {validDate} from './ub-ledger/state';
import type {WeeklyCardIncomeEntry} from './ub-ledger/types';

const dayMs = 86_400_000;
export const maxPostingLagDays = 3;
export function withinPostingWindow(workDay:string, postedDay:string) {
  if(!validDate(workDay)||!validDate(postedDay))return false;
  const days=(Date.parse(postedDay+'T00:00:00Z')-Date.parse(workDay+'T00:00:00Z'))/dayMs;
  return days>=0 && days<=maxPostingLagDays;
}
const correctionFields = new Set(['action','key','ownerConfirmed','reason','weeklyCardIncomeId','expectedFingerprint','expectedAccountId','expectedAmountCents']);

function postingDay(s:SourceTransaction) {
  const raw = s.raw, day = californiaPostedDate(s);
  const excludedNature = /reward|bonus|refund|reversal|reversed|chargeback|return(?:ed)?|cash[\s_-]?back|interest|dividend|transfer|repayment|retirement|pension|unemployment|tax[_ ](?:refund|return)|\blyft\b|返现|奖励|冲正|退款|利息|转账/i;
  const spendingCategories=/^(?:shopping|general_merchandise|food_and_drink|dining_drinks|loan_payments|bank_fees|rent_and_utilities|entertainment|medical|personal_care|transportation|travel|home_improvement|recreation|gifts_donations)(?:_|$)/i;
  const invalidStatus=[raw.status,raw.transaction_status,raw.payment_status].some(value=>
    typeof value==='string' && /(?:^|[\s_-])(?:failed|failure|declined|denied|cancelled|canceled|reversed|returned|voided|pending|rejected)(?:$|[\s_-])/i.test(value));
  // Some providers use their broad "transfers" category for miscellaneous payouts.
  // A named transfer, explicit non-payroll subtype, or linked counterparty is contrary evidence.
  const genericTransferCategory = /^(?:transfers?|transfer_in|transfer_in_deposit|transfer_in_other_transfer_in|transfers_other)?$/i.test(s.category) &&
    /^(?:transfers?|transfer_in)?$/i.test(String(raw.personal_finance_category_primary??''));
  if (!day || s.pending || raw.pending !== false || invalidStatus || s.direction !== 'inflow' ||
      (!['income','settlement','unknown'].includes(s.kind) && !(s.kind==='transfer' && genericTransferCategory)) ||
      !s.accountId || !s.id || s.key !== sourceKey(s.accountId,s.id) || raw.transaction_id !== s.id || raw.account_id !== s.accountId ||
      raw.iso_currency_code !== 'USD' || !(typeof raw.amount === 'number' && raw.amount < 0) || sourceCents(raw.amount) !== s.cents ||
      (raw.normalized_amount != null && raw.normalized_amount !== -raw.amount) || raw.date !== s.date ||
      [s.category,raw.personal_finance_category_primary].some(v=>typeof v==='string' && spendingCategories.test(v)) ||
      [s.description,raw.name,raw.merchant_name,...(genericTransferCategory?[]:[s.category,raw.personal_finance_category_primary])].some(v=>typeof v==='string' && excludedNature.test(v)) ||
      ['reversal_of_transaction_id','refund_of_transaction_id','original_transaction_id','transfer_transaction_id','transfer_to_account_id','transfer_from_account_id'].some(k=>raw[k]!=null))
    throw Error('只可核对来源一致、已正式到账的 Uber 入款；奖励、利息、退款和资金转移不能关联工资');
  return day;
}

export function isBoundUberCard(user:User, bank:BankImportState, sourceId:string, accountId:string) {
  const bindings=bank.bindings.filter(b=>b.sourceAccountId===sourceId);
  const provider=bank.accounts.filter(a=>a.id===sourceId);
  const local=user.financeAccounts?.filter(a=>a.id===accountId) || [];
  if(bindings.length!==1 || bindings[0].accountId!==accountId ||
      (bindings[0].canonicalSourceAccountId && bindings[0].canonicalSourceAccountId!==sourceId) ||
      provider.length!==1 || provider[0].type==='credit' || local.length!==1 || local[0].accountType!=='debit' ||
      local[0].deleted || local[0].active===false || bank.accountSync?.issues.some(i=>i.sourceAccountId===sourceId && i.blocksTransactions))return false;
  const identifiesProduct=(v:unknown)=>typeof v==='string' && /\buber[\s_-]*pro(?:[\s_-]*card)?\b/i.test(v);
  const productNames=[provider[0].name,provider[0].institution,provider[0].raw.official_name];
  const otherProduct=/\b(?:chase|citi(?:bank)?|pnc|wells fargo|bank of america|capital one|u\.?s\.? bank|varo|venmo|paypal|onepay|walmart|x\s?money|apple (?:cash|card)|lyft direct)\b/i;
  if([...productNames,local[0].name].some(v=>typeof v==='string' && otherProduct.test(v)))return false;
  if(productNames.some(identifiesProduct))return true;
  return /^uber[\s_-]*pro(?:[\s_-]*card)?(?:\s*(?:[·#-]\s*)?(?:[*x•]{2,4}\s*)?\d{4})?$/i.test(local[0].name.normalize('NFKC').trim()) ||
    (Array.isArray(bank.classification?.rules) && bank.classification.rules.some(r=>r?.enabled && r.sourceAccountId===sourceId && r.accountId===accountId &&
      ['uber-wage','uber-reward'].includes(r.preset) && validBankClassificationRule(r)));
}

function selectedEntry(userId:string, ledger:BankWeeklyCardLedger|undefined, entryId:string, s:SourceTransaction, accountId:string, day:string) {
  if (!ledger || ledger.userId!==userId) throw Error('工作入卡资料不属于当前用户');
  const entries=ledger.weeklyCardIncome || [];
  const selected=entries.filter(e=>e.id===entryId);
  if(selected.length!==1 || !entryId.trim())throw Error('没有找到唯一的指定工作入卡 ID');
  const e=selected[0];
  if(e.platform!=='uber' || !validDate(e.date) || e.amount<=0 || sourceCents(e.amount)!==s.cents ||
      (e.accountId!==undefined && e.accountId!==accountId) || (e.bankSourceKey!==undefined && e.bankSourceKey!==s.key) ||
      entries.some(v=>v!==e && v.bankSourceKey===s.key))
    throw Error('所选入卡的平台、金额、原卡或银行来源冲突');
  if(!withinPostingWindow(e.date,day))throw Error('正式到账须在工作日当天至随后 3 个自然日内');
  return e;
}

function referencesDeposit(other:SourceTransaction, s:SourceTransaction) {
  const raw=other.raw;
  return (other.accountId===s.accountId && [raw.reversal_of_transaction_id,raw.refund_of_transaction_id,raw.original_transaction_id].includes(s.id)) ||
    (raw.transfer_transaction_id===s.id && (!raw.transfer_to_account_id || raw.transfer_to_account_id===s.accountId));
}

function otherClaim(records:Iterable<BankRecord>, keys:Set<string>, s:SourceTransaction, entryId:string) {
  for (const r of records) {
    if (r.key===s.key) continue;
    if (r.weeklyCardIncomeLink?.entryId===entryId || r.recheckTicket?.previous.weeklyCardIncomeLink?.entryId===entryId ||
        [r.weeklyCardIncomeLink?.sourceKey,r.internalPair?.counterpartKey,r.classificationPreservation?.relatedSourceKey,
         r.legacyKey,r.ownTransferDebit?.receiptKey,r.ownTransferReceipt?.counterpartKey].some(k=>typeof k==='string' && keys.has(k))) return true;
    if (referencesDeposit(r.source,s)) return true;
  }
  return false;
}

function assertUnoccupied(user:User, rows:Transaction[], records:Iterable<BankRecord>, record:BankRecord, entryId:string) {
  const s=record.source, keys=new Set([s.key,...legacySourceKeys(s)]);
  if (record.key!==s.key || record.identityHold || record.ignoredEvidenceConflict || record.transactionId || record.applied ||
      record.internalPair || record.transferId || record.payoutGroup || record.legacyKey || record.reopenedFrom ||
      record.recheckTicket || record.classificationOverride || record.classificationPreservation || record.rewardReceipt ||
      record.ownTransferDebit || record.ownTransferReceipt ||
      legacyIdentityIndex(user,rows)(s).length || rows.some(t=>t.userId===user.id && (keys.has(t.sourceId) || t.statementLines?.some(l=>keys.has(l.key)))) ||
      user.financeAccountTransfers?.some(t=>t.sourceKeys?.some(k=>keys.has(k))) || otherClaim(records,keys,s,entryId))
    throw Error('该流水或工作入卡已有其他关联、冲正或身份冲突');
}

/** A new automatic match needs the same raw status and ownership checks as an
 * owner-confirmed match, including other documents supplied later in this batch. */
export function automaticDepositConflict(user:User, rows:Transaction[], records:Iterable<BankRecord>,
    record:BankRecord, entryId:string, observations:readonly SourceTransaction[]) {
  if (!matchesOriginalTransaction(record.source)) return '来源与原始银行凭证不一致，保留工作入卡待核对';
  try {
    postingDay(record.source);
    assertUnoccupied(user,rows,records,record,entryId);
  } catch {return '工作入卡的银行状态、来源或既有占用关系冲突，保留待核对';}
  if (observations.some(s=>s.key!==record.key && referencesDeposit(s,record.source)))
    return '本批有另一笔冲正、退回或转账引用这笔工资，请核对来源';
}

function filledEntry(before:WeeklyCardIncomeEntry, accountId:string, key:string):WeeklyCardIncomeEntry {
  return {...before,accountId,bankSourceKey:key};
}
function sameEntry(a:WeeklyCardIncomeEntry,b:WeeklyCardIncomeEntry) {
  return Object.keys({...a,...b}).every(k=>a[k as keyof WeeklyCardIncomeEntry]===b[k as keyof WeeklyCardIncomeEntry]);
}

/** Exact ID and user confirmation replace the heuristic search, never the financial integrity checks. */
export function stageConfirmedWeeklyDeposit(user:User, rows:Transaction[], ledger:BankWeeklyCardLedger|undefined, record:BankRecord|undefined, d:BankReviewDecision) {
  if(Object.keys(d).some(k=>!correctionFields.has(k)) || !['confirm-weekly-card','undo-confirm-weekly-card'].includes(d.action) ||
      d.ownerConfirmed!==true || !d.reason?.trim() || typeof d.weeklyCardIncomeId!=='string' || !d.expectedAccountId)
    throw Error('请由账户本人确认这两个精确 ID、目标借记卡和依据');
  const bank=user.bankImport;
  if(!bank || !record || record.key!==d.key || bank.records.filter(r=>r.key===d.key).length!==1)throw Error('所选原始银行流水不唯一');
  const s=record.source;
  if(d.expectedFingerprint!==classificationAnchor(s).fingerprint || d.expectedAmountCents!==s.cents ||
      !isBoundUberCard(user,bank,s.accountId,d.expectedAccountId))throw Error('银行指纹、金额或已绑定的 Uber Pro 借记卡不一致');
  const day=postingDay(s);
  const entry=selectedEntry(user.id,ledger,d.weeklyCardIncomeId,s,d.expectedAccountId,day);
  assertUnoccupied(user,rows,bank.records,record,entry.id);
  if(d.action==='undo-confirm-weekly-card') {
    const saved=record.weeklyCardIncomeLink, confirmation=saved?.confirmation;
    if(!saved || !confirmation || record.state!=='applied' || record.resolution?.action!=='confirm-weekly-card' ||
        saved.userId!==user.id || saved.platform!=='uber' || saved.entryId!==entry.id || saved.date!==entry.date ||
        saved.sourceFingerprint!==d.expectedFingerprint || saved.sourceKey!==s.key || saved.accountId!==d.expectedAccountId ||
        saved.cents!==s.cents || confirmation.postedDate!==day || !sameEntry(entry,filledEntry(confirmation.beforeEntry,saved.accountId,saved.sourceKey)))
      throw Error('人工关联或原工作入卡已变化，无法撤回');
    const restored={...record,state:'review' as const,reason:d.reason,resolution:{action:d.action,reason:d.reason},manualReviewFingerprint:d.expectedFingerprint};
    delete restored.weeklyCardIncomeLink;
    return {record:restored,beforeEntry:entry,afterEntry:structuredClone(confirmation.beforeEntry),postedDate:day};
  }
  if(record.state!=='review' || record.weeklyCardIncomeLink || (record.manualReviewFingerprint && record.manualReviewFingerprint!==d.expectedFingerprint))
    throw Error('只可确认当前待核对、未关联且证据一致的正式流水');
  const proof:BankUberCardDepositEvidence={userId:user.id,platform:'uber',entryId:entry.id,date:entry.date,accountId:d.expectedAccountId,cents:s.cents,
    sourceKey:s.key,sourceFingerprint:d.expectedFingerprint,confirmation:{postedDate:day,beforeEntry:structuredClone(entry)}};
  const linked={...record,state:'applied' as const,reason:d.reason,resolution:{action:d.action,reason:d.reason},weeklyCardIncomeLink:proof};
  delete linked.manualReviewFingerprint;
  return {record:linked,beforeEntry:entry,afterEntry:filledEntry(entry,d.expectedAccountId,s.key),postedDate:day};
}

export function verifyConfirmedWeeklyDeposit(user:User, bank:BankImportState, rows:Transaction[], records:Iterable<BankRecord>,
    ledger:BankWeeklyCardLedger|undefined, record:BankRecord, saved:BankUberCardDepositEvidence) {
  const s=record.source, proof=saved.confirmation;
  if(!proof || saved.userId!==user.id || saved.platform!=='uber' || saved.sourceKey!==s.key ||
      saved.sourceFingerprint!==classificationAnchor(s).fingerprint || saved.cents!==s.cents ||
      !isBoundUberCard(user,bank,s.accountId,saved.accountId))return false;
  try {
    const day=postingDay(s), entry=selectedEntry(user.id,ledger,saved.entryId,s,saved.accountId,day);
    assertUnoccupied(user,rows,records,record,saved.entryId);
    return day===proof.postedDate && entry.date===saved.date && sameEntry(entry,filledEntry(proof.beforeEntry,saved.accountId,s.key));
  }catch{return false;}
}
