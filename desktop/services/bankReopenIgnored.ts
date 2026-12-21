import type { Transaction, User } from '../types';
import type { BankReviewDecision } from './bankReview';
import { assertBankTransactionIdentities, bankSourceFingerprint, reconcileBankBatch, type BankRecord, type BankImportState } from './bankImportState';
import { classificationAnchor } from './bankClassificationRules';
import { legacyIdentityIndex, legacySourceKeys } from './bankLegacyIdentity';
import { sourceKey, parseFinancesExport } from './bankSourceAdapter';
import { validDate } from './ub-ledger/state';

/** A read-only, bounded lookup. Amount and merchant are never identity selectors. */
export function listIgnoredForReview(state: BankImportState, account: string, from: string, to: string) {
  if (!state.bindings.some(b => b.sourceAccountId === account) || !validDate(from) || !validDate(to) || from > to) {
    throw new Error('查已忽略来源须指定已绑定来源账户及有效起止日期');
  }
  return state.records.filter(r => r.state === 'ignored' && r.source.accountId === account && r.source.date >= from && r.source.date <= to)
    .map(r => ({key:r.key, date:r.source.date, postedDate:r.source.postedDate, pending:r.source.pending,
      description:r.source.description, direction:r.source.direction, cents:r.source.cents,
      previousReason:r.reason, expectedFingerprint:classificationAnchor(r.source).fingerprint}));
}

export async function reopenPlanDigest(decisions:BankReviewDecision[], revision:string) {
  const bytes=new TextEncoder().encode(JSON.stringify([revision,decisions.map(d=>[
    d.action,d.key,d.expectedFingerprint,d.expectedAccountId,d.expectedAmountCents,d.category,d.projectId,d.reason,
  ])]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}

export function reopenIgnoredExpense(user:User, rows:Transaction[], record:BankRecord|undefined, decision:BankReviewDecision) {
  const state=user.bankImport;
  if (!state || !record || state.records.filter(r=>r.key===decision.key).length!==1 || record.state !== 'ignored' || record.weeklyCardIncomeLink ||
    record.transactionId || record.applied || record.legacyKey || record.legacyFingerprint ||
    record.transferId || record.transferFingerprint || record.appliedTransfer || record.payoutGroup || record.internalPair ||
    record.classificationOverride || record.reopenedFrom || record.ignoredEvidenceConflict || record.resolution && record.resolution.action!=='ignore' ||
    record.classificationPreservation?.relatedSourceKey) {
    throw new Error('只允许重开尚未记账、没有其他核对关系的已忽略来源');
  }
  const source=record.source, raw=source.raw, key=decision.key;
  assertBankTransactionIdentities(state,[key]);
  if (source.key !== key || key !== sourceKey(source.accountId,source.id) || raw.account_id !== source.accountId ||
    raw.transaction_id !== source.id || source.pending || raw.pending !== false || !validDate(source.postedDate ?? '') ||
    String(raw.posted_datetime ?? '').slice(0,10) !== source.postedDate || raw.iso_currency_code !== 'USD' ||
    typeof raw.amount !== 'number' || raw.amount <= 0 ||
    source.direction !== 'outflow' || !['unknown','expense'].includes(source.kind) ||
    ['transfer_transaction_id','transfer_to_account_id','transfer_counterparty_entity_id','reversal_of_transaction_id','refund_of_transaction_id','original_transaction_id'].some(k=>raw[k]) ||
    classificationAnchor(source).fingerprint !== decision.expectedFingerprint || source.cents !== decision.expectedAmountCents) {
    throw new Error('原始交易编号、入账状态、方向、金额或证据指纹不符');
  }
  const binding=state.bindings.filter(b=>b.sourceAccountId===source.accountId);
  const account=user.financeAccounts?.find(a=>a.id===decision.expectedAccountId && a.active!==false && !a.deleted);
  const bankAccounts=state.accounts.filter(a=>a.id===source.accountId);
  if (!account || binding.length!==1 || binding[0].accountId!==account.id || bankAccounts.length!==1 ||
    !user.financeCategoryDefinitions?.some(c=>c.id===decision.category && c.active) || !user.financeProjects?.some(p=>p.id===decision.projectId && p.active)) {
    throw new Error('需要确认原来源绑定的付款账户、有效分类与项目');
  }
  const reparsed=parseFinancesExport({export_schema_version:'1.0',fetched_at:record.observedAt,source:{name:'Finances',dataset:'transactions'},
    accounts:[bankAccounts[0].raw],transactions:[raw],scope:{start_date:source.date,end_date:source.date,filter_field:'date',
      inclusive:true,returned_rows:1,has_more:false}}).transactions[0];
  if(bankSourceFingerprint(reparsed)!==bankSourceFingerprint(source))throw new Error('原银行资料与保存的来源内容不一致');
  const keys=new Set(legacySourceKeys(source));
  const related = state.records.some(r=>r.key!==key && (keys.has(r.legacyKey || '') || r.internalPair?.counterpartKey===key ||
    r.classificationPreservation?.relatedSourceKey===key || r.source.accountId===source.accountId && r.source.pendingId===source.id));
  const own=rows.filter(t=>t.userId===user.id);
  const possibleDuplicate=own.some(t=>{
    if(t.id==='bank-feed:'+user.id+':'+key || keys.has(t.sourceId || '') || t.statementLines?.some(l=>keys.has(l.key))) return true;
    if(t.type!=='expense')return false;
    const near=(date:string|undefined)=>!!date && [source.date,source.postedDate].some(d=>d&&Math.abs(Date.parse(date)-Date.parse(d))<=3*86400000);
    return ((!t.assetAccountId||t.assetAccountId===account.id)&&Math.round(t.amount*100)===source.cents&&(near(t.date)||near(t.assetDate))) ||
      t.statementLines?.some(l=>l.accountId===account.id&&l.amountCents===source.cents&&near(l.date));
  });
  const undo=record.expenseAudit?.at(-1);
  const previouslyUndone=undo?.action==='undo-expense-correction'&&undo.undoes!==undefined&&
    record.expenseAudit?.[undo.undoes]?.action==='reopen-expense'&&undo.fingerprint===decision.expectedFingerprint;
  const recordedWrite=state.jobs.some(job=>job.result.details?.some(d=>d.key===key&&
    (!previouslyUndone&&d.transactionId||d.result==='added'||d.result==='updated'))) || state.controlJobs?.some(job=>{
    const data=job.result as {changes?:{key?:string;transactionId?:string;action?:string}[]}|null;
    return Array.isArray(data?.changes)&&data.changes.some(d=>d.key===key&&
      !(previouslyUndone&&['reopen-expense','undo-expense-correction','correct-expense-category'].includes(d.action||''))&&
      (d.transactionId||['apply','link','reopen-expense','payout-group','transfer-pair','internal-pair','restore-links'].includes(d.action||'')));
  });
  if(related || possibleDuplicate || recordedWrite || legacyIdentityIndex(user,rows)(source).length ||
    user.financeAccountTransfers?.some(t=>t.sourceKeys?.some(k=>keys.has(k)))) {
    throw new Error('发现既有记账、删除历史、资金关系或疑似重复，保留原记录供核对');
  }
  const previous={state:'ignored' as const,reason:record.reason,resolution:record.resolution,
    preservation:record.classificationPreservation, observedAt:record.observedAt};
  const staged={...record,state:'review' as const,classificationPreservation:undefined,
    classificationOverride:{kind:'expense' as const,fingerprint:bankSourceFingerprint(source)}};
  const stagedUser={...user,bankImport:{...state,records:state.records.map(r=>r.key===key?staged:r)}};
  const prepared=reconcileBankBatch(stagedUser,rows,{source:'finances',batchId:'reopen-reviewed-expense',fetchedAt:record.observedAt,
    coverage:{from:source.date,to:source.date,complete:true,freshness:'unknown'},accounts:state.accounts,transactions:[source]},
  {key,action:'apply',category:decision.category,projectId:decision.projectId});
  const applied=prepared.state.records.find(r=>r.key===key);
  if(!applied?.applied || applied.state!=='applied' || prepared.result.added!==1 ||
    applied.applied.statementLines?.length!==1 || applied.applied.statementLines[0].key!==key) {
    throw new Error(applied?.reason || '重开未产生唯一关联账目，整批不保存');
  }
  const updated={...applied,source:record.source,observedAt:record.observedAt,reopenedFrom:previous,
    resolution:{action:'reopen-expense',reason:decision.reason},expenseAudit:[...(record.expenseAudit||[]),
      {action:'reopen-expense' as const,reason:decision.reason,fingerprint:decision.expectedFingerprint!,rowSnapshot:JSON.stringify(applied.applied)}]};
  return {rows:prepared.rows,state:{...state,records:state.records.map(r=>r.key===key?updated:r)},record:updated};
}

/** Correct only the classification of a wholly owned bank expense, or undo one exact previous correction. */
export function changeBankExpense(user:User,rows:Transaction[],record:BankRecord|undefined,d:BankReviewDecision) {
  const s=record?.source,state=user.bankImport;
  if (!state||!record||!s||record.state!=='applied'||s.pending||!s.postedDate||s.direction!=='outflow'||
    s.key!==d.key||s.key!==sourceKey(s.accountId,s.id)||state.records.filter(r=>r.key===s.key).length!==1||
    record.legacyKey||record.weeklyCardIncomeLink||record.payoutGroup||record.transferId||record.internalPair||
    !record.applied||classificationAnchor(s).fingerprint!==d.expectedFingerprint||s.cents!==d.expectedAmountCents)throw new Error('需要精确、已正式记账且未受其他核对关系影响的支出');
  assertBankTransactionIdentities(state,[s.key]);
  const linked=rows.filter(t=>t.userId===user.id&&(t.id===record.transactionId||t.sourceId===s.key||t.statementLines?.some(l=>l.key===s.key)));
  const row=linked[0];
  if(linked.length!==1||row.id!==record.transactionId||row.sourceType!=='statement_import'||row.sourceId!==s.key||row.type!=='expense'||
    row.statementLines?.length!==1||row.statementLines[0].key!==s.key||row.assetAccountId!==d.expectedAccountId||
    Math.round(row.amount*100)!==s.cents||JSON.stringify(row)!==JSON.stringify(record.applied)||
    state.bindings.filter(b=>b.sourceAccountId===s.accountId&&b.accountId===d.expectedAccountId).length!==1||
    state.records.some(r=>r.key!==s.key&&(r.transactionId===row.id||r.classificationPreservation?.relatedSourceKey===s.key))) {
    throw new Error('来源、付款账户、关联或账目有变化，请重新核对');
  }
  const audit=record.expenseAudit||[],fp=d.expectedFingerprint!,next={...record};
  let nextRow:Transaction|undefined;
  if(d.action==='correct-expense-category'){
    if(!user.financeCategoryDefinitions?.some(c=>c.active&&c.id===d.category)||!user.financeProjects?.some(p=>p.active&&p.id===d.projectId)||
      row.category===d.category&&row.projectId===d.projectId)throw new Error('请指定变更后的有效分类和项目');
    nextRow={...row,category:d.category!,projectId:d.projectId};
    next.expenseAudit=[...audit,{action:'correct-expense-category',reason:d.reason,fingerprint:fp,rowSnapshot:JSON.stringify(nextRow),
      previousCategory:row.category,previousProjectId:row.projectId,previousResolution:record.resolution,previousReason:record.reason}];
    next.applied=structuredClone(nextRow);next.resolution={action:d.action,reason:d.reason};
  }else{
    const undone=new Set(audit.filter(e=>e.action==='undo-expense-correction').map(e=>e.undoes));
    const index=audit.map((e,i)=>e.action!=='undo-expense-correction'&&!undone.has(i)?i:-1).reduce((a,b)=>Math.max(a,b),-1);
    const last=audit[index];
    if(!last||last.fingerprint!==fp||last.rowSnapshot!==JSON.stringify(row))throw new Error('找不到可完整撤销的原操作，或账目已经改变');
    if(last.action==='reopen-expense'){
      if(!record.reopenedFrom)throw new Error('缺少重开前的原始忽略证据');
      next.state='ignored';next.reason=record.reopenedFrom.reason;next.resolution=record.reopenedFrom.resolution;
      next.classificationPreservation=record.reopenedFrom.preservation;
      delete next.reopenedFrom;delete next.applied;delete next.transactionId;delete next.classificationOverride;
    }else{
      nextRow={...row,category:last.previousCategory!,projectId:last.previousProjectId};
      next.applied=structuredClone(nextRow);next.reason=last.previousReason;next.resolution=last.previousResolution;
    }
    next.expenseAudit=[...audit,{action:'undo-expense-correction',reason:d.reason,fingerprint:fp,rowSnapshot:JSON.stringify(row),undoes:index}];
  }
  return {state:{...state,records:state.records.map(r=>r.key===s.key?next:r)},rows:nextRow?
    rows.map(t=>t===row?nextRow!:t):rows.filter(t=>t!==row),id:row.id,record:next};
}
