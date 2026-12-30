import type {User,Transaction} from '../types';
import {classificationAnchor} from './bankClassificationRules';
import {financeCategory,normalizedSavedSource, type SourceTransaction} from './bankSourceAdapter';
import type {BankRecord,BankImportState} from './bankImportState';
export type PriorEvidence={records:BankRecord[];rows:Transaction[];bindings:BankImportState['bindings']};
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function canonical(raw:SourceTransaction['raw']){
 const obj={...raw};
 for(const field of ['detailed','primary','confidence_level'] as const){
   const key='personal_finance_category_'+field;
   const value=financeCategory(raw,field);
   if(value==null)delete obj[key];else obj[key]=value;
 }
 return Object.entries(obj).sort(([a],[b])=>a<b?-1:a>b?1:0);
}
export function onlyPostingTimeChanged(a:SourceTransaction,b:SourceTransaction) {
 if(a.pending||b.pending||!a.postedDate||!b.postedDate||a.raw.posted_datetime===b.raw.posted_datetime||
   !normalizedSavedSource(a)||!normalizedSavedSource(b))return false;
 const omit=(s:SourceTransaction)=>canonical(s.raw).filter(([k])=>k!=='posted_datetime');
 return equal(omit(a),omit(b))&&classificationAnchor({...b,postedDate:a.postedDate,raw:{...b.raw,posted_datetime:a.raw.posted_datetime}}).fingerprint===classificationAnchor(a).fingerprint;
}
function nestedOnly(s:SourceTransaction){
 return !!s.raw.personal_finance_category&&s.raw.personal_finance_category_detailed==null&&s.raw.personal_finance_category_primary==null;
}
function decision({source,observedAt,state,reason,reviewCause,ignoredEvidenceConflict,...rest}:BankRecord){return rest}
export function restoreProjections(state:BankImportState,rows:Transaction[],before:PriorEvidence){
 const prior=new Map(before.records.map(r=>[r.key,r]));
 const live=new Map(rows.map(t=>[t.id,t])),saved=new Map(before.rows.map(t=>[t.id,t]));
 const restored:string[]=[];
 if(live.size!==rows.length||saved.size!==before.rows.length||prior.size!==before.records.length||
   new Set(state.records.map(r=>r.key)).size!==state.records.length)return restored;
 for(const r of state.records){
   const old=prior.get(r.key);if(!old||old.identityHold||old.ignoredEvidenceConflict||r.identityHold||
      old.manualReviewFingerprint||r.recheckTicket||!equal(decision(r),decision(old)))continue;
   const a=old.source,b=r.source;
   const binding=(v:PriorEvidence|BankImportState)=>v.bindings.filter(t=>t.sourceAccountId===a.accountId);
   if(binding(state).length!==1||!equal(binding(state),binding(before))||a.pending||b.pending||
      a.key!==r.key||b.key!==r.key||!normalizedSavedSource(a)||!normalizedSavedSource(b))continue;
   if(r.transactionId&&(!live.has(r.transactionId)||!equal(live.get(r.transactionId),saved.get(r.transactionId))))continue;
   if(old.state==='applied'&&r.state==='review'&&!r.ignoredEvidenceConflict&&nestedOnly(b)&&!nestedOnly(a)){
     const normalized=normalizedSavedSource(b)!;
     if(!equal(canonical(a.raw),canonical(b.raw))||classificationAnchor(normalized).fingerprint!==classificationAnchor(a).fingerprint||
       classificationAnchor(b).fingerprint===classificationAnchor(a).fingerprint)continue;
     // Only restore the prior decision. Keep the newly observed provider record.
     r.source=normalized;
   }else if(old.state==='ignored'&&r.state==='ignored'&&r.ignoredEvidenceConflict&&equal(a,b)&&!nestedOnly(a)){
     // Older versions kept the prior source and stored only the conflicting fingerprint.
     // Recover it only when the exact old parser output is reproducible from nested evidence.
     const raw={...a.raw};
     for(const field of ['detailed','primary','confidence_level'])delete raw['personal_finance_category_'+field];
     const legacy={...a,raw,category:'',kind:a.kind==='settlement'?'settlement' as const:
       raw.transfer_transaction_id||raw.transfer_to_account_id?'transfer' as const:'unknown' as const};
     const normalized=normalizedSavedSource(legacy);
     if(!normalized||!raw.personal_finance_category||classificationAnchor(normalized).fingerprint!==classificationAnchor(a).fingerprint||
       classificationAnchor(legacy).fingerprint===classificationAnchor(a).fingerprint||
       classificationAnchor(legacy).fingerprint!==r.ignoredEvidenceConflict.fingerprint)continue;
     delete r.ignoredEvidenceConflict;
   }else continue;
   r.state=old.state;
   if(old.reason===undefined)delete r.reason;else r.reason=old.reason;
   delete r.reviewCause;
   restored.push(r.key);
 }
 return restored;
}
export async function prepareProjectionRepair(user:User,ledger:Transaction[]){
 const s=user.bankImport, read=globalThis.window?.katanos?.bankImportReadPriorState;
 if(!s||s.projectionRepair||!read||!s.records.some(r=>r.ignoredEvidenceConflict||r.state==='review'&&r.transactionId&&nestedOnly(r.source)))return user;
 const evidence=s.jobs.at(-1)?.result.backup;
 if(!evidence)return user;
 const prior=await read({userId:user.id,evidence});
 if(!prior)return null;
 const next=structuredClone(s);
 const restored=restoreProjections(next,ledger.filter(l=>l.userId===user.id),prior);
 next.projectionRepair={evidence:evidence.digest,restored};
 return {...user,bankImport:next};
}
