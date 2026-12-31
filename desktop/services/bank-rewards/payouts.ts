import type {User,Transaction} from '../../types';
import type {RewardState,RewardTask,RewardOffer} from './types';
import type {BankRecord,BankImportDetail,BankImportState,BankResult} from '../bankImportState';
import type {SourceBatch} from '../bankSourceAdapter';
import {matchesOriginalTransaction} from '../bankSourceAdapter';
import {classificationAnchor} from '../bankClassificationRules';
import type {RewardReceipt} from '../bankRewardReceipts';
import {readCollection} from '../financeCatalog';
import {localDateKey} from '../localDate';
import {daysBetween,isISO,qualificationProgress,validateState} from './logic';
import {reconcileTasks,rewardSourceId,taskView,validPayoutAccount} from './tasks';

type Target = NonNullable<RewardReceipt['allocation']>['target'];
type Claim = {target:Target;ids:string[];offer:RewardOffer;role:'payout'|'cost';accountId:string;
  day:string;earliest:string;cents:number;keyword:string;parts:number[]};
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim();
function keyword(o:RewardOffer,t?:RewardTask){
  return normalize(t?.payoutKeyword||o.payoutKeyword||o.bankName.replace(/\.com$/i,''));
}
const hasSignal=(key:string)=>key.length>=3&&!/^(?:ach|bonus|bank|cash ?back|transfer|income|payment|reward|payout|deposit|cash|checking)$/.test(key);

function claims(state:RewardState,user:User,today:string){
  const queue:Claim[]=[];
  const grouped=new Map<string,{claim:Claim;actualDays:Set<string>}>();
  const used=new Set(user.bankImport?.records.flatMap(r=>r.rewardReceipt?[r.rewardReceipt.entryId]:[]));
  const linked=new Set(state.tasks?.map(t=>t.entryId).filter(Boolean));
  for(const o of state.offers){
    if(o.archived||o.userId!==user.id||o.currency!==(user.currency||'USD')||o.activityStatus==='ended'||o.activityStatus==='paused')continue;
    const accountId=o.payoutAccountId||'';
    const common={offer:o,accountId,keyword:keyword(o),role:'payout' as const};
    if(o.activityType!=='long_term'){
      if(o.rewardMode==='separate'||o.cycleAnchor||!o.bonusCents||!accountId)continue;
      const accounts=state.accounts.filter(a=>a.userId===user.id&&a.offerId===o.id&&!a.closedOn&&!a.historyOnly);
      const a=accounts[0];
      if(accounts.length!==1||a.payoutTransactionId||a.componentReceipts&&Object.keys(a.componentReceipts).length)continue;
      const progress=qualificationProgress(a,o,state,today);
      if(!a.bonusReceivedOn&&(!progress.done||!progress.last)||a.bonusReceivedOn&&a.bonusReceivedCents!==o.bonusCents)continue;
      const day=a.bonusReceivedOn||progress.last!;
      queue.push({...common,target:'bank',ids:[a.id],cents:o.bonusCents,parts:[],day,earliest:a.bonusReceivedOn||progress.last!});
      continue;
    }
    for(const e of state.entries||[]){
      if(e.userId!==user.id||e.offerId!==o.id||linked.has(e.id)||used.has(e.id)||e.payoutTransactionId||
        e.kind!=='earning'||e.amountCents<=0||!isISO(e.date))continue;
      queue.push({...common,target:'entry',ids:[e.id],cents:e.amountCents,parts:[],day:e.date,earliest:e.date});
    }
    for(const t of state.tasks||[]){
      if(t.userId!==user.id||t.offerId!==o.id||t.status==='paused'||t.status==='cancelled'||t.entryId&&used.has(t.entryId))continue;
      if(t.costDate&&t.costKeyword&&t.costAccountId&&t.costCents&&!t.links?.some(l=>l.role==='cost')&&
         (t.periods??1)===1){
        queue.push({offer:o,accountId:t.costAccountId,target:'task',ids:[t.id],role:'cost',keyword:normalize(t.costKeyword),
          cents:t.costCents,parts:[t.costCents],day:t.costDate,earliest:t.costDate});
      }
      const view=taskView(t,today);
      if(t.links?.some(l=>l.role==='payout')||!(view.awaitingPayment||t.receivedOn))continue;
      const amount=t.receivedCents??t.expectedCents,day=t.receivedOn||t.payoutDate,acct=t.payoutAccountId||accountId;
      if(!amount||!day||!acct||view.netCents===null)continue;
      const key=keyword(o,t);
      // Keep the planned batch identity even when a delayed payment was confirmed by hand.
      const groupKey=JSON.stringify([o.id,t.payoutDate||null,t.payoutDate?null:day,acct,key]);
      const group=o.settlementMode==='quarterly'&&grouped.get(groupKey);
      if(group){
        const {claim,actualDays}=group;
        claim.ids.push(t.id);claim.cents+=amount;claim.parts.push(amount);
        if(t.startedOn>claim.earliest)claim.earliest=t.startedOn;
        if(t.receivedOn)actualDays.add(t.receivedOn);
      }else{
        const claim:Claim={...common,accountId:acct,keyword:key,target:'task',ids:[t.id],parts:[amount],cents:amount,day,earliest:t.startedOn};
        if(o.settlementMode==='quarterly')grouped.set(groupKey,{claim,actualDays:new Set(t.receivedOn?[t.receivedOn]:[])});
        else queue.push(claim);
      }
    }
  }
  for(const {claim,actualDays} of grouped.values()){
    // Inconsistent confirmed dates need review. Never claim an arbitrary subset.
    if(actualDays.size>1)continue;
    if(actualDays.size)claim.day=[...actualDays][0];
    queue.push(claim);
  }
  return queue.filter(c=>isISO(c.day)&&hasSignal(c.keyword)&&validPayoutAccount(user,c.accountId));
}

type Prepared={state:BankImportState;rows:Transaction[];financeAccounts:User['financeAccounts'];result:BankResult;details:BankImportDetail[]};
function matches(c:Claim,r:BankRecord,state:BankImportState,today:string) {
  const s=r.source;
  if(s.cents!==c.cents||s.pending||!isISO(s.postedDate)||s.postedDate>today||s.postedDate<c.earliest||
    s.direction!==(c.role==='cost'?'outflow':'inflow'))return false;
  const binding=state.bindings.filter(b=>b.sourceAccountId===s.accountId);
  if(binding.length!==1||binding[0].accountId!==c.accountId||s.date<binding[0].startDate||binding[0].canonicalSourceAccountId)return false;
  const desc=normalize(s.description+' '+String(s.raw.name||''));
  if(!(' '+desc+' ').includes(' '+c.keyword+' '))return false;
  const diff=daysBetween(c.day,s.postedDate);
  if(c.target==='bank'){
    if(!/\b(?:bonus|reward|incentive)\b|奖励/.test(desc))return false;
    return diff>=0&&diff<=Math.max(7,(c.offer.payoutDays||90)+14);
  }
  return Math.abs(diff)<=3;
}

function verified(c:Claim,r:BankRecord,prepared:Prepared,user:User){
  const s=r.source,records=prepared.state.records;
  if(r.identityHold||r.rewardReceipt||r.reconnectPosting||r.legacyKey||r.transferId||r.payoutGroup||r.internalPair||
    r.ownTransferReceipt||r.ownTransferDebit||r.recheckTicket||r.manualReviewFingerprint||r.duplicateDecision||
    r.classificationPreservation||r.weeklyCardIncomeLink||r.ignoredEvidenceConflict||r.classificationOverride||
    s.raw.refund_of_transaction_id||s.raw.transfer_transaction_id||s.raw.transfer_to_account_id||
    !matchesOriginalTransaction(s)||!['income','expense','unknown'].includes(s.kind)||
    prepared.state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions)||
    records.some(x=>x.classificationPreservation?.relatedSourceKey===r.key))return false;
  if(/\b(?:refund|reversal|returned|payroll|salary|repayment|transfer|zelle)\b|退款|还款|冲正|转账/i.test(s.description+' '+s.raw.name))return false;
  if(r.state==='applied'&&r.transactionId&&r.applied){
    const rows=prepared.rows.filter(t=>t.userId===user.id&&t.id===r.transactionId);
    const t=rows[0];
    return rows.length===1&&t.sourceType==='statement_import'&&t.sourceId===s.key&&t.incomeClass!=='labor'&&
      !t.repaymentDebtId&&!t.ubDailyExpense&&t.incomeType!=='interest'&&
      t.statementLines?.length===1&&t.statementLines[0].key===s.key&&t.statementLines[0].accountId===c.accountId&&
      t.statementLines[0].amountCents===s.cents&&t.assetAccountId===c.accountId&&Math.round(t.amount*100)===c.cents&&
      t.type===(c.role==='cost'?'expense':'income')&&records.filter(x=>x.transactionId===t.id).length===1;
  }
  // A pending cost cannot become a purchase through the rewards feature. Only a
  // verified standalone payout may use the dedicated non-ledger reward receipt.
  if(c.role!=='payout'||r.state!=='review'||r.transactionId||r.applied||r.resolution||
    !(r.reviewCause==='unclassified'||r.reason==='已有同日期同额的长期活动收益，须核实是奖励、独立收入还是账户转入'))return false;
  if(s.kind==='unknown'&&!/\b(?:reward|bonus|payout|cash ?back|rebate|incentive)\b|奖励|返现/i.test(s.description+' '+s.raw.name))return false;
  return !prepared.rows.some(t=>t.userId===user.id&&(t.sourceId===s.key||t.statementLines?.some(l=>l.key===s.key)||
    t.type==='income'&&Math.round(t.amount*100)===s.cents&&isISO(t.date.slice(0,10))&&Math.abs(daysBetween(t.date.slice(0,10),s.postedDate!))<=3));
}

/** Stage changes against the exact same source and user as the bank batch.
 * The caller persists the returned collection alongside bank records and ledger. */
export function stageImportedRewards(user:User,prepared:Prepared,batch:SourceBatch,initial?:RewardState){
  if(!batch.coverage.complete||!initial||initial.userId!==user.id||!initial.offers.some(o=>o.payoutAccountId)&&!initial.tasks?.length)return;
  const today=localDateKey(),owner={...user,financeAccounts:prepared.financeAccounts,bankImport:prepared.state};
  const eligible=claims(initial,owner,today);
  if(!eligible.length)return;
  const details=new Map(prepared.details.map(d=>[d.key,d]));
  const pairs=new Map<BankRecord,Claim[]>();
  for(const c of eligible){
    // Competing evidence outside today's fetch window must also block a guess.
    const candidates=prepared.state.records.filter(r=>r.state!=='replaced'&&matches(c,r,prepared.state,today));
    for(const r of candidates){
      const list=pairs.get(r)||[];list.push(c);pairs.set(r,list);
      if(candidates.length>1)list.push(c);
    }
  }
  const staged=structuredClone(initial);
  const linked:{record:BankRecord;detail:BankImportDetail;claim:Claim}[]=[];
  for(const [r,list] of pairs){
    const d=details.get(r.key),c=list[0];
    if(!d||list.length!==1||r.observedAt!==batch.fetchedAt||d.historicalReview||d.result==='failed'||
       (r.state==='review'&&d.result!=='review')||
       !verified(c,r,prepared,owner))continue;
    const ref=r.transactionId||rewardSourceId(r.key),date=r.source.postedDate!;
    if(staged.tasks?.some(t=>t.links?.some(l=>l.transactionId===ref))||
       staged.accounts.some(a=>a.payoutTransactionId===ref)||staged.entries?.some(e=>e.payoutTransactionId===ref))continue;
    if(c.target==='task'){
      const tasks=c.ids.map(id=>staged.tasks!.find(t=>t.id===id)!);
      if(tasks.some(t=>t.excludedIds?.includes(ref)||c.role==='payout'&&!t.entryId&&staged.entries?.some(e=>
        e.offerId===t.offerId&&e.kind==='earning'&&e.amountCents===taskView(t,today).netCents&&e.date===date)))continue;
      for(const [i,t] of tasks.entries()){
        (t.links??=[]).push({role:c.role,transactionId:ref,cents:c.parts[i]});
        if(c.role==='payout'){t.receivedOn??=date;t.receivedCents=c.parts[i]}
        t.updatedAt=batch.fetchedAt;
      }
    }else if(c.target==='entry'){
      const e=staged.entries!.find(x=>x.id===c.ids[0])!;
      e.payoutTransactionId=ref;e.updatedAt=batch.fetchedAt;
    }else{
      const a=staged.accounts.find(x=>x.id===c.ids[0])!;
      a.payoutTransactionId=ref;a.bonusReceivedOn??=date;a.bonusReceivedCents=c.cents;a.updatedAt=batch.fetchedAt;
    }
    linked.push({record:r,detail:d,claim:c});
  }
  if(!linked.length)return;
  for(const {record:r,detail:d,claim:c} of linked){
    const reason=c.role==='cost'?'已关联额外收益成本':'已关联额外收益，同一笔只计一次';
    d.rewardLink={role:c.role,target:c.target,count:c.ids.length};
    if(r.transactionId)continue;
    r.rewardReceipt={entryId:c.ids[0],offerId:c.offer.id,accountId:c.accountId,cents:c.cents,entryDate:r.source.postedDate!,
      fingerprint:classificationAnchor(r.source).fingerprint,allocation:{target:c.target,ids:c.ids}};
    r.state='applied';r.reason=reason;delete r.reviewCause;
    d.result='updated';d.ledgerEffect='linked';d.accountingOutcome='linked';d.reason=reason;delete d.reviewCause;
    prepared.result.review--;prepared.result.updated++;
    if(prepared.result.outcomeCounts){prepared.result.outcomeCounts.review--;prepared.result.outcomeCounts.linked++}
  }
  reconcileTasks(staged,owner,prepared.rows,initial);
  validateState(staged,today);
  const res=prepared.result;
  if(!res.review&&!res.pending&&!res.failed&&!res.accountSync?.issues.length)res.status='completed';
  return staged;
}

export function rewardBatchEntries(state?:RewardState):[string,string][]{
  if(!state)return [];
  const all=readCollection<RewardState>('chronos_bank_rewards');
  return [['chronos_bank_rewards',JSON.stringify(all.map(r=>r.userId===state.userId?state:r))]];
}

/** Unlink a dedicated source without deleting the owner's activity or the
 * receipt. Its bank record goes back to manual review and cannot relink itself. */
export function releaseRewardAllocation(user:User,key:string,initial?:RewardState){
  const allocation=user.bankImport?.records.find(r=>r.key===key)?.rewardReceipt?.allocation;
  if(!allocation||!initial||initial.userId!==user.id)return;
  const state=structuredClone(initial),id=rewardSourceId(key);
  if(allocation.target==='task'){
    for(const t of state.tasks||[])if(allocation.ids.includes(t.id)){
      t.links=t.links?.filter(l=>l.transactionId!==id);
      t.excludedIds=[...new Set([...(t.excludedIds||[]),id])];
    }
  }else{
    for(const r of allocation.target==='entry'?state.entries||[]:state.accounts)
      if(allocation.ids.includes(r.id)&&r.payoutTransactionId===id)delete r.payoutTransactionId;
  }
  validateState(state);
  return state;
}
