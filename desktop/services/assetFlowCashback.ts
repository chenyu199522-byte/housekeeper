import type {Transaction,User} from '../types';
import {bankRecordIdentityHold,bankSourceFingerprint,type BankRecord} from './bankImportState';
import {bankLedgerId} from './bankLedgerIndex';
import {matchesOriginalTransaction} from './bankSourceAdapter';
import {prepareBankClassification,validBankClassificationRule} from './bankClassificationRules';
import {getFinanceCategoryLabel} from './financeCategories';

/** Display only. Never recategorize historical transactions, replay an import or
 * change the bank rule. Old Reward credits were filed under generic cashback.
 * Limit the alias to the confirmed product rule's own account and source. */
export function chargingRewardIds(user:User,rows:readonly Transaction[]):Set<string> {
  const ids=new Set<string>(), bank=user.bankImport;
  const config=bank?.classification;
  if(!bank||!config||config.schemaVersion!==1||!Array.isArray(config.rules))return ids;
  const scopes=config.rules.filter(r=>r.enabled&&r.preset==='uber-reward'&&!r.anchor&&
    validBankClassificationRule(r)&&r.category&&getFinanceCategoryLabel(r.category,'zh',user)==='充电返现');
  if(!scopes.length)return ids;
  const classify=prepareBankClassification(config);
  const unique=new Map<string,BankRecord|null>(), ledger=new Map<string,Transaction|null>();
  const seen=new Set<string>(),duplicates=new Set<string>();
  const rowIds=new Set<string>(),duplicateIds=new Set<string>();
  for(const record of bank.records) {
    if(record.transactionId)unique.set(record.transactionId,unique.has(record.transactionId)?null:record);
    for(const key of new Set([record.key,record.source?.key])) {
      if(!key)continue;
      if(seen.has(key))duplicates.add(key);
      seen.add(key);
    }
  }
  for(const tx of rows) {
    if(tx.userId!==user.id)continue;
    if(rowIds.has(tx.id))duplicateIds.add(tx.id);
    rowIds.add(tx.id);
    for(const key of new Set([tx.sourceId,...(tx.statementLines??[]).map(s=>s.key)])) {
      if(key&&seen.has(key))ledger.set(key,ledger.has(key)?null:tx);
    }
  }
  for(const [key,tx] of ledger) {
    if(!tx||tx.type!=='income'||duplicateIds.has(tx.id)||tx.sourceId!==key||tx.sourceType!=='statement_import'||tx.incomeType!=='cashback'||
       getFinanceCategoryLabel(tx.category,'zh',user)!=='返现')continue;
    const rec=unique.get(tx.id),line=tx.statementLines?.[0];
    if(!rec||rec.key!==key||duplicates.has(key)||rec.state!=='applied'||!rec.applied||
       rec.ignoredEvidenceConflict||rec.classificationOverride||rec.classificationPreservation||rec.legacyKey||
       rec.manualReviewFingerprint||rec.recheckTicket||rec.receiptChanges?.length||rec.reviewCause||rec.awaitingPostingKey||
       rec.ownTransferDebit||rec.ownTransferReceipt||rec.rewardReceipt||
       rec.appliedRuleId||rec.transferId||rec.internalPair||rec.payoutGroup||rec.weeklyCardIncomeLink||
       !line||tx.statementLines?.length!==1||line.key!==key||tx.id!==bankLedgerId(user.id,key))continue;
    const s=rec.source;
    // For old exports the merchant field is stable even when raw.name is an
    // issuer-specific label. An unqualified description alone never suffices.
    if(!s||s.key!==key||s.pending||s.direction!=='inflow'||s.description!=='Reward'||s.raw?.merchant_name!=='Reward'||
       (s.raw.name!=='Reward'&&s.raw.name!=='Card Reward')||
       line.merchant!==s.description||tx.description!==s.description||line.amountCents!==s.cents||
       Math.round(tx.amount*100)!==s.cents||line.accountId!==tx.assetAccountId||line.fingerprint!==bankSourceFingerprint(s)||
       bankRecordIdentityHold(bank,rec)||!matchesOriginalTransaction(s)||JSON.stringify(tx)!==JSON.stringify(rec.applied))continue;
    const matches=scopes.filter(r=>r.accountId===tx.assetAccountId&&r.sourceAccountId===s.accountId&&
      (!r.bankCategory||s.category===r.bankCategory));
    if(matches.length!==1||config.rules.some(r=>r.enabled&&r.sourceAccountId===s.accountId&&
      (r.anchor?.key===key||r.id!==matches[0].id&&r.description===matches[0].description)))continue;
    const bindings=bank.bindings.filter(b=>b.sourceAccountId===s.accountId);
    if(bindings.length!==1||bindings[0].accountId!==tx.assetAccountId||
       !user.financeAccounts?.some(a=>a.id===tx.assetAccountId&&a.accountType==='debit'&&!a.deleted))continue;
    const policy=classify(s,{binding:bindings[0],bindings:bank.bindings});
    // This exception is only a label for an existing, verified cashback posting.
    // Never bypass a conflict, transfer, refund, or other matched classification.
    const merchantAlias=policy.unmatched&&matches[0].descriptionField==='name'&&s.raw.name==='Card Reward';
    if(merchantAlias||policy.action==='income'&&policy.incomeType==='cashback'&&policy.ruleId===matches[0].id)
      ids.add(tx.id);
  }
  return ids;
}
