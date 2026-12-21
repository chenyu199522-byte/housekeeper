import type {Transaction, User} from '../types';
import type {BankReviewDecision} from './bankReview';
import type {RewardEvidence} from './bankRewardReceipts';
import {bankRecordIdentityHold, reconcileBankBatch, type BankWeeklyCardLedger, type BankRecord} from './bankImportState';
import {classificationAnchor} from './bankClassificationRules';
import {matchesOriginalTransaction,validSourceDate} from './bankSourceAdapter';

function receiptFor(user:User, r:BankRecord) {
  const s=r.source;
  const jobs=user.bankImport!.jobs;
  for (let i=jobs.length-1;i>=0;i--) {
    const {key,result}=jobs[i];
    const matches=result.details?.filter(d=>d.key===r.key);
    if(!matches?.length) continue;
    const d=matches[0], coverage=result.coverage;
    // An older observation that was explicitly skipped never supersedes the saved source.
    if(matches.length===1 && d.result==='skipped' && d.accountingOutcome==='skipped') continue;
    if(!/^[a-f0-9]{64}$/.test(key) || matches.length!==1 || coverage?.complete!==true ||
        !validSourceDate(coverage.from) || !validSourceDate(coverage.to) ||
        coverage.from>s.date || coverage.to<s.date || d.result!=='review' ||
        d.sourceAccountId!==s.accountId || d.sourceId!==s.id || d.date!==s.date ||
        d.postedDate!==s.postedDate || d.direction!==s.direction ||
        d.description!==s.description || d.amountCents!==s.cents) return;
    return {key,coverage};
  }
}

type TrialContext={user:User;rows:Transaction[];weekly?:BankWeeklyCardLedger;rewards?:RewardEvidence};
export function trialSource({user,rows,weekly,rewards}:TrialContext,key:string) {
  const state=user.bankImport, matches=state?.records.filter(r=>r.key===key);
  if (!state||matches?.length!==1) throw new Error('找不到唯一的本资料来源编号');
  const record=matches[0], source=record.source;
  const blocked=(reason:string)=>({status:'conflict' as const,key,reason});
  if (source.key!==key || bankRecordIdentityHold(state,record)) return blocked('来源身份未确认');
  if(!matchesOriginalTransaction(source)) return blocked('原始凭证与记录不一致');
  if(record.ignoredEvidenceConflict || record.manualReviewFingerprint || record.recheckTicket)
    return blocked('来源证据冲突或已要求人工核对');
  if (record.transactionId) {
    const owners=rows.filter(t=>t.id===record.transactionId);
    if (owners.length!==1 || owners[0].userId!==user.id || record.state!=='applied' ||
        JSON.stringify(owners[0])!==JSON.stringify(record.applied)) return blocked('已关联账目被修改、删除或需要人工核对');
    return {status:'existing' as const,key,transactionId:record.transactionId,reason:'已有关联交易，保留原账'};
  }
  if (record.state!=='review'||source.pending||!source.postedDate||record.resolution||record.legacyKey||
      record.receiptChanges?.length||record.weeklyCardIncomeLink||record.payoutGroup||record.rewardReceipt||
      record.classificationPreservation||record.transferId||record.internalPair||record.applied||
      record.ownTransferReceipt||record.ownTransferDebit||record.classificationOverride||record.expenseAudit?.length)
    return blocked(record.reason||'仅处理未关联、未人工处置且已正式入账的待核对来源');
  const binding=state.bindings.filter(b=>b.sourceAccountId===source.accountId);
  if(binding.length!==1 || state.accountSync?.issues.some(i=>i.sourceAccountId===source.accountId&&i.blocksTransactions))
    return blocked('绑定不唯一或同步状态不允许处理');
  const receipt=receiptFor(user,record);
  if(!receipt) return blocked('缺少内容一致的完整原始导入回执');
  if (rows.some(t=>t.userId===user.id && (t.sourceId===key||t.statementLines?.some(line=>line.key===key))))
    return blocked('已有凭证引用但缺少可靠关联，须核对原交易');
  // Replay the original observation in memory. Never use an explicit apply
  // decision here: it would bypass automatic duplicate and evidence checks.
  if(!state.classification?.rules.some(r=>r.enabled))return blocked('没有已启用的精确规则');
  const plan=reconcileBankBatch(user,rows,{batchId:receipt.key,source:'finances',accounts:state.accounts,
    fetchedAt:record.observedAt,coverage:receipt.coverage,transactions:[source]},undefined,weekly,rewards,
    {key,fingerprint:classificationAnchor(source).fingerprint,revision:state.classification?.revision??0});
  const detail=plan.details[0], resolved=plan.state.records.find(r=>r.key===key);
  if (!resolved || !detail?.classificationRuleId || detail.ledgerEffect!=='added' ||
      plan.rows.length!==rows.length+1 || resolved.state!=='applied' || !resolved.transactionId ||
      plan.rows.at(-1)?.id!==resolved.transactionId || !resolved.applied)
    return blocked(detail?.reason||'当前规则和来源证据不足以安全新增');
  const decision:BankReviewDecision={action:'apply-saved-rule',key,ruleId:detail.classificationRuleId,
    expectedAccountId:binding[0].accountId,expectedAmountCents:source.cents,
    expectedFingerprint:classificationAnchor(source).fingerprint,expectedRuleRevision:state.classification!.revision,
    reason:'根据已确认的精确规则逐笔处理原来源'};
  return {status:'ready' as const,key,reason:detail.classificationReason,decision,
    category:resolved.applied.category,projectId:resolved.applied.projectId,type:resolved.applied.type,
    transactionId:resolved.transactionId,record:resolved,rows:plan.rows};
}

export function trialSelectedSources(context:TrialContext,sourceKeys:unknown) {
  if(!Array.isArray(sourceKeys)||!sourceKeys.length||sourceKeys.length>20||
      sourceKeys.some(k=>typeof k!=='string'||!k.trim())||new Set(sourceKeys).size!==sourceKeys.length)
    throw new Error('请提供 1 至 20 个不重复的来源编号');
  const counts={ready:0,existing:0,conflict:0};
  const records=sourceKeys.map(key=>{
    const result=trialSource(context,key);
    counts[result.status]++;
    if(result.status!=='ready') return result;
    const {record,rows,...summary}=result;
    return summary;
  });
  return {counts,records,ledgerChanged:false};
}

export function validateTrial(context:TrialContext,decision:BankReviewDecision) {
  const result=trialSource(context,decision.key);
  if(result.status!=='ready') throw new Error(result.reason);
  const expected=result.decision;
  if(Object.keys(decision).length!==Object.keys(expected).length ||
      Object.entries(expected).some(([k,v])=>decision[k as keyof BankReviewDecision]!==v))
    throw new Error('原始凭证、规则或预览内容变化，请重新按来源试跑');
  return result;
}
