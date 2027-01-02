import type {Transaction,User,FinanceAccountTransfer,FinanceRecurring} from '../types';
import {onlyPostingTimeChanged} from './bankProjectionRepair';
import {overlapsPlan,purchaseCategory,verifiedPostedPurchase} from './bankPurchaseEvidence';
import {indexRewardEvidence,possibleRewardReceipts,validRewardAllocation,type RewardEvidence,type RewardReceipt} from './bankRewardReceipts';
import type {SourceAccount,SourceBatch,SourceTransaction} from './bankSourceAdapter';
import {sourceKey,normalizedSavedSource} from './bankSourceAdapter';
import {syncBankAccounts, type BankAccountSyncResult} from './financeBankSync';
import {normalizeTransaction,readCollection} from './financeCatalog';
import {bankLedgerId, stageBankLedger} from './bankLedgerIndex';
import {stageReconnectPostings,verifiedReconnectBinding,type ReconnectPosting} from './bankReconnectPosting';
import {legacyIdentityIndex,legacySourceKeys} from './bankLegacyIdentity';
import {classificationAnchor,prepareBankClassification,verifiedClassificationCounterpart,type BankClassificationConfig,type BankClassificationResult} from './bankClassificationRules';
import {UB_KEY,type UBState} from './ub-ledger/state';
import {matchUberCardDeposit,type BankUberCardDepositEvidence} from './bankUberCardDeposit';
import {automaticDepositConflict,verifyConfirmedWeeklyDeposit} from './bankConfirmedWeeklyDeposit';
import {uberDepositCheck,type UberDepositReceipt} from './bankUberSettlement';
import {platformIncomeOf} from './ub-ledger/income';

export interface BankBinding {sourceAccountId:string;accountId:string;startDate:string;canonicalSourceAccountId?:string;}
export interface BankRule {sourceAccountId:string;sourceCategory:string;direction:'inflow'|'outflow';category:string;projectId:string;}
export interface BankIdentityHold {reason:'reconnected_source';sourceAccountId:string;canonicalSourceAccountId:string;}
export interface BankRecord {
  /** An offline Plaid event has no reliable order against another export. */
  plaidReview?:{action:'removed'|'modified'; request:string; candidate?:SourceTransaction};
  recheckTicket?:import('./bankRecheck').RecheckTicket;
  rewardReceipt?:RewardReceipt;
  priorProjection?:string;
  receiptPostingPins?:string[];
  duplicateDecision?:import('./bankDuplicate').DuplicateDecision;
  duplicateHistory?:import('./bankDuplicate').DuplicateEvent[];
  manualReviewFingerprint?:string;
  receiptChanges?:import('./bankReceiptMaintenance').ReceiptChange[];
  ownTransferReceipt?:import('./bankOwnTransfer').OwnTransferReceipt;
  ownTransferDebit?:import('./bankOwnTransfer').OwnTransferDebit;
  key:string;source:SourceTransaction;observedAt:string;
  state:'pending'|'review'|'applied'|'ignored'|'replaced';reason?:string;
  transactionId?:string;applied?:Transaction;
  legacyKey?:string;legacyFingerprint?:string;
  resolution?:{action:string;reason:string};
  ignoredEvidenceConflict?:{observedAt:string;fingerprint:string};
  transferId?:string;transferFingerprint?:string;appliedTransfer?:FinanceAccountTransfer;
  classificationOverride?:{kind:'income'|'expense';fingerprint:string};
  internalPair?:{counterpartKey:string;accountId:string;fingerprint:string;counterpartFingerprint:string};
  payoutGroup?:{accountId:string;fingerprint:string;feeCents:number;incomeIds:string[];feeId?:string;appliedRows:Transaction[]};
  identityHold?:BankIdentityHold;
  reconnectPosting?:ReconnectPosting;
  /** Same source ID explicitly transitioned from bank-pending to posted. */
  wasPending?:boolean;
  /** An observed bank hold whose successor is still missing a posting date. */
  awaitingPostingKey?:string;
  /** Display only. A posted observation must be classified from its own evidence. */
  pendingSuggestion?: {category:string; projectId:string; ruleId?:string; reason:string};
  /** Never reopen a rule-owned posting as an editable legacy import on a later miss. */
  appliedRuleId?:string;
  /** A hold-backed expense must not be rewritten after its posting evidence changes. */
  appliedFromHold?:true;
  reviewCause?:BankImportDetail['reviewCause'];
  /** A confirmed movement with no ledger row. Replays must never turn it into income or expense. */
  classificationPreservation?:{ruleId:string;revision:number;fingerprint:string;relatedSourceKey?:string;relatedFingerprint?:string};
  weeklyCardIncomeLink?:BankUberCardDepositEvidence;
  reopenedFrom?:{state:'ignored';observedAt:string;reason?:string;resolution?:BankRecord['resolution'];preservation?:BankRecord['classificationPreservation']};
  expenseAudit?:{action:'reopen-expense'|'correct-expense-category'|'undo-expense-correction';reason:string;
    fingerprint:string;rowSnapshot:string;previousCategory?:string;previousProjectId?:string;undoes?:number;at?:string;requestId?:string;
    previousResolution?:BankRecord['resolution'];previousReason?:string}[];
}
export interface BankCounts {added:number;updated:number;skipped:number;failed:number;pending:number;review:number;}
export type BankAccountingOutcome='added'|'updated'|'linked'|'duplicate'|'excluded'|'pending'|'identity_hold'|'failed'|'review'|'skipped';
export interface BankImportDetail {
  rewardLink?:{role:'cost'|'payout';target:'task'|'bank'|'entry';count:number};
  sourceStatus?: 'pending' | 'posted' | 'unknown';
  pendingReplaced?: boolean;
  historicalReview?: {priorObservedAt:string;ruleId:string;revision:number;proposedAction:string};
  pendingSourceKey?: string;
  reviewCause?: 'unclassified' | 'identity_hold' | 'evidence' | 'conflict';
  key:string; result:string; reason?:string;
  sourceAccountId?:string; sourceId?:string; description?:string; date?:string; postedDate?:string; amountCents?:number;
  direction?:SourceTransaction['direction']; transactionId?:string; relatedSourceKey?:string;
  weeklyCardIncomeId?:string;
  uberDeposit?:'linked'|'retained'|'review'|'pending';
  classificationRuleId?:string; classificationRevision?:number; classificationAction?:string;
  classificationReason?:string; category?:string; projectId?:string; incomeType?:Transaction['incomeType'];
  ledgerDate?:string; ledgerPostedDate?:string; ledgerCategory?:string; ledgerProjectId?:string; ledgerIncomeType?:Transaction['incomeType'];
  ledgerEffect?:'added'|'updated'|'linked'|'none';
  accountingOutcome?:BankAccountingOutcome;
}
export interface BankResult extends BankCounts {
  restoredProjections?:number;
  projectionRepairUnavailable?:boolean;
  uberDeposits?:UberDepositReceipt;
  settlement?:ReturnType<typeof import('./bankSettlement').bankSettlement>;
  coverage?:SourceBatch['coverage'];
  outcomeCounts?:Record<BankAccountingOutcome,number>;accountSync?:BankAccountSyncResult;status:'completed'|'needs_review';backup?:{fileName:string;digest:string};details?:BankImportDetail[];}
export interface BankImportState {
  projectionRepair?:{evidence:string;restored:string[]};
  fetchSettings?:import('./bankFetchPlan').BankFetchSettings;
  fetchProgress?:import('./bankFetchPlan').BankFetchProgress[];
  autoDiscover?:boolean;
  accountSync?:BankAccountSyncResult & {at:string};
  enabled:boolean;bindings:BankBinding[];rules:BankRule[];accounts:SourceAccount[];
  records:BankRecord[];jobs:{key:string;at:string;result:BankResult}[];
  lastFetchedAt?:string;freshness?:string;
  controlJobs?:{id:string;digest:string;at:string;result:unknown}[];
  classification?:BankClassificationConfig;
  classificationPrevious?:BankClassificationConfig;
}
export const emptyBankState=():BankImportState=>({enabled:false,bindings:[],rules:[],accounts:[],records:[],jobs:[]});
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const ledgerFields=(t:Transaction)=>[t.amount,t.type,t.date,t.assetAccountId,t.assetDate,t.statementLines];
export const bankSourceFingerprint=(s:SourceTransaction)=>JSON.stringify([s.accountId,s.id,s.pendingId,s.date,s.postedDate,s.pending,s.cents,s.direction,s.description,s.category,s.kind]);
const fingerprint=bankSourceFingerprint;
const planOverlapReason='银行已入账，可能与现有订阅重复，须核对原付款';
export type BankDecision={key:string;action:'ignore'|'apply'|'link';category?:string;projectId?:string;transactionId?:string;learn?:boolean};
export const BANK_IDENTITY_HOLD_REASON='重连后交易身份未确认；保留新来源记录，不能凭金额或日期关联旧账';

export type BankWeeklyCardLedger=Pick<UBState,'userId'|'weeklyCardIncome'> & Partial<Pick<UBState,'daily'>>;
export function readBankWeeklyCardLedger(userId:string):BankWeeklyCardLedger|undefined {
  const all=readCollection<BankWeeklyCardLedger>(UB_KEY);
  if(!Array.isArray(all))return;
  const matches=all.filter(ledger=>ledger?.userId===userId);
  return matches.length===1?matches[0]:undefined;
}

function classificationLedgerRule(user:User,match:BankClassificationResult){
  const definitions=user.financeCategoryDefinitions||[];
  const exact=definitions.find(c=>c.id===match.category);
  const named=exact?[exact]:definitions.filter(c=>c.name===match.category);
  if(named.length!==1||!named[0].active)return;
  const role=match.incomeType==='interest'?'interest':match.incomeType==='cashback'?'cashback':'personal';
  const project=(user.financeProjects||[]).find(p=>match.projectId?p.id===match.projectId:p.role===role);
  if(project?.active)return {category:named[0].id,projectId:project.id};
}

function legacyRulesFor(state: BankImportState, source: SourceTransaction) {
  return state.rules.filter(rule => rule.sourceAccountId === source.accountId &&
    rule.sourceCategory === source.category && rule.direction === source.direction);
}

function pendingClassification(user: User, state: BankImportState, source: SourceTransaction,
  candidate: BankClassificationResult): BankClassificationResult {
  const provisional = (reason: string): BankClassificationResult => ({ action: 'provisional', reason });
  const links = state.bindings.filter(binding => binding.sourceAccountId === source.accountId);
  const account = user.financeAccounts?.find(a => a.id === links[0]?.accountId);
  const feed = state.accounts.find(a => a.id === source.accountId);
  if (!account || account.deleted || account.active === false || links.length !== 1 || !feed ||
    (feed.type === 'credit') !== (account.accountType === 'credit') || source.date < links[0].startDate) {
    return provisional('待入账，账户绑定或接入日期尚待核对');
  }
  if (candidate.action === 'review' && !candidate.unmatched) return provisional(candidate.reason);
  let suggestion = candidate;
  if (candidate.unmatched || candidate.action === 'none') {
    const rules = legacyRulesFor(state, source);
    if (rules.length !== 1 || source.kind !== 'expense' || source.direction !== 'outflow' || !source.cents) {
      return provisional(rules.length > 1 ? '多个旧分类规则同时命中，暂不建议分类' : '待入账，暂无已确认的分类建议');
    }
    suggestion = { ...provisional('待入账，沿用此账户已确认的来源分类建议'),
      category: rules[0].category, projectId: rules[0].projectId };
  }
  if (!suggestion.category) return provisional(suggestion.reason);
  const target = classificationLedgerRule(user, suggestion);
  return target ? { ...suggestion, ...target, action: 'provisional' } : provisional('待入账，规则关联的类别或项目待核对');
}

/** Account identity proves which card to refresh, not which historical transaction to reuse. */
export function bankRecordIdentityHold(state:BankImportState,record:BankRecord):BankIdentityHold|undefined {
  if(record.identityHold)return record.identityHold;
  // 1.9.107 could canonicalize the source before recording it; raw retains the actual connection.
  const rawId=typeof record.source.raw.account_id==='string'?record.source.raw.account_id:record.source.accountId;
  if(rawId!==record.source.accountId)return {reason:'reconnected_source',sourceAccountId:rawId,canonicalSourceAccountId:record.source.accountId};
  if(record.reconnectPosting)return verifiedReconnectBinding(state,record)?undefined:
    {reason:'reconnected_source',sourceAccountId:rawId,canonicalSourceAccountId:record.reconnectPosting.canonicalSourceAccountId};
  const binding=state.bindings.find(item=>item.sourceAccountId===rawId&&item.canonicalSourceAccountId)||state.bindings.find(item=>item.sourceAccountId===record.source.accountId);
  return binding?.canonicalSourceAccountId && binding.canonicalSourceAccountId!==binding.sourceAccountId
    ? {reason:'reconnected_source',sourceAccountId:binding.sourceAccountId,canonicalSourceAccountId:binding.canonicalSourceAccountId} : undefined;
}

export function assertBankTransactionIdentities(state:BankImportState,keys:(string|undefined)[]) {
  for(const key of keys){
    const record=state.records.find(item=>item.key===key);
    if(record&&bankRecordIdentityHold(state,record))throw new Error(BANK_IDENTITY_HOLD_REASON);
  }
}

/** Pure staging: the caller commits source history, result and ledger atomically. */
export function reconcileBankBatch(user:User,existing:Transaction[],batch:SourceBatch,decision?:BankDecision,weeklyLedger?:BankWeeklyCardLedger,rewards?:RewardEvidence,
  selectedReview?:{key:string;fingerprint:string;revision:number},plans:readonly FinanceRecurring[] = []) {
  if((user.currency||'USD')!=='USD')throw new Error('请在美元资料中核对银行导入');
  const state=structuredClone(user.bankImport||emptyBankState());
  // Some prior imports only read flat fields. Upgrade a derived value only if
  // recomputing the entire original observation agrees with the old parser.
  const observedKeys=new Set(batch.transactions.map(s=>s.key));
  for(const r of state.records){
    if(!observedKeys.has(r.key)||!r.source.raw?.personal_finance_category||r.source.raw.personal_finance_category_detailed!=null)continue;
    const next=normalizedSavedSource(r.source);
    if(!next||fingerprint(next)===fingerprint(r.source))continue;
    if(r.applied?.statementLines?.some(l=>l.key===r.key&&l.fingerprint===fingerprint(r.source)))r.priorProjection=fingerprint(r.source);
    if(r.classificationOverride?.fingerprint===fingerprint(r.source)){
      r.classificationOverride.fingerprint=fingerprint(next);
    }
    r.source=next;
  }
  if(decision&&state.records.some(r=>r.key===decision.key&&(r.ownTransferReceipt||r.ownTransferDebit)))
    throw new Error('已更正的本人转账须通过专用操作撤回或解除关联');
  const rewardIndex=indexRewardEvidence(rewards,user.id);
  const config=state.classification;
  // Only the single-source trial can request re-evaluation. This argument is never
  // read from an export or command. Ordinary scans always retain prior reviews.
  if (selectedReview && (decision || batch.transactions.length!==1 || config?.revision!==selectedReview.revision ||
      batch.transactions[0].key!==selectedReview.key ||
      classificationAnchor(batch.transactions[0]).fingerprint!==selectedReview.fingerprint))
    throw new Error('历史核对的来源或规则版本已变化');
  const classifySource = prepareBankClassification(config);
  const hasClassification=config!==undefined&&(config?.schemaVersion!==1||!Array.isArray(config.rules)||config.rules.some(rule=>rule?.enabled!==false));
  const scopedSources = new Set(Array.isArray(config?.rules)
    ? config.rules.filter(rule => rule?.enabled !== false).map(rule => rule?.sourceAccountId) : []);
  const comparison = (s: SourceTransaction) => scopedSources.has(s.accountId)
    ? classificationAnchor(s).fingerprint : fingerprint(s);
  if(decision)assertBankTransactionIdentities(state,[decision.key]);
  const synced=syncBankAccounts(user,state,batch,state.autoDiscover === true);
  const blockedSources=new Map(synced.result.issues.filter(issue=>issue.blocksTransactions).map(issue=>[issue.sourceAccountId,issue.message]));
  user={...user,financeAccounts:synced.financeAccounts};
  const deposits=uberDepositCheck(user,state,weeklyLedger,batch.fetchedAt);
  // Keep the pre-batch evidence separate: marking a predecessor as replaced
  // below must not erase its original pending status or category suggestion.
  const previousRecords=new Map((user.bankImport?.records||[]).map(record=>[record.key,record]));
  const reconnected=stageReconnectPostings(user,state,batch,existing,previousRecords,comparison);
  const isolatedSources = new Map<string, BankIdentityHold>();
  for (const record of state.records) {
    // A verified posting still belongs to its raw feed. A later return of the
    // original connection cannot claim those IDs as two new transactions.
    const hold=record.identityHold||(record.reconnectPosting&&{reason:'reconnected_source' as const,
      sourceAccountId:record.source.accountId,canonicalSourceAccountId:record.reconnectPosting.canonicalSourceAccountId});
    if(!hold)continue;
    const key=sourceKey(hold.canonicalSourceAccountId,record.source.id);
    if(!isolatedSources.has(key))isolatedSources.set(key,hold);
  }
  const incoming:{source:SourceTransaction;unchangedReconnect?:boolean;identityHold?:BankIdentityHold}[]=batch.transactions.map(source=>{
    const rawId=typeof source.raw.account_id==='string'?source.raw.account_id:source.accountId;
    if(rawId!==source.accountId)return {source:{...source,accountId:rawId,key:sourceKey(rawId,source.id)},identityHold:{reason:'reconnected_source',sourceAccountId:rawId,canonicalSourceAccountId:source.accountId}};
    const binding=state.bindings.find(item=>item.sourceAccountId===rawId)||state.bindings.find(item=>item.sourceAccountId===source.accountId);
    const canonical=binding?.canonicalSourceAccountId;
    if(reconnected.has(source.key))return {source};
    if(canonical&&canonical!==binding.sourceAccountId&&!blockedSources.has(binding.sourceAccountId)) {
      const original={...source,accountId:binding.sourceAccountId,key:sourceKey(binding.sourceAccountId,source.id)};
      const candidate={...source,accountId:canonical,key:sourceKey(canonical,source.id)};
      const known=previousRecords.get(candidate.key);
      if(known&&!known.identityHold&&comparison(known.source)===comparison({...candidate,raw:{...source.raw,account_id:known.source.raw.account_id}}))return {source:candidate,unchangedReconnect:true};
      return {source:original,identityHold:{reason:'reconnected_source',sourceAccountId:binding.sourceAccountId,canonicalSourceAccountId:canonical} as BankIdentityHold};
    }
    const old=previousRecords.get(source.key);
    // If a connection later returns its former account ID, an already isolated transaction ID stays isolated.
    const priorIsolation=isolatedSources.get(sourceKey(source.accountId,source.id));
    const inherited=old?.identityHold||((!old||comparison(old.source)!==comparison(source))?priorIsolation:undefined);
    // Returning to a former source ID must not overwrite an existing applied record with already isolated evidence.
    const isolated=inherited&&old&&!old.identityHold?{...source,key:JSON.stringify(['finances-reconnect-conflict',source.accountId,source.id])}:source;
    return {source:isolated,...(inherited?{identityHold:{...inherited,sourceAccountId:source.accountId}}:{})};
  });
  batch={...batch,transactions:incoming.map(item=>item.source)};
  const records=new Map(state.records.map(r=>[r.key,r]));
  const corroboration=new Map<string,SourceTransaction>();
  const hasPreservedLinks=state.records.some(r=>Boolean(r.classificationPreservation?.relatedSourceKey));
  const wageSources=new Map(state.records.map(record=>[record.key,record.source]));
  for(const entry of incoming){
    const prior=previousRecords.get(entry.source.key);
    if(!prior||Date.parse(prior.observedAt)<=Date.parse(batch.fetchedAt))wageSources.set(entry.source.key,entry.source);
  }
  const wageObservations=[...wageSources.values()];
  // The posted row may arrive before its hold, even in an earlier import. A local
  // card shared by several feeds is never proof that their pending IDs match.
  const successors = new Map<string,{key:string; direction:SourceTransaction['direction']; contested:boolean}>();
  function registerSuccessor(source:SourceTransaction, uncertain:boolean) {
    if(source.pending || !source.pendingId || !source.postedDate)return;
    const key = sourceKey(source.accountId,source.pendingId);
    const known = successors.get(key);
    const contested = uncertain || source.key===key || source.key!==sourceKey(source.accountId,source.id) ||
      Boolean(known && (known.contested || known.key!==source.key || known.direction!==source.direction));
    successors.set(key,{key:source.key,direction:source.direction,contested});
  }
  for(const record of state.records) {
    if(!record.source.pendingId || record.source.pending)continue;
    registerSuccessor(record.source, (!reconnected.has(record.key)&&Boolean(bankRecordIdentityHold(state,record))) || record.state==='replaced' ||
      blockedSources.has(record.source.accountId) || record.reason==='同一抓取时间的内容矛盾，需重新抓取核对');
  }
  for(const entry of incoming) {
    const s=entry.source, old=previousRecords.get(s.key);
    if(!s.pendingId || s.pending || entry.unchangedReconnect || (old && Date.parse(old.observedAt)>Date.parse(batch.fetchedAt)))continue;
    registerSuccessor(s,Boolean(entry.identityHold) || blockedSources.has(s.accountId) ||
      Boolean(old && Date.parse(old.observedAt)===Date.parse(batch.fetchedAt) && comparison(old.source)!==comparison(s)));
  }
  if(hasClassification||hasPreservedLinks){
    for(const r of state.records){
      if(!r.source.pending&&r.state!=='replaced'&&!r.identityHold&&!bankRecordIdentityHold(state,r)&&!blockedSources.has(r.source.accountId))
        corroboration.set(r.key,r.source);
    }
    for(const entry of incoming){
      const s=entry.source,prior=previousRecords.get(s.key);
      if(prior&&Date.parse(prior.observedAt)>Date.parse(batch.fetchedAt))continue;
      corroboration.delete(s.key);
      if(!s.pending&&!entry.identityHold&&!blockedSources.has(s.accountId)&&prior?.state!=='replaced'&&
        !(prior&&Date.parse(prior.observedAt)===Date.parse(batch.fetchedAt)&&comparison(prior.source)!==comparison(s)))corroboration.set(s.key,s);
    }
  }
  const relatedSources=[...corroboration.values()];
  const postedKeys=new Set(batch.transactions.filter(s=>!s.pending).map(s=>s.key));
  // rc.12 stored the applied rule in its receipt, not in the record. Consult
  // those receipts once per batch only if an existing posting misses today.
  let historicalRules: Map<string, string> | undefined;
  function previousRule(record: BankRecord) {
    if (record.appliedRuleId) return record.appliedRuleId;
    if (!historicalRules) {
      historicalRules = new Map();
      for (const job of state.jobs) {
        for (const detail of job.result.details || []) {
          if (detail.ledgerEffect === 'added' && detail.classificationRuleId && detail.transactionId &&
              postedKeys.has(detail.key) && previousRecords.get(detail.key)?.transactionId === detail.transactionId) {
            historicalRules.set(detail.key, detail.classificationRuleId);
          }
        }
      }
    }
    return historicalRules.get(record.key);
  }
  const preservedCounterparts=new Set(state.records.filter(r=>r.state==='applied').map(r=>r.classificationPreservation?.relatedSourceKey).filter(Boolean));
  const ledger = stageBankLedger(user.id, existing, batch.transactions, previousRecords, decision?.transactionId);
  const { rows } = ledger;
  // A preserved transfer can depend on any historical counterpart. Only
  // narrow the legacy index when no rule can inspect those counterparts.
  const requested = relatedSources.length ? undefined : new Set(batch.transactions.flatMap(legacySourceKeys));
  const legacyCandidates=legacyIdentityIndex(user,existing,requested);
  const counts:BankCounts={added:0,updated:0,skipped:0,failed:0,pending:0,review:0};
  const outcomeCounts:Record<BankAccountingOutcome,number>={added:0,updated:0,linked:0,duplicate:0,excluded:0,pending:0,identity_hold:0,failed:0,review:0,skipped:0};
  const details:BankImportDetail[]=[];
  const accounts=new Map(state.accounts.map(a=>[a.id,a]));
  for(const entry of incoming) {
    const {source}=entry;
    const old=records.get(source.key), explicit=decision?.key===source.key?decision:undefined;
    let match:BankClassificationResult|undefined;
    let pendingSourceKey: string | undefined;
    let legacyMiss = false;
    let historicalReview:BankImportDetail['historicalReview'];
    const contextFor=(observation:SourceTransaction)=>({
      binding:reconnected.get(observation.key)?.binding||state.bindings.find(b=>b.sourceAccountId===observation.accountId), bindings:state.bindings, relatedSources
    });
    const classify=(observation=source)=>classifySource(observation,contextFor(observation));
    const cardDeposit=()=>matchUberCardDeposit({userId:user.id,source,ledger:weeklyLedger,binding:contextFor(source).binding,
      bindings:state.bindings,relatedSources:wageObservations,claimed:[...records.values()].flatMap(r=>r.weeklyCardIncomeLink?
        [{sourceKey:r.key,entryId:r.weeklyCardIncomeLink.entryId}]:[])});
    const depositConflict=(entryId:string)=>automaticDepositConflict(user,rows,records.values(),records.get(source.key)!,entryId,wageObservations);
    const wouldPost = (other: SourceTransaction) => {
      const result = classify(other);
      if (result.action !== 'none' && !result.unmatched) return ['expense','income','link-wage'].includes(result.action);
      return !['transfer','settlement','unknown'].includes(other.kind) && legacyRulesFor(state, other).length === 1;
    };
    const affectsLedger=(other:SourceTransaction)=>{
      const prior=records.get(other.key);
      return Boolean(prior?.transactionId||prior?.applied||prior?.payoutGroup||prior?.ownTransferReceipt||prior?.ownTransferDebit||legacyCandidates(other).length||
        rows.some(t=>t.userId===user.id&&(t.sourceId===other.key||t.statementLines?.some(l=>l.key===other.key)))||
        (postedKeys.has(other.key) && !prior?.classificationPreservation && wouldPost(other)));
    };
    const report=(result:keyof BankCounts,reason?:string,ledgerEffect:BankImportDetail['ledgerEffect']='none',
      accountingOutcome:BankAccountingOutcome=ledgerEffect==='linked'?'linked':result==='skipped'?'duplicate':result,
      reviewCause:BankImportDetail['reviewCause']=accountingOutcome==='identity_hold'?'identity_hold':'conflict')=>{
      counts[result]++;
      outcomeCounts[accountingOutcome]++;
      const current = records.get(source.key);
      if (result === 'review' && current?.state === 'review' && current.observedAt === batch.fetchedAt) {
        current.reviewCause = reviewCause;
        delete current.pendingSuggestion;
      }
      const applied=current?.applied;
      const deposit=current?.weeklyCardIncomeLink;
      const uberDeposit=deposit && current.state==='applied' && result!=='review'
        ? ledgerEffect==='linked' ? 'linked' : accountingOutcome==='duplicate' ? 'retained' : undefined
        : (result==='review'||result==='pending') && (deposit||match?.action==='link-wage'||deposits.candidate(source)) ? result : undefined;
      details.push({...(uberDeposit ? {uberDeposit} : {}),sourceStatus:source.pending?'pending':source.postedDate?'posted':'unknown',
        ...(pendingSourceKey ? {pendingReplaced:true, pendingSourceKey} : {}),
        ...(historicalReview ? {historicalReview} : {}),
        ...(result === 'review' ? {reviewCause} : {}),
        ...(legacyMiss && result === 'review' ? {classificationAction:'review', classificationReason:reason} : {}),
        key:source.key,result,reason,sourceAccountId:source.accountId,sourceId:source.id,description:source.description,
        date:source.date,postedDate:source.postedDate,amountCents:source.cents,direction:source.direction,
        transactionId:records.get(source.key)?.transactionId,weeklyCardIncomeId:records.get(source.key)?.weeklyCardIncomeLink?.entryId,
        ledgerEffect,accountingOutcome,...(applied&&ledgerEffect!=='none'?{
          ledgerDate:applied.date,ledgerPostedDate:applied.statementLines?.find(l=>l.key===source.key)?.date,
          ledgerCategory:applied.category,ledgerProjectId:applied.projectId,ledgerIncomeType:applied.incomeType
        }:{}),...(match?{
          classificationRuleId:match.ruleId,classificationRevision:config?.revision,classificationAction:match.action,
          classificationReason:match.reason,relatedSourceKey:match.relatedSourceKey,category:match.category,
          projectId:match.projectId,incomeType:match.incomeType
        }:{})});
    };
    if(entry.unchangedReconnect){report('skipped','重连来源的原交易编号与内容一致，保留原核对记录');continue;}
    if(old && Date.parse(batch.fetchedAt)<Date.parse(old.observedAt)){report('skipped','较旧快照，不回写','none','skipped');continue;}
    if(entry.identityHold||old?.identityHold){
      records.set(source.key,{...old,key:source.key,source:structuredClone(source),observedAt:batch.fetchedAt,state:'review',identityHold:entry.identityHold||old!.identityHold,reason:BANK_IDENTITY_HOLD_REASON});
      report('review',BANK_IDENTITY_HOLD_REASON,'none','identity_hold');continue;
    }
    const predecessorKey = !source.pending && source.pendingId ? sourceKey(source.accountId,source.pendingId) : undefined;
    const predecessor = predecessorKey ? records.get(predecessorKey) : undefined;
    const observedHold = predecessorKey ? wageSources.get(predecessorKey) : undefined;
    const successor = successors.get(predecessorKey || source.key);
    if(successor && (source.pending || predecessorKey) && (successor.contested || successor.direction!==source.direction ||
      (observedHold && (!observedHold.pending || observedHold.direction!==source.direction)) ||
      (predecessor && !reconnected.has(source.key) && bankRecordIdentityHold(state,predecessor)))) {
      const reason='待入账前身与正式记录的关联存在歧义，保留原账待核对';
      if(predecessor && predecessor.state==='replaced' && !bankRecordIdentityHold(state,predecessor)) {
        predecessor.state='review';
        predecessor.reviewCause='conflict';
        predecessor.reason=reason;
      }
      if(!old || ['pending','review','replaced'].includes(old.state)){
        records.set(source.key,{...old,key:source.key,source:structuredClone(source),observedAt:batch.fetchedAt,state:'review',reason});
      }
      report('review',reason);continue;
    }
    if(old?.state==='replaced'){report('skipped','已由正式入账记录替代');continue;}
    if(old?.state==='ignored'&&!explicit){
      const evidence=classificationAnchor(source).fingerprint;
      if(old.ignoredEvidenceConflict||classificationAnchor(old.source).fingerprint!==evidence){
        if(!old.ignoredEvidenceConflict||Date.parse(batch.fetchedAt)>Date.parse(old.ignoredEvidenceConflict.observedAt)){
          records.set(source.key,{...old,ignoredEvidenceConflict:{observedAt:batch.fetchedAt,fingerprint:evidence}});
        }
        report('review','已忽略来源的银行证据发生变化，保留原处置等待核对');continue;
      }
      report('skipped','已明确忽略');continue;
    }
    const item:BankRecord={...old,key:source.key,source:structuredClone(source),observedAt:batch.fetchedAt,state:'review'};
    if(reconnected.has(source.key))item.reconnectPosting=reconnected.get(source.key)!.proof;
    delete item.pendingSuggestion;
    delete item.awaitingPostingKey;
    delete item.reviewCause;
    records.set(item.key,item);
    const review=(reason:string, cause:BankImportDetail['reviewCause']='conflict')=>{
      item.state='review';item.reason=reason;report('review',reason,'none','review',cause);
    };
    if(blockedSources.has(source.accountId)){review(blockedSources.get(source.accountId)!);continue;}
    if(!explicit&&old&&Date.parse(batch.fetchedAt)===Date.parse(old.observedAt)&&(comparison(old.source)!==comparison(source)||old.reason==='同一抓取时间的内容矛盾，需重新抓取核对')){review('同一抓取时间的内容矛盾，需重新抓取核对');continue;}
    if(old?.rewardReceipt){
      const proof=old.rewardReceipt;
      const entry=proof.allocation?validRewardAllocation(proof,rewards,user.id,source.key):
        possibleRewardReceipts(rewardIndex,source).find(e=>e.entryId===proof.entryId&&e.offerId===proof.offerId&&e.entryDate===proof.entryDate);
      if(explicit||!entry||proof.fingerprint!==classificationAnchor(source).fingerprint||!state.bindings.some(b=>b.sourceAccountId===source.accountId&&b.accountId===proof.accountId)){
        review('已关联活动的原始凭证或活动收益发生变化，保留待核对');continue;
      }
      item.state='applied';report('skipped','已关联原长期活动收益，不再记账','none','duplicate');continue;
    }
    if(item.manualReviewFingerprint){
      if(!explicit||item.manualReviewFingerprint!==classificationAnchor(source).fingerprint){
        review('这笔流水已退回人工核对');continue;
      }
    }
    if(old?.receiptChanges?.length&&!explicit&&!old.ownTransferReceipt&&!old.ownTransferDebit&&old.transactionId){
      const edit=old.receiptChanges.at(-1)!;
      const retained=ledger.find(old.transactionId);
      const pin=classificationAnchor(source).fingerprint;
      const previousPin=classificationAnchor(old.source).fingerprint;
      const pinned=edit.fingerprint===previousPin||old.receiptPostingPins?.includes(edit.fingerprint);
      if(old.state!=='applied'||!equal(retained,old.applied)||!pinned||
          previousPin!==pin&&!onlyPostingTimeChanged(old.source,source)){
        review('已人工更正过的流水或原账发生变化，保留账目等待核对');continue;
      }
      if(previousPin!==pin){
        item.priorProjection??=fingerprint(old.source);
        item.receiptPostingPins=[...new Set([...(old.receiptPostingPins||[]),previousPin])];
        if(item.classificationOverride?.fingerprint===fingerprint(old.source))
          item.classificationOverride={...item.classificationOverride,fingerprint:fingerprint(source)};
      }
      item.state='applied';item.reason=old.reason;report('skipped','保留已核对的银行账目');continue;
    }
    if(old?.ownTransferReceipt||old?.ownTransferDebit){
      const saved=old.ownTransferReceipt||old.ownTransferDebit!;
      const account=old.ownTransferReceipt?.toAccountId||old.ownTransferDebit!.accountId;
      if(old.state!=='applied'||classificationAnchor(source).fingerprint!==saved.fingerprint||
        source.raw.amount!==saved.evidence.raw.amount||source.raw.normalized_amount!==saved.evidence.raw.normalized_amount||
        source.raw.date!==saved.evidence.raw.date||source.raw.pending!==saved.evidence.raw.pending||
        state.bindings.filter(b=>b.sourceAccountId===source.accountId).length!==1||
        state.bindings.find(b=>b.sourceAccountId===source.accountId)?.accountId!==account){
        review('本人转账的银行证据、绑定或核对状态变化，保留原更正待核对');continue;
      }
      item.state='applied';report('skipped',old.reason,'none','duplicate');continue;
    }
    if(old?.weeklyCardIncomeLink){
      const saved=old.weeklyCardIncomeLink;
      if(saved.confirmation){
        if(explicit||old.state!=='applied'||!verifyConfirmedWeeklyDeposit(user,state,rows,records.values(),weeklyLedger,item,saved)){
          review('人工确认的入卡凭证或工作记录已变化，保留关联待核对');continue;
        }
        item.state='applied';item.reason=old.reason;report('skipped','保留本人确认的入卡关联');continue;
      }
      const verified=cardDeposit();
      if(explicit||old.state!=='applied'||!verified.matched||!equal(verified.evidence,saved)||depositConflict(saved.entryId)){
        review('既有工作入卡关联或银行证据发生变化，保留原关联等待核对');continue;
      }
      item.state='applied';item.reason=verified.reason;report('skipped',verified.reason);continue;
    }
    if(explicit?.action==='ignore'){item.state='ignored';item.reason='用户确认仅留作来源记录';report('skipped',item.reason,'none','excluded');continue;}
    if(old?.classificationPreservation&&!explicit){
      const saved=old.classificationPreservation;
      const other=saved.relatedSourceKey?verifiedClassificationCounterpart(source,contextFor(source)):undefined;
      if(saved.relatedSourceKey&&(!other||other.key!==saved.relatedSourceKey||!saved.relatedFingerprint||
        classificationAnchor(other).fingerprint!==saved.relatedFingerprint||affectsLedger(other))){
        review('已保留资金流转的对端证据或收支归属发生变化，须核对两端净额');continue;
      }
      if(classificationAnchor(source).fingerprint!==saved.fingerprint||old.state==='review'){
        review('已保留的资金流转来源发生变化，须人工核对');continue;
      }
      item.state='applied';report('skipped',item.reason);continue;
    }
    if(source.pending){
      if(old?.state==='applied'){review('已入账记录重新变为待入账，需核对');continue;}
      if (old?.state==='review') {
        review('原待核对交易回退为待入账，保留原核对限制'); continue;
      }
      if(successor){item.state='replaced';item.reason='已有同一来源账户的正式入账后继';report('skipped',item.reason);continue;}
      match = pendingClassification(user, state, source, classify());
      if (match.category && match.projectId) {
        item.pendingSuggestion = {category:match.category, projectId:match.projectId, reason:match.reason,
          ...(match.ruleId ? {ruleId:match.ruleId} : {})};
      }
      item.state='pending';item.reason='银行尚未正式入账';report('pending',item.reason);continue;
    }
    if ((old?.state === 'pending' && old.source.pending ||
         old?.state==='review' && old.awaitingPostingKey===source.key) && !predecessorKey) {
      if (old.source.direction !== source.direction) { review('待入账来源与正式记录方向不一致'); continue; }
      if (source.postedDate) pendingSourceKey = source.key;
      else {
        item.awaitingPostingKey=source.key;
        review('来源未提供入账日期','evidence'); continue;
      }
    }
    if(old?.state==='pending'&&old.source.pending&&old.source.kind==='expense'&&source.kind==='expense'&&
      source.direction===old.source.direction&&source.raw.merchant_name&&source.raw.merchant_name===old.source.raw.merchant_name) item.wasPending=true;
    if(predecessorKey){
      if (!source.postedDate) {
        if ((!old || old.awaitingPostingKey===predecessorKey) && observedHold?.pending &&
            observedHold.direction===source.direction && (!predecessor || predecessor.state==='pending'))
          item.awaitingPostingKey=predecessorKey;
        review('来源未提供入账日期','evidence'); continue;
      }
      if(predecessor && !['pending','replaced'].includes(predecessor.state)){review('待入账前身已被处理，需核对关系');continue;}
      // The hold and posting can appear in either order within one batch.
      // Only the first verified transition is a replacement in this receipt.
      if (successor?.key === source.key && observedHold?.pending &&
          (previousRecords.get(predecessorKey)?.state === 'pending' || (!previousRecords.has(predecessorKey) && !old))) {
        pendingSourceKey = predecessorKey;
      }
      if(predecessor){
        predecessor.state='replaced';predecessor.reason=`已转为 ${source.id}`;
        delete predecessor.pendingSuggestion;
        delete predecessor.reviewCause;
      }
    }
    if(old?.transferId){
      const transfer=user.financeAccountTransfers?.find(t=>t.id===old.transferId);
      if(!transfer||!equal(transfer,old.appliedTransfer)||fingerprint(source)!==old.transferFingerprint){review('已核对转账或来源已变化，保留原记录等待核对');continue;}
      item.state='applied';report('skipped','已核对账户转账，不计入收支');continue;
    }
    if(old?.internalPair){
      const pair=old.internalPair,other=records.get(pair.counterpartKey),latest=batch.transactions.find(s=>s.key===pair.counterpartKey)||other?.source;
      if(!other?.internalPair||other.internalPair.counterpartKey!==source.key||!latest||fingerprint(source)!==pair.fingerprint||fingerprint(latest)!==pair.counterpartFingerprint||
        !user.financeAccounts?.some(a=>a.id===pair.accountId)||[source,latest].some(s=>state.bindings.find(b=>b.sourceAccountId===s.accountId)?.accountId!==pair.accountId)){
        review('同一账户内部划转的来源或绑定已变化，须重新核对');continue;
      }
      item.state='applied';report('skipped','已确认合并账户内部划转，收支与合并余额不变');continue;
    }
    if(old?.payoutGroup){
      const group=old.payoutGroup;
      if(fingerprint(source)!==group.fingerprint||state.bindings.find(b=>b.sourceAccountId===source.accountId)?.accountId!==group.accountId||
        !user.financeAccounts?.some(a=>a.id===group.accountId)||group.appliedRows.some(saved=>{const row=ledger.find(saved.id);return !row||!equal(ledgerFields(row),ledgerFields(saved));})){
        review('合并收入到账、手续费或关联日收入已变化，保留原账等待核对');continue;
      }
      item.state='applied';report('skipped','多日收入已关联到账与手续费，不重复计入收入');continue;
    }
    // Check old IDs before any history cutoff, classification rule or explicit "add".
    // A link to a reviewed bank line must not append that line a second time.
    const legacy=(!old?.transactionId||old.legacyKey)?legacyCandidates(source):[];
    if(old?.legacyKey||legacy.length){
      const candidates=legacy.flatMap(c=>c.lines.map(match=>({...match,key:c.key,history:c.fingerprints})));
      if(legacy.length!==1||candidates.length!==1){review(candidates.length?'旧来源编号对应多个记录，须核对':'旧来源已有导入历史但原账目已删除或解除关联，不自动重建');continue;}
      const match=candidates[0];item.legacyKey=match.key;
      const competing=batch.transactions.some(t=>t.accountId!==source.accountId&&legacySourceKeys(t).includes(match.key))||
        [...records.values()].some(r=>r.key!==source.key&&r.legacyKey===match.key&&!(r.state==='replaced'&&r.source.accountId===source.accountId&&r.source.id===source.pendingId));
      if(competing){review('旧来源编号被多个源账户或交易引用，须核对');continue;}
      if(explicit?.action==='link'&&explicit.transactionId!==match.row.id){review('该来源已关联其他旧账，不能重复关联');continue;}
      const binding=state.bindings.find(b=>b.sourceAccountId===source.accountId);
      const account=user.financeAccounts?.find(a=>a.id===binding?.accountId);
      if(!binding||!account){review('识别到旧来源编号，须先确认源账户绑定');continue;}
      if(match.line.accountId!==account.id||(accounts.get(source.accountId)?.type==='credit')!==(account.accountType==='credit')){review('旧来源账户与确认绑定不一致，保留旧账等待账户核对');continue;}
      if(match.history.size>1||(match.history.size===1&&!match.history.has(match.line.fingerprint))){review('旧来源指纹与导入历史不一致，须核对');continue;}
      if(match.row.type!==(source.direction==='inflow'?'income':'expense')||match.line.amountCents!==source.cents||
        ![source.date,source.postedDate].includes(match.line.date)||!source.cents){review('旧来源金额、方向或日期发生变化，保留旧账等待核对');continue;}
      if(old?.legacyFingerprint&&old.legacyFingerprint!==fingerprint(source)){review('已衔接旧来源内容发生变化，保留旧账等待核对');continue;}
      if(old?.applied&&!equal(ledgerFields(match.row),ledgerFields(old.applied))){review('账目金额、日期或账户已手动修改，保留手动修改');continue;}
      item.state='applied';item.transactionId=match.row.id;item.applied=structuredClone(match.row);
      item.legacyFingerprint=fingerprint(source);item.reason='旧来源编号已衔接，沿用原账目及分笔';report('skipped',item.reason,old?.legacyKey?'none':'linked');continue;
    }
    const binding=state.bindings.find(b=>b.sourceAccountId===source.accountId);
    const account=user.financeAccounts?.find(a=>a.id===binding?.accountId);
    const sourceAccount=accounts.get(source.accountId);
    if(!binding||!account){review('源账户尚未绑定','evidence');continue;}
    if(hasClassification&&!explicit&&(account.deleted||account.active===false||state.bindings.filter(b=>b.sourceAccountId===source.accountId).length!==1)){review('分类规则所用账户已停用或绑定不唯一');continue;}
    if((sourceAccount?.type==='credit')!==(account.accountType==='credit')){review('源账户与软件账户类型不一致');continue;}
    if(!source.postedDate){review('来源未提供入账日期','evidence');continue;}
    if(source.cents===0){review('零金额记录仅保留，需核对','evidence');continue;}
    if(!explicit && !old?.transactionId && source.date<binding.startDate){review('首次接入前的历史记录，须先防重复核对');continue;}
    const unchangedReviewedLink=old?.transactionId&&old.applied&&fingerprint(old.source)===fingerprint(source)&&
      !(old.applied.sourceType==='statement_import'&&old.applied.sourceId===source.key);
    if(item.classificationOverride&&item.classificationOverride.fingerprint!==fingerprint(source)){
      if(!explicit&&old?.state==='applied'&&old.transactionId&&old.applied&&
        item.classificationOverride.fingerprint===fingerprint(old.source)&&
        equal(ledger.find(old.transactionId),old.applied)&&onlyPostingTimeChanged(old.source,source)){
        item.priorProjection??=fingerprint(old.source);
        item.classificationOverride={...item.classificationOverride,fingerprint:fingerprint(source)};
        item.state='applied';item.reason=undefined;
        report('skipped','银行仅修订入账时间，保留已确认收支和业务日期');continue;
      }
      review('用户确认性质后的来源已变化，须重新核对');continue;
    }
    // A rule miss is not a refusal. It can use a separate, confirmed category
    // rule, while ambiguous or unverified matches stay in the review queue.
    if (hasClassification && !explicit) {
      const proposed = classify();
      legacyMiss = !!proposed.unmatched;
      if (!legacyMiss) match = proposed;
    }
    const previouslyMatched = !explicit && !match && old?.transactionId && (old.appliedFromHold || previousRule(old) ||
      (hasClassification && (old.state === 'review' || !classify(old.source).unmatched)));
    if(!explicit&&old?.transactionId&&(match||previouslyMatched)){
      const retained=ledger.find(old.transactionId);
      if(!retained||!old.applied){review('原账目已被删除或缺少原核对快照，不自动重建');continue;}
      if(!equal(ledgerFields(retained),ledgerFields(old.applied))||classificationAnchor(source).fingerprint!==classificationAnchor(old.source).fingerprint||old.state==='review'){
        review('既有账目或银行来源发生变化，保留原账等待核对');continue;
      }
      item.state='applied';item.reason=undefined;report('skipped','已有关联或分类，保留原账');continue;
    }
    // No new rule is installed. Outside an authorized wage rule only an existing
    // Uber entry explicitly naming this new bank key may be linked. Never
    // repurpose a historic review, an existing ledger assignment or a legacy rule.
    if(!match && !explicit && !selectedReview && !old?.transactionId && !old?.classificationOverride &&
       deposits.candidate(source)) {
      if(old && (old.state!=='pending'||old.resolution||old.manualReviewFingerprint||old.recheckTicket)){
        review('原有工作入卡待核对保留，请按原来源编号单独预览确认',old.reviewCause||'evidence');continue;
      }
      if(legacyRulesFor(state,source).length){
        review('工作入卡与已有收入规则同时命中，请核对来源以免重复计薪');continue;
      }
      if(!deposits.preselected(source)){
        const check=cardDeposit();
        review(check.matched?'同日同额不能代替工资规则或本周预选来源编号，请逐笔预览工作入卡关联':check.reason,'evidence');
        continue;
      }
      match={action:'link-wage',reason:'本周工作入卡已指定该银行来源编号'};
      legacyMiss=false;
    }
    if(match){
      // The boundary is a previously reviewed source key, never a posting/date cutoff.
      // A successor waiting solely for its posting date can still discharge its hold.
      const completedHold=!!pendingSourceKey && old?.awaitingPostingKey===pendingSourceKey &&
        old.source.pendingId===source.pendingId && old.reviewCause==='evidence';
      if(old?.state==='review' && !selectedReview && !completedHold && match.ruleId &&
          ['income','expense','link-wage','preserve'].includes(match.action)){
        historicalReview={priorObservedAt:old.observedAt,ruleId:match.ruleId,revision:config!.revision,proposedAction:match.action};
        const reason='历史待核对保留，须按原来源编号单独预览并确认';
        match={...match,action:'review',reason};
        review(reason,old.reviewCause || 'evidence');
        continue;
      }
      if(match.action==='preserve'&&match.ruleId){
        if(!batch.coverage.complete){review('本批查询尚未完整，不自动处理资金流转','evidence');continue;}
        const counterpart=match.relatedSourceKey&&corroboration.get(match.relatedSourceKey);
        if(counterpart&&affectsLedger(counterpart)){
          review('资金流转的对端已关联收支或本批将计入收支，保留原账并核对两端净额');continue;
        }
        item.classificationPreservation={ruleId:match.ruleId,revision:config!.revision,fingerprint:classificationAnchor(source).fingerprint,relatedSourceKey:match.relatedSourceKey,
          ...(counterpart?{relatedFingerprint:classificationAnchor(counterpart).fingerprint}:{})};
        if(match.relatedSourceKey)preservedCounterparts.add(match.relatedSourceKey);
        item.state='applied';item.reason=match.reason;report('skipped',match.reason,'none','excluded');continue;
      }
      if(match.action==='link-wage'){
        if(!batch.coverage.complete||account.accountType!=='debit'){review('工作入卡须有完整查询及有效的借记卡绑定','evidence');continue;}
        const verified=cardDeposit();
        if(!verified.matched){review(verified.reason,'evidence');continue;}
        if(match.targetTransactionId && match.targetTransactionId!==verified.evidence.entryId){
          review('逐笔工资规则指定的记录与工作入卡编号不一致');continue;
        }
        const conflict=depositConflict(verified.evidence.entryId);
        if(conflict){review(conflict);continue;}
        item.state='applied';item.reason=verified.reason;item.weeklyCardIncomeLink=verified.evidence;
        report('updated',verified.reason,'linked');continue;
      }
      if(match.action!=='income'&&match.action!=='expense'){review(match.reason,match.reviewCause);continue;}
      if (match.action === 'expense' && (source.kind === 'transfer' || source.kind === 'settlement')) {
        review('原始流水标明转账或结算，不能仅凭商户名称计入支出','evidence');continue;
      }
      if((match.action==='income')!==(source.direction==='inflow')){review('分类方向与来源不一致');continue;}
    }
    if(!explicit&&preservedCounterparts.has(source.key)){review('此来源已作为保留资金流转的对端，须核对两端净额');continue;}
    const effectiveKind=item.classificationOverride?.kind||source.kind;
    if(!match&&['transfer','settlement','unknown'].includes(effectiveKind)&&explicit?.action!=='link'&&!unchangedReviewedLink){review('转账、UB结算或性质不明，不能自动计入收支','unclassified');continue;}
    // Only a new, unambiguous hold-to-posting transition can use the same
    // purchase evidence as the temporary spending view. Never promote a
    // historical review, a stale suggestion or a manually handled record.
    if(!match&&!explicit&&!selectedReview&&pendingSourceKey&&source.direction==='outflow'&&
        (!old||old.state==='pending'||old.awaitingPostingKey===pendingSourceKey)&&
        !old?.transactionId&&!old?.resolution&&!old?.classificationOverride&&!old?.recheckTicket&&
        !account.deleted&&account.active!==false&&state.bindings.filter(b=>b.sourceAccountId===source.accountId).length===1&&
        !legacyRulesFor(state,source).length) {
      const before=previousRecords.get(pendingSourceKey);
      const hold=predecessorKey ? observedHold : before?.source;
      if(hold&&hold.date>=binding.startDate&&(!before||before.state==='pending')&&
          !before?.resolution&&!before?.transactionId&&!before?.manualReviewFingerprint&&!before?.recheckTicket&&
          !before?.pendingSuggestion?.ruleId&&!legacyRulesFor(state,hold).length) {
        const original=classify(hold);
        const target=(original.unmatched||original.action==='none')&&verifiedPostedPurchase(user,source,hold);
        if(target) {
          if(overlapsPlan(plans,user.id,account.id,source,target)){
            review(planOverlapReason,'evidence');continue;
          }
          match={...target,action:'expense',reason:'银行正式扣款已核实待入账前身及消费类别'};
        }
      }
    }
    const legacyRules = !match && (!explicit || explicit.action === 'apply' && !explicit.category) ? legacyRulesFor(state, source) : [];
    if (legacyRules.length > 1) {review('多个旧分类规则同时命中，须核对来源');continue;}
    const rule=explicit?.category&&explicit?.projectId?{category:explicit.category,projectId:explicit.projectId}:
      match?classificationLedgerRule(user,match):legacyRules[0];
    let current=ledger.find(explicit?.action==='link'?explicit.transactionId:old?.transactionId);
    if(old?.transactionId&&!current){review('原账目已被删除，不自动重建');continue;}
    if(current&&old?.applied&&!equal(ledgerFields(current),ledgerFields(old.applied))){review('账目金额、日期或账户已手动修改，保留手动修改');continue;}
    // A replay has no new hold to retire. Recheck the subscription warning
    // against current plans without ever promoting a historical review.
    if (!current && !rule && !match && !explicit && !selectedReview && old?.state==='review' &&
        fingerprint(old.source)===fingerprint(source) && !old.resolution && !old.classificationOverride) {
      const target=observedHold ? verifiedPostedPurchase(user,source,observedHold)
        : old.reason===planOverlapReason ? purchaseCategory(user,source) : undefined;
      if (target && overlapsPlan(plans,user.id,account.id,source,target)) {
        review(planOverlapReason,'evidence');continue;
      }
    }
    if(!current && !rule){review(match?'规则对应的分类或项目无效或不唯一，须选择当前有效归属':'尚未确认该账户的分类与项目规则',match?'conflict':'unclassified');continue;}
    const type=source.direction==='inflow'?'income':'expense';
    if(current && current.type!==type){review('资金方向变化或关联类型不一致');continue;}
    const postingDate=match?.postedLocalDate||source.postedDate;
    const line={key:source.key,fingerprint:fingerprint(source),date:postingDate,amountCents:source.cents,accountId:account.id,merchant:source.description};
    if(explicit?.action==='link'){
      if(!current){review('所选原账目不存在');continue;}
      const used=(current.statementLines||[]).reduce((sum,l)=>sum+l.amountCents,0);
      if(current.statementLines?.some(l=>l.key===source.key)){report('skipped','已有关联');continue;}
      if(used+source.cents>Math.round(current.amount*100)){review('来源金额超过原账目未分配金额');continue;}
      if(current.assetAccountId&&current.assetAccountId!==account.id){review('原账目已有其他账户，需在交易中核对');continue;}
      current={...current,statementLines:[...(current.statementLines||[]),line]};
    } else if(current){
      if(old&&fingerprint(old.source)===fingerprint(source)){item.state='applied';item.reason=undefined;report('skipped');continue;}
      if(current.sourceType!=='statement_import'||current.sourceId!==source.key){review('关联的是原有账目，来源变化须重新核对');continue;}
      current={...current,amount:source.cents/100,date:source.date,assetDate:source.postedDate,statementLines:[line],
        description:current.description===old?.applied?.description?source.description:current.description,updatedAt:batch.fetchedAt};
    } else {
      const near=(date:string)=>[source.date,source.postedDate].some(d=>d&&Math.abs(Date.parse(date.slice(0,10))-Date.parse(d))<=3*86400000);
      if (ledger.occupied(bankLedgerId(user.id, source.key))) {
        review('银行来源对应的账目编号已被占用，保留原账等待核对');continue;
      }
      const suspected=ledger.some(source.cents,t=>{
        if(t.userId!==user.id||t.type!==type||!(Math.round(t.amount*100)===source.cents&&near(t.date)||t.statementLines?.some(l=>l.amountCents===source.cents&&near(l.date))))return false;
        // An independently confirmed bank bonus can be the exact amount of a day's driver earnings.
        if(match?.incomeType==='promotion'&&t.sourceType==='uber_daily'&&t.incomeClass==='labor'&&t.incomeType==='uber'&&
          !t.assetAccountId&&!t.statementLines?.length&&weeklyLedger?.userId===user.id&&weeklyLedger.daily?.some(day=>
            String(day.id)===t.sourceId&&day.date===t.date&&day.platform===t.platform&&t.originalCurrency==='USD'&&
            platformIncomeOf(day)===t.originalAmount))return false;
        // Explicit bank identities separate cards, and separate purchases returned together on one card.
        if((match||legacyMiss)&&t.sourceType==='statement_import'&&t.sourceId&&t.sourceId!==source.key){
          const other=records.get(t.sourceId);
          const otherBinding=other&&state.bindings.find(b=>b.sourceAccountId===other.source.accountId);
          if(other?.state==='applied'&&other.transactionId===t.id&&other.applied&&equal(t,other.applied)&&
            !bankRecordIdentityHold(state,other)&&otherBinding&&other.source.key===sourceKey(other.source.accountId,other.source.id)&&
            t.statementLines?.some(l=>l.key===other.key&&l.accountId===otherBinding.accountId)&&
            (otherBinding.accountId!==account.id||match&&other.source.accountId===source.accountId&&postedKeys.has(t.sourceId)))return false;
        }
        return true;
      });
      if(type==='income'&&!explicit&&match?.incomeType!=='interest'&&possibleRewardReceipts(rewardIndex,source).length){
        review('已有同日期同额的长期活动收益，须核实是奖励、独立收入还是账户转入');continue;
      }
      if(suspected && explicit?.action!=='apply'){review('附近日期存在同额账目，须确认新增或关联');continue;}
      if(!batch.coverage.complete&&!explicit){review('本批查询尚未完整，不自动新增','evidence');continue;}
      current={id:bankLedgerId(user.id,source.key),userId:user.id,type,amount:source.cents/100,date:match?.postedLocalDate||source.date,
        category:rule!.category,projectId:rule!.projectId,description:source.description,sourceType:'statement_import',sourceId:source.key,
        assetAccountId:account.id,assetDate:postingDate,statementLines:[line],createdAt:batch.fetchedAt,
        ...(type==='income'?{incomeClass:'extra' as const,incomeType:match?.incomeType||(source.kind==='interest'?'interest' as const:'other_extra' as const)}:{})};
    }
    try{current=normalizeTransaction(current,user);}catch(error){review(String(error.message||error));continue;}
    const found=!!ledger.find(current.id);
    ledger.store(current);
    item.state='applied';item.reason=undefined;item.transactionId=current.id;item.applied=structuredClone(current);
    if (match?.ruleId) item.appliedRuleId = match.ruleId;
    if (match?.action==='expense' && !match.ruleId && pendingSourceKey) item.appliedFromHold=true;
    delete item.classificationPreservation;
    report(found?'updated':'added',match?.reason,explicit?.action==='link'?'linked':found?'updated':'added');
    if(explicit?.learn&&source.category&&rule){state.rules=state.rules.filter(r=>!(r.sourceAccountId===source.accountId&&r.sourceCategory===source.category&&r.direction===source.direction));state.rules.push({sourceAccountId:source.accountId,sourceCategory:source.category,direction:source.direction,...rule});}
  }
  if(decision){
    const reviewed=records.get(decision.key);
    if(reviewed&&['applied','ignored'].includes(reviewed.state)){delete reviewed.manualReviewFingerprint;delete reviewed.recheckTicket;}
  }
  state.records=[...records.values()];if(!state.lastFetchedAt||Date.parse(batch.fetchedAt)>=Date.parse(state.lastFetchedAt)){state.lastFetchedAt=batch.fetchedAt;state.freshness=batch.coverage.freshness;}
  const uberDeposits=deposits.receipt(details);
  return {state,rows,financeAccounts:synced.financeAccounts,result:{...counts,...(uberDeposits ? {uberDeposits} : {}),outcomeCounts,accountSync:synced.result,status:counts.review||counts.pending||counts.failed||synced.result.issues.length?'needs_review':'completed'} as BankResult,details};
}
