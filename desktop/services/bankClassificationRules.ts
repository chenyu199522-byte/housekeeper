import type { IncomeType } from '../types';
import { sourceKey, type SourceTransaction } from './bankSourceAdapter';

type Direction = SourceTransaction['direction'];
type RuleAction = 'income' | 'expense' | 'preserve' | 'link-wage';
type Evidence = 'monday' | 'refund' | 'transfer' | 'one-off' | 'confirmed-or-named';

interface Preset {
  id: string;
  label: string;
  direction: Direction;
  action: RuleAction;
  descriptions: readonly string[];
  category?: string;
  incomeType?: IncomeType;
  evidence?: Evidence;
  requiresAnchor?: boolean;
}

// These are choices for an explicitly bound rule, never active account-name heuristics.
const presets = [
  {
    id: 'x-cashback',
    label: 'X Money · 周一刷卡返现',
    direction: 'inflow',
    action: 'income',
    descriptions: ['X Card Cashback Reward'],
    category: '返现',
    incomeType: 'cashback',
    evidence: 'monday',
  },
  {
    id: 'x-interest',
    label: 'X Money · 利息',
    direction: 'inflow',
    action: 'income',
    descriptions: ['Interest', 'Interest Payment', 'X Money Interest Payment'],
    category: '利息',
    incomeType: 'interest',
  },
  {
    id: 'x-refund',
    label: 'X Money · 扣款退回',
    direction: 'inflow',
    action: 'preserve',
    descriptions: ['Credit Transfer', 'Debit Reversal', 'Confirmed failed debit reversal'],
    evidence: 'refund',
  },
  {
    id: 'x-walmart-cycle',
    label: 'X Money · 沃尔玛柜台转出',
    direction: 'outflow',
    action: 'preserve',
    descriptions: ['Walmart MoneyCenter Cash Reload', 'Walmart MoneyCenter Money Order', 'Walmart Debit Card Reload'],
    evidence: 'confirmed-or-named',
  },
  {
    id: 'x-walmart-return',
    label: 'X Money · 沃尔玛柜台回流',
    direction: 'inflow',
    action: 'preserve',
    descriptions: ['Walmart MoneyCenter Reload Reversal', 'Walmart MoneyCenter Money Order Refund'],
    evidence: 'confirmed-or-named',
  },
  {
    id: 'own-transfer-in',
    label: '本人转入',
    direction: 'inflow',
    action: 'preserve',
    descriptions: ['Credit Transfer', 'ACH Transfer'],
    evidence: 'transfer',
  },
  {
    id: 'own-transfer-out',
    label: '本人转出',
    direction: 'outflow',
    action: 'preserve',
    descriptions: ['Debit Transfer', 'ACH Transfer'],
    evidence: 'transfer',
  },
  {
    id: 'credit-payment-in',
    label: '信用卡还款收款',
    direction: 'inflow',
    action: 'preserve',
    descriptions: ['Credit Card Payment', 'Payment Received'],
    evidence: 'transfer',
  },
  {
    id: 'credit-payment-out',
    label: '信用卡还款转出',
    direction: 'outflow',
    action: 'preserve',
    descriptions: ['Credit Card Payment', 'Autopay Payment'],
    evidence: 'transfer',
  },
  {
    id: 'uber-reward',
    label: 'Uber Pro · 充电返现',
    direction: 'inflow',
    action: 'income',
    descriptions: ['Reward'],
    category: '充电返现',
    incomeType: 'cashback',
  },
  {
    id: 'uber-wage',
    label: 'Uber Pro · 关联已有工作收入',
    direction: 'inflow',
    action: 'link-wage',
    descriptions: ['Wages', 'Trip', 'Tips', 'Uber Payout', 'Uber Payment', 'Uber Earnings', 'Uber Direct Deposit'],
  },
  {
    id: 'apple-cash-load',
    label: 'Apple Cash · 本人充值',
    direction: 'inflow',
    action: 'preserve',
    descriptions: ['Apple Cash Balance Add', 'Apple Cash Add Money', 'Add Money from Bank'],
    evidence: 'confirmed-or-named',
  },
  {
    id: 'apple-cash-reward',
    label: 'Apple Cash · 返现',
    direction: 'inflow',
    action: 'income',
    descriptions: ['Daily Cash', 'Apple Card Daily Cash'],
    category: '返现',
    incomeType: 'cashback',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'current-referral',
    label: 'Current · 推荐奖励',
    direction: 'inflow',
    action: 'income',
    descriptions: ['Referral Bonus', 'Current Referral Bonus', 'Referral Reward'],
    category: '推荐奖励',
    incomeType: 'promotion',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'merchant-expense',
    label: '已确认商家 · 精确支出',
    direction: 'outflow',
    action: 'expense',
    descriptions: [],
  },
  {
    id: 'dining',
    label: '已确认餐馆 · 餐饮',
    direction: 'outflow',
    action: 'expense',
    descriptions: [],
    category: 'food',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'google-one',
    label: 'Google One · 数字服务',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Google One', 'GOOGLE *Google One'],
    category: '数字服务',
  },
  {
    id: 'apple-subscription',
    label: 'Apple · 已确认的单笔订阅',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Apple Services', 'Apple', 'APPLE.COM/BILL'],
    category: '数字服务',
    evidence: 'one-off',
    requiresAnchor: true,
  },
  {
    id: 'tesla-charge',
    label: 'Tesla · 超级充电',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Tesla Supercharger', 'Tesla Supercharging', 'Tesla Supercharger / Tesla'],
    category: 'energy-electric',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'tesla-fsd',
    label: 'Tesla · 自动驾驶订阅',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Tesla FSD', 'Tesla Full Self-Driving Subscription'],
    category: '自动驾驶订阅',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'tesla-warranty',
    label: 'Tesla · 延长保修',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Tesla Extended Warranty', 'Tesla Extended Service Agreement'],
    category: '延长保修',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'tesla-glass',
    label: 'Tesla · 挡风玻璃保险',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Tesla Windshield Protection', 'Tesla Windshield Protection Plan'],
    category: '挡风玻璃保险',
    evidence: 'confirmed-or-named',
  },
  {
    id: 'tesla-loan',
    label: 'Tesla · 车贷',
    direction: 'outflow',
    action: 'expense',
    descriptions: ['Tesla Auto Loan Payment', 'Tesla Finance Auto Loan', 'Tesla Vehicle Loan Payment'],
    category: '车贷',
    evidence: 'confirmed-or-named',
  },
] as const satisfies readonly Preset[];
export type BankClassificationPresetId = (typeof presets)[number]['id'];
export const BANK_CLASSIFICATION_PRESETS: readonly (Preset & { id: BankClassificationPresetId })[] = presets;
export interface BankClassificationAnchor {
  key: string;
  fingerprint: string;
}
export type BankClassificationDescriptionField = 'description' | 'name' | 'merchant_name';
export interface BankClassificationRule {
  id: string;
  enabled: boolean;
  preset: BankClassificationPresetId;
  sourceAccountId: string;
  accountId: string;
  description: string;
  descriptionField?: BankClassificationDescriptionField;
  bankCategory?: string;
  category?: string;
  projectId?: string;
  anchor?: BankClassificationAnchor;
  /** A verified example establishes an exact reusable selector. Unlike anchor it is not a one-off. */
  example?: BankClassificationAnchor;
  targetTransactionId?: string;
}
export interface BankClassificationConfig {
  schemaVersion: 1;
  revision: number;
  rules: BankClassificationRule[];
}
interface Binding {
  sourceAccountId: string;
  accountId: string;
  canonicalSourceAccountId?: string;
}
export interface BankClassificationContext {
  binding?: Binding;
  bindings?: readonly Binding[];
  relatedSources?: readonly SourceTransaction[];
  identityHold?: boolean;
}
export interface BankClassificationResult {
  /** A clean miss permits an independent, confirmed source-category rule.
   * A failed identity, anchor or evidence check must never do so. */
  unmatched?: true;
  reviewCause?: 'evidence' | 'conflict';
  action: RuleAction | 'none' | 'review' | 'provisional';
  reason: string;
  ruleId?: string;
  category?: string;
  incomeType?: IncomeType;
  projectId?: string;
  relatedSourceKey?: string;
  targetTransactionId?: string;
  postedLocalDate?: string;
}

const byId = new Map<string, Preset>(presets.map((preset) => [preset.id, preset]));
const normalized = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const plainDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
const refundFields = ['reversal_of_transaction_id', 'refund_of_transaction_id', 'original_transaction_id'] as const;

export function classificationDescription(
  source: SourceTransaction,
  field: BankClassificationDescriptionField = 'description',
): string {
  const value = field === 'description' ? source.description : source.raw[field];
  return typeof value === 'string' ? value : '';
}

/** Capture only fields used to identify or classify this specific posting. */
export function classificationAnchor(source: SourceTransaction): BankClassificationAnchor {
  const raw = source.raw;
  return {
    key: source.key,
    fingerprint: JSON.stringify([
      source.accountId,
      source.id,
      source.pendingId,
      source.date,
      source.postedDate,
      source.pending,
      source.cents,
      source.direction,
      source.description,
      source.category,
      source.kind,
      raw.account_id,
      raw.transaction_id,
      raw.posted_datetime,
      raw.name,
      raw.merchant_name,
      raw.iso_currency_code,
      raw.transfer_transaction_id,
      raw.transfer_to_account_id,
      ...refundFields.map((field) => raw[field]),
    ]),
  };
}
export function validBankClassificationRule(value: unknown): value is BankClassificationRule {
  if (!value || typeof value !== 'object') return false;
  const rule = value as BankClassificationRule,
    preset = byId.get(rule.preset);
  if (
    !preset ||
    !hasText(rule.id) ||
    typeof rule.enabled !== 'boolean' ||
    !hasText(rule.sourceAccountId) ||
    !hasText(rule.accountId) ||
    !hasText(rule.description)
  )
    return false;
  if (
    [rule.category, rule.projectId, rule.bankCategory, rule.targetTransactionId].some(
      (field) => field !== undefined && !hasText(field),
    )
  )
    return false;
  if (rule.descriptionField !== undefined && !['description', 'name', 'merchant_name'].includes(rule.descriptionField))
    return false;
  if (rule.preset === 'merchant-expense') {
    if (rule.anchor || !rule.example || !hasText(rule.example.key) || !hasText(rule.example.fingerprint)
        || !hasText(rule.category) || !hasText(rule.projectId) || rule.targetTransactionId
        || !['name','merchant_name'].includes(rule.descriptionField ?? '')) return false;
    try {
      const proof = JSON.parse(rule.example.fingerprint);
      if (!Array.isArray(proof)) return false;
      // Same order as classificationAnchor. A reusable example must be a confirmed ordinary purchase.
      const [account,id,,,posted,pending,cents,direction,,category,kind,rawAccount,rawId,,name,merchant,currency,
        otherId,otherAccount,...refundIds] = proof;
      const original = rule.descriptionField === 'name' ? name : merchant;
      return account === rule.sourceAccountId && hasText(id) && rule.example.key === sourceKey(account,id) &&
        rawAccount === account && rawId === id && pending === false && plainDate(posted) &&
        Number.isSafeInteger(cents) && cents > 0 && currency === 'USD' && direction === 'outflow' && kind === 'expense' &&
        !otherId && !otherAccount && !refundIds.some(Boolean) &&
        original === rule.description && (!rule.bankCategory || rule.bankCategory === category);
    } catch {return false;}
  }
  if (rule.example !== undefined) return false;
  if (rule.anchor !== undefined) {
    if (!rule.anchor || !hasText(rule.anchor.key) || !hasText(rule.anchor.fingerprint)) return false;
    try {
      const key = JSON.parse(rule.anchor.key);
      if (
        !Array.isArray(key) ||
        key.length !== 3 ||
        key[0] !== 'finances' ||
        key[1] !== rule.sourceAccountId ||
        !hasText(key[2]) ||
        rule.anchor.key !== sourceKey(key[1], key[2])
      )
        return false;
    } catch {
      return false;
    }
  }
  if (rule.targetTransactionId && (rule.preset !== 'uber-wage' || !rule.anchor)) return false;
  if (preset.requiresAnchor && !rule.anchor) return false;
  const listed = preset.descriptions.some((description) => normalized(description) === normalized(rule.description));
  return (
    listed ||
    preset.evidence === 'refund' ||
    preset.evidence === 'transfer' ||
    (!!rule.anchor && (preset.evidence === 'confirmed-or-named' || preset.evidence === 'one-off'))
  );
}

/** Previously saved dining rules used a bound card and the exact merchant field.
 * Never accept this shape as a newly created rule without the current evidence. */
export function savedDiningRule(rule: BankClassificationRule): boolean {
  return rule?.preset === 'dining' && typeof rule.enabled === 'boolean' &&
    [rule.id,rule.sourceAccountId,rule.accountId,rule.category,rule.projectId,rule.description].every(hasText) &&
    rule.descriptionField === 'merchant_name' && rule.bankCategory === undefined &&
    rule.anchor === undefined && rule.example === undefined && rule.targetTransactionId === undefined;
}

function exactMerchant(rule: BankClassificationRule) {
  return rule.preset === 'merchant-expense' || savedDiningRule(rule);
}

/** Isolate a broken selector to its known scope. Never turn a possible hit
 * into a clean miss that would let a lower-priority rule book the source. */
function ruleScope(rule: BankClassificationRule) {
  const account = rule?.sourceAccountId, field = rule?.descriptionField ?? 'description';
  const text = hasText(rule?.description) ? normalized(rule.description) : '';
  const direction = byId.get(rule?.preset)?.direction;
  const key = rule?.anchor?.key;
  return (source: SourceTransaction) => {
    if (hasText(account) && account !== source.accountId) return false;
    if (key === source.key) return true;
    if (direction && source.direction !== direction) return false;
    return !text || !['description','name','merchant_name'].includes(field) ||
      normalized(classificationDescription(source,field)) === text;
  };
}
const localCalendar = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function californiaCalendarDay(time:number) {
  const parts = Object.fromEntries(localCalendar.formatToParts(time).map((part) => [part.type, part.value]));
  return [parts.year, parts.month, parts.day].join('-');
}
export function californiaPostedDate(source: SourceTransaction): string | undefined {
  const posted = source.raw.posted_datetime ?? source.postedDate;
  if (typeof posted !== 'string' || !plainDate(posted.slice(0, 10)) || posted.slice(0, 10) !== source.postedDate)
    return;
  // A date-only posting is already a banking calendar day. Do not shift it through UTC midnight.
  if (plainDate(posted)) return posted;
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i.test(posted)) return;
  const time = Date.parse(posted);
  if (!Number.isFinite(time)) return;
  return californiaCalendarDay(time);
}
function verifiedSource(source: SourceTransaction) {
  return (
    source.key === sourceKey(source.accountId, source.id) &&
    hasText(source.id) &&
    hasText(source.accountId) &&
    (!source.raw.account_id || source.raw.account_id === source.accountId) &&
    (!source.raw.transaction_id || source.raw.transaction_id === source.id) &&
    (source.raw.iso_currency_code === undefined || source.raw.iso_currency_code === 'USD') &&
    Number.isSafeInteger(source.cents) &&
    source.cents > 0
  );
}
function bindingMatches(binding: Binding | undefined, source: SourceTransaction) {
  return (
    binding?.sourceAccountId === source.accountId &&
    hasText(binding.accountId) &&
    (!binding.canonicalSourceAccountId || binding.canonicalSourceAccountId === source.accountId)
  );
}
function counterpart(source: SourceTransaction, context: BankClassificationContext, mode: 'transfer' | 'refund') {
  const related = context.relatedSources || [];
  const validOpposite = (other: SourceTransaction) =>
    other.key !== source.key &&
    verifiedSource(other) &&
    !other.pending &&
    plainDate(other.postedDate) &&
    other.direction !== source.direction &&
    other.cents === source.cents;
  if (mode === 'refund') {
    const ids = refundFields.map((field) => source.raw[field]).filter((value) => value != null);
    if (!ids.length || !hasText(ids[0]) || ids.some((id) => id !== ids[0])) return;
    const rival = related.some(
      (other) =>
        other.key !== source.key &&
        other.accountId === source.accountId &&
        !other.pending &&
        other.direction === 'inflow' &&
        refundFields.some((field) => other.raw[field] === ids[0]),
    );
    if (rival) return;
    const rows = related.filter((other) => other.accountId === source.accountId && other.id === ids[0]);
    if (
      rows.length === 1 &&
      validOpposite(rows[0]) &&
      rows[0].direction === 'outflow' &&
      rows[0].postedDate! <= source.postedDate!
    )
      return rows[0];
    return;
  }
  const pointsTo = (from: SourceTransaction, to: SourceTransaction) =>
    from.raw.transfer_transaction_id === to.id &&
    (!from.raw.transfer_to_account_id || from.raw.transfer_to_account_id === to.accountId);
  // Check uniqueness of the referenced identity BEFORE filtering by amount or polarity.
  const candidates = related.filter(
    (other) => other.key !== source.key && (pointsTo(source, other) || pointsTo(other, source)),
  );
  if (candidates.length !== 1) return;
  const other = candidates[0],
    bindings = (context.bindings || []).filter((binding) => binding.sourceAccountId === other.accountId);
  if (
    !validOpposite(other) ||
    source.accountId === other.accountId ||
    bindings.length !== 1 ||
    !bindingMatches(bindings[0], other)
  )
    return;
  if (
    (source.raw.transfer_transaction_id && !pointsTo(source, other)) ||
    (other.raw.transfer_transaction_id && !pointsTo(other, source))
  )
    return;
  if (
    (source.raw.transfer_to_account_id && source.raw.transfer_to_account_id !== other.accountId) ||
    (other.raw.transfer_to_account_id && other.raw.transfer_to_account_id !== source.accountId)
  )
    return;
  if (
    related.some(
      (third) =>
        third.key !== source.key &&
        third.key !== other.key &&
        !third.pending &&
        (pointsTo(other, third) || pointsTo(third, other)),
    )
  )
    return;
  return other;
}

/** Recheck an earlier pair using the latest authoritative observations, even with rules disabled. */
export function verifiedClassificationCounterpart(source: SourceTransaction, context: BankClassificationContext): SourceTransaction | undefined {
  if (context.identityHold || source.pending || !plainDate(source.postedDate) ||
      !verifiedSource(source) || !bindingMatches(context.binding, source)) return;
  const refund = refundFields.some(field => source.raw[field] != null);
  if (refund && (source.raw.transfer_transaction_id != null || source.raw.transfer_to_account_id != null)) return;
  return counterpart(source, context, refund ? 'refund' : 'transfer');
}

const review = (reason: string, ruleId?: string, reviewCause?: 'evidence' | 'conflict'): BankClassificationResult => ({
  action: 'review', reason, ...(ruleId ? { ruleId } : {}), ...(reviewCause ? { reviewCause } : {}),
});

type Classifier = (source: SourceTransaction, context: BankClassificationContext) => BankClassificationResult;

/** Validate every enabled rule once, even for accounts outside this batch.
 * The returned classifier owns its snapshot. Do not reuse it across revisions. */
export function prepareBankClassification(config: BankClassificationConfig | undefined): Classifier {
  if (!config) return () => ({action:'none', reason:'未配置来源规则'});
  if (config.schemaVersion !== 1 || !Number.isSafeInteger(config.revision) ||
      config.revision < 0 || !Array.isArray(config.rules)) {
    return () => review('来源规则版本无效');
  }
  const enabled = config.rules.filter(rule => rule?.enabled !== false);
  const ids = new Set<string>(), repeated = new Set<string>();
  for (const rule of enabled) {
    if (!hasText(rule?.id)) continue;
    if (ids.has(rule.id)) repeated.add(rule.id);
    ids.add(rule.id);
  }
  const blocked: Array<(source:SourceTransaction)=>boolean> = [];
  const accounts = new Map<string, BankClassificationRule[]>();
  for (const rule of enabled) {
    if ((!validBankClassificationRule(rule) && !savedDiningRule(rule)) || repeated.has(rule.id)) {
      blocked.push(ruleScope(rule));
      continue;
    }
    const scoped = accounts.get(rule.sourceAccountId) || [];
    scoped.push({...rule, anchor: rule.anchor && {...rule.anchor}, description: exactMerchant(rule) ? rule.description : normalized(rule.description)});
    accounts.set(rule.sourceAccountId, scoped);
  }
  if (!enabled.length) return () => ({action:'none', reason:'来源规则已停用'});
  return (source, context) => blocked.some(applies=>applies(source))
    ? review('匹配此来源的规则无效或编号重复，须核对')
    : matchValidatedRules(accounts.get(source.accountId) || [], source, context);
}

export function matchBankClassification(
  config: BankClassificationConfig | undefined,
  source: SourceTransaction,
  context: BankClassificationContext,
): BankClassificationResult {
  return prepareBankClassification(config)(source, context);
}

function matchValidatedRules(
  enabled: readonly BankClassificationRule[],
  source: SourceTransaction,
  context: BankClassificationContext,
): BankClassificationResult {
  if (context.identityHold || !verifiedSource(source) || !bindingMatches(context.binding, source))
    return review('来源身份或账户绑定待核对');
  // Pending observations can suggest a category, never a posting or a link.
  // They do not need a posted date and must not reach settlement evidence checks.
  if (!source.pending && !plainDate(source.postedDate)) return review('来源缺少有效的入账日期', undefined, 'evidence');

  const scoped = enabled.filter(rule => rule.accountId === context.binding!.accountId);
  if (scoped.length !== enabled.length) return review('已有分类规则所绑定的账户发生变化');
  const anchored = scoped.filter((rule) => rule.anchor?.key === source.key);
  if (anchored.some((rule) => rule.anchor!.fingerprint !== classificationAnchor(source).fingerprint))
    return review('逐笔确认后的来源已改变');
  const candidates = (anchored.length ? anchored : scoped.filter((rule) => !rule.anchor)).filter((rule) => {
    const preset = byId.get(rule.preset)!;
    return (
      source.direction === preset.direction &&
      (exactMerchant(rule)
        ? classificationDescription(source, rule.descriptionField) === rule.description
        : normalized(classificationDescription(source, rule.descriptionField)) === rule.description) &&
      (!rule.bankCategory || source.category === rule.bankCategory)
    );
  });
  const transferLink = source.raw.transfer_transaction_id != null || source.raw.transfer_to_account_id != null;
  const refundLink = refundFields.some((field) => source.raw[field] != null);
  if (!candidates.length) {
    if (anchored.length) return review('原逐笔确认规则与当前条件不一致');
    if (transferLink || refundLink) return review('来源含明确的对端或退回编号，需按原始关系核对', undefined, 'evidence');
    return { action: source.pending ? 'provisional' : 'review', unmatched: true,
      reason: '未命中此账户、方向与精确描述的已确认规则' };
  }
  if (candidates.some(exactMerchant) && (source.kind !== 'expense' ||
      source.raw.account_id !== source.accountId || source.raw.transaction_id !== source.id)) {
    return review('商家规则仅适用于身份可核实的普通支出',undefined,'evidence');
  }
  if (source.pending) {
    if (candidates.length > 1) return { action: 'provisional', reason: '多个来源规则同时命中，暂不建议分类' };
    const rule = candidates[0], preset = byId.get(rule.preset)!;
    if (!transferLink && !refundLink && preset.action === 'expense' && source.kind === 'expense') {
      return { action: 'provisional', ruleId: rule.id, reason: '待入账，暂按' + preset.label + '建议分类',
        category: rule.category || preset.category, projectId: rule.projectId };
    }
    return { action: 'provisional', reason: '银行待入账，正式入账后再核对依据' };
  }
  const matches: BankClassificationResult[] = [];
  let missingEvidence: BankClassificationResult | undefined;
  for (const rule of candidates) {
    const preset = byId.get(rule.preset)!;
    if ((transferLink && preset.evidence !== 'transfer') || (refundLink && preset.evidence !== 'refund')) {
      missingEvidence = review('来源含明确的对端或退回编号，需按原始关系核对', rule.id, 'evidence');
      continue;
    }
    let postedLocalDate: string | undefined;
    if (preset.evidence === 'monday') {
      postedLocalDate = californiaPostedDate(source);
      if (!postedLocalDate || new Date(postedLocalDate + 'T12:00:00Z').getUTCDay() !== 1) {
        missingEvidence = review('返现入账日不是可核实的加州周一', rule.id, 'evidence');
        continue;
      }
    }
    let relatedSourceKey: string | undefined;
    if (preset.evidence === 'refund' || preset.evidence === 'transfer') {
      if (
        preset.evidence === 'refund' &&
        source.raw.reversal_of_transaction_id == null &&
        source.raw.refund_of_transaction_id == null &&
        !rule.anchor &&
        !['debit reversal', 'confirmed failed debit reversal'].includes(rule.description)
      ) {
        missingEvidence = review('普通原交易引用未说明这笔入账是退款或失败退回', rule.id, 'evidence');
        continue;
      }
      relatedSourceKey = counterpart(source, context, preset.evidence)?.key;
      if (!relatedSourceKey) {
        missingEvidence = review('缺少唯一、方向及金额相符的已入账来源对端', rule.id, 'evidence');
        continue;
      }
    }
    matches.push({
      action: preset.action,
      reason: preset.label,
      ruleId: rule.id,
      category: rule.category || preset.category,
      projectId: rule.projectId,
      incomeType: preset.incomeType,
      relatedSourceKey,
      targetTransactionId: rule.targetTransactionId,
      postedLocalDate,
    });
  }
  if (matches.length > 1 || (matches.length && missingEvidence)) return review('多个来源规则同时命中，请核对规则范围');
  return matches[0] || missingEvidence || review('证据不足', undefined, 'evidence');
}
