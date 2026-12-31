import type {User,Transaction} from '../types';
import type {RewardState} from './bank-rewards/types';
import {classificationAnchor} from './bankClassificationRules';
import type {BankReviewDecision} from './bankReview';
import type {SourceTransaction} from './bankSourceAdapter';
import {readCollection} from './financeCatalog';
import {rewardSourceId} from './bank-rewards/tasks';

export type RewardEvidence = Pick<RewardState,'userId'|'offers'|'entries'|'tasks'> & Partial<Pick<RewardState,'accounts'>>;
export interface RewardReceipt {
  allocation?:{target:'task'|'entry'|'bank';ids:string[]};
  entryId:string;
  offerId:string;
  accountId:string;
  fingerprint:string;
  entryDate:string;
  cents:number;
}
export function validRewardAllocation(receipt:RewardReceipt,evidence:RewardEvidence|undefined,userId:string,key:string){
  const a=receipt.allocation,ref=rewardSourceId(key);
  const offer=evidence?.offers.find(o=>o.id===receipt.offerId&&o.userId===userId);
  if(!a||!offer||evidence?.userId!==userId||!a.ids.length||new Set(a.ids).size!==a.ids.length)return false;
  if(a.target==='task'){
    const rows=evidence.tasks?.filter(t=>a.ids.includes(t.id)&&t.userId===userId&&t.offerId===offer.id)||[];
    return rows.length===a.ids.length&&rows.every(t=>t.receivedOn&&t.status==='completed'&&
      t.links?.some(l=>l.role==='payout'&&l.transactionId===ref&&l.cents===t.receivedCents))&&
      rows.reduce((n,t)=>n+(t.receivedCents||0),0)===receipt.cents;
  }
  if(a.target==='bank')return !!evidence.accounts?.some(r=>r.offerId===offer.id&&r.userId===userId&&r.id===a.ids[0]&&
    r.payoutTransactionId===ref&&r.bonusReceivedOn&&r.bonusReceivedCents===receipt.cents);
  return !!evidence.entries?.some(e=>e.offerId===offer.id&&e.userId===userId&&e.id===a.ids[0]&&
    e.payoutTransactionId===ref&&e.kind==='earning'&&e.amountCents===receipt.cents);
}
export function rewardEvidence(userId:string) {
  const states=readCollection<RewardState>('chronos_bank_rewards').filter(s=>s.userId===userId);
  if(states.length>1)throw Error('活动资料重复，请先核对所属资料');
  return states[0];
}
export function indexRewardEvidence(evidence:RewardEvidence|undefined,userId:string) {
  const byDay=new Map<string,RewardReceipt[]>();
  if(evidence?.userId!==userId)return byDay;
  const offers=new Set(evidence.offers.filter(o=>o.userId===userId&&o.activityType==='long_term').map(o=>o.id));
  const derived=new Set(evidence.tasks?.filter(t=>t.userId===userId&&t.links?.some(l=>l.role==='payout')).map(t=>t.entryId));
  for(const e of evidence.entries||[]){
    if(e.userId!==userId||e.kind!=='earning'||e.amountCents<=0||!offers.has(e.offerId)||e.payoutTransactionId||derived.has(e.id))continue;
    const key=e.date+'/'+e.amountCents, rows=byDay.get(key)||[];
    rows.push({entryId:e.id,offerId:e.offerId,entryDate:e.date,cents:e.amountCents,accountId:'',fingerprint:''});
    byDay.set(key,rows);
  }
  return byDay;
}
export function possibleRewardReceipts(index:ReturnType<typeof indexRewardEvidence>,s:SourceTransaction) {
  if(s.pending||!s.postedDate||s.direction!=='inflow'||s.kind==='interest'||s.kind==='settlement')return [];
  return [...new Set([s.date,s.postedDate])].flatMap(date=>index.get(date+'/'+s.cents)||[]);
}
export const rewardActions=['link-existing-reward','unlink-existing-reward'] as const;
export type RewardAction=typeof rewardActions[number];
export const isRewardAction=(v:string):v is RewardAction=>rewardActions.some(a=>a===v);

export function stageRewardReceipt(user:User,rows:Transaction[],d:BankReviewDecision, rewards?:RewardEvidence){
  if(Object.keys(d).some(k=>!['key','action','reason','expectedFingerprint','expectedAccountId','expectedAmountCents','rewardEntryId','rewardOfferId'].includes(k)))
    throw Error('活动关联只接受原流水与活动收益标识');
  const state=user.bankImport, matches=state?.records.filter(r=>r.key===d.key)||[],r=matches[0],s=r?.source;
  if(!state||matches.length!==1||!s||rows.some(t=>t.userId===user.id&&(t.sourceId===s.key||t.statementLines?.some(l=>l.key===s.key)))||
    r.applied||r.transactionId||r.legacyKey||r.weeklyCardIncomeLink||r.transferId||r.payoutGroup||r.internalPair||
    r.classificationPreservation||r.ownTransferReceipt||r.ownTransferDebit||s.pending||!s.postedDate||s.direction!=='inflow'||
    s.cents!==d.expectedAmountCents||s.cents<=0||classificationAnchor(s).fingerprint!==d.expectedFingerprint||
    state.bindings.filter(b=>b.sourceAccountId===s.accountId).length!==1||
    !state.bindings.some(b=>b.sourceAccountId===s.accountId&&b.accountId===d.expectedAccountId)||
    !user.financeAccounts?.some(a=>a.id===d.expectedAccountId&&!a.deleted&&a.active!==false)||
    state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions))
    throw Error('奖励关联需要独立的正式收入来源、确切绑定及证据');
  if(d.action==='unlink-existing-reward'){
    if(!r.rewardReceipt||r.rewardReceipt.entryId!==d.rewardEntryId||r.rewardReceipt.offerId!==d.rewardOfferId||
      r.rewardReceipt.fingerprint!==d.expectedFingerprint)throw Error('原奖励关联已变化，无法解除');
    delete r.rewardReceipt; r.state='review';r.manualReviewFingerprint=d.expectedFingerprint;
  }else{
    // A plain ACH receipt can also be a transfer of a reward already received elsewhere.
    // Limits on explicit linking prevent reinterpreting an ambiguous ACH as a reward.
    if(r.state!=='review'||r.rewardReceipt||!/reward|bonus|cash\s?back|referral|rebate|奖励|返现/i.test(s.description)||
      s.kind==='transfer'||s.kind==='settlement'||s.kind==='interest')throw Error('原文缺少可核对的奖励标识，保留待核对或按本人转账处理');
    const choices=possibleRewardReceipts(indexRewardEvidence(rewards,user.id),s);
    const selected=choices.filter(e=>e.entryId===d.rewardEntryId&&e.offerId===d.rewardOfferId);
    if(selected.length!==1||state.records.some(o=>o.rewardReceipt?.entryId===d.rewardEntryId)||
      rewards?.entries?.some(e=>e.id===d.rewardEntryId&&e.payoutTransactionId)||
      rewards?.tasks?.some(t=>t.entryId===d.rewardEntryId&&t.links?.some(l=>l.role==='payout')))
      throw Error('请提供唯一的已有长期收益 ID，不能复用已绑定收益');
    r.rewardReceipt={...selected[0],accountId:d.expectedAccountId!,fingerprint:d.expectedFingerprint!};
    r.state='applied';delete r.manualReviewFingerprint;
  }
  r.reason=d.reason;r.resolution={action:d.action,reason:d.reason};
  return {key:r.key,action:d.action,reason:d.reason,state:r.state,rewardEntryId:d.rewardEntryId,rewardOfferId:d.rewardOfferId,
    beforeCents:s.cents,afterCents:s.cents,incomeDeltaCents:0};
}
