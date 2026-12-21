// Never re-report the original file's effects as this execution's new changes.
// Keep the stored receipt immutable. A replay has no current inventory observation.
export function replayedBankResult(receipt) {
  const original = receipt.settlement;
  // Weekly totals remain an as-of snapshot. No links were written by this retry.
  if (receipt.uberDeposits) receipt={...receipt,uberDeposits:{...receipt.uberDeposits,
    linked:0,retained:0,review:0,pending:0,inventoryAsOf:'original-receipt'}};
  if (!original) return {...receipt,replayed:true,settlement:{
    schemaVersion:1,replayed:true,actualAdded:0,updated:0,linked:0,pendingReplaced:0,
    duplicated:0,historicalHeld:0,closed:null,inventoryAsOf:'unavailable',
  }};
  return {...receipt,replayed:true,settlement:{...original,replayed:true,
    actualAdded:0,updated:0,linked:0,duplicated:0,pendingReplaced:0,historicalHeld:0,closed:null,
    before:original.after,inventoryAsOf:'original-receipt',
    delta:Object.fromEntries(Object.keys(original.delta).map(k=>[k,0])),
  }};
}
