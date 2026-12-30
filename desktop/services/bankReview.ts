import type {SourceBatch} from './bankSourceAdapter';
import {stageHoldReview} from './bankHoldReview';
import {validateTrial} from './bankRuleTrial';
import {isRecheckAction,stageBankRecheck,type RecheckAction} from './bankRecheck';
import {isRewardAction,stageRewardReceipt,type RewardAction,type RewardEvidence} from './bankRewardReceipts';
import {isReceiptAction,stageReceiptEdit,type ReceiptAction} from './bankReceiptMaintenance';
import type {TransactionDisplayOverride} from './transactionDisplay';
import type {FinanceRecurring,Transaction,User} from '../types';
import {legacyIdentityIndex} from './bankLegacyIdentity';
import {includesWeeklyDepositLink, stageConfirmedWeeklyDeposit, stageWeeklyDepositLink} from './bankWeeklyDepositReview';
import type {WeeklyCardIncomeEntry} from './ub-ledger/types';
import {isOwnTransferAction,stageOwnTransfer,type OwnTransferAction} from './bankOwnTransfer';
import type {BankWeeklyCardLedger} from './bankImportState';
import {emptyBankState,reconcileBankBatch,bankSourceFingerprint,assertBankTransactionIdentities,type BankDecision} from './bankImportState';
import {restoreBankLinks,type VerifiedBankRestoreRows} from './bankLinkRestore';
import {changeBankExpense,reopenIgnoredExpense} from './bankReopenIgnored';

import {isDuplicateAction,validateDuplicate,stageDuplicate,type DuplicateAction} from './bankDuplicate';
export type BankReviewDecision=Omit<BankDecision,'action'|'learn'> & {
 ruleId?:string;expectedRuleRevision?:number;
 pendingKey?:string;
 businessDate?:string;description?:string;ledgerCents?:number;ledgerType?:'income'|'expense';
 action:DuplicateAction|'settle-pending'|'apply-saved-rule'|RecheckAction|RewardAction|ReceiptAction|OwnTransferAction|BankDecision['action']|'correct-account'|'transfer-pair'|'internal-pair'|'payout-group'|'correct-total'|'restore-links'|'reopen-expense'|'correct-expense-category'|'undo-expense-correction'|'link-weekly-card'|'confirm-weekly-card'|'undo-confirm-weekly-card';reason:string;expectedAccountId?:string;counterpartKey?:string;
 confirmedFromName?:string;confirmedFromAccountId?:string;confirmedPair?:boolean;counterpartFingerprint?:string;
 rewardEntryId?:string;rewardOfferId?:string;
 entryIncomeType?:Transaction['incomeType'];
 displayChoice?:Pick<TransactionDisplayOverride,'name'|'planId'|'icon'>;
 weeklyCardIncomeId?:string;
 ownerConfirmed?:boolean;
 expectedFingerprint?:string;
 additionalKeys?:string[];expectedAmountCents?:number;confirmedKind?:'income'|'expense';
 incomeIds?:string[];feeCents?:number;
 restoreEvidence?:{fileName:string;digest:string};
 incomeType?:'cashback'|'interest'|'other_extra';
};
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const bankReviewCounts=(user:User)=> (user.bankImport?.records||[]).reduce((a,r)=>(a[r.state]=(a[r.state]||0)+1,a),{} as Record<string,number>);
export const bankReviewTouchedKeys=(decisions:BankReviewDecision[])=>decisions.flatMap(d=>['transfer-pair','internal-pair','link-own-transfer-out','unlink-own-transfer-out','mark-duplicate'].includes(d.action)?[d.key,d.counterpartKey]:['correct-total','restore-links'].includes(d.action)?[d.key,...(d.additionalKeys||[])]:[d.key]);
export async function bankReviewRevision(user:User,rows:Transaction[],weeklyLedger?:BankWeeklyCardLedger) {
 const data=JSON.stringify([user,rows.filter(t=>t.userId===user.id),...(weeklyLedger ? [[weeklyLedger.userId,weeklyLedger.weeklyCardIncome]] : [])]);
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))),v=>v.toString(16).padStart(2,'0')).join('');
}

/** Explicit review is staged in memory; the caller backs up and atomically commits the whole plan. */
export function prepareBankReview(user:User,existing:Transaction[],decisions:BankReviewDecision[],restoreEvidence?:VerifiedBankRestoreRows,weeklyLedger?:BankWeeklyCardLedger,plans:FinanceRecurring[]=[],rewards?:RewardEvidence,sourceBatch?:SourceBatch) {
 if(!Array.isArray(decisions)||!decisions.length||decisions.length>200)throw new Error('核对计划须包含1至200项');
 if(decisions.some(d=>d.action==='apply-saved-rule')&&decisions.length!==1)throw new Error('已保存规则只能逐笔核对');
 if(decisions.some(d=>d.action==='restore-links')&&decisions.length!==1)throw new Error('恢复到账关联必须独立预览和提交。');
 if(decisions.some(d=>['reopen-expense','correct-expense-category','undo-expense-correction'].includes(d.action))&&decisions.some(d=>d.action!==decisions[0].action))throw new Error('银行支出修正须按操作分别预览和提交');
 if(includesWeeklyDepositLink(decisions)&&decisions.length!==1)throw new Error('关联周入卡记录需要独立逐笔预览及提交');
 if(decisions.some(d=>isOwnTransferAction(d.action))&&decisions.length!==1)throw new Error('本人转账更正须逐笔、独立预览');
 if(decisions.some(d=>isDuplicateAction(d?.action))&&decisions.length!==1)throw Error('重复判断须一次只处理一个来源');
 if(decisions.some(d=>isReceiptAction(d?.action)||isRewardAction(d?.action)||isRecheckAction(d?.action))&&decisions.length!==1)throw new Error('逐笔维护需独立预览和提交');
 const touched=bankReviewTouchedKeys(decisions);
 if(user.bankImport?.records.some(r=>r.weeklyCardIncomeLink?.confirmation && touched.includes(r.key)) &&
    !(decisions.length===1 && decisions[0].action==='undo-confirm-weekly-card'))
   throw new Error('该流水已由账户本人确认关联工作入卡，请先通过专用撤销入口解除原关联');
 if(!decisions.some(d=>isOwnTransferAction(d.action))&&user.bankImport?.records.some(r=>touched.includes(r.key)&&(r.ownTransferReceipt||r.ownTransferDebit)))
   throw new Error('已更正的本人转账须通过专用撤回或关联操作处理');
 if(new Set(touched).size!==touched.length)throw new Error('同一来源不能重复核对');
 assertBankTransactionIdentities(user.bankImport||emptyBankState(),touched);
 if(user.bankImport?.records.some(r=>r.duplicateDecision&&touched.includes(r.key)&&decisions[0].action!=='undo-duplicate'||
    r.duplicateDecision&&touched.includes(r.duplicateDecision.key)&&decisions[0].action!=='mark-duplicate'))throw Error('请先撤销该来源对应的重复判断');
 let profile=structuredClone(user),rows=structuredClone(existing);
 let weeklyCardIncomePatch:{before:WeeklyCardIncomeEntry;after:WeeklyCardIncomeEntry}|undefined;
 const changes:{key:string;action:string;reason:string;transactionId?:string;fromAccountId?:string;toAccountId?:string|null;beforeCents?:number;afterCents?:number;
   workDate?:string;postedDate?:string;previousAccountId?:string|null;accountFilled?:boolean;incomeDeltaCents?:number;
   date?:string;weeklyCardIncomeId?:string;previousReason?:string;category?:string;previousState?:string;state?:string}[]=[];
 const counts={added:0,linked:0,corrected:0,ignored:0,transferred:0,correctedAmounts:0,payouts:0,restoredRows:0,restoredLines:0};
 if(decisions.some(d=>d.action==='settle-pending')){
  const selected=stageHoldReview(user,existing,decisions,sourceBatch,weeklyLedger,plans,rewards);
  changes.push(...selected.changes);
  counts.added=changes.length;
  profile.bankImport=selected.state;
  rows=selected.rows;
 } else for(const decision of decisions){
  if(!decision||decision.action==='settle-pending'||typeof decision.reason!=='string'||!decision.reason.trim()||decision.reason.length>2000||!isDuplicateAction(decision.action)&&!isRecheckAction(decision.action)&&!isRewardAction(decision.action)&&!isReceiptAction(decision.action)&&!isOwnTransferAction(decision.action)&&!['apply-saved-rule','apply','link','ignore','correct-account','transfer-pair','internal-pair','payout-group','correct-total','restore-links','reopen-expense','correct-expense-category','undo-expense-correction','link-weekly-card','confirm-weekly-card','undo-confirm-weekly-card'].includes(decision.action))throw new Error('每项核对须指定操作与证据说明');
  if(isDuplicateAction(decision.action)){
   if(decision.action==='confirm-distinct'){
     validateDuplicate(profile,decision);
     const result=prepareBankReview(profile,rows,[{...decision,action:'apply'}],undefined,weeklyLedger,plans,rewards);
     const corrected=result.state.records.find(r=>r.key===decision.key)!;
     corrected.resolution={action:decision.action,reason:decision.reason};
     corrected.duplicateHistory=[...corrected.duplicateHistory||[],{action:decision.action,reason:decision.reason,
       fingerprint:decision.expectedFingerprint!,transactionId:corrected.transactionId}];
     result.result.changes[0].action=decision.action;
     return result;
   }
   const staged=stageDuplicate(profile,rows,plans,decision);
   rows=staged.rows;changes.push(staged.change);counts.corrected++;continue;
  }
  if(isRecheckAction(decision.action)){
   const edited=stageBankRecheck(profile,rows,plans,weeklyLedger,decision);
   rows=edited.rows;changes.push(edited.change);counts.corrected++;continue;
  }
  if(isRewardAction(decision.action)){
   changes.push(stageRewardReceipt(profile,rows,decision,rewards));counts.linked+=decision.action==='link-existing-reward'?1:0;counts.corrected+=decision.action==='unlink-existing-reward'?1:0;continue;
  }
  if(profile.bankImport?.records.some(r=>r.rewardReceipt&&touched.includes(r.key)))throw Error('先解除活动收益的专用关联');
  if(isReceiptAction(decision.action)){
   const edited=stageReceiptEdit(profile,rows,plans,decision);
   rows=edited.rows;changes.push(edited.change);counts.corrected++;continue;
  }
  if(isOwnTransferAction(decision.action)){
   const result=stageOwnTransfer(profile,rows,decision);
   rows=result.rows;changes.push(result.change);
   if(decision.action==='link-own-transfer-out')counts.linked++;else counts.corrected++;
   continue;
  }
  if(decision.action==='restore-links'){
   const restored=restoreBankLinks(profile,rows,decision,restoreEvidence);
   rows=restored.rows;profile={...profile,bankImport:restored.state};
   counts.restoredRows=restored.restoredRows;counts.restoredLines=restored.restoredLines;
   changes.push({key:decision.key,action:decision.action,reason:decision.reason});continue;
  }
  const state=profile.bankImport||emptyBankState(),record=state.records.find(r=>r.key===decision.key);
  if(decision.action==='apply-saved-rule'){
   const staged=validateTrial({user:profile,rows,weekly:weeklyLedger,rewards},decision);
   const resolved={...staged.record,resolution:{action:decision.action,reason:decision.reason}};
   state.records=state.records.map(r=>r.key===decision.key?resolved:r);
   profile.bankImport=state;
   rows=staged.rows;
   counts.added++;
   changes.push({key:decision.key,action:decision.action,reason:decision.reason,transactionId:staged.transactionId,
     category:staged.category,afterCents:decision.expectedAmountCents,toAccountId:decision.expectedAccountId,
     previousState:'review',state:'applied'});
   continue;
  }
  if(decision.action==='confirm-weekly-card'||decision.action==='undo-confirm-weekly-card'){
   const staged = stageConfirmedWeeklyDeposit(profile,rows,weeklyLedger,record,decision);
   const {beforeEntry,afterEntry} = staged;
   if(!equal(beforeEntry,afterEntry)) weeklyCardIncomePatch = {before:beforeEntry,after:afterEntry};
   state.records = state.records.map(r=>r.key===decision.key ? staged.record : r);
   profile.bankImport = state;
   if(decision.action==='confirm-weekly-card') counts.linked++;
   else counts.corrected++;
   changes.push({key:decision.key,action:decision.action,reason:decision.reason,weeklyCardIncomeId:afterEntry.id,
     workDate:afterEntry.date,postedDate:staged.postedDate,previousAccountId:beforeEntry.accountId||null,
     toAccountId:afterEntry.accountId||null,accountFilled:!beforeEntry.accountId&&!!afterEntry.accountId,
     beforeCents:Math.round(beforeEntry.amount*100),afterCents:Math.round(afterEntry.amount*100),incomeDeltaCents:0,
     previousState:record!.state,state:staged.record.state});
   continue;
  }
  if(decision.action==='link-weekly-card'){
   const linked=stageWeeklyDepositLink(profile,rows,weeklyLedger,record,decision);
   state.records=state.records.map(r=>r.key===linked.key?linked:r);
   profile.bankImport=state;counts.linked++;
   changes.push({key:linked.key,action:decision.action,reason:decision.reason,weeklyCardIncomeId:linked.weeklyCardIncomeLink.entryId,
     toAccountId:linked.weeklyCardIncomeLink.accountId,afterCents:linked.weeklyCardIncomeLink.cents,date:linked.weeklyCardIncomeLink.date,previousState:'review',state:'applied'});
   continue;
  }
  if(decision.action==='undo-expense-correction'||decision.action==='correct-expense-category'){
    const result=changeBankExpense(profile,rows,record,decision);
    rows=result.rows;profile={...profile,bankImport:result.state};counts.corrected++;
    changes.push({key:decision.key,action:decision.action,reason:decision.reason,transactionId:result.id,
      previousState:record!.state,state:result.record.state,previousReason:record!.reason,category:result.record.applied?.category,
      beforeCents:record!.source.cents,afterCents:result.record.applied?record!.source.cents:0});
    continue;
  }
  if(decision.action==='reopen-expense'){
   const result=reopenIgnoredExpense(profile,rows,record,decision);
   rows=result.rows;profile={...profile,bankImport:result.state};counts.added++;
   changes.push({key:decision.key,action:decision.action,reason:decision.reason,transactionId:result.record.transactionId,
     toAccountId:decision.expectedAccountId,afterCents:result.record.source.cents,date:result.record.source.date,
     previousReason:result.record.reopenedFrom.reason,category:result.record.applied!.category,previousState:'ignored',state:'applied'});
   continue;
  }
  if(!record||record.state!=='review'||record.source.pending||record.weeklyCardIncomeLink)throw new Error('只允许处理当前待核对且未关联入卡的正式记录');
  const source=record.source,binding=state.bindings.find(b=>b.sourceAccountId===source.accountId);
  const legacy=legacyIdentityIndex(profile,rows);
  const matches=legacy(source);
  if(decision.action==='payout-group'){
   const ids=decision.incomeIds||[],fee=decision.feeCents,account=profile.financeAccounts?.find(a=>a.id===binding?.accountId);
   const incomes=ids.map(id=>rows.find(t=>t.userId===user.id&&t.id===id));
   if(!ids.length||ids.length>100||new Set(ids).size!==ids.length||!Number.isSafeInteger(fee)||fee!<0||!account||account.accountType!=='debit'||source.direction!=='inflow'||source.kind!=='settlement'||!source.postedDate||!source.cents||matches.length||record.transactionId||record.payoutGroup)throw new Error('合并收入须明确日记录、手续费及有效到账账户，不能绕过既有来源');
   if(incomes.some(t=>!t||t.type!=='income'||t.sourceType!=='uber_daily'||t.sourceDetails?.cashTipIncome||t.statementLines?.length||t.assetAccountId||t.amount<=0||t.date>source.postedDate!))throw new Error('只能关联尚未分配账户的已有UB日收入，不改写或重复关联');
   const gross=incomes.reduce((n,t)=>n+Math.round(t!.amount*100),0);
   if(!Number.isSafeInteger(gross)||gross!==source.cents+fee!)throw new Error('日收入合计必须等于到账加已确认手续费');
   if(fee!>0&&(!profile.financeCategoryDefinitions?.some(c=>c.id===decision.category&&c.active)||!profile.financeProjects?.some(p=>p.id===decision.projectId&&p.active)))throw new Error('手续费分类或项目无效');
   const fp=bankSourceFingerprint(source),lineKey=(id:string)=>`bank-payout:${source.key}:${id}`;
   const appliedRows=incomes.map(t=>({...t!,statementLines:[{key:lineKey(t!.id),fingerprint:fp,date:source.postedDate!,amountCents:Math.round(t!.amount*100),accountId:account.id,merchant:source.description}]}));
   const feeId=fee!>0?`bank-payout-fee:${user.id}:${source.key}`:undefined;
   if(feeId){
    if (rows.some(t => t.id === feeId)) throw new Error('手续费账目编号已被占用，须单独核对');
    appliedRows.push({id:feeId,userId:user.id,type:'expense',amount:fee!/100,date:source.date,category:decision.category!,projectId:decision.projectId!,description:'Uber 提现手续费',sourceType:'statement_import',sourceId:`bank-payout-fee:${source.key}`,assetAccountId:account.id,assetDate:source.postedDate,createdAt:record.observedAt,statementLines:[{key:lineKey(feeId),fingerprint:fp,date:source.postedDate!,amountCents:fee!,accountId:account.id,merchant:'Uber 提现手续费'}]});counts.added++;
   }
   const replacements=new Map(appliedRows.map(t=>[t.id,t]));rows=rows.map(t=>t.userId===user.id&&replacements.has(t.id)?replacements.get(t.id)!:t);if(feeId)rows.push(appliedRows.find(t=>t.id===feeId)!);
   record.payoutGroup={accountId:account.id,fingerprint:fp,feeCents:fee!,incomeIds:ids,feeId,appliedRows:structuredClone(appliedRows)};record.state='applied';record.reason='已核对合并日收入到账及手续费，收入只计一次';record.resolution={action:decision.action,reason:decision.reason};counts.payouts++;counts.linked+=ids.length;
   changes.push({key:record.key,action:decision.action,reason:decision.reason,toAccountId:account.id});continue;
  }
  if(decision.action==='internal-pair'){
   const other=state.records.find(r=>r.key===decision.counterpartKey),localId=binding?.accountId;
   if(!other||other.state!=='review'||other.source.pending||other.source.accountId===source.accountId||other.source.direction===source.direction||!source.cents||source.cents!==other.source.cents||source.date!==other.source.date||source.postedDate!==other.source.postedDate||!source.postedDate||!localId||state.bindings.find(b=>b.sourceAccountId===other.source.accountId)?.accountId!==localId||!profile.financeAccounts?.some(a=>a.id===localId&&a.accountType==='debit'))throw new Error('内部划转须是不同来源绑定同一本地借记账户、同日等额相反方向');
   if(matches.length||legacy(other.source).length||record.transactionId||other.transactionId||record.transferId||other.transferId)throw new Error('内部划转已有记账关系，须单独核对');
   for(const [a,b] of [[record,other],[other,record]]){
    if(a.source.raw.transfer_transaction_id&&a.source.raw.transfer_transaction_id!==b.source.id)throw new Error('来源对端编号与确认配对不符');
    a.internalPair={counterpartKey:b.key,accountId:localId,fingerprint:bankSourceFingerprint(a.source),counterpartFingerprint:bankSourceFingerprint(b.source)};a.state='applied';a.reason='用户确认合并账户内部划转，收支与合并余额不变';a.resolution={action:decision.action,reason:decision.reason};changes.push({key:a.key,action:decision.action,reason:decision.reason});
   }
   counts.transferred+=2;continue;
  }
  if(decision.action==='correct-total'){
   const group=[decision.key,...(decision.additionalKeys||[])].map(key=>state.records.find(r=>r.key===key));
   const row=rows.find(t=>t.userId===user.id&&t.id===decision.transactionId);
   if(group.length>100||group.some(r=>!r||r.state!=='review'||r.source.pending||r.source.direction!=='outflow'||r.source.kind!=='expense'||r.source.accountId!==source.accountId||!r.source.cents||legacy(r.source).length))throw new Error('合计纠正须由同账户未关联的正式消费组成');
   if(!row||row.type!=='expense'||!['manual','uber_import'].includes(row.sourceType||'')||row.statementLines?.length||!Number.isSafeInteger(decision.expectedAmountCents)||Math.round(row.amount*100)!==decision.expectedAmountCents)throw new Error('原合计已变化或含有已分配来源，不能覆盖');
   const total=group.reduce((sum,r)=>sum+r!.source.cents,0);if(!Number.isSafeInteger(total)||total<=0)throw new Error('合计金额无效');
   const stagedRows=rows.map(t=>t.id===row.id&&t.userId===user.id?{...t,amount:total/100}:t);
   const corrected=prepareBankReview(profile,stagedRows,group.map(r=>({key:r!.key,action:'link',transactionId:row.id,reason:decision.reason})));
   for(const r of corrected.state.records.filter(r=>group.some(g=>g!.key===r.key)))r.resolution={action:'correct-total',reason:decision.reason};
   rows=corrected.rows;profile={...profile,bankImport:corrected.state};counts.linked+=group.length;counts.correctedAmounts++;
   changes.push(...group.map(r=>({key:r!.key,action:'correct-total',reason:decision.reason,transactionId:row.id,beforeCents:decision.expectedAmountCents,afterCents:total})));continue;
  }
  if(decision.action==='transfer-pair'){
   const other=state.records.find(r=>r.key===decision.counterpartKey);
   if(!other||other.state!=='review'||other.source.pending||other.source.direction===source.direction||source.cents!==other.source.cents||!source.cents||!source.postedDate||!other.source.postedDate)throw new Error('转账两端金额、方向、状态或日期不符');
   const out=source.direction==='outflow'?record:other,inc=source.direction==='inflow'?record:other;
   const hasLink=(a:typeof source,b:typeof source)=>a.raw.transfer_transaction_id===b.id&&(!a.raw.transfer_to_account_id||a.raw.transfer_to_account_id===b.accountId);
   if((!hasLink(source,other.source)&&!hasLink(other.source,source))||(source.raw.transfer_transaction_id&&!hasLink(source,other.source))||(other.source.raw.transfer_transaction_id&&!hasLink(other.source,source)))throw new Error('转账配对必须有来源明确且一致的对端编号，不能仅按金额配对');
   if(matches.length||legacy(other.source).length||record.transactionId||other.transactionId)throw new Error('转账两端已有旧账，须单独核对');
   const from=state.bindings.find(b=>b.sourceAccountId===out.source.accountId)?.accountId,to=state.bindings.find(b=>b.sourceAccountId===inc.source.accountId)?.accountId;
   if(!from||!to||from===to||![from,to].every(id=>profile.financeAccounts?.some(a=>a.id===id)))throw new Error('转账两端须绑定有效且不同的本地账户');
   const keys=[out.key,inc.key],transfers=profile.financeAccountTransfers||[];
   const id = 'bank-transfer:' + JSON.stringify(keys);
   if (transfers.some(t => t.id === id)) throw new Error('转账编号已被占用，须单独核对');
   if(transfers.some(t=>t.sourceKeys?.some(k=>keys.includes(k))||(t.fromAccountId===from&&t.toAccountId===to&&t.amountCents===source.cents&&[out.source.postedDate,inc.source.postedDate].some(d=>Math.abs(Date.parse(t.date)-Date.parse(d))<=3*86400000))))throw new Error('已有相同来源或疑似重复转账，须核对');
   const transfer={id,fromAccountId:from,toAccountId:to,amountCents:source.cents,date:out.source.postedDate!,fromDate:out.source.postedDate!,toDate:inc.source.postedDate!,sourceKeys:keys,note:decision.reason};
   profile.financeAccountTransfers=[...transfers,transfer];
   for(const r of [record,other]){r.state='applied';r.reason='已核对账户转账，不计入收支';r.transferId=transfer.id;r.transferFingerprint=bankSourceFingerprint(r.source);r.appliedTransfer=structuredClone(transfer);r.resolution={action:'transfer-pair',reason:decision.reason};changes.push({key:r.key,action:'transfer-pair',reason:decision.reason});}
   counts.transferred+=2;continue;
  }
  let fromAccountId:string|undefined,toAccountId:string|undefined;
  if(decision.action==='correct-account'){
   const candidate=matches.length===1&&matches[0].lines.length===1?matches[0]:undefined;
   const match=candidate?.lines[0];
   const account=profile.financeAccounts?.find(a=>a.id===binding?.accountId);
   if(!candidate||!match||!account||match.row.id!==decision.transactionId||match.line.accountId!==decision.expectedAccountId||match.line.accountId===account.id)throw new Error('旧编号、目标账目或原账户不唯一/已变化');
   if((state.accounts.find(a=>a.id===source.accountId)?.type==='credit')!==(account.accountType==='credit'))throw new Error('账户类型不一致');
   if(candidate.fingerprints.size>1||(candidate.fingerprints.size===1&&!candidate.fingerprints.has(match.line.fingerprint))||match.line.amountCents!==source.cents||match.row.type!==(source.direction==='inflow'?'income':'expense')||![source.date,source.postedDate].includes(match.line.date)||!source.cents)throw new Error('旧来源金额、方向、日期或指纹不一致');
   // Do not reinterpret an aggregated or partly allocated row's fallback account.
   if(match.row.statementLines?.length!==1||Math.round(match.row.amount*100)!==source.cents||(match.row.assetAccountId&&match.row.assetAccountId!==match.line.accountId))throw new Error('合并/部分分配账目须单独核对账户');
   if(state.records.some(r=>r.key!==source.key&&r.legacyKey===candidate.key))throw new Error('旧来源已被其他记录引用');
   fromAccountId=match.line.accountId;toAccountId=account.id;
   rows=rows.map(t=>t.userId===user.id&&t.id===match.row.id?{...t,...(t.assetAccountId?{assetAccountId:account.id}:{}),statementLines:t.statementLines!.map(l=>({...l,accountId:account.id}))}:t);
  }else if((decision.action==='ignore'||decision.action==='apply')&&(matches.length||record.legacyKey))throw new Error('旧来源必须修正或关联，不能绕过旧账新增或隐藏冲突');
  if(decision.action==='apply'&&(!profile.financeCategoryDefinitions?.some(c=>c.id===decision.category&&c.active)||!profile.financeProjects?.some(p=>p.id===decision.projectId&&p.active)))throw new Error('分类或项目无效');
  if(decision.incomeType&&(decision.action!=='apply'||source.direction!=='inflow'||!['cashback','interest','other_extra'].includes(decision.incomeType)))throw new Error('收入细分类仅适用于新增普通收入');
  if(decision.confirmedKind){
   if(decision.action!=='apply'||!['income','expense'].includes(decision.confirmedKind)||decision.confirmedKind!==(source.direction==='inflow'?'income':'expense'))throw new Error('用户确认的性质须与资金方向一致，仅用于明确新增');
   record.classificationOverride={kind:decision.confirmedKind,fingerprint:bankSourceFingerprint(source)};
  }
  const beforeRows=rows;
  const explicit:BankDecision={key:decision.key,action:decision.action==='correct-account'?'link':decision.action,category:decision.category,projectId:decision.projectId,transactionId:decision.transactionId};
  const prepared=reconcileBankBatch(profile,rows,{batchId:'explicit-review',source:'finances',fetchedAt:record.observedAt,coverage:{from:source.date,to:source.date,complete:true,freshness:state.freshness||'unknown'},accounts:state.accounts,transactions:[source]},explicit);
  const resolved=prepared.state.records.find(r=>r.key===decision.key)!;
  if(!['applied','ignored'].includes(resolved.state))throw new Error(resolved.reason||'核对未完成');
  if(decision.action==='apply'&&prepared.result.added!==1)throw new Error('新增计划未产生唯一新账，须重新检查');
  if(decision.incomeType){
   const row=prepared.rows.find(t=>t.id===resolved.transactionId&&t.userId===user.id)!;
   row.incomeClass='extra';row.incomeType=decision.incomeType;resolved.applied=structuredClone(row);
  }
  // Appending another reviewed bank line is an intentional change, not a manual edit.
  for(const r of prepared.state.records){
   if(r.key===resolved.key||!r.transactionId||r.transactionId!==resolved.transactionId||!r.applied)continue;
   const before=beforeRows.find(t=>t.id===r.transactionId&&t.userId===user.id),after=prepared.rows.find(t=>t.id===r.transactionId&&t.userId===user.id);
   if(before&&after&&!equal(before,after)&&equal(r.applied,before))r.applied=structuredClone(after);
  }
  resolved.resolution={action:decision.action,reason:decision.reason};
  if(resolved.state==='ignored')resolved.reason=decision.reason;
  counts[decision.action==='apply'?'added':decision.action==='link'?'linked':decision.action==='correct-account'?'corrected':'ignored']++;
  changes.push({key:decision.key,action:decision.action,reason:decision.reason,transactionId:resolved.transactionId,...(fromAccountId?{fromAccountId,toAccountId}:{})});
  rows=prepared.rows;profile={...profile,bankImport:prepared.state};
 }
 return {rows,state:profile.bankImport!,transactionDisplay:profile.transactionDisplay,transfers:profile.financeAccountTransfers,weeklyCardIncomePatch,result:{counts,changes,before:bankReviewCounts(user),after:bankReviewCounts(profile),ledgerRowsBefore:existing.length,ledgerRowsAfter:rows.length}};
}
