import type {Transaction, User} from '../types';
import {classificationAnchor} from './bankClassificationRules';
import type {BankRecord, BankWeeklyCardLedger} from './bankImportState';
import {legacyIdentityIndex, legacySourceKeys} from './bankLegacyIdentity';
import type {BankReviewDecision} from './bankReview';
import {matchUberCardDeposit} from './bankUberCardDeposit';
export {stageConfirmedWeeklyDeposit} from './bankConfirmedWeeklyDeposit';

export const includesWeeklyDepositLink = (decisions: BankReviewDecision[]) =>
  Array.isArray(decisions) && decisions.some(d => ['link-weekly-card','confirm-weekly-card','undo-confirm-weekly-card'].includes(d?.action));

export async function weeklyDepositPlanDigest(decisions:BankReviewDecision[],revision:string) {
  const body = [revision,decisions.map(d=>[d.action,d.key,d.weeklyCardIncomeId,d.expectedFingerprint,d.expectedAccountId,d.expectedAmountCents,d.reason,
    ...(d.action==='link-weekly-card'?[]:[d.ownerConfirmed])])];
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

/** Stage the source-side link only. An imported record or a daily income is never synthesized here. */
export function stageWeeklyDepositLink(user:User, rows:Transaction[], ledger:BankWeeklyCardLedger|undefined, record:BankRecord|undefined, decision:BankReviewDecision) {
  const bank = user.bankImport;
  if (!bank || !record || record.state !== 'review' || record.identityHold || record.source.pending || record.key !== record.source.key
    || bank.records.filter(r => r.key === record.key).length !== 1 || record.transactionId || record.applied || record.classificationOverride || record.weeklyCardIncomeLink
    || record.internalPair || record.transferId || record.payoutGroup || record.classificationPreservation || record.legacyKey || record.reopenedFrom)
    throw new Error('只可关联当前待核对且尚无其他关系的正式工资来源');
  const source = record.source, binding = bank.bindings.find(b => b.sourceAccountId === source.accountId);
  const account = user.financeAccounts?.find(a => a.id === decision.expectedAccountId);
  const bankAccount = bank.accounts.find(a => a.id === source.accountId);
  if (!account || !binding || account.id !== binding.accountId || account.accountType !== 'debit' || account.deleted || account.active === false
    || !bankAccount || bankAccount.type === 'credit' || bank.accountSync?.issues.some(i => i.sourceAccountId === source.accountId && i.blocksTransactions)
    || decision.expectedFingerprint !== classificationAnchor(source).fingerprint || decision.expectedAmountCents !== source.cents)
    throw new Error('原始来源指纹、实收金额或入卡账户不一致');
  const keys = new Set([source.key,...legacySourceKeys(source)]);
  if (legacyIdentityIndex(user,rows)(source).length || rows.some(t => t.userId === user.id && (keys.has(t.sourceId) || t.statementLines?.some(l => keys.has(l.key))))
    || user.financeAccountTransfers?.some(t => t.sourceKeys?.some(k => keys.has(k)))
    || bank.records.some(r => r.key !== source.key && (r.internalPair?.counterpartKey === source.key || r.classificationPreservation?.relatedSourceKey === source.key || keys.has(r.legacyKey))))
    throw new Error('该银行来源已有入账或转账关联');
  const verified = matchUberCardDeposit({userId:user.id,ledger,source,binding,bindings:bank.bindings,
    relatedSources:bank.records.filter(r => r.state !== 'replaced').map(r => r.source),
    claimed:bank.records.flatMap(r => r.weeklyCardIncomeLink ? [{entryId:r.weeklyCardIncomeLink.entryId,sourceKey:r.key}] : [])});
  if (verified.matched === false) throw new Error(verified.reason);
  if (verified.evidence.entryId !== decision.weeklyCardIncomeId) throw new Error('所选工作入卡记录与唯一的银行匹配不一致');
  return {...record, state:'applied' as const, reason:verified.reason, weeklyCardIncomeLink:verified.evidence, resolution:{action:decision.action,reason:decision.reason}};
}
