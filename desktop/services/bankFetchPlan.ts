import type {BankImportState, BankResult} from './bankImportState';
import {sourceKey,validSourceDate, type SourceBatch} from './bankSourceAdapter';
import {californiaCalendarDay} from './bankClassificationRules';

export interface BankFetchSettings { windowDays:number; monthlyReconciliation:boolean }
export interface BankFetchProgress {
  sourceAccountId:string;
  historyStartDate:string;
  lastCompleteDate:string;
  lastFullDate?:string;
  participating?:true;
}
const timeZone='America/Los_Angeles';
const shift=(date:string,n:number)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const earliest=(a:string,b:string)=>a<b?a:b;
const defaults:BankFetchSettings={windowDays:7,monthlyReconciliation:true};
export function validBankFetchSettings(settings:BankFetchSettings) {
  return !!settings && Number.isInteger(settings.windowDays) && settings.windowDays>=1 && settings.windowDays<=365 &&
    typeof settings.monthlyReconciliation==='boolean' && Object.keys(settings).every(k=>k==='windowDays'||k==='monthlyReconciliation');
}
export function bankFetchSettings(state:BankImportState) {
  return validBankFetchSettings(state.fetchSettings)?state.fetchSettings:defaults;
}

function sourceGroups(state:BankImportState,accountId?:string) {
  return new Map(state.bindings.filter(b=>!accountId||b.accountId===accountId)
    .map(b=>[b.sourceAccountId,b.canonicalSourceAccountId||b.sourceAccountId]));
}
type Progress=Map<string,BankFetchProgress>;
function includeRange(progress:Progress,sourceAccountId:string,from:string,to:string) {
  const previous=progress.get(sourceAccountId);
  const historyStartDate=previous?earliest(previous.historyStartDate,from):from;
  // A later isolated export cannot bridge an unobserved interval.
  const lastCompleteDate=!previous || from<=shift(previous.lastCompleteDate,1) && to>previous.lastCompleteDate
    ?to:previous.lastCompleteDate;
  let lastFullDate=previous?.historyStartDate===historyStartDate?previous.lastFullDate:undefined;
  if(from===historyStartDate && (!lastFullDate||to>lastFullDate))lastFullDate=to;
  progress.set(sourceAccountId,{sourceAccountId,historyStartDate,lastCompleteDate,lastFullDate,participating:previous?.participating});
}

function activeGroups(progress:Progress,ids:Set<string>) {
  // Keep retired bindings and their historical start. Only the groups returned
  // by the current full feed govern the next daily request.
  for(const [id,p] of progress)progress.set(id,{...p,participating:ids.has(id)?true:undefined});
}

// Old desktop receipts predate the per-source checkpoint. Use the entire saved
// history, never the 20-job status projection, lastFetchedAt, or the activation day.
function savedProgress(state:BankImportState):Progress {
  if(state.fetchProgress)return new Map(state.fetchProgress.map(p=>[p.sourceAccountId,p]));
  const progress:Progress=new Map(),groups=sourceGroups(state);
  let latest:SourceBatch['coverage']|undefined;
  const active=new Set<string>();
  for(const {result} of state.jobs){
    const range=result.coverage;
    if(!range?.complete || !validSourceDate(range.from) || !validSourceDate(range.to) || range.to<range.from ||
      !['completed','needs_review'].includes(result.status) || result.failed ||
      result.accountSync?.issues.some(issue=>issue.blocksTransactions))continue;
    // Old single-row, single-day approvals were also stored as jobs.
    if(range.from===range.to && result.details?.length===1)continue;
    const ids=new Set(result.details?.map(d=>groups.get(d.sourceAccountId)).filter(Boolean));
    if(!latest||range.to>latest.to){
      latest=range;
      active.clear();
    }
    for(const id of ids.size?ids:new Set(groups.size?groups.values():[''])){
      includeRange(progress,id,range.from,range.to);
      if(range.to===latest.to)active.add(id);
    }
  }
  if(latest){
    // Legacy desktop files kept transactions but no account list on the job.
    // An observed account can legitimately have zero rows in the final file.
    for(const account of state.accounts){
      const id=groups.get(account.id),at=Date.parse(account.observedAt||'');
      if(id&&Number.isFinite(at)&&californiaCalendarDay(at)===latest.to){
        active.add(id);
        includeRange(progress,id,latest.from,latest.to);
      }
    }
    activeGroups(progress,active);
  }
  return progress;
}

/** Called on a staged copy only. Its checkpoint and the receipt commit atomically.
 * Individual decisions and previews never advance coverage. */
export function bankFetchCheckpoint(state:BankImportState,batch?:SourceBatch,result?:BankResult,singleAccount=false) {
  const progress=savedProgress(state);
  if(batch?.coverage.complete && result && !result.failed){
    const groups=sourceGroups(state),blocked=new Set(result.accountSync?.issues.filter(i=>i.blocksTransactions).map(i=>i.sourceAccountId));
    const through=earliest(batch.coverage.to,californiaCalendarDay(Date.parse(batch.fetchedAt)));
    const active=new Set<string>();
    for(const source of batch.accounts){
      const id=groups.get(source.id);
      if(id && !blocked.has(source.id) && batch.coverage.from<=through){
        active.add(id);
        includeRange(progress,id,batch.coverage.from,through);
      }
    }
    if(active.size&&!singleAccount&&!blocked.size)activeGroups(progress,active);
    else if(singleAccount&&[...progress.values()].some(p=>p.participating)){
      for(const id of active)progress.get(id)!.participating=true;
    }
  }
  return [...progress.values()];
}

/** Read-only guidance for the provider query. Does not limit local record lookups. */
export function bankFetchPlan(state:BankImportState,now=new Date(),accountId?:string) {
  const endDate=californiaCalendarDay(now.getTime()),month=endDate.slice(0,7),groups=sourceGroups(state,accountId);
  const {windowDays,monthlyReconciliation}=bankFetchSettings(state);
  const progress=savedProgress(state);
  const participants=accountId?[]:[...progress.values()].filter(p=>p.participating&&groups.has(p.sourceAccountId)).map(p=>p.sourceAccountId);
  const ids=new Set(participants.length?participants:groups.size?groups.values():accountId?[]:['']);
  let historyStartDate:string|null=null,lastCompleteDate:string|null=null;
  const remember=(date:string)=>{
    if(validSourceDate(date)&&date<=endDate)historyStartDate=historyStartDate?earliest(historyStartDate,date):date;
  };
  let initial=!ids.size,monthly=false;
  for(const b of state.bindings){
    const id=groups.get(b.sourceAccountId);
    if(!id)continue;
    remember(b.startDate);
    const start=progress.get(id)?.historyStartDate;
    if(start)remember(start);
    if(ids.has(id)&&start>b.startDate)monthly=true;
  }
  for(const id of ids){
    const saved=progress.get(id);
    if(!saved){initial=true;continue;}
    remember(saved.historyStartDate);
    if(!validSourceDate(saved.lastCompleteDate)||saved.lastCompleteDate>endDate){initial=true;continue;}
    lastCompleteDate=lastCompleteDate?earliest(lastCompleteDate,saved.lastCompleteDate):saved.lastCompleteDate;
    if(saved.lastFullDate?.slice(0,7)!==month || saved.lastFullDate>endDate)monthly=true;
  }
  const pending=new Map<string,{sourceAccountId:string;transactionId:string;date:string}>();
  const posted=new Map<string,Set<string>>();
  for(const {source,state:status} of state.records){
    if((accountId||groups.size)&&!groups.has(source.accountId))continue;
    if(historyStartDate && source.date<historyStartDate)remember(source.date);
    const original=source.raw?.account_id;
    const sourceAccountId=typeof original==='string' && groups.has(original) && groups.get(original)===groups.get(source.accountId)
      ?original:source.accountId;
    if(!source.pending){
      if(source.postedDate&&source.raw?.pending===false&&source.raw?.transaction_id===source.id){
        for(const id of [source.id,source.raw.pending_transaction_id]){
          if(typeof id!=='string'||!id)continue;
          const key=sourceKey(sourceAccountId,id);
          if(!posted.has(key))posted.set(key,new Set());
          posted.get(key)!.add(source.id);
        }
      }
      continue;
    }
    if(status==='replaced'||status==='ignored')continue;
    const key=sourceKey(sourceAccountId,source.id);
    if(!pending.has(key)||pending.get(key)!.date>source.date)
      pending.set(key,{sourceAccountId,transactionId:source.id,date:source.date});
  }
  if(initial)lastCompleteDate=null;
  const reason=!lastCompleteDate?'initial':monthlyReconciliation&&monthly?'monthly':
    lastCompleteDate<shift(endDate,-1)?'catch_up':'rolling';
  let startDate=historyStartDate;
  if(reason==='rolling'||reason==='catch_up'){
    const proposed=shift(reason==='rolling'?endDate:lastCompleteDate,1-windowDays);
    if(!startDate||proposed>startDate)startDate=proposed;
  }
  // A long-lived authorization must not turn every refresh into a full export.
  // Look up exact identities separately. Never infer settlement from absence.
  // A unique successor already held locally needs no external query, even if
  // the ledger still requires a decision. This does not resolve that review.
  const olderPending=[...pending].filter(([key,p])=>startDate&&p.date<startDate&&posted.get(key)?.size!==1).map(([,p])=>p);
  const oldestPendingDate=[...pending.values()].reduce<string|null>((date,p)=>date?earliest(date,p.date):p.date,null);
  return {startDate,endDate,reason,windowDays,monthlyReconciliation,timeZone,historyStartDate,lastCompleteDate,
    oldestPendingDate,olderPending,olderPendingCount:olderPending.length,
    olderPendingLookupFields:olderPending.length?['transaction_id','pending_transaction_id']:[]};
}
