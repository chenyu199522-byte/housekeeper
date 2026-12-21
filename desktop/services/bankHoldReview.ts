import type { FinanceRecurring, Transaction, User } from '../types';
import type { BankReviewDecision } from './bankReview';
import type { SourceBatch } from './bankSourceAdapter';
import type { RewardEvidence } from './bankRewardReceipts';
import { assertBankTransactionIdentities, reconcileBankBatch, type BankWeeklyCardLedger } from './bankImportState';
import { verifiedPostedPurchase } from './bankPurchaseEvidence';

// Reconcile the full unmodified export for identity/duplicate/subscription checks.
// Select only newly settled pairs. Do not acknowledge the entire file, discover
// accounts, refresh balances or advance the last full scan for a partial review.
export function stageHoldReview(user:User,rows:Transaction[],decisions:BankReviewDecision[],
  batch:SourceBatch|undefined,weekly:BankWeeklyCardLedger|undefined,plans:FinanceRecurring[],rewards?:RewardEvidence) {
 const state=user.bankImport;
 if(!state || !batch?.coverage.complete || !decisions.length || decisions.length>50)
   throw Error('暂记转正需要银行完整原始导出，每批限 1 至 50 笔。');
 const allowed=['key','action','pendingKey','reason','expectedAccountId','expectedAmountCents','ownerConfirmed'];
 const keys=new Set<string>();
 for(const d of decisions) {
   if(d?.action!=='settle-pending'||d.ownerConfirmed!==true||typeof d.key!=='string'||!d.key||
      typeof d.pendingKey!=='string'||!d.pendingKey||typeof d.expectedAccountId!=='string'||!d.expectedAccountId||
      !Number.isSafeInteger(d.expectedAmountCents)||!(d.expectedAmountCents!>0)||
      typeof d.reason!=='string'||!d.reason.trim()||d.reason.length>500||Object.keys(d).some(k=>!allowed.includes(k)))
     throw Error('请单独提交已确认的暂记转正，指定来源、前身、付款卡、金额和核对说明。');
   if(keys.has(d.key)||keys.has(d.pendingKey))throw Error('同一暂记或正式流水不能重复核对。');
   keys.add(d.key);keys.add(d.pendingKey);
 }
 assertBankTransactionIdentities(state,[...keys]);
 const staged=reconcileBankBatch(user,rows,batch,undefined,weekly,rewards,undefined,plans);
 assertBankTransactionIdentities(staged.state,[...keys]);
 const selectedRows:Transaction[]=[];
 const changes=decisions.map(d=>{
   const prior=state.records.filter(r=>r.key===d.pendingKey);
   const original=prior[0];
   const candidates=staged.details.filter(r=>r.key===d.key);
   const detail=candidates[0];
   const official=staged.state.records.find(r=>r.key===d.key);
   const priorAfter=staged.state.records.find(r=>r.key===d.pendingKey);
   if(prior.length!==1||original.state!=='pending'||original.transactionId||original.resolution||
      original.classificationOverride||original.recheckTicket||original.manualReviewFingerprint||
      (d.key!==d.pendingKey&&(state.records.some(r=>r.key===d.key)||priorAfter?.state!=='replaced'))||
      candidates.length!==1||detail.ledgerEffect!=='added'||detail.sourceStatus!=='posted'||!detail.pendingReplaced||
      detail.pendingSourceKey!==d.pendingKey||detail.amountCents!==d.expectedAmountCents||detail.direction!=='outflow'||
      !official || official.state!=='applied'||!official.transactionId||!official.applied||
      !verifiedPostedPurchase(user,official.source,original.source)||
      state.bindings.filter(b=>b.sourceAccountId===official.source.accountId).length!==1||
      !state.bindings.some(b=>b.sourceAccountId===official.source.accountId&&b.accountId===d.expectedAccountId))
     throw Error('银行正式扣款与当前暂记无法唯一对应，或已有入账、订阅或其他冲突。请重新核对。');
   const saved=staged.rows.filter(t=>t.userId===user.id&&t.id===official.transactionId);
   const t=saved[0];
   if(saved.length!==1||t.sourceType!=='statement_import'||t.sourceId!==d.key||t.type!=='expense'||
      t.assetAccountId!==d.expectedAccountId||Math.round(t.amount*100)!==d.expectedAmountCents||
      t.assetDate!==official.source.postedDate||rows.some(r=>r.userId===user.id&&(r.id===t.id||r.sourceId===d.key||r.statementLines?.some(l=>l.key===d.key)))||
      selectedRows.some(r=>r.id===t.id))throw Error('银行正式扣款与本地账目冲突。');
   selectedRows.push(t);
   return {key:d.key,pendingKey:d.pendingKey,action:d.action,reason:d.reason,transactionId:t.id,
     toAccountId:t.assetAccountId,afterCents:d.expectedAmountCents,date:t.date,postedDate:t.assetDate,
     category:t.category,previousState:'pending',state:'applied'};
 });
 const selectedState=structuredClone(state);
 const newRecords=staged.state.records.filter(r=>keys.has(r.key));
 if(newRecords.length!==keys.size)throw Error('无法核对转正记录数量。');
 selectedState.records=[...selectedState.records.filter(r=>!keys.has(r.key)),...newRecords];
 return {rows:[...rows,...selectedRows],state:selectedState,changes};
}
