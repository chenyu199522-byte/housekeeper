import {rewardEvidence} from './bankRewardReceipts';
import type {Transaction, User,FinanceRecurring} from '../types';
import {db} from './db';
import {financeWrite} from './financeWriteQueue';
import {flushPendingEdits} from './pendingEdits';
import {storageSetBatch, flushStorage} from './storage';
import {currentFinanceUser, profileEntries, readCollection, financeChanged} from './financeCatalog';
import {matchesOriginalTransaction,parseFinancesExport, type SourceBatch} from './bankSourceAdapter';
import {bankRecordIdentityHold, emptyBankState, readBankWeeklyCardLedger, reconcileBankBatch, type BankImportState} from './bankImportState';
import {
  classificationAnchor, classificationDescription, prepareBankClassification, validBankClassificationRule, savedDiningRule, BANK_CLASSIFICATION_PRESETS,
  type BankClassificationConfig, type BankClassificationRule,
} from './bankClassificationRules';

export type BankClassificationChange =
  | {action: 'replace'; rules: BankClassificationRule[]}
  | {action: 'disable'}
  | {action: 'rollback'};

export function getBankClassificationSettings(user: User) {
  const current: BankClassificationConfig = user.bankImport?.classification || {schemaVersion: 1, revision: 0, rules: []};
  return {current, previous: user.bankImport?.classificationPrevious};
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
}

async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function recentClassificationSources(state: BankImportState) {
  return [...state.records].sort((a,b) => b.source.date.localeCompare(a.source.date) || a.key.localeCompare(b.key)).slice(0, 200);
}

export function classificationBindings(user: User) {
  const state = user.bankImport || emptyBankState();
  const counts = new Map<string, number>();
  for (const b of state.bindings) counts.set(b.sourceAccountId, (counts.get(b.sourceAccountId) || 0) + 1);
  return state.bindings.filter(b => {
    const source = state.accounts.find(a => a.id === b.sourceAccountId);
    const local = user.financeAccounts?.find(a => a.id === b.accountId && a.active !== false && !a.deleted);
    return counts.get(b.sourceAccountId) === 1 && source && local && (source.type === 'credit') === (local.accountType === 'credit')
      && (!b.canonicalSourceAccountId || b.canonicalSourceAccountId === b.sourceAccountId)
      && !state.accountSync?.issues.some(issue => issue.sourceAccountId === b.sourceAccountId && issue.blocksTransactions);
  });
}

function recentBatch(state: BankImportState): SourceBatch {
  const records = recentClassificationSources(state);
  const fetchedAt = [state.lastFetchedAt, ...records.map(r => r.observedAt)].filter(Boolean).sort().at(-1) || '1970-01-01T00:00:00Z';
  return {
    batchId: 'classification-preview', source: 'finances', fetchedAt, accounts: state.accounts,
    coverage: {from: records.at(-1)?.source.date || '', to: records[0]?.source.date || '', complete: false, freshness: 'unknown'},
    transactions: records.map(record => record.source),
  };
}

function proposedConfig(user: User, change: BankClassificationChange, batch: SourceBatch): BankClassificationConfig {
  const {current, previous} = getBankClassificationSettings(user);
  let rules: BankClassificationRule[];
  if (change?.action === 'replace') rules = change.rules;
  else if (change?.action === 'disable') rules = current.rules.map(rule => ({...rule, enabled: false}));
  else if (change?.action === 'rollback' && previous) rules = previous.rules;
  else throw new Error('没有可撤回的规则版本，或操作无效');
  const retainedDining = (rule:BankClassificationRule) => savedDiningRule(rule) &&
    (change.action === 'rollback' || current.rules.some(old => canonical({...old,enabled:rule.enabled}) === canonical(rule)));
  if (!Array.isArray(rules) || rules.length > 1000 || !rules.every(rule => validBankClassificationRule(rule) || retainedDining(rule)))
    throw new Error('规则格式或精确匹配条件无效');
  const state = user.bankImport || emptyBankState();
  const sources = new Map([...state.records.map(r => r.source), ...batch.transactions].map(source => [source.key, source]));
  const savedRules = [...current.rules, ...(previous?.rules || [])];
  const available = classificationBindings(user);
  const ids = new Set<string>(), selectors = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) throw new Error('规则编号重复');
    ids.add(rule.id);
    // An obsolete rule must still be possible to switch off after its bank account is retired.
    if (!rule.enabled && current.rules.some(old => canonical({...old, enabled: false}) === canonical(rule))) continue;
    if (!available.some(b => b.sourceAccountId === rule.sourceAccountId && b.accountId === rule.accountId))
      throw new Error('请选择已保存、仍有效的来源账户与软件账户绑定');
    if (rule.projectId && !user.financeProjects?.some(p => p.id === rule.projectId && p.active))
      throw new Error('归属项目无效');
    if (rule.category && !user.financeCategoryDefinitions?.some(c => c.id === rule.category && c.active))
      throw new Error('入账分类无效');
    const preset = BANK_CLASSIFICATION_PRESETS.find(p => p.id === rule.preset)!;
    if (rule.preset === 'merchant-expense') {
      const examples = state.records.filter(record=>record.key === rule.example!.key);
      const example = examples[0], source = example?.source;
      if (examples.length !== 1 || bankRecordIdentityHold(state,example) || example.manualReviewFingerprint ||
          !['review','applied'].includes(example.state) || !source || !matchesOriginalTransaction(source) || source.raw.account_id !== rule.sourceAccountId ||
          source.raw.transaction_id !== source.id || source.raw.transfer_to_account_id || source.raw.transfer_transaction_id ||
          source.raw.reversal_of_transaction_id || source.raw.refund_of_transaction_id || source.raw.original_transaction_id ||
          canonical(classificationAnchor(source)) !== canonical(rule.example)) {
        throw new Error('精确商家规则须选择本资料中已正式入账、身份无冲突的原始支出');
      }
    }
    if (rule.anchor) {
      const original = sources.get(rule.anchor.key);
      const retained = savedRules.some(saved => canonical({...saved, enabled: true}) === canonical({...rule, enabled: true}));
      const confirmed = original && !original.pending && original.postedDate && original.accountId === rule.sourceAccountId && original.direction === preset.direction
        && classificationDescription(original, rule.descriptionField).trim().replace(/\s+/gu, ' ').toLowerCase() === rule.description.trim().replace(/\s+/gu, ' ').toLowerCase()
        && canonical(classificationAnchor(original)) === canonical(rule.anchor);
      if (!confirmed && !(retained && !original))
        throw new Error('逐笔规则必须选择该绑定的正式银行原始记录，编号及内容须与预览一致');
    }
    const selector = canonical([rule.sourceAccountId, preset.direction, rule.descriptionField || 'description', rule.description.trim().replace(/\s+/gu, ' ').toLowerCase(), rule.bankCategory || '', rule.anchor?.key || '']);
    if (rule.enabled && selectors.has(selector)) throw new Error('相同账户及匹配条件已有启用的规则');
    if (rule.enabled) selectors.add(selector);
  }
  return {schemaVersion: 1, revision: current.revision + 1, rules: structuredClone(rules)};
}

export async function previewBankClassification(userId: string, change: BankClassificationChange, raw?: unknown) {
  const user = currentFinanceUser(userId), state = user.bankImport || emptyBankState();
  const batch = raw === undefined ? recentBatch(state) : parseFinancesExport(raw);
  const config = proposedConfig(user, change, batch);
  const revision = await digest([userId, getBankClassificationSettings(user), state.bindings, state.accounts, user.financeAccounts, user.financeProjects, user.financeCategoryDefinitions]);
  const weeklyCardLedger = readBankWeeklyCardLedger(userId);
  const prepared = reconcileBankBatch({...user, bankImport: {...state, classification: config}}, readCollection<Transaction>('chronos_transactions'), batch, undefined, weeklyCardLedger, rewardEvidence(userId), undefined, readCollection<FinanceRecurring>('chronos_finance_recurring'));
  const sources = new Map(batch.transactions.map(source => [source.key, source]));
  const bindings = new Map(state.bindings.map(b => [b.sourceAccountId, b]));
  const records = new Map(state.records.map(r => [r.key, r]));
  const relatedSources = [...new Map([...state.records.map(r => r.source), ...batch.transactions].map(s => [s.key,s])).values()];
  const classify = prepareBankClassification(config);
  const evidence = new Map<string, string>();
  const groups = new Map<string, typeof prepared.details>();
  for (const detail of prepared.details) {
    const source = sources.get(detail.key);
    let id = detail.classificationRuleId;
    if (source) {
      const match = classify(source, {binding: bindings.get(source.accountId), bindings:state.bindings,
        relatedSources, identityHold:!!records.get(source.key)?.identityHold});
      evidence.set(detail.key, match.reason);
      id ||= match.ruleId;
    }
    if (id) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(detail);
    }
  }
  const examplesFor = (details: typeof prepared.details) => details.slice(0,3).map(detail => {
    const source = sources.get(detail.key);
    return {key: detail.key, date: source?.date, description: source?.description, cents: source?.cents, direction: source?.direction,
      result: detail.result, reason: detail.reason, matchReason: evidence.get(detail.key)};
  });
  const byRule = config.rules.map(rule => {
    const details = groups.get(rule.id) || [];
    return {id: rule.id, preset: rule.preset, count: details.length, examples: examplesFor(details)};
  });
  const {added, updated, skipped, review, failed, pending} = prepared.result;
  const counts = {added, updated, skipped, review, failed, pending};
  const examples = examplesFor(prepared.details.filter(d => d.result === 'review'));
  const planDigest = await digest([revision, change, batch, counts, prepared.details]);
  const historicalHeld=prepared.details.filter(d=>d.historicalReview).length;
  return {revision, planDigest, config, historicalHeld, scanned: batch.transactions.length, byRule, counts, examples, ledgerChanged: false as const};
}

export async function commitBankClassification(userId: string, change: BankClassificationChange, expectedRevision: string,
  planDigest: string, control: {id: string; digest: string}, raw?: unknown) {
  if (!control?.id || !control.digest || !expectedRevision || !planDigest) throw new Error('保存前需要完整试跑及请求编号');
  const requestDigest = await digest([userId, change, expectedRevision, planDigest, raw]);
  await flushPendingEdits();
  return financeWrite(async () => {
    const user = currentFinanceUser(userId), state = user.bankImport || emptyBankState();
    const native = window.katanos;
    if (!native?.bankImportBackup) throw new Error('规则变更需要桌面版备份');
    const prior = state.controlJobs?.find(job => job.id === control.id);
    if (prior) {
      const result = prior.result as {classificationRevision: number; backup: {fileName:string;digest:string}; requestDigest: string; planDigest: string; ledgerChanged: false};
      if (prior.digest !== control.digest || result.requestDigest !== requestDigest) throw new Error('命令编号已被其他内容使用');
      await native.bankImportVerifyBackup(result.backup);
      await flushStorage(); await native.saveSnapshot(db.createFullBackupPayload());
      return result;
    }
    const plan = await previewBankClassification(userId, change, raw);
    if (plan.revision !== expectedRevision || plan.planDigest !== planDigest) throw new Error('配置或试跑结果已变化，请重新试跑');
    const {current} = getBankClassificationSettings(user);
    if (change.action !== 'rollback' && canonical(plan.config.rules) === canonical(current.rules)) throw new Error('规则没有变化');
    const backup = await native.bankImportBackup({key: control.digest, payload: db.createFullBackupPayload()});
    await native.bankImportVerifyBackup(backup);
    const live = currentFinanceUser(userId);
    if (canonical(live) !== canonical(user)) throw new Error('备份期间资料已变化，请重新试跑');
    const result = {classificationRevision: plan.config.revision, policy:'retain-existing-review',
      historicalHeld:plan.historicalHeld, backup, requestDigest, planDigest, ledgerChanged: false as const};
    const next: BankImportState = {...state, classification: plan.config,
      classificationPrevious: change.action === 'rollback' ? undefined : current,
      controlJobs: [...(state.controlJobs || []), {id: control.id, digest: control.digest, at: new Date().toISOString(), result}]};
    await storageSetBatch(profileEntries({...user, bankImport: next}));
    financeChanged(); await flushStorage(); await native.saveSnapshot(db.createFullBackupPayload());
    return result;
  });
}
