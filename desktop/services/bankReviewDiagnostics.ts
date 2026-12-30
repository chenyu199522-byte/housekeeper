import type {Transaction, User} from '../types';
import {prepareBankClassification} from './bankClassificationRules';
import {bankRecordIdentityHold,emptyBankState,type BankImportDetail,type BankImportState,type BankRecord} from './bankImportState';
import {bankLedgerId} from './bankLedgerIndex';
import {verifiedReconnectBinding} from './bankReconnectPosting';
import {legacySourceKeys} from './bankLegacyIdentity';
import {matchesOriginalTransaction,sourceKey,validSourceDate} from './bankSourceAdapter';

export const bankReviewGroupLabels = {
  identityHold:'重连身份待核实',conflict:'证据冲突',protected:'已有处置或账目关联',
  awaitingBank:'等待银行提供正式凭证',binding:'账户绑定待核实',preImport:'早于接入起点',
  sourceEvidence:'原始凭证待核实',insufficientEvidence:'证据不足',historicalRule:'已有规则，历史保留',
  transfer:'转账关系待核实',settlement:'平台结算待核实',unknownNature:'收支性质待确认',
  classification:'类别与项目待确认',unspecified:'未留明确信息',
} as const;
export type BankReviewGroup = keyof typeof bankReviewGroupLabels;
type ReceiptStatus = 'matched'|'incomplete'|'mismatch'|'missing';
export interface BankReviewDiagnostic {
  key:string;
  group:BankReviewGroup;
  label:string;
  reason:string;
  evidence:string[];
  nextStep:string;
  needsOwner:boolean;
  /** Display hint only. Never a substitute for the live, scoped review checks. */
  canReview:boolean;
  explanationSource:'record'|'receipt'|'derived'|'unavailable';
  receiptStatus:ReceiptStatus;
}

const receiptNote:Record<ReceiptStatus,string>={
  matched:'完整导入回执与原键、账户、编号及流水字段相符',
  missing:'未找到该原键的导入明细',
  incomplete:'导入回执缺少完整的来源字段、覆盖范围或摘要',
  mismatch:'最近回执与原凭证不一致或同键明细不唯一',
};
const originalCategoryReason='尚未确认该账户的分类与项目规则';
const originalNatureReason='转账、UB结算或性质不明，不能自动计入收支';

interface Receipt {
  status: ReceiptStatus;
  detail?: BankImportDetail;
}

/** Latest effective observation per original key, never a fuzzy search by merchant or amount.
 * Read-only evidence, not a grant to replay. bankRuleTrial rechecks its own live preconditions. */
function receiptIndex(state:BankImportState, keys:Set<string>) {
  type Job=BankImportState['jobs'][number];
  const seen=new Map<string,{job:Job;detail:BankImportDetail;ambiguous:boolean}>();
  for(let i=state.jobs.length-1;i>=0&&seen.size<keys.size;i--){
    const job=state.jobs[i];
    for(const d of job.result.details||[]){
      if(!keys.has(d.key))continue;
      const latest=seen.get(d.key);
      if(latest){
        if(latest.job===job)latest.ambiguous=true;
        continue;
      }
      seen.set(d.key,{job,detail:d,ambiguous:false});
    }
    // A superseded observation was explicitly skipped and cannot invalidate the retained record.
    for(const d of job.result.details||[]){
      if(d.result!=='skipped'||d.accountingOutcome!=='skipped')continue;
      const latest=seen.get(d.key);
      if(latest?.job===job&&!latest.ambiguous)seen.delete(d.key);
    }
  }
  return (r:BankRecord):Receipt=>{
    const entry=seen.get(r.key);
    if(!entry)return {status:'missing'};
    const {job,detail:d,ambiguous}=entry,s=r.source,coverage=job.result.coverage;
    const checks=[[d.sourceAccountId,s.accountId],[d.sourceId,s.id],[d.date,s.date],[d.postedDate,s.postedDate],
      [d.amountCents,s.cents],[d.direction,s.direction],[d.description,s.description]];
    if(ambiguous||d.result!=='review'||checks.some(([saved,current])=>saved!=null&&saved!==current)||
      d.sourceStatus&&d.sourceStatus!==(s.pending?'pending':s.postedDate?'posted':'unknown'))
      return {status:'mismatch'};
    if(checks.some(([saved,current])=>saved!==current)||!/^[a-f0-9]{64}$/.test(job.key)||coverage?.complete!==true||
      !validSourceDate(coverage.from)||!validSourceDate(coverage.to)||coverage.from>s.date||coverage.to<s.date)
      return {status:'incomplete'};
    return {status:'matched',detail:d};
  };
}

function protections(user:User,state:BankImportState,ledger:readonly Transaction[]){
  const refs=new Set<string>(),ids=new Set<string>(),byKey=new Map<string,BankRecord>(),duplicates=new Set<string>();
  const successors=new Map<string,number>();
  const linked=(key?:string)=>{if(key)refs.add(key);};
  for(const transaction of ledger){
    ids.add(transaction.id);
    if(transaction.userId!==user.id)continue;
    linked(transaction.sourceId);
    for(const line of transaction.statementLines||[])linked(line.key);
  }
  for(const batch of user.financeStatementImports||[])for(const original of batch.sources)linked(original.key);
  for(const transfer of user.financeAccountTransfers||[])for(const key of transfer.sourceKeys||[])linked(key);
  for(const record of state.records){
    if(byKey.has(record.key))duplicates.add(record.key);
    byKey.set(record.key,record);
    const s=record.source;
    if(!s.pending&&s.pendingId&&s.postedDate){
      const key=sourceKey(s.accountId,s.pendingId);
      successors.set(key,(successors.get(key)||0)+1);
    }
    linked(record.internalPair?.counterpartKey);
    linked(record.classificationPreservation?.relatedSourceKey);
    linked(record.ownTransferDebit?.receiptKey);
    linked(record.ownTransferReceipt?.counterpartKey);
  }
  const prior=(r:BankRecord)=>Boolean(r.resolution||r.manualReviewFingerprint||r.recheckTicket||r.transactionId||
    r.applied||r.legacyKey||r.receiptChanges?.length||r.weeklyCardIncomeLink||r.payoutGroup||r.rewardReceipt||
    r.classificationPreservation||r.transferId||r.internalPair||r.ownTransferReceipt||r.ownTransferDebit||
    r.classificationOverride||r.expenseAudit?.length||r.appliedRuleId||r.reopenedFrom||
    r.appliedTransfer||r.transferFingerprint||r.legacyFingerprint||
    ids.has(bankLedgerId(user.id,r.key))||legacySourceKeys(r.source).some(k=>refs.has(k)));
  const contestedHold=({source:s}:BankRecord)=>{
    if(!s.pendingId||s.pending||!s.postedDate)return false;
    const key=sourceKey(s.accountId,s.pendingId),hold=byKey.get(key);
    return successors.get(key)!==1||duplicates.has(key)||Boolean(hold&&(!hold.source.pending||
      !['pending','replaced'].includes(hold.state)||hold.source.direction!==s.direction||
      !hold.source.raw||bankRecordIdentityHold(state,hold)));
  };
  return {duplicates,prior,contestedHold};
}

/** Explain the existing stock without mutating the stored reason codes, inventory or ledger.
 * Optional scope is the pre-filtered subset in records-query, before pagination. */
export function bankReviewDiagnostics(user:User,ledger:readonly Transaction[],scope?:readonly BankRecord[]){
  const state=user.bankImport||emptyBankState();
  const members=scope&&new Set(state.records);
  const list=scope&&members?scope.filter(record=>members.has(record)):state.records;
  const groups=Object.fromEntries(Object.keys(bankReviewGroupLabels).map(key=>[key,0])) as Record<BankReviewGroup,number>;
  const summary={formalReview:0,pending:0,broadReview:0,extraConflicts:0,needsOwner:0,groups,
    missingStructuredCause:0,missingReason:0,receipts:{matched:0,missing:0,mismatch:0,incomplete:0},
    explanations:{record:0,receipt:0,derived:0,unavailable:0}};
  const rows:BankReviewDiagnostic[]=[];
  const reviews=list.filter(r=>{
    if(r.state==='pending')summary.pending++;
    if(r.state==='review'){
      summary.formalReview++;
      if(!r.reviewCause)summary.missingStructuredCause++;
      if(!r.reason?.trim())summary.missingReason++;
    }else if(r.ignoredEvidenceConflict)summary.extraConflicts++;
    else return false;
    summary.broadReview++;
    return true;
  });
  if(!reviews.length)return {summary,rows};

  const receiptFor=receiptIndex(state,new Set(reviews.map(r=>r.key)));
  const {duplicates,prior,contestedHold}=protections(user,state,ledger);
  const classify=prepareBankClassification(state.classification);
  const explain=(r:BankRecord):BankReviewDiagnostic=>{
    const s=r.source,receipt=receiptFor(r),d=receipt.detail;
    const evidence=[receiptNote[receipt.status]];
    const original=r.reason?.trim(),reason=original||d?.reason?.trim();
    const cause=r.reviewCause||d?.reviewCause;
    const row=(group:BankReviewGroup,message:string,nextStep:string,access:'readOnly'|'restricted'|'owner'='readOnly'):BankReviewDiagnostic=>{
      const recorded=message===reason;
      const source=recorded?(original?'record':'receipt'):group==='unspecified'?'unavailable':'derived';
      if(reason&&!recorded)evidence.push((original?'原记录说明：':'回执说明：')+reason);
      return {key:r.key,group,label:bankReviewGroupLabels[group],reason:message,nextStep,evidence,needsOwner:access==='owner',
        canReview:access!=='readOnly',explanationSource:source,receiptStatus:receipt.status};
    };
    if(r.identityHold||s.raw&&bankRecordIdentityHold(state,r)||cause==='identity_hold'){
      evidence.push('重连来源与原账户的交易身份尚未核实');
      return row('identityHold','银行重连后，旧交易身份尚未确认','向来源方核对原交易编号，不能仅凭金额或日期关联。');
    }
    if(r.ignoredEvidenceConflict)
      return row('conflict','原本已忽略，后续银行证据发生变化','保留原处置。先按原键比对变化的银行证据。');
    if(duplicates.has(r.key)||r.key!==s.key||s.key!==sourceKey(s.accountId,s.id)||!matchesOriginalTransaction(s))
      return row('sourceEvidence','原始凭证缺失、内容不符或原键不唯一','核对同账户的原始导出与来源编号。');
    evidence.push('原始流水与已保存的来源字段相符');
    if(prior(r))
      return row('protected','有既往处置、账目引用或人工保护标记','核对既往处置及关联原账。保留手改与删除，不重新新增。');
    if(s.pending||!s.postedDate||r.awaitingPostingKey)
      return row('awaitingBank','银行尚未给出可核实的正式入账凭证','等待原银行更新正式状态和入账日。');
    if(contestedHold(r))
      return row('conflict','同一账户的待入账前身和正式流水关系不唯一或不一致','核对银行提供的前身编号和正式流水编号，不按金额或日期合并。');
    if((user.currency||'USD')!=='USD')
      return row('binding','当前资料币种与银行导入要求不符','请回到对应的美元资料核对。');
    const links=state.bindings.filter(b=>b.sourceAccountId===s.accountId),binding=links[0];
    const targets=user.financeAccounts?.filter(a=>a.id===binding?.accountId)||[],account=targets[0];
    const feeds=state.accounts.filter(a=>a.id===s.accountId);
    if(links.length!==1||targets.length!==1||feeds.length!==1||account.deleted||account.active===false||
      (account.accountType==='credit')!==(feeds[0].type==='credit')||!validSourceDate(binding.startDate)||
      state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions))
      return row('binding','账户绑定缺失、不唯一或暂不可用','先核对账户与银行来源绑定、账户状态和同步问题。');
    if(s.date<binding.startDate)
      return row('preImport','交易日期早于该账户的接入起点','按来源编号对照既往导入历史，先排除重复。');
    if(cause==='conflict'||(r.reviewCause&&d?.reviewCause&&r.reviewCause!==d.reviewCause))
      return row('conflict',reason||'导入回执显示存在冲突','逐项核对原始凭证、既有交易及规则冲突。');
    if(receipt.status==='mismatch')
      return row('sourceEvidence','导入回执与当前流水不能唯一对应','先按原键核实原始导入批次与变更记录。');

    // This is a local rule indication only. No replay and no counterpart search or implied link.
    const current=classify(s,{binding:verifiedReconnectBinding(state,r)||binding});
    if(current.ruleId&&['expense','income','preserve','link-wage'].includes(current.action)){
      evidence.push('当前命中精确规则，尚未验证历史回放条件');
      return row('historicalRule','已有精确规则，历史来源仍保留','按原键单独试跑，确认结果和防重复检查后再处理。');
    }
    if(current.action==='review'&&!current.unmatched&&current.reviewCause!=='evidence')
      return row('conflict',current.reason,'核对当前规则与绑定。未解决的冲突不能回落到旧规则。');
    // Verified settlements and transfers can still be inspected for manual linking or
    // retaining the source. They are never ordinary expenses or a new salary prompt.
    const nonOrdinary=['unknown','transfer','settlement'].includes(s.kind);
    const knownPrompt=nonOrdinary?originalNatureReason:originalCategoryReason;
    const category=cause==='unclassified'||(!cause&&reason===knownPrompt);
    const verified=Boolean(d&&category&&(d.reviewCause==='unclassified'||d.reason===knownPrompt)&&
      (!original||original===d.reason)&&!d.transactionId&&!d.weeklyCardIncomeId&&
      !d.historicalReview&&!d.classificationRuleId&&!d.relatedSourceKey&&(!d.ledgerEffect||d.ledgerEffect==='none')&&
      (!d.accountingOutcome||d.accountingOutcome==='review')&&current.reviewCause!=='evidence'&&
      !(s.raw.refund_of_transaction_id||s.raw.reversal_of_transaction_id||s.raw.original_transaction_id));
    const restricted=verified?'restricted':'readOnly';
    if(s.kind==='transfer')return row('transfer','原始来源含转账标志','按来源编号核对转出和转入两端，不能按方向记成收支。',restricted);
    if(s.kind==='settlement')return row('settlement','平台入款须与已有结算分开核对','查已有平台结算与入卡凭据，不能新增第二份工资。',restricted);
    if(current.reviewCause==='evidence')
      return row('insufficientEvidence','当前规则或对端关系需要更多凭据','按原始来源核查规则所需的日期、对端或退回证据。');
    if(s.kind!=='unknown'){
      const fallback=state.rules.filter(rule=>rule.sourceAccountId===s.accountId&&rule.sourceCategory===s.category&&rule.direction===s.direction);
      if(fallback.length>1)return row('conflict','同一来源条件命中多个旧规则','先核清旧规则冲突。');
      if(fallback.length)return row('historicalRule','此来源已有旧分类规则，待核实历史阻断原因','按原键核对导入回执和旧账，不重复确认类别。');
    }
    if(cause==='evidence'||d?.historicalReview)
      return row('insufficientEvidence',reason||'回执要求更多证据','按原始来源核实尚缺的证据和历史限制。');
    // Only a verified original review receipt can place a source on the optional owner list.
    // Historical program messages provide labels, never authority to modify a transaction.
    if(category||s.kind==='unknown'){
      if(!verified)evidence.push('缺少可直接交给本人确认的完整分类依据');
      const access=verified?'owner':'readOnly';
      return s.kind==='unknown'
        ? row('unknownNature',reason||'来源未明确交易性质','核实是消费、收入还是资金流转，不能仅凭方向判断。',access)
        : row('classification',reason||'待确认分类和项目','对照原键、类别和项目，先确认是否已经记过。',access);
    }
    if(reason)return row('insufficientEvidence',reason,'保留原原因，核对原始导入回执后再决定。');
    return row('unspecified','未保存明确的待核对原因','查阅同一原键的导出与完整回执。证据不足时继续保留。');
  };
  for(const record of reviews){
    const item=explain(record);
    rows.push(item);
    groups[item.group]++;
    summary.receipts[item.receiptStatus]++;
    summary.explanations[item.explanationSource]++;
    if(item.needsOwner)summary.needsOwner++;
  }
  return {summary,rows};
}
