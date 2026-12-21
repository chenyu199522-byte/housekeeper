import {bankRecordIdentityHold, type BankImportDetail, type BankImportState} from './bankImportState';

/** Counts are per source, never dollars. Reasons partition the outstanding review stock. */
export function bankInventory(state?:BankImportState) {
  const counts={review:0,pending:0,identityHold:0,unclassified:0,insufficientEvidence:0,conflict:0,unspecified:0};
  if (!state) return counts;
  for (const record of state.records) {
    if (record.state==='pending') counts.pending++;
    if (record.state!=='review' && !record.ignoredEvidenceConflict) continue;
    counts.review++;
    if (bankRecordIdentityHold(state,record)) counts.identityHold++;
    else if (record.reviewCause==='unclassified') counts.unclassified++;
    else if (record.reviewCause==='evidence') counts.insufficientEvidence++;
    else if (record.reviewCause==='conflict'||record.ignoredEvidenceConflict) counts.conflict++;
    // rc.12 records predate structured causes. Do not infer a business decision from their prose.
    else counts.unspecified++;
  }
  return counts;
}

export function bankSettlement(previous:BankImportState|undefined, state:BankImportState, details:BankImportDetail[], complete:boolean) {
  const before=bankInventory(previous), after=bankInventory(state);
  const delta={...after};
  for (const key of Object.keys(after) as (keyof typeof after)[]) delta[key]-=before[key];
  return {
    schemaVersion:1, replayed:false,
    actualAdded:details.filter(d=>d.ledgerEffect==='added').length,
    updated:details.filter(d=>d.ledgerEffect==='updated').length,
    linked:details.filter(d=>d.ledgerEffect==='linked').length,
    duplicated:details.filter(d=>d.accountingOutcome==='duplicate').length,
    pendingReplaced:details.filter(d=>d.pendingReplaced).length,
    historicalHeld:details.filter(d=>d.historicalReview).length,
    before,after,delta,complete,
    closed:complete && !after.review && !after.pending && !state.accountSync?.issues.length &&
      !details.some(d=>d.result==='failed'||d.result==='review'||d.accountingOutcome==='skipped'),
  };
}
