import type {Transaction,User} from '../types';
import type {BankBinding,BankImportState,BankRecord} from './bankImportState';
import {normalizedSavedSource,sourceKey,validSourceDate,type SourceBatch,type SourceTransaction} from './bankSourceAdapter';

/** Evidence for one bank-issued transition only. Never change the account binding or source keys. */
export interface ReconnectPosting {
  accountId:string;
  canonicalSourceAccountId:string;
  pendingKey:string;
  postedKey:string;
}

function connectedBinding(state:BankImportState,id:string) {
  const links=state.bindings.filter(b=>b.sourceAccountId===id);
  const link=links[0], root=link?.canonicalSourceAccountId;
  if(links.length!==1||!root||root===id||!validSourceDate(link.startDate))return;
  const originals=state.bindings.filter(b=>b.sourceAccountId===root);
  if(originals.length!==1||originals[0].accountId!==link.accountId||originals[0].canonicalSourceAccountId||
      state.accountSync?.issues.some(i=>i.blocksTransactions&&(i.sourceAccountId===root||i.sourceAccountId===id)))return;
  const feed=state.accounts.find(a=>a.id===id), original=state.accounts.find(a=>a.id===root);
  const persistent=feed?.raw.persistent_account_id;
  if(!feed||!original||typeof persistent!=='string'||!persistent.trim()||original.raw.persistent_account_id!==persistent||
      feed.institution.trim().toLowerCase()!==original.institution.trim().toLowerCase()||
      (feed.type==='credit')!==(original.type==='credit'))return;
  return link;
}

function validPair(hold:SourceTransaction,posted:SourceTransaction,binding:BankBinding) {
  return hold.pending&&!hold.pendingId&&!posted.pending&&!!posted.postedDate&&posted.pendingId===hold.id&&
    posted.id!==hold.id&&hold.accountId===posted.accountId&&posted.accountId===binding.sourceAccountId&&
    hold.direction===posted.direction&&hold.date>=binding.startDate&&posted.date>=binding.startDate&&
    hold.date<=posted.postedDate&&[hold,posted].every(cleanObservation);
}

const flagged=['reversal_of_transaction_id','refund_of_transaction_id','original_transaction_id',
  'is_refund','is_reversal','chargeback','risk_hold','is_disputed','is_fraud'];
function cleanObservation(s:SourceTransaction){
  return normalizedSavedSource(s)&&!flagged.some(field=>s.raw[field]);
}

function competing(other:SourceTransaction,posted:SourceTransaction,feeds:string[]){
  return feeds.includes(other.accountId)&&(
    other.id===posted.id&&other.key!==posted.key||
    other.id===posted.pendingId&&other.key!==sourceKey(posted.accountId,posted.pendingId!)||
    other.pendingId===posted.pendingId&&other.key!==posted.key||other.pendingId===posted.id);
}

/** Recheck both saved sides on readback and on explicit review, including after an account rebind. */
export function verifiedReconnectBinding(state:BankImportState,record:BankRecord) {
  const proof=record.reconnectPosting;
  if(!proof||record.identityHold||record.key!==record.source.key)return;
  const link=connectedBinding(state,record.source.accountId);
  if(!link||link.accountId!==proof.accountId||link.canonicalSourceAccountId!==proof.canonicalSourceAccountId)return;
  const holds=state.records.filter(r=>r.key===proof.pendingKey);
  const posts=state.records.filter(r=>r.key===proof.postedKey);
  if(holds.length!==1||posts.length!==1)return;
  const hold=holds[0], post=posts[0];
  if(hold.state!=='replaced'||hold.identityHold||post.identityHold||post.state==='replaced'||
      record.key!==(record.source.pending?hold.key:post.key)||!validPair(hold.source,post.source,link)||
      ![hold,post].every(r=>r.key===r.source.key&&r.reconnectPosting?.postedKey===post.key&&
        r.reconnectPosting.pendingKey===hold.key&&r.reconnectPosting.accountId===link.accountId&&
        r.reconnectPosting.canonicalSourceAccountId===link.canonicalSourceAccountId))return;
  const feeds=state.bindings.filter(b=>b.accountId===link.accountId).map(b=>b.sourceAccountId);
  if(state.records.some(r=>competing(r.source,post.source,feeds)))return;
  return {...link,canonicalSourceAccountId:undefined};
}

// Only a bare reconnection quarantine can be retired. User decisions, links and unrelated reviews survive.
function onlyIdentityHold(record:BankRecord,link:BankBinding) {
  return record.state==='review'&&record.key===record.source.key&&record.reviewCause==='identity_hold'&&
    record.identityHold?.reason==='reconnected_source'&&record.identityHold.sourceAccountId===link.sourceAccountId&&
    record.identityHold.canonicalSourceAccountId===link.canonicalSourceAccountId&&
    Object.keys(record).every(k=>['key','source','observedAt','state','identityHold','reviewCause','reason'].includes(k));
}

/** Called on the private staged copy, before registration of pending successors. */
export function stageReconnectPostings(user:User,state:BankImportState,batch:SourceBatch,rows:Transaction[],
  previous:Map<string,BankRecord>,comparison:(s:SourceTransaction)=>string) {
  const grants=new Map<string,{proof:ReconnectPosting;binding:BankBinding}>();
  if(!state.bindings.some(b=>b.canonicalSourceAccountId))return grants;
  const records=new Map(state.records.map(r=>[r.key,r]));
  const incoming=new Map(batch.transactions.map(s=>[s.key,s]));
  const all=[...state.records.map(r=>r.source),...batch.transactions];
  const active=(link:BankBinding)=>{
    const targets=user.financeAccounts?.filter(a=>a.id===link.accountId)||[];
    return targets.length===1&&!targets[0].deleted&&targets[0].active!==false&&
      (targets[0].accountType==='credit')===(state.accounts.find(a=>a.id===link.sourceAccountId)?.type==='credit');
  };
  const same=(prior:SourceTransaction,next:SourceTransaction)=>comparison(prior)===comparison(next)&&
    ['transfer_transaction_id','transfer_to_account_id','transfer_counterparty_entity_id'].every(k=>(prior.raw[k]??null)===(next.raw[k]??null));
  const occupied=new Set<string>();
  for(const row of rows)if(row.userId===user.id){
    if(row.sourceId)occupied.add(row.sourceId);
    for(const line of row.statementLines||[])occupied.add(line.key);
  }
  for(const job of user.financeStatementImports||[])for(const source of job.sources)occupied.add(source.key);
  for(const t of user.financeAccountTransfers||[])for(const key of t.sourceKeys||[])occupied.add(key);
  for(const s of batch.transactions){
    const prior=records.get(s.key);
    const proof=prior?.reconnectPosting;
    if(prior&&proof){
      const binding=verifiedReconnectBinding(state,prior);
      if(binding&&active(binding)&&same(prior.source,s)&&cleanObservation(s))grants.set(s.key,{proof,binding});
      continue;
    }
    if(s.pending||!s.postedDate||!s.pendingId||!batch.coverage.complete)continue;
    const pendingKey=sourceKey(s.accountId,s.pendingId), hold=records.get(pendingKey);
    const observed=incoming.get(pendingKey), pending=hold?.source||observed;
    if(!pending||hold&&!hold.identityHold)continue;
    const link=connectedBinding(state,s.accountId);
    if(!link||!active(link)||hold&&!onlyIdentityHold(hold,link)||!validPair(pending,s,link))continue;
    if(hold&&observed&&(!validPair(observed,s,link)||!same(normalizedSavedSource(pending)!,observed)))continue;
    if(prior&&(!onlyIdentityHold(prior,link)||!validPair(pending,prior.source,link)||!same(normalizedSavedSource(prior.source)!,s)))continue;
    if(![hold,prior].every(r=>!r||Date.parse(r.observedAt)<=Date.parse(batch.fetchedAt)))continue;
    const feeds=state.bindings.filter(b=>b.accountId===link.accountId).map(b=>b.sourceAccountId);
    // An older alias, duplicate successor or a prior ledger claim makes the pair ambiguous.
    if(state.records.filter(r=>r.key===pendingKey||r.key===s.key).length!==Number(!!hold)+Number(!!prior)||
      all.some(other=>competing(other,s,feeds))||
      [s.id,s.pendingId].some(id=>occupied.has('provider-unverified:'+id)||feeds.some(feed=>occupied.has(sourceKey(feed,id)))))continue;
    const grant={proof:{accountId:link.accountId,canonicalSourceAccountId:link.canonicalSourceAccountId!,pendingKey,postedKey:s.key},
      binding:{...link,canonicalSourceAccountId:undefined}};
    grants.set(s.key,grant);
    grants.set(pendingKey,grant);
    for(const record of [hold,prior]){
      if(!record)continue;
      delete record.identityHold;
      delete record.reviewCause;
      delete record.reason;
      record.source=normalizedSavedSource(record.source)!;
      record.reconnectPosting=grant.proof;
    }
    if(hold){
      hold.state='pending';
      previous.set(pendingKey,{...hold});
    }
  }
  return grants;
}
