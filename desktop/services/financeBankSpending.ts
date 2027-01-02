import type { FinanceRecurring, Transaction, User } from '../types';
import { bankRecordIdentityHold, type BankRecord } from './bankImportState';
import { sourceKey } from './bankSourceAdapter';
import { legacyIdentityIndex } from './bankLegacyIdentity';
import {nonPurchase,overlapsPlan,purchaseCategory,verifiedPostedPurchase} from './bankPurchaseEvidence';

export type BankSpendingRow = Transaction & {
  bankSpendingStatus: 'pending' | 'posted-review' | 'refund';
  /** Read-only link to the allocation already verified by the refund matcher. */
  refundFor?: {transactionId:string; sourceKey:string};
};
export const bankSpendingLabels = {
  pending: '待入账 · 暂计',
  'posted-review': '银行已入账 · 待核对',
  refund: '已确认退款',
};

const day = (d: unknown) => typeof d==='string' && d ? Date.parse(d.slice(0,10)+'T00:00:00Z') / 86_400_000 : NaN;
const near = (a: string | undefined, b: string | undefined, n=3) => Math.abs(day(a)-day(b)) <= n;
const norm = (str: unknown) => typeof str==='string' ? str.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'') : '';
const merchant = (record: BankRecord) => norm(record.source.raw.merchant_name);
const cents = (v: number) => Math.round(v*100);
const transfer = (r: BankRecord) => nonPurchase(r.source);
// Date and amount are duplicate warnings, never proof of a bank link.
// Group verified IDs by bound card to avoid comparing every pair of purchases
// from the same shop. Unverified sources retain their individual key; manual
// and edited ledger evidence always keeps the conservative date window.
function duplicateMatcher(rows:readonly Transaction[], records:readonly BankRecord[],
  byKey:ReadonlyMap<string,BankRecord>, boundCard:(record:BankRecord)=>string|undefined) {
  type Card = {accountId:string};
  type Evidence = Card | string | null;
  type Index = Map<string|number,Map<number,Set<Evidence>>>;
  const cards = new Map<string,Card>(), identities = new Map<string,Card>();
  const verified = new Set<string>();
  for (const record of records) {
    const s=record.source;
    if (record.state==='replaced' || s.direction!=='outflow' || s.raw.account_id!==s.accountId ||
        s.key!==record.key || s.key!==sourceKey(s.accountId,s.id) || !s.id ||
        (s.raw.transaction_id!=null && s.raw.transaction_id!==s.id)) continue;
    const accountId=boundCard(record);
    if (!accountId) continue;
    let card=cards.get(accountId);
    if (!card) cards.set(accountId,card={accountId});
    identities.set(record.key,card);
    if (s.raw.transaction_id===s.id) verified.add(record.key);
  }
  const evidenceFor=(key:string) => verified.has(key) ? identities.get(key)! : key;
  function ledgerEvidence(row:Transaction):Evidence {
    if (row.sourceType!=='statement_import' || !row.sourceId) return null;
    const record=byKey.get(row.sourceId);
    if (!record || record.state!=='applied' || record.transactionId!==row.id ||
        !row.assetAccountId || identities.get(record.key)?.accountId!==row.assetAccountId ||
        !row.statementLines?.some(line=>line.key===record.key && line.accountId===row.assetAccountId) ||
        !record.applied || JSON.stringify(row)!==JSON.stringify(record.applied)) return null;
    return evidenceFor(record.key);
  }
  const amounts:Index=new Map(), ledgerNames:Index=new Map(), bankNames:Index=new Map();
  const ordinals=new Map<string,number>(), neededDays=new Set<number>();
  const ordinalFor=(date:string)=>{
    let ordinal=ordinals.get(date);
    if(ordinal===undefined){ordinal=day(date);ordinals.set(date,ordinal);}
    return ordinal;
  };
  for(const {state,source} of records) {
    if((state!=='pending' && state!=='review') || source.direction!=='outflow')continue;
    for(const date of [source.date,source.postedDate])if(date) {
      const ordinal=ordinalFor(date);
      if(Number.isFinite(ordinal))for(let delta=-3;delta<=3;delta++)neededDays.add(ordinal+delta);
    }
  }
  function add(index:Index,key:string|number,ordinal:number,source:Evidence) {
    let days=index.get(key);
    if(!days)index.set(key,days=new Map());
    let sources=days.get(ordinal);
    if(!sources)days.set(ordinal,sources=new Set());
    sources.add(source);
  }
  for(const row of rows) {
    if(row.type!=='expense')continue;
    const evidence=ledgerEvidence(row);
    for(const date of [row.date,row.assetDate]) {
      if(!date)continue;
      const ordinal=ordinalFor(date);
      if(!neededDays.has(ordinal))continue;
      add(amounts,cents(row.amount),ordinal,evidence);
      const name=norm(row.description);
      if(name)add(ledgerNames,name,ordinal,evidence);
    }
    for(const line of row.statementLines||[]) {
      const ordinal=ordinalFor(line.date);
      if(neededDays.has(ordinal))add(amounts,line.amountCents,ordinal,evidence);
    }
  }
  for(const record of records) {
    const s=record.source;
    if(record.state==='replaced'||s.direction!=='outflow')continue;
    for(const date of [s.date,s.postedDate]) {
      if(!date)continue;
      const ordinal=ordinalFor(date);
      if(!neededDays.has(ordinal))continue;
      add(amounts,s.cents,ordinal,evidenceFor(record.key));
      const name=merchant(record);
      if(name)add(bankNames,JSON.stringify([s.accountId,name]),ordinal,evidenceFor(record.key));
    }
  }
  return (r:BankRecord,name:string,pred?:BankRecord)=>{
    const s=r.source;
    const targets=[day(s.date),day(s.postedDate)].filter(Number.isFinite);
    const current=identities.get(r.key);
    const matches=(days:Map<number,Set<Evidence>>|undefined,radius:number)=>{
      if(!days)return false;
      for(const target of targets)for(let delta=-radius;delta<=radius;delta++) {
        const sources=days.get(target+delta);
        if (!sources) continue;
        for (const evidence of sources) {
          if (evidence === null) return true;
          if (evidence === r.key || evidence === pred?.key) continue;
          const other = typeof evidence === 'string' ? identities.get(evidence) : evidence;
          if (current && other && (current !== other || (verified.has(r.key) && typeof evidence !== 'string'))) continue;
          return true;
        }
      }
      return false;
    };
    return matches(amounts.get(s.cents),3)||matches(ledgerNames.get(name),1)||
      matches(bankNames.get(JSON.stringify([s.accountId,name])),1);
  };
}

/** An independently derived, non-editable view. Never write these rows to the ledger.
 * A missing provider row is not a reversal; the persisted canonical source survives it.
 */
export function bankSpendingPreview(user: User, ledger: readonly Transaction[], plans: readonly FinanceRecurring[] = []): BankSpendingRow[] {
  const state=user.bankImport;
  if (!state || (user.currency || 'USD')!=='USD' || !state.records.some(r=>r.state==='pending'||r.state==='review')) return [];
  const rows=ledger.filter(row=>row.userId===user.id);
  const records=state.records, byKey=new Map<string,BankRecord>();
  const legacy=legacyIdentityIndex(user,rows);
  const already=new Set<string>();
  for(const row of rows) {
    if(row.sourceId)already.add(row.sourceId);
    for(const line of row.statementLines||[])if(line.key)already.add(line.key);
  }
  const activeCategories=(user.financeCategoryDefinitions||[]).filter(c=>c.active);
  const activeProjects=(user.financeProjects||[]).filter(p=>p.active);
  const blocked=new Set(state.accountSync?.issues.filter(i=>i.blocksTransactions).map(i=>i.sourceAccountId) || []);
  const eligible=(r:BankRecord)=>{
    const s=r.source;
    return !duplicateKeys.has(r.key) && !bankRecordIdentityHold(state,r) && !blocked.has(s.accountId) && !r.legacyKey && !r.transactionId &&
      !r.applied && !r.resolution && !r.transferId && !r.internalPair && !r.payoutGroup && !r.classificationOverride &&
      !r.manualReviewFingerprint && !r.recheckTicket &&
      r.key===sourceKey(s.accountId,s.id) && !already.has(r.key) && !legacy(s).length;
  };
  const bindingFor=(r:BankRecord)=>{
    const found=state.bindings.filter(b=>b.sourceAccountId===r.source.accountId);
    const b=found.length===1 ? found[0] : undefined;
    const a=user.financeAccounts?.find(x=>x.id===b?.accountId && x.active!==false && !x.deleted);
    const s=state.accounts.find(x=>x.id===r.source.accountId);
    return a&&s&&b&&((s.type==='credit'&&a.accountType==='credit')||(s.type==='depository'&&a.accountType==='debit'))&&r.source.date>=b.startDate ? b : undefined;
  };
  const mapping=(r:BankRecord,pred?:BankRecord)=>{
    const x=state.rules.filter(v=>v.sourceAccountId===r.source.accountId&&v.sourceCategory===r.source.category&&v.direction==='outflow');
    const rule=x.length===1?x[0]:x.length===0?(pred?verifiedPostedPurchase(user,r.source,pred.source):purchaseCategory(user,r.source)):undefined;
    return rule && activeCategories.some(c=>c.id===rule.category) && activeProjects.some(p=>p.id===rule.projectId) ? rule : undefined;
  };
  const explicitSuccessors=new Map<string,BankRecord[]>();
  const duplicateKeys=new Set<string>();
  for (const r of records) {
    if (byKey.has(r.key)) duplicateKeys.add(r.key);
    byKey.set(r.key,r);
    if(r.source.pending||!r.source.pendingId||!r.source.postedDate||bankRecordIdentityHold(state,r)||
        r.key!==sourceKey(r.source.accountId,r.source.id)||blocked.has(r.source.accountId))continue;
    const k=sourceKey(r.source.accountId,r.source.pendingId);
    const existing=explicitSuccessors.get(k);
    if(existing)existing.push(r);
    else explicitSuccessors.set(k,[r]);
  }
  const results:BankSpendingRow[]=[];
  let hasDuplicate:ReturnType<typeof duplicateMatcher>|undefined;
  for (const r of records) {
    if(r.state!=='pending' && r.state!=='review')continue;
    const s=r.source, m=merchant(r);
    const pred=s.pendingId ? byKey.get(sourceKey(s.accountId,s.pendingId)) : undefined;
    const pending=r.state==='pending'&&s.pending&&!explicitSuccessors.has(r.key);
    const posted=r.state==='review'&&!s.pending&&!!s.postedDate&&r.reason==='尚未确认该账户的分类与项目规则'&&
      ((!!pred&&pred.state==='replaced'&&pred.source.pending&&pred.source.kind==='expense'&&pred.source.direction==='outflow'&&
        !!m&&(merchant(pred)===m||!!verifiedPostedPurchase(user,s,pred.source))&&eligible(pred)&&!transfer(pred)&&!!mapping(pred)&&!!bindingFor(pred)&&explicitSuccessors.get(pred.key)?.length===1) || r.wasPending===true);
    if ((!pending&&!posted)||!eligible(r)||!m||transfer(r)||s.kind!=='expense'||s.direction!=='outflow'||
      !Number.isSafeInteger(s.cents)||s.cents<=0) continue;
    const b=bindingFor(r),rule=mapping(r,posted?pred:undefined);
    if (!b||!rule) continue;
    // Plans already contribute to spending under a separate accrual rule; do not double-estimate linked payments.
    if(overlapsPlan(plans,user.id,b.accountId,s,rule)) continue;
    hasDuplicate??=duplicateMatcher(rows,records,byKey,record=>{
      if (duplicateKeys.has(record.key) || blocked.has(record.source.accountId) || bankRecordIdentityHold(state,record)) return;
      return bindingFor(record)?.accountId;
    });
    if(hasDuplicate(r,m,pred))continue;
    results.push({id:'bank-spend:'+r.key,userId:user.id,type:'expense',amount:s.cents/100,date:s.date,
      category:rule.category,projectId:rule.projectId,description:s.description,assetAccountId:b.accountId,
      sourceId:r.key,bankSpendingStatus:pending?'pending':'posted-review'});
  }
  // A posted credit needs an explicit bank refund ID, or an explicit bank refund label and a unique
  // same-card, same-merchant, exact full purchase match. Missing rows and unlabeled credits prove nothing.
  const refunds = records.filter(r=>!r.plaidReview&&!r.source.pending&&r.state==='review'&&r.source.direction==='inflow'&&
    !!r.source.postedDate&&Number.isSafeInteger(r.source.cents)&&r.source.cents>0&&eligible(r)&&
    !['transfer','settlement','interest'].includes(r.source.kind)&&
    !['transfer_transaction_id','transfer_to_account_id','transfer_counterparty_entity_id'].some(k=>!!r.source.raw[k]));
  const linkedRefunds=new Map<string,BankRecord[]>();
  for(const r of refunds){
    const s=r.source, reference=s.raw.refund_of_transaction_id;
    let key=typeof reference==='string'&&reference ? sourceKey(s.accountId,reference) : undefined;
    if (!key) {
      const name=String(s.raw.name||''), m=merchant(r);
      if (!/\brefund\b/i.test(name)||!m||/refund pending|refund requested|chargeback|provisional|dispute/i.test(name)) continue;
      const candidates=records.filter(o=>!o.source.pending&&o.source.kind==='expense'&&o.source.direction==='outflow'&&
        o.state!=='replaced'&&o.source.accountId===s.accountId&&merchant(o)===m&&o.source.cents===s.cents&&
        o.source.date<=s.date&&near(o.source.date,s.date,60));
      if (candidates.length!==1) continue;
      key=candidates[0].key;
    }
    linkedRefunds.set(key,[...(linkedRefunds.get(key)||[]),r]);
  }
  if(!linkedRefunds.size)return results;
  const byId=new Map(rows.map(r=>[r.id,r]));
  for(const [key,refundSet] of linkedRefunds){
    const original=byKey.get(key);
    if(!original||original.source.pending||original.source.kind!=='expense'||bankRecordIdentityHold(state,original)||
      transfer(original)) continue;
    const originalRow=(original.transactionId?byId.get(original.transactionId):undefined) ||
      results.find(r=>r.sourceId===key&&r.bankSpendingStatus==='posted-review');
    if(!originalRow||originalRow.type!=='expense'||!originalRow.assetAccountId||
      !(originalRow.sourceId===key||originalRow.statementLines?.some(l=>l.key===key))) continue;
    if(refundSet.some(r=>bindingFor(r)?.accountId!==originalRow.assetAccountId||r.source.date<original.source.date))continue;
    if(refundSet.reduce((sum,r)=>sum+r.source.cents,0)>Math.min(original.source.cents,cents(originalRow.amount))) continue;
    for(const r of refundSet)results.push({id:'bank-spend:'+r.key,userId:user.id,type:'expense',amount:-r.source.cents/100,
      date:r.source.date,category:originalRow.category,projectId:originalRow.projectId,description:r.source.description,
      assetAccountId:originalRow.assetAccountId,sourceId:r.key,bankSpendingStatus:'refund',
      refundFor:{transactionId:originalRow.id,sourceKey:key}});
  }
  return results;
}
