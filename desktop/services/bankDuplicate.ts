import type {FinanceRecurring,Transaction,User} from '../types';
import {classificationAnchor} from './bankClassificationRules';
import {matchesOriginalTransaction} from './bankSourceAdapter';
import {assertBankTransactionIdentities, type BankRecord} from './bankImportState';
import {stageBankRecheck} from './bankRecheck';
import type {BankReviewDecision} from './bankReview';

export const duplicateActions=['confirm-distinct','mark-duplicate','undo-duplicate'] as const;
export type DuplicateAction=typeof duplicateActions[number];
export const isDuplicateAction=(a:string):a is DuplicateAction=>duplicateActions.some(v=>a===v);
export type DuplicateEvent={action:DuplicateAction;reason:string;fingerprint:string;counterpartKey?:string;transactionId?:string;requestId?:string;at?:string};
export type DuplicateDecision={
  key:string; fingerprint:string; keptId:string; previousState:'review'|'applied';reason?:string;
  reviewCause?:BankRecord['reviewCause']; previousResolution?:BankRecord['resolution'];
};
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const exactFields=['key','action','reason','expectedAccountId','expectedFingerprint','expectedAmountCents'];
export function validateDuplicate(user:User,d:BankReviewDecision){
 const state=user.bankImport;
 const allowed=d.action==='mark-duplicate'?['transactionId','counterpartKey','counterpartFingerprint']:
  d.action==='confirm-distinct'?['confirmedKind','category','projectId','incomeType']:[];
 if(!state||Object.keys(d).some(k=>!exactFields.includes(k)&&!allowed.includes(k)))throw Error('请按单笔去重操作指定准确字段');
 const exact=(key?:string,fp?:string)=>{
  const found=state.records.filter(r=>r.key===key),r=found[0],s=r?.source;
  if(!key||!s||found.length!==1||s.key!==key||s.pending||!s.postedDate||!s.cents||s.cents!==d.expectedAmountCents||
     !matchesOriginalTransaction(s)||classificationAnchor(s).fingerprint!==fp||
     r.ignoredEvidenceConflict||r.legacyKey||r.transferId||r.weeklyCardIncomeLink||r.ownTransferReceipt||r.ownTransferDebit||
     r.internalPair||r.rewardReceipt||r.payoutGroup||r.classificationPreservation||s.raw.refund_of_transaction_id||
     s.raw.reversal_of_transaction_id||s.raw.transfer_transaction_id||s.raw.transfer_to_account_id||
     s.raw.is_refund||s.raw.is_reversal||s.raw.chargeback||s.raw.risk_hold||s.raw.is_disputed||s.raw.is_fraud||
     state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions))
    throw Error('需要未变动、已过账且没有其他资金关联的单笔银行来源');
  assertBankTransactionIdentities(state,[key]);
  const b=state.bindings.filter(v=>v.sourceAccountId===s.accountId);
  if(!d.expectedAccountId||b.length!==1||b[0].accountId!==d.expectedAccountId||s.date<b[0].startDate||
    !user.financeAccounts?.some(a=>a.id===d.expectedAccountId&&!a.deleted&&a.active!==false))
    throw Error('去重账户绑定无效或不唯一');
  return r;
 };
 const r=exact(d.key,d.expectedFingerprint);
 if(d.action==='confirm-distinct'){
   if(r.source.kind==='settlement'||r.source.kind==='transfer'||
      /refund|chargeback|reversal|退款|冲正|拒付/i.test([r.source.raw.name,r.source.description,r.source.category].join(' '))||
      r.state!=='review'||r.applied||r.transactionId||r.duplicateDecision||
     d.confirmedKind!==(r.source.direction==='inflow'?'income':'expense')||!d.category||!d.projectId)
     throw Error('请核实待核对来源的独立收支、方向、分类和项目');
   return {r};
 }
 const previous=r.duplicateDecision;
 if((d.action==='undo-duplicate')!==!!previous)throw Error('去重状态已变化，请先查询原记录');
 const kept=exact(previous?.key??d.counterpartKey,previous?.fingerprint??d.counterpartFingerprint);
 if(r.key===kept.key||r.source.accountId!==kept.source.accountId||r.source.direction!==kept.source.direction||
   kept.state!=='applied'||!kept.transactionId||!kept.applied||kept.duplicateDecision||
   r.transactionId===kept.transactionId||previous&&kept.transactionId!==previous.keptId||
   state.records.some(t=>t.duplicateDecision?.key===r.key))
   throw Error('须指定同一来源账户、同方向同金额的另一笔已入账记录');
 return {r,kept};
}

export function stageDuplicate(user:User,rows:Transaction[],plans:FinanceRecurring[],d:BankReviewDecision){
 const {r,kept}=validateDuplicate(user,d);
 if(!kept||!isDuplicateAction(d.action))throw Error('缺少保留的账目');
 const keptRows=rows.filter(t=>t.userId===user.id&&t.id===kept.transactionId);
 if(keptRows.length!==1||!equal(kept.applied,keptRows[0])||keptRows[0].assetAccountId!==d.expectedAccountId||
   keptRows[0].type!==(r.source.direction==='inflow'?'income':'expense')||Math.round(keptRows[0].amount*100)!==r.source.cents||
   keptRows[0].statementLines?.length!==1||keptRows[0].statementLines[0].key!==kept.key)
   throw Error('保留账目已修改、合并或关联不一致');
 const check={key:r.key,reason:d.reason,expectedAccountId:d.expectedAccountId,
   expectedAmountCents:d.expectedAmountCents,expectedFingerprint:d.expectedFingerprint};
 const previousState=r.state, before=r.transactionId;
 if(d.action==='mark-duplicate'){
   if(!['applied','review'].includes(r.state)||r.manualReviewFingerprint||r.recheckTicket||
      r.receiptChanges?.length||r.expenseAudit?.length||r.transactionId!==d.transactionId)
     throw Error('须核实重复项的当前交易编号和既有更正');
   const snapshot:DuplicateDecision={key:kept.key,fingerprint:d.counterpartFingerprint!,keptId:kept.transactionId!,
     previousState:r.state as 'review'|'applied',reason:r.reason,reviewCause:r.reviewCause,previousResolution:r.resolution};
   if(r.state==='applied'){
     if(!r.transactionId||r.applied?.sourceType!=='statement_import'||r.applied.sourceId!==r.key)throw Error('只允许撤下独立的银行重复账，不可删除手工账');
     rows=stageBankRecheck(user,rows,plans,undefined,{...check,action:'return-to-review',transactionId:d.transactionId}).rows;
   }else if(r.transactionId||r.applied||rows.some(t=>t.userId===user.id&&(t.sourceId===r.key||t.statementLines?.some(l=>l.key===r.key)))){
     throw Error('待核对来源已有账目，请先核清关联');
   }
   r.duplicateDecision=snapshot;r.state='ignored';r.reason=d.reason;r.resolution={action:d.action,reason:d.reason};
   delete r.manualReviewFingerprint;delete r.reviewCause;
 }else{
   const prior=r.duplicateDecision!;
   if(r.state!=='ignored'||r.transactionId||r.applied||r.resolution?.action!=='mark-duplicate')throw Error('原排除已变化');
   r.state='review';
   if(prior.previousState==='applied'){
     r.manualReviewFingerprint=d.expectedFingerprint;r.resolution={action:'return-to-review',reason:d.reason};
     rows=stageBankRecheck(user,rows,plans,undefined,{...check,action:'undo-return-to-review',transactionId:r.recheckTicket?.previous.transactionId}).rows;
   }
   r.reason=prior.reason;r.reviewCause=prior.reviewCause;r.resolution=prior.previousResolution;
   delete r.duplicateDecision;
 }
 r.duplicateHistory=[...r.duplicateHistory||[],{action:d.action,reason:d.reason,fingerprint:d.expectedFingerprint!,counterpartKey:kept.key,transactionId:before??r.transactionId}];
 return {rows,change:{key:r.key,action:d.action,reason:d.reason,counterpartKey:kept.key,previousState,
   state:r.state,transactionId:before??r.transactionId,beforeCents:before?r.source.cents:0,afterCents:r.transactionId?r.source.cents:0}};
}
