import type {User,Transaction} from '../types';
import {bankRecordIdentityHold,emptyBankState,type BankImportDetail} from './bankImportState';
import {classificationAnchor} from './bankClassificationRules';
import {duplicateActions} from './bankDuplicate';
import {recheckActions} from './bankRecheck';
import {rewardActions} from './bankRewardReceipts';
import {receiptActions} from './bankReceiptMaintenance';
import {ownTransferActions} from './bankOwnTransfer';
import {maxPostingLagDays} from './bankConfirmedWeeklyDeposit';
import {validDate} from './ub-ledger/state';
import {bankReviewDiagnostics,bankReviewGroupLabels,type BankReviewGroup} from './bankReviewDiagnostics';

export const bankAssistantCapabilities={
  reviewDiagnostics:{action:'records-query',readOnly:true,formalState:'formal_review',broadState:'review',
    filters:['reviewGroup','needsOwner'],groups:Object.keys(bankReviewGroupLabels)},
  classificationTrial:{action:'classification-trial',scope:'sourceKeys',maxKeys:20,apply:'apply-saved-rule',singleReview:true},
  scopedQueries:['classification-trial','records-query','weekly-deposits','classification-status','result'],
  rules:['classification-preview','classification-commit'],
  review:['review-preview','review-commit'],
  pendingSettlement:{action:'settle-pending',source:'complete Finances export',maxItems:50,ownerConfirmed:true,
    required:['key','pendingKey','expectedAccountId','expectedAmountCents','reason','ownerConfirmed']},
  corrections:[...duplicateActions,'settle-pending',...recheckActions,...rewardActions,...receiptActions,...ownTransferActions,'reopen-expense','correct-expense-category','undo-expense-correction','link-weekly-card','confirm-weekly-card','undo-confirm-weekly-card'],
  confirmedWeeklyDeposit:{
    actions:['confirm-weekly-card','undo-confirm-weekly-card'],
    required:['key','weeklyCardIncomeId','ownerConfirmed','expectedFingerprint','expectedAccountId','expectedAmountCents','reason'],
    ownerConfirmed:true,maxPostingDelayDays:maxPostingLagDays,
  },
};

interface Filter {key?:string;sourceAccountId?:string;accountId?:string;from?:string;to?:string;date?:string;
  reviewGroup?:BankReviewGroup;needsOwner?:boolean;
  state?:string;bankStatus?:'posted'|'pending';merchant?:string;amountCents?:number;includeRaw?:boolean;limit?:number;offset?:number}
const fields=new Set(['key','sourceAccountId','accountId','from','to','date','state','bankStatus','merchant','amountCents','includeRaw','limit','offset','reviewGroup','needsOwner']);
export function queryBankRecords(user:User,ledger:Transaction[],filter:Filter={}) {
  if(!filter||typeof filter!=='object'||Array.isArray(filter)||Object.keys(filter).some(k=>!fields.has(k)))throw new Error('查询过滤字段无效');
  if([filter.from,filter.to,filter.date].some(d=>d!==undefined&&!validDate(d))||filter.from&&filter.to&&filter.from>filter.to||
    filter.state!==undefined&&!['pending','review','formal_review','applied','ignored','replaced','identity_hold'].includes(filter.state)||
    filter.needsOwner!==undefined&&typeof filter.needsOwner!=='boolean'||
    filter.reviewGroup!==undefined&&(typeof filter.reviewGroup!=='string'||!Object.hasOwn(bankReviewGroupLabels,filter.reviewGroup))||
    filter.bankStatus!==undefined&&!['posted','pending'].includes(filter.bankStatus)||
    filter.amountCents!==undefined&&(!Number.isSafeInteger(filter.amountCents)||filter.amountCents<0)||
    [filter.key,filter.sourceAccountId,filter.accountId,filter.merchant].some(s=>s!==undefined&&(typeof s!=='string'||!s.trim()))||
    filter.includeRaw!==undefined&&typeof filter.includeRaw!=='boolean')throw new Error('查询日期、金额分、账户或状态无效');
  if(!filter.key&&!filter.accountId&&!filter.sourceAccountId&&!filter.from&&!filter.to&&!filter.date&&!filter.merchant&&!filter.state&&!filter.bankStatus&&filter.amountCents===undefined&&!filter.reviewGroup&&filter.needsOwner===undefined)throw new Error('请提供来源键或明确的查询范围');
  if(filter.includeRaw&&!filter.key)throw new Error('查看原始银行数据须提供单笔精确来源键');
  const limit=filter.limit??50,offset=filter.offset??0;
  if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(offset)||offset<0)throw new Error('分页无效，每页为 1 到 200 条');
  const state=user.bankImport||emptyBankState(), bindings=new Map(state.bindings.map(b=>[b.sourceAccountId,b.accountId]));
  if(filter.includeRaw&&state.records.filter(r=>r.key===filter.key).length>1)
    throw new Error('原始银行来源键不唯一，请核对原导入批次');
  const lookup=new Map(ledger.filter(r=>r.userId===user.id).map(r=>[r.id,r]));
  const scope=state.records.filter(r=>{
    const s=r.source;
    return (!filter.key||r.key===filter.key)&&(!filter.accountId||bindings.get(s.accountId)===filter.accountId)&&
      (!filter.sourceAccountId||filter.sourceAccountId===s.accountId)&&(!filter.date||s.date===filter.date)&&
      (!filter.from||s.date>=filter.from)&&(!filter.to||s.date<=filter.to)&&
      (!filter.state||(filter.state==='identity_hold'?!!bankRecordIdentityHold(state,r):r.state===filter.state||
        filter.state==='formal_review'&&r.state==='review'||filter.state==='review'&&!!r.ignoredEvidenceConflict))&&
      (!filter.bankStatus||(filter.bankStatus==='pending'?s.pending:!s.pending&&!!s.postedDate))&&
      (!filter.merchant||[s.description,s.raw.name,s.raw.merchant_name].some(v=>typeof v==='string'&&v.toLowerCase().includes(filter.merchant!.toLowerCase())))&&
      (filter.amountCents===undefined||s.cents===filter.amountCents);
  }).sort((a,b)=>b.source.date.localeCompare(a.source.date)||a.key.localeCompare(b.key));
  const {summary,rows}=bankReviewDiagnostics(user,ledger,scope);
  const diagnostics=new Map(scope.filter(r=>r.state==='review'||r.ignoredEvidenceConflict).map((r,i)=>[r,rows[i]]));
  const records=scope.filter(r=>{
    const info=diagnostics.get(r);
    return (!filter.reviewGroup||info?.group===filter.reviewGroup)&&
      (filter.needsOwner===undefined||info?.needsOwner===filter.needsOwner);
  });
  const page=records.slice(offset,offset+limit),keys=new Set(page.map(r=>r.key));
  const rules=new Map<string,BankImportDetail>();
  for(const job of state.jobs)for(const detail of job.result.details||[]){
    if(keys.has(detail.key)&&detail.classificationRuleId)rules.set(detail.key,detail);
  }
  return {total:records.length,offset,limit,ledgerChanged:false,reviewDiagnostics:summary,records:page.map(r=>{
    const s=r.source,linked=r.transactionId?lookup.get(r.transactionId):undefined;
    const rule=rules.get(r.key);
    const reason=r.ignoredEvidenceConflict?'已忽略来源的银行证据发生变化':
      r.state==='review'?r.reason:r.resolution?.reason||r.reason||rule?.classificationReason||(linked?'已关联原账目':undefined);
    return {key:r.key,sourceAccountId:s.accountId,sourceId:s.id,accountId:bindings.get(s.accountId),date:s.date,postedDate:s.postedDate,
      bankStatus:s.pending?'pending':s.postedDate?'posted':'unknown',state:r.state,identityHold:!!bankRecordIdentityHold(state,r),
      ...(r.ignoredEvidenceConflict?{needsReview:true,evidenceConflictAt:r.ignoredEvidenceConflict.observedAt}:{}),
      merchant:s.description,amountCents:s.cents,direction:s.direction,reason,
      reviewCause:r.state==='review'?r.reviewCause:undefined,
      reviewDiagnostic:diagnostics.get(r),
      ...(r.state==='pending'?{ledgerEffect:'none',provisional:r.pendingSuggestion??null}:{}),
      ...(r.state==='replaced'?{postedSuccessorKey:state.records.find(other=>!other.source.pending&&other.source.accountId===s.accountId&&other.source.pendingId===s.id)?.key}:{}),
      ...(r.wasPending&&r.state==='applied'?{wasPending:true}:{}),
      ...(r.rewardReceipt?{rewardEntryId:r.rewardReceipt.entryId,rewardOfferId:r.rewardReceipt.offerId}:{}),
      ...(r.ownTransferReceipt?{ownTransfer:{leg:'received',fromName:r.ownTransferReceipt.fromName,
        fromAccountId:r.ownTransferReceipt.fromAccountId||state.records.find(other=>other.key===r.ownTransferReceipt?.counterpartKey)?.ownTransferDebit?.accountId,
        toAccountId:r.ownTransferReceipt.toAccountId,originalIncomeId:r.ownTransferReceipt.original.id,
        counterpartKey:r.ownTransferReceipt.counterpartKey||null,confirmation:r.resolution?.reason}}:{}),
      ...(r.ownTransferDebit?{ownTransfer:{leg:'sent',accountId:r.ownTransferDebit.accountId,counterpartKey:r.ownTransferDebit.receiptKey}}:{}),
      ...(rule?{ruleId:rule.classificationRuleId,ruleRevision:rule.classificationRevision}:{}),
      ...(filter.key?{duplicateOf:r.duplicateDecision?.key,duplicateHistory:r.duplicateHistory,reviewHold:!!r.manualReviewFingerprint,previousState:r.recheckTicket?.previous.state,receiptEdits:r.receiptChanges?.map(({action,reason,undoes,at,requestId})=>({action,reason,undoes,at,requestId})),
        display:user.transactionDisplay?.find(o=>o.transactionId===r.transactionId)}:{}),
      transactionId:r.transactionId,linked:linked?{type:linked.type,description:linked.description,incomeType:linked.incomeType,id:linked.id,category:linked.category,projectId:linked.projectId,date:linked.date,
        amountCents:Math.round(linked.amount*100)}:undefined,weeklyCardIncomeId:r.weeklyCardIncomeLink?.entryId,
      ...(filter.key && r.weeklyCardIncomeLink?.confirmation ? {weeklyDeposit:{
        matchedBy:'owner',matched:r.state==='applied'&&!bankRecordIdentityHold(state,r)&&classificationAnchor(s).fingerprint===r.weeklyCardIncomeLink.sourceFingerprint,
        entryId:r.weeklyCardIncomeLink.entryId,workDate:r.weeklyCardIncomeLink.date,
        postedDate:r.weeklyCardIncomeLink.confirmation.postedDate,accountId:r.weeklyCardIncomeLink.accountId,
      }}:{}),
      ...(filter.key?{expectedFingerprint:classificationAnchor(s).fingerprint,
        audit:r.expenseAudit?.map(({action,reason,undoes,at,requestId})=>({action,reason,undoes,at,requestId})),originalResolution:r.reopenedFrom?.resolution}:{}),
      ...(filter.includeRaw?{raw:s.raw}:{})};
  })};
}
