import { type WorkPlatform, workPlatformLabel } from "./types";
import type { Transaction, User } from "../../types";
import type { UBState } from "./state";
import { normalizeFinanceCatalog } from "../financeCategories";
import { validateAccountLink } from "../financeAccountModel";
import { platformIncomeOf } from "./income";
import { roundMoney } from "./calculations";

export function uberRate(user: User) {
  const rate =
    user.currency === "USD" || !user.currency ? 1 : user.uberExchangeRate;
  if (!rate || !Number.isFinite(rate) || rate <= 0)
    throw new Error("请先在 工作收入设置中填写美元兑换当前财务币种的汇率");
  return rate;
}
export function syncUberIncome(
  state: UBState,
  transactions: Transaction[],
  rawUser: User,
): Transaction[] {
  const user = normalizeFinanceCatalog(rawUser),
    rate = state.daily.some((r) => r.totalIncome > 0) ? uberRate(user) : 1;
  const result = transactions.filter(
    (t) => !(t.userId === state.userId && t.sourceType === "uber_daily"),
  );
  const priorBySource = new Map<string, Transaction>();
  const activeSources = new Set(state.daily.filter(row => platformIncomeOf(row) > 0).map(row => String(row.id)));
  for (const tx of transactions) {
    if (tx.userId !== state.userId || tx.sourceType !== 'uber_daily') continue;
    if (tx.statementLines?.length && !activeSources.has(tx.sourceId))
      throw new Error('该日收入已关联银行到账，请先核对银行流水后再删除或清零。');
    if (!priorBySource.has(tx.sourceId)) priorBySource.set(tx.sourceId, tx);
  }
  for (const row of state.daily) {
    const sourceId = String(row.id),
      prior = priorBySource.get(sourceId);
    if (prior?.statementLines?.length && prior.platform && prior.platform !== row.platform)
      throw new Error('该日收入已关联银行到账，请先核对原始来源，不能直接更换平台。');
    // Zero-income work and rest days stay in operations but don't create empty money entries.
    const cash = row.cashTipIncome ?? 0;
    if (cash > 0) {
      const cashSource = sourceId + ':cash';
      const previous = priorBySource.get(cashSource);
      const cashRate = previous?.originalAmount === cash && previous.date === row.date ? previous.exchangeRate || rate : rate;
      result.push({
        id: previous?.id || `uber-daily:${state.userId}:${cashSource}`, userId: state.userId,
        type: 'income', incomeClass: 'labor', incomeType: 'uber', category: previous?.category || 'uber-income',
        projectId: user.uberProjectId, sourceType: 'uber_daily', sourceId: cashSource,
        amount: roundMoney(cash * cashRate), originalAmount: cash, originalCurrency: 'USD', exchangeRate: cashRate,
        date: row.date, platform: row.platform, vehicleId: row.vehicleId, description: `${workPlatformLabel(row.platform)} · 现金小费`,
        sourceDetails: {baseIncome: 0, tipIncome: cash, bonusIncome: 0, cashTipIncome: cash},
        createdAt: previous?.createdAt || row.createdAt, updatedAt: row.updatedAt
      });
    }
    const platformIncome = platformIncomeOf(row);
    if (platformIncome === 0) continue;
    const same =
      prior?.originalAmount === platformIncome && prior.date === row.date;
    const synced: Transaction = {
      id: prior?.id || `uber-daily:${state.userId}:${sourceId}`,
      userId: state.userId,
      assetAccountId: prior?.assetAccountId,
      assetDate: prior?.assetDate,
      // Bank posting allocations belong to the finance ledger, not the daily form.
      statementLines: prior?.statementLines,
      type: "income",
      incomeClass: "labor",
      incomeType: "uber",
      category: prior?.category || "uber-income",
      projectId: user.uberProjectId,
      sourceType: "uber_daily",
      sourceId,
      amount: roundMoney(
        platformIncome * (same ? prior.exchangeRate || rate : rate),
      ),
      date: row.date,
      description: `${workPlatformLabel(row.platform)} · 每日运营收入`,
      vehicleId: row.vehicleId,
      platform: row.platform,
      tags: row.platform === "uber" || row.platform === "lyft" ? ["UB记账"] : [workPlatformLabel(row.platform)],
      originalCurrency: "USD",
      originalAmount: platformIncome,
      exchangeRate: same ? prior.exchangeRate || rate : rate,
      sourceDetails: {
        baseIncome: row.baseIncome,
        tipIncome: roundMoney(row.tipIncome - cash),
        bonusIncome: row.bonusIncome,
      },
      createdAt: prior?.createdAt || row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (synced.statementLines?.length) validateAccountLink(synced, user);
    result.push(synced);
  }
  return result;
}
export function usdTransactionAmount(tx: Transaction, user: User) {
  return tx.originalCurrency === "USD" && Number.isFinite(tx.originalAmount)
    ? Number(tx.originalAmount)
    : roundMoney(tx.amount / (tx.exchangeRate || uberRate(user)));
}

/** Convert raw expenses only. Derived legacy snapshots never enter the ledger. */
export function migratedCosts(
  source: UBState,
  mapping: Record<string, number>,
  origin: string,
  user: User,
): Transaction[] {
  const rate = uberRate(user),
    out: Transaction[] = [];
  function add(
    table: string,
    row: any,
    category: string,
    date: string,
    amount: number,
    type: "expense" | "income" = "expense",
    vehicleId?: number,
    platform?: WorkPlatform,
  ) {
    if (!amount) return;
    const sourceId = `${origin}:${table}:${row.id}`;
    out.push({
      id: `uber-import:${user.id}:${sourceId}`,
      userId: user.id,
      sourceType: "uber_import",
      sourceId,
      category,
      date,
      type,
      amount: roundMoney(amount * rate),
      projectId: user.uberProjectId,
      vehicleId:
        vehicleId === undefined ? undefined : mapping[`vehicles:${vehicleId}`],
      platform,
      description: `${type === "income" ? "医疗补贴" : "迁移运营支出"} · ${row.notes || category}`,
      tags: ["UBER导入"],
      originalAmount: amount,
      originalCurrency: "USD",
      exchangeRate: rate,
      sourceDetails: { origin, table, record: row },
      businessType: type === "income" ? "healthcare_subsidy" : "ordinary",
    });
  }
  for (const r of source.daily) {
    add(
      "daily-energy",
      r,
      r.energyType === "gas" ? "energy-gas" : "energy-electric",
      r.date,
      r.energyCost,
      "expense",
      r.vehicleId,
      r.platform,
    );
    add(
      "daily-toll",
      r,
      "toll",
      r.date,
      r.tollCost,
      "expense",
      r.vehicleId,
      r.platform,
    );
  }
  for (const r of source.maintenance_records)
    add(
      "maintenance_records",
      r,
      "maintenance",
      r.date,
      r.amount,
      "expense",
      r.vehicleId,
    );
  for (const r of source.insurance_records)
    add(
      "insurance_records",
      r,
      "insurance",
      r.paymentDate,
      r.paymentAmount,
      "expense",
      r.vehicleId,
    );
  for (const r of source.registration_records)
    add(
      "registration_records",
      r,
      "registration",
      r.paymentDate,
      r.amount,
      "expense",
      r.vehicleId,
    );
  for (const r of source.tire_records)
    add(
      "tire_records",
      r,
      "tires",
      r.installDate,
      r.amount,
      "expense",
      r.vehicleId,
    );
  for (const r of source.healthcare_subsidies)
    add(
      "healthcare_subsidies",
      r,
      "healthcare-subsidy",
      r.receivedDate,
      r.amount,
      "income",
    );
  return out;
}
export function clearLegacyCosts(state: UBState) {
  state.mode = "unified";
  state.settlements ||= [];
  for (const r of state.daily) {
    r.energyCost = 0;
    r.chargingCost = 0;
    r.tollCost = 0;
  }
  if (state.settings.draft) {
    state.settings.draft.energyCost = 0;
    state.settings.draft.chargingCost = 0;
    state.settings.draft.tollCost = 0;
  }
  state.maintenance_records = [];
  state.tire_records = [];
  state.insurance_records = [];
  state.registration_records = [];
  state.healthcare_subsidies = [];
  return state;
}
