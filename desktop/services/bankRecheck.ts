import type {FinanceRecurring,Transaction,User} from '../types';
import type {BankReviewDecision} from './bankReview';
import {bankSourceFingerprint,type BankRecord,type BankWeeklyCardLedger} from './bankImportState';
import {classificationAnchor} from './bankClassificationRules';
import {sourceKey} from './bankSourceAdapter';
import {legacySourceKeys} from './bankLegacyIdentity';

export const recheckActions=['return-to-review','undo-return-to-review'] as const;
export type RecheckAction=typeof recheckActions[number];
export const isRecheckAction=(v:string):v is RecheckAction=>recheckActions.some(a=>a===v);
type Prior=Pick<BankRecord,'state'|'reason'|'resolution'|'classificationOverride'|'classificationPreservation'|'applied'|'transactionId'|'weeklyCardIncomeLink'|'manualReviewFingerprint'>;
export interface RecheckTicket {
  previous:Prior;
  keptRow?:Transaction;
  sourceFingerprint:string;
  weeklyEntrySnapshot?:string;
}
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function stageBankRecheck(user:User, rows:Transaction[], plans:FinanceRecurring[], weekly:BankWeeklyCardLedger|undefined,d:BankReviewDecision) {
  if(Object.keys(d).some(k=>!['key','action','reason','expectedFingerprint','expectedAccountId','expectedAmountCents','transactionId'].includes(k)))
    throw Error('只可对精确来源重新核对');
  const state=user.bankImport,records=state?.records.filter(r=>r.key===d.key)||[],r=records[0],s=r?.source;
  if(r?.weeklyCardIncomeLink?.confirmation)throw Error('本人确认的工作入卡须用 undo-confirm-weekly-card 撤回');
  if(!state||records.length!==1||!s||s.key!==sourceKey(s.accountId,s.id)||s.key!==r.key||s.raw.transaction_id!==s.id||
     s.raw.account_id!==s.accountId||s.pending||s.raw.pending!==false||!s.postedDate||s.cents<=0||
     classificationAnchor(s).fingerprint!==d.expectedFingerprint||s.cents!==d.expectedAmountCents||
     state.bindings.filter(b=>b.sourceAccountId===s.accountId).length!==1||
     !state.bindings.some(b=>b.sourceAccountId===s.accountId&&b.accountId===d.expectedAccountId)||
     !user.financeAccounts?.some(a=>a.id===d.expectedAccountId&&!a.deleted&&a.active!==false)||
     r.legacyKey||r.identityHold||r.ignoredEvidenceConflict||r.internalPair||r.ownTransferReceipt||r.ownTransferDebit||
     r.rewardReceipt||r.transferId||r.payoutGroup||r.classificationPreservation?.relatedSourceKey||
     state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions)||
     state.records.some(o=>o!==r&&(o.internalPair?.counterpartKey===s.key||o.classificationPreservation?.relatedSourceKey===s.key||
       o.ownTransferDebit?.receiptKey===s.key||o.ownTransferReceipt?.counterpartKey===s.key))||
     user.financeAccountTransfers?.some(t=>t.sourceKeys?.includes(s.key)))throw Error('来源、绑定或关联不允许独立退回；转账配对须用专用解除操作');
  const keys=new Set([s.key,...legacySourceKeys(s)]);
  const related=(id?:string)=>rows.filter(t=>t.userId===user.id&&(t.id===id||keys.has(t.sourceId)||t.statementLines?.some(l=>keys.has(l.key))));
  const readWeekly=(entryId:string)=>weekly?.userId===user.id?weekly.weeklyCardIncome.filter(e=>e.id===entryId):[];
  const oldState=r.state, original=r.recheckTicket?.previous?.applied||r.applied;
  let delta=0;
  if(d.action==='undo-return-to-review'){
    const t=r.recheckTicket;
    if(!t?.previous||r.state!=='review'||r.manualReviewFingerprint!==d.expectedFingerprint||r.resolution?.action!=='return-to-review'||
      t.sourceFingerprint!==d.expectedFingerprint||r.applied||r.transactionId)throw Error('原核对已变化，无法恢复');
    const saved=t.previous.applied, linked=related(saved?.id);
    if(!saved&&(t.previous.transactionId||t.keptRow))throw Error('缺少原账目，无法恢复');
    if(saved){
      const line=saved.statementLines?.[0];
      if(saved.userId!==user.id||!saved.id||saved.id!==t.previous.transactionId||d.transactionId!==saved.id||
         saved.statementLines?.length!==1||!line||line.key!==s.key||line.accountId!==d.expectedAccountId||
         line.amountCents!==s.cents||(line.fingerprint!==bankSourceFingerprint(s)&&(!r.priorProjection||line.fingerprint!==r.priorProjection))||
         (t.keptRow?!equal({...saved,statementLines:[]},t.keptRow):
           saved.sourceType!=='statement_import'||saved.sourceId!==s.key||Math.round(saved.amount*100)!==s.cents))
        throw Error('原账目、所属资料或来源不匹配，无法恢复');
      // Transaction IDs are global. Only the exact row retained during unlinking may occupy this ID.
      if(rows.some(row=>row.id===saved.id&&(!t.keptRow||row!==linked[0])))
        throw Error('账目编号已被占用，无法恢复');
    }
    if(t.keptRow?linked.length!==1||!equal(linked[0],t.keptRow):linked.length!==0)throw Error('账目已新增、改动或重新关联，无法恢复');
    if(t.previous.weeklyCardIncomeLink){
      const id=t.previous.weeklyCardIncomeLink.entryId;
      if(!equal(readWeekly(id),JSON.parse(t.weeklyEntrySnapshot!))||state.records.some(o=>o!==r&&o.weeklyCardIncomeLink?.entryId===id))throw Error('原入卡记录或关联已变化');
    }
    if(saved){
      if(user.transactionDisplay?.some(o=>o.transactionId===saved.id)||plans.some(p=>p.expenseLinks?.some(l=>l.transactionId===saved.id))||
        state.records.some(o=>o!==r&&o.transactionId===saved.id))throw Error('账目已被其他记录引用');
      rows=t.keptRow?rows.map(v=>v===linked[0]?structuredClone(saved):v):[...rows,structuredClone(saved)];
      if(!t.keptRow)delta=s.cents;
    }
    // JSON omits absent values from the saved snapshot. Clear temporary fields
    // before restoring it, including the review resolution written above.
    delete r.resolution;
    delete r.manualReviewFingerprint;
    Object.assign(r,structuredClone(t.previous));delete r.recheckTicket;
  }else{
    if(!['ignored','applied'].includes(r.state)||r.recheckTicket)throw Error('请选择一笔已处理来源，或先处理现有核对');
    const linked=related(r.transactionId),row=linked[0];
    const previous:Prior={state:r.state,reason:r.reason,resolution:r.resolution,classificationOverride:r.classificationOverride,
      classificationPreservation:r.classificationPreservation,applied:r.applied,transactionId:r.transactionId,
      weeklyCardIncomeLink:r.weeklyCardIncomeLink,manualReviewFingerprint:r.manualReviewFingerprint};
    const t:RecheckTicket={previous,sourceFingerprint:d.expectedFingerprint!};
    if(row||r.applied||r.transactionId){
      if(linked.length!==1||!r.applied||row.id!==r.transactionId||d.transactionId!==row.id||!equal(row,r.applied)||
        row.statementLines?.length!==1||row.statementLines[0].key!==s.key||row.statementLines[0].accountId!==d.expectedAccountId||
        (row.statementLines[0].fingerprint!==bankSourceFingerprint(s)&&(!r.priorProjection||row.statementLines[0].fingerprint!==r.priorProjection))||row.statementLines[0].amountCents!==s.cents||
        plans.some(p=>p.expenseLinks?.some(l=>l.transactionId===row.id))||user.transactionDisplay?.some(o=>o.transactionId===row.id)||
        state.records.some(o=>o!==r&&o.transactionId===row.id))throw Error('存在合并、其他引用或原账有变化，无法独立解开该笔');
      if(row.sourceId===s.key&&row.sourceType==='statement_import'){
        if(Math.round(row.amount*100)!==s.cents)throw Error('原银行记账金额发生变化');
        rows=rows.filter(v=>v!==row);delta=-s.cents;
      }else{
        t.keptRow={...row,statementLines:[]};
        rows=rows.map(v=>v===row?t.keptRow!:v);
      }
    }else if(r.weeklyCardIncomeLink){
      const saved=readWeekly(r.weeklyCardIncomeLink.entryId);
      if(saved?.length!==1)throw Error('找不到唯一的原始工作入卡记录');
      t.weeklyEntrySnapshot=JSON.stringify(saved);
    }
    delete r.applied;delete r.transactionId;delete r.weeklyCardIncomeLink;delete r.classificationOverride;delete r.classificationPreservation;
    r.state='review';r.reason=d.reason;r.resolution={action:d.action,reason:d.reason};r.manualReviewFingerprint=d.expectedFingerprint;r.recheckTicket=t;
  }
  return {rows,change:{key:r.key,action:d.action,reason:d.reason,previousState:oldState,state:r.state,transactionId:original?.id,
    beforeCents:s.cents,afterCents:s.cents,incomeDeltaCents:original?.type==='income'?delta:0,expenseDeltaCents:original?.type==='expense'?delta:0}};
}
