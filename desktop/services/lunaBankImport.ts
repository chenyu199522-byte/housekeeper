import type {Transaction, User} from '../types';
import {emptyBankState, reconcileBankBatch} from './bankImportState';
import {bankSettlement} from './bankSettlement';
import {parseFinancesExport, type SourceAccount} from './bankSourceAdapter';
import {parseBankSnapshot} from './financeBankSync';
import {bankSpendingPreview} from './financeBankSpending';
import {PERSONAL_PROJECT} from './financeCategories';

function requirePreview(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}

function expenseTotal(rows: readonly Transaction[]) {
  let cents=0;
  for (const row of rows) {
    if (row.type !== 'expense') continue;
    cents+=Math.round(row.amount*100);
    requirePreview(Number.isSafeInteger(cents),'Expense total exceeds the preview limit.');
  }
  return cents;
}

// Always start with a fresh in-memory ledger. Do not accept a current profile,
// prior state, decisions, mappings or pre-normalized source records from stdin.
export function simulateLunaBankImport(input: unknown) {
  requirePreview(input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).length === 1 && Object.hasOwn(input,'batches'),'Send only {batches:[…]}.');
  const {batches} = input as {batches:unknown};
  requirePreview(Array.isArray(batches) && batches.length && batches.length <= 12,
    'Supply 1–12 Finances transaction exports in observation order.');
  const sources = new Map<string,SourceAccount>();
  let count=0, last=-Infinity;
  const parsed=batches.map(raw=>{
    requirePreview(Array.isArray(raw?.accounts) && raw.accounts.length && raw.accounts.length<=16 &&
      Array.isArray(raw?.transactions) && (count+=raw.transactions.length)<=250,
      'Supply up to 16 source accounts and 250 transaction observations total.');
    const batch=parseFinancesExport(raw);
    requirePreview(Date.parse(batch.fetchedAt)>=last,'Batches must be in fetched_at order.');
    last=Date.parse(batch.fetchedAt);
    for (const account of batch.accounts) {
      parseBankSnapshot(account,batch.fetchedAt);
      const prior=sources.get(account.id);
      requirePreview(!prior || (prior.type===account.type && prior.institution===account.institution),
        'The source account type or institution changed.');
      sources.set(account.id,account);
      requirePreview(sources.size<=16,'Too many source accounts.');
    }
    return batch;
  });
  const openingDate=parsed.map(batch=>batch.coverage.from).sort()[0];
  const state=emptyBankState();
  state.enabled=true;
  const user:User={
    id:'luna-isolated-preview', username:'Offline preview', currency:'USD', bankImport:state,
    financeAccounts:[...sources.values()].map((source,index)=>{
      const id='preview-'+index;
      state.bindings.push({sourceAccountId:source.id,accountId:id,startDate:openingDate});
      return {id,name:id,accountType:source.type==='credit'?'credit':'debit',active:true,
        openingDate,openingBalanceCents:0,openingBalanceKnown:false};
    }),
    financeProjects:[{id:PERSONAL_PROJECT,name:'Personal',role:'personal',active:true,order:0}],
    financeCategoryDefinitions:['Dining','Car wash','Auto services'].map((name,order)=>({
      id:'preview-category-'+order,name,active:true,order,
    })),
  };
  let ledger:Transaction[]=[];
  const steps=parsed.map(batch=>{
    // Same evidence, posting, replacement, classification and duplicate checks
    // as the desktop. No native backup hooks, writes, or external profile.
    const before=user.bankImport;
    const prepared=reconcileBankBatch(user,ledger,batch);
    user.bankImport=prepared.state;
    user.financeAccounts=prepared.financeAccounts;
    ledger=prepared.rows;
    const settlement=bankSettlement(before,prepared.state,prepared.details,batch.coverage.complete);
    const spending=bankSpendingPreview(user,ledger);
    const temporary=spending.filter(row=>row.bankSpendingStatus==='pending');
    // Only reduce the simulated posted total for credits linked to that ledger.
    // Refunds against purchases still under review have no posted debit to offset.
    const postedIds=new Set(ledger.filter(r=>r.type==='expense').map(r=>r.id));
    const refunds=spending.filter(row=>row.bankSpendingStatus==='refund'&&row.refundFor&&postedIds.has(row.refundFor.transactionId));
    const postedExpenseCents=expenseTotal(ledger), confirmedRefundCents=Math.abs(expenseTotal(refunds));
    const records=prepared.state.records.map(record=>({
      sourceAccountId:record.source.accountId,sourceId:record.source.id,pendingId:record.source.pendingId,
      state:record.state,sourcePending:record.source.pending,wasPending:record.wasPending,
      date:record.source.date,postedDate:record.source.postedDate,amountCents:record.source.cents,
      direction:record.source.direction,observedAt:record.observedAt,reviewCause:record.reviewCause,
    }));
    return {fetchedAt:batch.fetchedAt,settlement,records,pending:settlement.after.pending,
      posted:ledger.length,review:settlement.after.review,pendingExpenseCents:expenseTotal(temporary),
      postedExpenseCents,refundCount:refunds.length,confirmedRefundCents,netExpenseCents:postedExpenseCents-confirmedRefundCents};
  });
  return {simulation:true,persisted:false,steps};
}
