import type {User,Transaction} from '../types';
import {db} from './db';
import {prepareProjectionRepair} from './bankProjectionRepair';
import {replayedBankResult} from '../electron/bank-replay.mjs';
import {trialSelectedSources,validateTrial} from './bankRuleTrial';
import {bankReviewDiagnostics} from './bankReviewDiagnostics';
import {BANK_RUN_EVENT,bankRunStatus} from './bankRunStatus';
import {bankFetchCheckpoint,bankFetchPlan,bankFetchSettings,validBankFetchSettings,type BankFetchSettings} from './bankFetchPlan';
import {bankInventory,bankSettlement} from './bankSettlement';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';
import {storageSetBatch,flushStorage} from './storage';
import {currentFinanceUser,profileEntries,readCollection,financeChanged} from './financeCatalog';
import {parseFinancesExport,type SourceBatch} from './bankSourceAdapter';
import {legacyIdentityIndex} from './bankLegacyIdentity';
import {isDuplicateAction} from './bankDuplicate';
import {isRecheckAction} from './bankRecheck';
import {isRewardAction,rewardEvidence} from './bankRewardReceipts';
import {stageImportedRewards,rewardBatchEntries,releaseRewardAllocation} from './bank-rewards/payouts';
import type {FinanceRecurring} from '../types';
import {isReceiptAction} from './bankReceiptMaintenance';
import {isOwnTransferAction} from './bankOwnTransfer';
import {listIgnoredForReview, reopenPlanDigest} from './bankReopenIgnored';
import {emptyBankState,reconcileBankBatch,readBankWeeklyCardLedger,assertBankTransactionIdentities,type BankDecision,type BankBinding,type BankImportState,type BankRule} from './bankImportState';
import {bankReviewRevision,bankReviewTouchedKeys,prepareBankReview,type BankReviewDecision} from './bankReview';
import {bankSourceCoverage,syncBankAccounts} from './financeBankSync';
import {localToday, validDate, UB_EVENT, UB_KEY, type UBState} from './ub-ledger/state';
import type {WeeklyCardIncomeEntry} from './ub-ledger/types';
import {validateUBState} from './ub-ledger/migration';
import {readCardFlowActivity, readCardFlowPending, readCardFlowInTransit} from './cardFlowActivity';
import {handleBankClassificationControl} from './bankClassificationControl';
import {includesWeeklyDepositLink,weeklyDepositPlanDigest} from './bankWeeklyDepositReview';
import {bankAssistantCapabilities,queryBankRecords} from './bankRecordsQuery';
import {queryUberCardDeposits} from './bankUberCardDeposit';

const needsMaintenanceDigest=(action:string)=>isDuplicateAction(action)||action==='settle-pending'||action==='apply-saved-rule'||isReceiptAction(action)||isRewardAction(action)||isRecheckAction(action);
function receiptPlans(user:User, decisions:BankReviewDecision[]) {
  return decisions.some(d=>d?.action==='settle-pending'||isDuplicateAction(d?.action)||isReceiptAction(d?.action)||isRecheckAction(d?.action))?readCollection<FinanceRecurring>('chronos_finance_recurring').filter(p=>p.userId===user.id):[];
}
async function receiptPlanDigest(user:User, decisions:BankReviewDecision[], revision:string,raw?:unknown) {
  const rewards=decisions.some(d=>isRewardAction(d?.action)||d?.action==='apply-saved-rule')?rewardEvidence(user.id):undefined;
  const deposits=decisions.some(d=>isRecheckAction(d?.action)||d?.action==='apply-saved-rule')?readBankWeeklyCardLedger(user.id)?.weeklyCardIncome:undefined;
  const bytes=new TextEncoder().encode(JSON.stringify([...(decisions.some(d=>d.action==='settle-pending')?[raw]:[]),revision,decisions,receiptPlans(user,decisions),deposits,rewards?.entries,rewards?.offers.map(o=>[o.id,o.userId,o.activityType]),
    ...(rewards&&decisions.some(d=>isRewardAction(d.action))?[rewards.tasks,rewards.accounts]:[])]));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
async function prepareReviewWithBackup(user:User,rows:Transaction[],decisions:BankReviewDecision[],weeklyLedger=includesWeeklyDepositLink(decisions)?readBankWeeklyCardLedger(user.id):undefined,raw?:unknown) {
  if(Array.isArray(decisions)&&decisions.every(decision=>!!decision))assertBankTransactionIdentities(user.bankImport||emptyBankState(),bankReviewTouchedKeys(decisions));
  const restore=Array.isArray(decisions)&&decisions.find(d=>d.action==='restore-links');
  let evidence;
  if(restore){
    if(decisions.length!==1||!restore.restoreEvidence||!window.katanos?.bankImportReadBackupRows)
      throw new Error('恢复到账关联需要桌面版校验原完整备份，并且必须独立提交。');
    evidence=await window.katanos.bankImportReadBackupRows({evidence:restore.restoreEvidence,userId:user.id,transactionIds:restore.incomeIds||[]});
  }
  const settling=decisions.some(d=>d?.action==='settle-pending');
  const fromRule=settling||decisions.some(d=>d?.action==='apply-saved-rule');
  return prepareBankReview(user,rows,decisions,evidence,
    fromRule||decisions.some(d=>isRecheckAction(d?.action))?readBankWeeklyCardLedger(user.id):weeklyLedger,
    receiptPlans(user,decisions),fromRule||decisions.some(d=>isRewardAction(d?.action))?rewardEvidence(user.id):undefined,
    settling?parseFinancesExport(raw):undefined);
}

export const bankImportState=(userId:string)=>currentFinanceUser(userId).bankImport||emptyBankState();
const depositVersion=(ledger:ReturnType<typeof readBankWeeklyCardLedger>)=>ledger ? JSON.stringify(ledger.weeklyCardIncome||[]) : null;
export async function commitBankBatch(userId:string,key:string,batch:SourceBatch,decision?:BankDecision,forQueue=false) {
  await flushPendingEdits();
  return financeWrite(async()=>{
    const native=window.katanos;
    if(!native?.bankImportBackup)throw new Error('自动导入需要桌面版');
    const user=currentFinanceUser(userId),prior=user.bankImport?.jobs.find(j=>j.key===key);
    if(prior){
      if(prior.result.backup)await native.bankImportVerifyBackup(prior.result.backup);
      await flushStorage();await native.saveSnapshot(db.createFullBackupPayload());
      // If the app exited after committing but before the file receipt was written,
      // the queue still needs the original counters to rebuild that receipt.
      return forQueue ? {...prior.result,replayed:true} : replayedBankResult(prior.result);
    }
    if(!decision&&!user.bankImport?.enabled)throw new Error('自动导入已暂停，文件保留等待恢复');
    const weekly=readBankWeeklyCardLedger(userId);
    const ledger=readCollection<Transaction>('chronos_transactions');
    if(decision){
      const matches=user.bankImport?.records.filter(r=>r.key===decision.key)||[];
      const record=matches[0];
      if(matches.length!==1||record.state!=='review'||record.observedAt!==batch.fetchedAt||
          batch.transactions.length!==1||JSON.stringify(record.source)!==JSON.stringify(batch.transactions[0])||
          !bankReviewDiagnostics(user,ledger,[record]).rows[0]?.canReview)
        throw new Error('凭据缺失、已变化或受保护，请按原键重新核对或使用专用入口。');
      if(decision.action==='apply'&&['transfer','settlement','unknown'].includes(record.source.kind))
        throw new Error('请先核对资金性质，不能通过通用入口新增收支。');
    }
    const migrated=decision?user:await prepareProjectionRepair(user,ledger);
    const prepared=reconcileBankBatch(migrated??user,ledger,batch,decision,weekly,rewardEvidence(userId),undefined,readCollection<FinanceRecurring>('chronos_finance_recurring'));
    const rewards=stageImportedRewards(user,prepared,batch,rewardEvidence(userId));
    if(!migrated)prepared.result.projectionRepairUnavailable=true;
    else if(user!==migrated)prepared.result.restoredProjections=migrated.bankImport!.projectionRepair!.restored.length;
    const deposits=prepared.result.uberDeposits && depositVersion(weekly);
    const evidence=await native.bankImportBackup({key,payload:db.createFullBackupPayload()});
    await native.bankImportVerifyBackup(evidence);
    if(prepared.result.uberDeposits && deposits!==depositVersion(readBankWeeklyCardLedger(userId)))
      throw new Error('备份期间工作入卡资料已变化，请重试原银行批次');
    const settlement=bankSettlement(user.bankImport,prepared.state,prepared.details,batch.coverage.complete);
    const result={...prepared.result,backup:evidence,details:prepared.details,coverage:batch.coverage,settlement};
    prepared.state.fetchProgress=bankFetchCheckpoint(prepared.state,decision?undefined:batch,result);
    prepared.state.jobs.push({key,at:new Date().toISOString(),result});
    await storageSetBatch([...profileEntries({...user,bankImport:prepared.state,financeAccounts:prepared.financeAccounts}),['chronos_transactions',JSON.stringify(prepared.rows)],...rewardBatchEntries(rewards)]);
    if(rewards)window.dispatchEvent(new CustomEvent('katanos:bank-rewards-changed'));
    financeChanged();await flushStorage();await native.saveSnapshot(db.createFullBackupPayload());return result;
  });
}

export interface BankSettings {enabled:boolean;bindings:BankBinding[];accounts:BankImportState['accounts'];rules?:BankRule[];fetchSettings?:BankFetchSettings;}
function retainedBankSettings(user:User,input:BankSettings):BankSettings {
  if(!Array.isArray(input.bindings))return input;
  const previous=user.bankImport?.bindings||[];
  return {...input,bindings:input.bindings.map(binding=>{
    const old=previous.find(item=>item.sourceAccountId===binding.sourceAccountId);
    return old?.canonicalSourceAccountId?{...binding,canonicalSourceAccountId:old.canonicalSourceAccountId}:binding;
  })};
}
export async function bankConfigRevision(user:User) {
  const state=user.bankImport||emptyBankState();
  const bytes=new TextEncoder().encode(JSON.stringify([user.id,state.enabled,state.autoDiscover,state.bindings,state.accounts,state.rules,state.classification,user.financeAccounts,user.financeCategoryDefinitions,user.financeProjects,bankFetchSettings(state)]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}
export function validateBankSettings(user:User,input:BankSettings) {
    const state=user.bankImport||emptyBankState();
    if(typeof input.enabled!=='boolean'||!Array.isArray(input.bindings)||!Array.isArray(input.accounts))throw new Error('导入配置格式无效');
    if(input.fetchSettings!==undefined&&!validBankFetchSettings(input.fetchSettings))throw new Error('请填写 1 至 365 的整数天数，并选择是否每月对账。');
    if(input.accounts.length>1000||new Set(input.accounts.map(a=>a.id)).size!==input.accounts.length)throw new Error('来源账户重复或过多');
    const sourceIds=new Set();
    for(const b of input.bindings){
      if(sourceIds.has(b.sourceAccountId))throw new Error('同一个来源账户只能绑定一次');
      const source=input.accounts.find(a=>a.id===b.sourceAccountId),account=user.financeAccounts?.find(a=>a.id===b.accountId);
      if(!source||!account||(source.type==='credit')!==(account.accountType==='credit'))throw new Error('源账户与软件账户类型不一致');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(b.startDate)||!Number.isFinite(Date.parse(b.startDate))||new Date(b.startDate+'T00:00:00Z').toISOString().slice(0,10)!==b.startDate)throw new Error('起始日期无效');
      const old=state.bindings.find(x=>x.sourceAccountId===b.sourceAccountId);
      if(account.deleted && old?.accountId !== account.id)throw new Error('不能新增绑定到已删除的资产账户');
      if(b.canonicalSourceAccountId!==undefined&&b.canonicalSourceAccountId!==old?.canonicalSourceAccountId)throw new Error('银行账户续接身份不能手动修改');
      if(old?.canonicalSourceAccountId){
        if(old.accountId!==b.accountId)throw new Error('已有银行续接身份的绑定不能直接更换');
        const canonical=input.bindings.find(item=>item.sourceAccountId===old.canonicalSourceAccountId);
        if(!canonical||canonical.accountId!==b.accountId)throw new Error('银行续接必须保留原账户绑定');
      }
      if(old&&old.accountId!==b.accountId&&state.records.some(r=>r.source.accountId===b.sourceAccountId&&
        (r.transactionId||r.transferId||r.ownTransferReceipt||r.ownTransferDebit||r.internalPair||r.payoutGroup||r.weeklyCardIncomeLink||r.classificationPreservation)))throw new Error('已有入账记录的绑定不能直接更换，请先核对历史');
      sourceIds.add(b.sourceAccountId);
    }
    if(input.enabled&&!input.bindings.length)throw new Error('请至少绑定一个账户');
    if(input.rules!==undefined){
      if(!Array.isArray(input.rules)||input.rules.length>10000)throw new Error('分类规则无效');
      const seen=new Set();
      for(const r of input.rules){
        const key=JSON.stringify([r.sourceAccountId,r.sourceCategory,r.direction]);
        if(seen.has(key)||!input.bindings.some(b=>b.sourceAccountId===r.sourceAccountId)||!r.sourceCategory||!['inflow','outflow'].includes(r.direction)||
          !user.financeCategoryDefinitions?.some(c=>c.id===r.category&&c.active)||!user.financeProjects?.some(p=>p.id===r.projectId&&p.active))throw new Error('分类规则或归属项目无效');
        seen.add(key);
      }
    }
}
export async function configureBankImport(userId:string,input:BankSettings,control?:{id:string;digest:string;expectedRevision:string},expectedRevision?:string) {
  await flushPendingEdits();
  const result=await financeWrite(async()=>{
    const user=currentFinanceUser(userId),state=user.bankImport||emptyBankState();
    const prior=control&&state.controlJobs?.find(j=>j.id===control.id);
    if(prior){if(prior.digest!==control!.digest)throw new Error('命令编号已被不同内容使用');return prior.result;}
    if(expectedRevision!==undefined && await bankConfigRevision(user)!==expectedRevision)throw new Error('配置已变化，请关闭并重新打开账户设置');
    if(control&&await bankConfigRevision(user)!==control.expectedRevision)throw new Error('配置已变化，请重新读取状态并预览');
    validateBankSettings(user,input);
    input=retainedBankSettings(user,input);
    let evidence;
    if(control){
      if(!window.katanos?.bankImportBackup)throw new Error('配置命令需要桌面版备份');
      evidence=await window.katanos.bankImportBackup({key:control.digest,payload:db.createFullBackupPayload()});
      await window.katanos.bankImportVerifyBackup(evidence);
    }
    const next={...state,enabled:input.enabled,bindings:input.bindings,accounts:input.accounts,rules:input.rules??state.rules,
      fetchSettings:input.fetchSettings??bankFetchSettings(state),fetchProgress:bankFetchCheckpoint(state)};
    const outcome={enabled:next.enabled,bindings:next.bindings,rules:next.rules,fetchSettings:next.fetchSettings,backup:evidence};
    if(control)next.controlJobs=[...(state.controlJobs||[]),{id:control.id,digest:control.digest,at:new Date().toISOString(),result:outcome}];
    await storageSetBatch(profileEntries({...user,bankImport:next,financeAccounts:bankSourceCoverage(user.financeAccounts||[],next.bindings)}));financeChanged();return outcome;
  });
  await flushStorage();await db.saveBeforeClose(userId);return result;
}

async function accountSyncPlan(user:User, raw:unknown) {
  if(user.currency!=='USD')throw new Error('当前银行自动同步仅支持 USD 资料');
  const batch=parseFinancesExport(raw),state=structuredClone(user.bankImport||emptyBankState());
  const prepared=syncBankAccounts(user,state,batch,true);
  state.enabled=true;state.autoDiscover=true;
  const revision=await bankConfigRevision(user);
  const bytes=new TextEncoder().encode(JSON.stringify({revision,raw,financeAccounts:prepared.financeAccounts,bindings:state.bindings}));
  const planDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  return {...prepared,state,revision,planDigest};
}

async function commitAccountSync(userId:string,payload:any,control:{id:string;digest:string}) {
  await flushPendingEdits();
  return financeWrite(async()=>{
    const user=currentFinanceUser(userId),prior=user.bankImport?.controlJobs?.find(job=>job.id===control.id);
    if(prior){
      if(prior.digest!==control.digest)throw new Error('命令编号已被不同内容使用');
      await flushStorage();await window.katanos!.saveSnapshot(db.createFullBackupPayload());return prior.result;
    }
    const plan=await accountSyncPlan(user,payload.raw);
    if(payload.expectedRevision!==plan.revision||payload.planDigest!==plan.planDigest)throw new Error('账户同步资料或配置已变化，请重新预览');
    const native=window.katanos;
    if(!native?.bankImportBackup)throw new Error('账户同步需要桌面版完整备份');
    const backup=await native.bankImportBackup({key:control.digest,payload:db.createFullBackupPayload()});await native.bankImportVerifyBackup(backup);
    const result={...plan.result,enabled:true,autoDiscover:true,backup,ledgerChanged:false};
    plan.state.controlJobs=[...(plan.state.controlJobs||[]),{id:control.id,digest:control.digest,at:new Date().toISOString(),result}];
    await storageSetBatch(profileEntries({...user,financeAccounts:plan.financeAccounts,bankImport:plan.state}));
    financeChanged();await flushStorage();await native.saveSnapshot(db.createFullBackupPayload());return result;
  });
}

/** Local control uses exactly the same validation, finance queue and persistence as the UI. */
export async function handleBankControl(userId:string,command:any,digest:string):Promise<unknown> {
  const user=currentFinanceUser(userId),state=user.bankImport||emptyBankState();
  if(command.action!=='status'&&command.payload?.userId!==userId)throw new Error('命令目标与当前资料不一致');
  const payload=command.payload||{};
  if(command.action==='classification-trial'){
    if(Object.keys(payload).some(k=>!['userId','sourceKeys'].includes(k))) throw new Error('试跑仅允许指定本资料的已保存来源编号');
    return trialSelectedSources({user,rows:readCollection<Transaction>('chronos_transactions'),
      weekly:readBankWeeklyCardLedger(userId),rewards:rewardEvidence(userId)},payload.sourceKeys);
  }
  if(command.action==='records-query')return {userId,...queryBankRecords(user,readCollection<Transaction>('chronos_transactions'),payload.filter)};
  if(command.action==='weekly-deposits')return {userId,...queryUberCardDeposits(user,readBankWeeklyCardLedger(user.id),payload.filter)};
  if(['classification-status','classification-preview','classification-commit'].includes(command.action))
    return handleBankClassificationControl(user,command,digest);
  if (command.action === 'card-flow-read') {
    const date = payload.date ?? localToday();
    if (typeof date !== 'string' || !validDate(date)) throw new Error('请提供有效的流水日期（YYYY-MM-DD）。');
    const rows = readCollection<Transaction>('chronos_transactions').filter(row => row.userId === userId);
    return {userId, date, activity:readCardFlowActivity(user, rows, date), pending:readCardFlowPending(user, rows),
      inTransit:readCardFlowInTransit(user, date), ledgerChanged:false};
  }
  if(command.action==='accounts-preview'){
    const plan=await accountSyncPlan(user,payload.raw);
    return {revision:plan.revision,planDigest:plan.planDigest,...plan.result,financeAccounts:plan.financeAccounts,bindings:plan.state.bindings,ledgerChanged:false};
  }
  if(command.action==='accounts-sync')return commitAccountSync(userId,payload,{id:command.id,digest});
  if(command.action==='review-list')return {userId,revision:await bankReviewRevision(user,readCollection<Transaction>('chronos_transactions')),
    records:payload.state==='ignored'?listIgnoredForReview(state,payload.sourceAccountId,payload.from,payload.to):state.records.filter(r=>['review','pending'].includes(r.state))};
  if(command.action==='review-preview'){
    const weekly=includesWeeklyDepositLink(payload.decisions);
    const ledger=weekly?readBankWeeklyCardLedger(user.id):undefined;
    const rows=readCollection<Transaction>('chronos_transactions'),prepared=await prepareReviewWithBackup(user,rows,payload.decisions,ledger,payload.raw);
    const revision=await bankReviewRevision(user,rows,ledger);
    return {revision,...(payload.decisions.some((d:BankReviewDecision)=>needsMaintenanceDigest(d.action))?{planDigest:await receiptPlanDigest(user,payload.decisions,revision,payload.raw)}:{}),...(payload.decisions.some((d:BankReviewDecision)=>isOwnTransferAction(d.action))?{planDigest:await ownTransferPlanDigest(payload.decisions,revision)}:{}),...(weekly?{planDigest:await weeklyDepositPlanDigest(payload.decisions,revision)}:{}),...(payload.decisions.some((d:BankReviewDecision)=>['reopen-expense','correct-expense-category','undo-expense-correction'].includes(d.action))?
      {planDigest:await reopenPlanDigest(payload.decisions,revision)}:{}),...prepared.result,ledgerChanged:false};
  }
  if(command.action==='review-commit')return commitBankReview(userId,payload.decisions,payload.expectedRevision,{id:command.id,digest},payload.planDigest,payload.raw);
  if(command.action==='status'){
    const native=await window.katanos?.bankImportStatus?.();
    const reviewDiagnostics=bankReviewDiagnostics(user,readCollection<Transaction>('chronos_transactions')).summary;
    return {userId,fetchPlan:bankFetchPlan(state),capabilities:bankAssistantCapabilities,revision:await bankConfigRevision(user),enabled:state.enabled,
    reviewDiagnostics,run:bankRunStatus(state,native,navigator.onLine!==false),
    autoDiscover:state.autoDiscover===true,accountSync:state.accountSync,localAccounts:user.financeAccounts,sourceAccounts:state.accounts,bindings:state.bindings,rules:state.rules,
    categories:user.financeCategoryDefinitions,projects:user.financeProjects,
    jobs:state.jobs.slice(-20),inventory:bankInventory(state),recordCounts:state.records.reduce((counts,r)=>({...counts,[r.state]:(counts[r.state]||0)+1}),{} as Record<string,number>),native};
  }
  if(['preview','configure'].includes(command.action)){
    const batch=parseFinancesExport(payload.raw);
    const accounts=[...new Map([...state.accounts,...batch.accounts].map(a=>[a.id,a])).values()];
    const input:BankSettings={enabled:payload.enabled,bindings:payload.bindings,accounts,...(payload.rules!==undefined?{rules:payload.rules}:{}),
      fetchSettings:payload.fetchSettings===undefined?bankFetchSettings(state):payload.fetchSettings};
    validateBankSettings(user,input);
    input.bindings=retainedBankSettings(user,input).bindings;
    if(command.action==='preview'){
      const rows=readCollection<Transaction>('chronos_transactions');
      const migrated=await prepareProjectionRepair(user,rows);
      const prepared=reconcileBankBatch({...user,bankImport:{...(migrated??user).bankImport!,...input}},rows,batch,undefined,readBankWeeklyCardLedger(userId),rewardEvidence(userId),undefined,readCollection<FinanceRecurring>('chronos_finance_recurring')),findLegacy=legacyIdentityIndex(user,rows);
      stageImportedRewards(user,prepared,batch,rewardEvidence(userId));
      if(!migrated)prepared.result.projectionRepairUnavailable=true;
      else if(user!==migrated)prepared.result.restoredProjections=migrated.bankImport!.projectionRepair!.restored.length;
      const historicalExamples=batch.transactions.flatMap(source=>findLegacy(source).flatMap(c=>c.lines.map(({row,line})=>({key:source.key,sourceAccountId:source.accountId,sourceCategory:source.category,direction:source.direction,transactionId:row.id,category:row.category,projectId:row.projectId,localAccountId:line.accountId,amountCents:line.amountCents,date:line.date}))));
      return {revision:await bankConfigRevision(user),enabled:input.enabled,bindings:input.bindings,rules:input.rules||state.rules,fetchSettings:input.fetchSettings,counts:prepared.result,projectedSettlement:bankSettlement(user.bankImport,prepared.state,prepared.details,batch.coverage.complete),details:prepared.details,historicalExamples,ledgerChanged:false};
    }
    if(typeof payload.expectedRevision!=='string')throw new Error('保存前必须读取配置版本并预览');
    return configureBankImport(userId,input,{id:command.id,digest,expectedRevision:payload.expectedRevision});
  }
  if(command.action==='scan'){
    if(!state.enabled)throw new Error('自动导入尚未开启');
    try {
      const result=await window.katanos!.bankImportScan(userId);
      window.dispatchEvent(new CustomEvent(BANK_RUN_EVENT,{detail:{userId,failed:false}}));
      return result;
    }catch(error){
      window.dispatchEvent(new CustomEvent(BANK_RUN_EVENT,{detail:{userId,failed:true}}));
      throw error;
    }
  }
  if(command.action==='result'){
    if(typeof payload.fileDigest!=='string'||!/^[a-f0-9]{64}$/.test(payload.fileDigest))throw new Error('需要完整的小写 SHA-256 文件摘要');
    const job=state.jobs.find(j=>j.key===payload.fileDigest)||null;
    const nativeResult=await window.katanos!.bankImportResult({userId,fileDigest:payload.fileDigest});
    return {job,nativeResult,inventory:bankInventory(state),ledgerChanged:false};
  }
  throw new Error('不支持的银行控制命令');
}

async function ownTransferPlanDigest(decisions:BankReviewDecision[],revision:string){
 const bytes=new TextEncoder().encode(JSON.stringify([revision,decisions]));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}

/** Stage only the selected work entry; the caller persists this with the bank link and receipt. */
function weeklyDepositWrite(userId:string, patch:{before:WeeklyCardIncomeEntry;after:WeeklyCardIncomeEntry}):[string,string]|undefined {
  const ledgers=readCollection<UBState>(UB_KEY);
  const matches=ledgers.filter(ledger=>ledger.userId===userId);
  const ledger=matches[0];
  const entries=ledger?.weeklyCardIncome;
  const selected=entries?.filter(entry=>entry.id===patch.before.id);
  if(matches.length!==1 || selected?.length!==1 || patch.before.id!==patch.after.id ||
      JSON.stringify(selected[0])!==JSON.stringify(patch.before)) {
    throw new Error('原工作入卡记录已变化，请重新预览');
  }
  if(JSON.stringify(patch.before)===JSON.stringify(patch.after))return;
  ledger.weeklyCardIncome=entries!.map(entry=>entry.id===patch.before.id?patch.after:entry);
  ledger.revision++;
  validateUBState(ledger);
  return [UB_KEY,JSON.stringify(ledgers)];
}

export async function commitBankReview(userId:string,decisions:BankReviewDecision[],expectedRevision:string,control:{id:string;digest:string},planDigest?:string,raw?:unknown) {
 await flushPendingEdits();
 return financeWrite(async()=>{
  const user=currentFinanceUser(userId),prior=user.bankImport?.controlJobs?.find(j=>j.id===control.id);
  if(prior){
   if(prior.digest!==control.digest)throw new Error('命令编号已被不同内容使用');
   await flushStorage();await window.katanos!.saveSnapshot(db.createFullBackupPayload());return prior.result;
  }
  const rows=readCollection<Transaction>('chronos_transactions');
  const weekly=includesWeeklyDepositLink(decisions);
  if(typeof expectedRevision!=='string'||expectedRevision!==await bankReviewRevision(user,rows,weekly?readBankWeeklyCardLedger(user.id):undefined))throw new Error('账目或导入状态已变化，请重新预览核对计划');
  if(decisions.some(d=>needsMaintenanceDigest(d.action))&&planDigest!==await receiptPlanDigest(user,decisions,expectedRevision,raw))throw new Error('流水更正或订阅资料已变化，须重新预览');
  if(decisions.some(d=>isOwnTransferAction(d.action))&&(!planDigest||planDigest!==await ownTransferPlanDigest(decisions,expectedRevision)))
    throw new Error('本人转账的逐笔计划已变化，须重新预览');
  if(weekly&&(!planDigest||planDigest!==await weeklyDepositPlanDigest(decisions,expectedRevision)))throw new Error('周入卡关联与试跑摘要不符，请重新预览');
  if(Array.isArray(decisions)&&decisions.some(d=>['reopen-expense','correct-expense-category','undo-expense-correction'].includes(d?.action)) &&
    (!planDigest||planDigest!==await reopenPlanDigest(decisions,expectedRevision))) throw new Error('重开方案与试跑摘要不符，请重新预览');
  const prepared=await prepareReviewWithBackup(user,rows,decisions,undefined,raw),native=window.katanos;
  if(!native?.bankImportBackup)throw new Error('核对命令需要桌面版备份');
  const backup=await native.bankImportBackup({key:control.digest,payload:db.createFullBackupPayload()});await native.bankImportVerifyBackup(backup);
  const latest=currentFinanceUser(userId);
  if(expectedRevision!==await bankReviewRevision(latest,readCollection<Transaction>('chronos_transactions'),weekly?readBankWeeklyCardLedger(userId):undefined)||
    decisions.some(d=>needsMaintenanceDigest(d.action))&&planDigest!==await receiptPlanDigest(latest,decisions,expectedRevision,raw))
    throw new Error('备份期间资料或计划已变化，请重新预览');
  if(decisions[0]?.action==='apply-saved-rule'){
    validateTrial({user:latest,rows:readCollection<Transaction>('chronos_transactions'),
      weekly:readBankWeeklyCardLedger(userId),rewards:rewardEvidence(userId)},decisions[0]);
  }
  const result={...prepared.result,backup,...(decisions[0]?.action==='apply-saved-rule'
    ? {ruleId:decisions[0].ruleId,ruleRevision:decisions[0].expectedRuleRevision,
       inventory:bankInventory(prepared.state),ledgerChanged:true} : {})};
  const committedAt=new Date().toISOString();
  for(const change of prepared.result.changes){
    if(isDuplicateAction(change.action)){
      const event=prepared.state.records.find(r=>r.key===change.key)?.duplicateHistory?.at(-1);
      if(event){event.at=committedAt;event.requestId=control.id;}
    }
    if(isReceiptAction(change.action)){
      const item=prepared.state.records.find(r=>r.key===change.key)?.receiptChanges?.at(-1);
      if(item){item.at=committedAt;item.requestId=control.id;}
    }
    if(!['reopen-expense','correct-expense-category','undo-expense-correction'].includes(change.action))continue;
    const entry=prepared.state.records.find(r=>r.key===change.key)?.expenseAudit?.at(-1);
    if(entry){entry.at=committedAt;entry.requestId=control.id;}
  }
  prepared.state.controlJobs=[...(prepared.state.controlJobs||[]),{id:control.id,digest:control.digest,at:committedAt,result}];
  const entries=profileEntries({...user,bankImport:prepared.state,...(prepared.transactionDisplay?{transactionDisplay:prepared.transactionDisplay}:{}),...(prepared.transfers?{financeAccountTransfers:prepared.transfers}:{})});
  if(prepared.weeklyCardIncomePatch){
    const workEntry=weeklyDepositWrite(userId,prepared.weeklyCardIncomePatch);
    if(workEntry)entries.push(workEntry);
  }
  if(!weekly)entries.push(['chronos_transactions',JSON.stringify(prepared.rows)]);
  const released=decisions[0]?.action==='unlink-existing-reward'?
    releaseRewardAllocation(user,decisions[0].key,rewardEvidence(userId)):undefined;
  entries.push(...rewardBatchEntries(released));
  await storageSetBatch(entries);
  if(released)window.dispatchEvent(new CustomEvent('katanos:bank-rewards-changed'));
  financeChanged();
  if(prepared.weeklyCardIncomePatch)window.dispatchEvent(new CustomEvent(UB_EVENT));
  try{
    await flushStorage();await native.saveSnapshot(db.createFullBackupPayload());
  }catch(error){
    if(!prepared.weeklyCardIncomePatch)throw error;
    // The primary database already committed both records and the request receipt atomically.
    return {...result,warnings:['银行核对和工作入卡已保存，本地镜像本次未更新。']};
  }
  return result;
 });
}

export async function decideBankRecord(userId:string,decision:BankDecision,shown?:BankImportState['records'][number]) {
  const state=bankImportState(userId),record=state.records.find(r=>r.key===decision.key);
  if(!record)throw new Error('来源记录不存在');
  assertBankTransactionIdentities(state,[decision.key]);
  if(record.state==='pending')throw new Error('待入账记录不能确认入账');
  if(shown&&JSON.stringify(shown)!==JSON.stringify(record))throw new Error('所选记录已更新，请返回列表重新核对。');
  const key=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(crypto.randomUUID()))),v=>v.toString(16).padStart(2,'0')).join('');
  return commitBankBatch(userId,key,{batchId:`review:${key}`,source:'finances',fetchedAt:record.observedAt,
    coverage:{from:record.source.date,to:record.source.date,complete:true,freshness:state.freshness||'unknown'},accounts:state.accounts,transactions:[record.source]},decision);
}

export function startBankImportWorker(userId:string,timersAllowed=()=>true) {
  const native=window.katanos;if(!native?.onBankImportRequest)return()=>{};
  let disposed=false,busy=false,lastError='';
  const off=native.onBankImportRequest(async request=>{
    if(disposed || (request.action!=='control'||request.userId!==undefined) && request.userId!==userId)return;
    if(request.action==='commit')window.dispatchEvent(new CustomEvent(BANK_RUN_EVENT,{detail:{userId}}));
    try {
      let result:unknown;
      if(request.rejection||request.action==='control'||request.action==='commit'){
        const {auditExternal,recordControlRejection}=await import('./externalActivity');
        if(disposed)return;
        if(request.rejection)return await recordControlRejection(userId,'bank',request.rejection);
        const control=request.action==='control';
        result=await auditExternal(userId,control?'bank':'file',control?request.command:{action:'commit'},()=>{
          if(disposed)throw new Error('当前个人资料或窗口已变化，请重新操作');
          return control?handleBankControl(userId,request.command,request.digest):commitBankBatch(userId,request.key,request.batch,undefined,true);
        });
      }else if(request.action==='validate')result=parseFinancesExport(request.raw);
      else if(request.action==='hasJob')result=bankImportState(userId).jobs.some(j=>j.key===request.key);
      else throw new Error('导入请求无效');
      await native.bankImportReply({id:request.id,result});
    }catch(error){if(!request.rejection)await native.bankImportReply({id:request.id,error:String(error.message||error)});}
  });
  void native.bankImportControlReady?.(userId);
  const scan=async()=>{
    if(disposed||busy||!timersAllowed()||!bankImportState(userId).enabled)return;busy=true;
    let receiptsReported=false;
    try {
      const receipts=await native.bankImportScan(userId);receiptsReported=true;
      if(receipts.length||lastError)window.dispatchEvent(new CustomEvent(BANK_RUN_EVENT,{detail:{userId,failed:false}}));
      const failures=receipts.filter(r=>['retryable','rejected'].includes(r.status));
      if(failures.length||receipts.some(r=>r.replayed))void import('./externalActivity').then(m=>m.recordScanException(userId,receipts)).catch(()=>{});
      const fresh=receipts.filter(r=>!r.replayed&&!['retryable','rejected'].includes(r.status));
      if(fresh.length)window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'银行文件已处理',message:fresh.map(r=>`新增 ${r.added}，更新 ${r.updated}，跳过 ${r.skipped}，待入账 ${r.pending}，待核对 ${r.review}`).join('；')}}));
      if(failures.length)throw new Error(failures.map(r=>r.error).join('；'));
      lastError='';
    }catch(error){const message=String(error.message||error);if(message!==lastError){lastError=message;
      if(!receiptsReported){
        void import('./externalActivity').then(m=>m.recordScanException(userId)).catch(()=>{});
        window.dispatchEvent(new CustomEvent(BANK_RUN_EVENT,{detail:{userId,failed:true}}));
      }
      window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'银行导入需要处理',message}}));}}
    finally{busy=false;}
  };
  const timer=setInterval(()=>void scan(),30000);
  const wake=()=>void scan();window.addEventListener('focus',wake);window.addEventListener('katanos:bank-import-scan',wake);void scan();
  return()=>{disposed=true;clearInterval(timer);off();window.removeEventListener('focus',wake);window.removeEventListener('katanos:bank-import-scan',wake);};
}
