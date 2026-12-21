import { workPlatformLabel } from "./ub-ledger/types";
import type { Transaction, IncomeClass, IncomeType } from "../types";

export const incomeTypes: Record<
  IncomeType,
  { label: string; group: IncomeClass }
> = {
  uber: { label: "UB 跑单收入", group: "labor" },
  salary: { label: "工资", group: "labor" },
  other_labor: { label: "其他劳动收入", group: "labor" },
  bank_reward: { label: "银行奖励", group: "extra" },
  cashback: { label: "返现", group: "extra" },
  interest: { label: "利息 / X钱包利息", group: "extra" },
  investment: { label: "投资收益", group: "extra" },
  promotion: { label: "活动奖励", group: "extra" },
  other_extra: { label: "其他额外收益", group: "extra" },
};

/** UB remains linked; legacy reward provenance supplies only a missing classification. */
function incomeGroup(tx: Partial<Transaction>): IncomeClass {
  if (tx.sourceType === 'uber_daily') return 'labor';
  if (tx.sourceType === 'bank_reward' && !tx.incomeClass) return 'extra';
  return tx.incomeClass === 'labor' || tx.incomeClass === 'extra' ? tx.incomeClass : 'unclassified';
}

export function classifyIncome<
  T extends Pick<Transaction, "type"> & Partial<Transaction>,
>(tx: T): T {
  if (tx.type !== "income")
    return { ...tx, incomeClass: undefined, incomeType: undefined };
  const group = incomeGroup(tx);
  const subtype = tx.sourceType === 'uber_daily' ? 'uber'
    : tx.sourceType === 'bank_reward' && !tx.incomeClass ? 'bank_reward'
    : tx.incomeType && incomeTypes[tx.incomeType]?.group === group ? tx.incomeType : undefined;
  return { ...tx, incomeClass: group, incomeType: subtype };
}
export function incomeLabel(tx: Transaction) {
  const row = classifyIncome(tx);
  if (row.type === "income" && row.incomeType === "uber" && row.platform && row.platform !== "uber") return workPlatformLabel(row.platform) + " 接单收入";
  return row.type !== "income"
    ? "支出"
    : row.incomeType
      ? incomeTypes[row.incomeType].label
      : row.incomeClass === "labor"
        ? "劳动收入"
        : row.incomeClass === "extra"
          ? "额外收益"
          : "待分类收入";
}
export function sourceLabel(tx: Pick<Transaction, "sourceType" | "platform">) {
  return tx.sourceType === "statement_import"
    ? "银行流水导入"
    : tx.sourceType === "uber_daily"
    ? tx.platform && tx.platform !== "uber" ? workPlatformLabel(tx.platform) + " 每日收入" : "UB每日收入"
    : tx.sourceType === "bank_reward"
      ? "历史奖励记录"
      : !tx.sourceType || tx.sourceType === "manual"
        ? "手动"
        : tx.sourceType === "uber_import"
          ? "UBER导入"
          : "其他";
}

/** Short label for generated descriptions; user-entered descriptions are displayed verbatim. */
export function ledgerDescription(tx: Transaction): string {
  const description = tx.description || '';
  if (tx.sourceType === 'manual' && tx.createdAt && tx.createdAt === tx.updatedAt &&
      /^work:.+:(?:income|expense):[1-9]\d*$/.test(tx.sourceId || '')) {
    // Older automatic titles used "job · job" when the default entry title was untouched.
    return description.replace(/^(.{1,50}) · \1$/, '$1');
  }
  if (tx.type === 'expense' && tx.ubDailyExpense)
    return description.replace(/^(?:UB|Uber Eats|DoorDash)每日记录 · (电费|油费|路桥费|洗车费)$/, '$1');
  if (tx.type === 'income' && tx.sourceType === 'uber_daily')
    return description.replace(/^(Uber|Lyft|Uber Eats|DoorDash) · 每日运营收入$/, '$1');
  return description;
}
export function sourceInstruction(tx: Pick<Transaction, "sourceType">) {
  return tx.sourceType === "uber_daily"
    ? "请在 工作收入原始每日记录中修改或删除，此收入会自动同步。"
    : "历史奖励流水可在财务中直接修改或删除；金羊毛不再同步收入。";
}
export function incomeSummary(rows: readonly Transaction[], onExpense?: (category: string, cents: number) => void) {
  const sums = { labor: 0, extra: 0, unclassified: 0, expense: 0 };
  for (const row of rows) {
    const cents = Math.round(row.amount * 100);
    if (row.type === 'income') sums[incomeGroup(row)] += cents;
    else if (row.type === 'expense') {
      sums.expense += cents;
      onExpense?.(row.category, cents);
    }
  }
  const income = sums.labor + sums.extra + sums.unclassified;
  const total = income / 100, expense = sums.expense / 100;
  return {
    labor: sums.labor / 100,
    extra: sums.extra / 100,
    unclassified: sums.unclassified / 100,
    total, expense,
    net: (income - sums.expense) / 100,
    savingsRate: total > 0 ? ((total - expense) / total) * 100 : null,
  };
}
