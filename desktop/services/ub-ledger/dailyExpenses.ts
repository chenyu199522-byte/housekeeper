import { workPlatformLabel } from "./types";
import type { Transaction, User } from "../../types";
import type { DailyRecord } from "./types";
import { normalizeTransaction } from "../financeCatalog";
import { roundMoney } from "./calculations";
import { uberRate, usdTransactionAmount } from "./financeSync";
import { defaultDailyElectricAccountId } from "./dailyElectricPayment";

export { defaultDailyElectricAccountId } from "./dailyElectricPayment";

export const expenseSlots = ["energy", "toll", "wash"] as const;
export type ExpenseSlot = (typeof expenseSlots)[number];
export interface DailyExpenseInput {
  energyType: "electric" | "gas";
  energy: string;
  energyPaymentAccountId?: string;
  toll: string;
  wash: string;
}
/** Statement amounts are in ledger cents; the daily form uses USD. */
export function dailyEnergyBankAllocation(rows: readonly Transaction[], amountUsd: number, user: User) {
  const energy = rows.filter(row => row.ubDailyExpense?.slot === "energy");
  const lines = energy.flatMap(row => row.statementLines || []).filter(line => line.amountCents > 0);
  const allocatedCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const rate = energy[0]?.exchangeRate || (user.currency === "USD" || !user.currency ? 1 : user.uberExchangeRate);
  const fullyAllocated = allocatedCents > 0 && !!rate && allocatedCents >= Math.round(roundMoney(amountUsd * rate) * 100);
  return {allocatedCents, fullyAllocated, accountIds: [...new Set(lines.map(line => line.accountId))]};
}
export function linkedExpenses(
  rows: Transaction[],
  userId: string,
  dailyId?: number,
) {
  return rows.filter(
    (t) =>
      t.userId === userId &&
      dailyId !== undefined &&
      t.ubDailyExpense?.dailyId === dailyId,
  );
}
export function expenseInput(
  rows: Transaction[],
  user: User,
): DailyExpenseInput {
  const amount = (slot: ExpenseSlot) => {
    const linked = rows.filter((t) => t.ubDailyExpense?.slot === slot);
    return linked.length
      ? String(linked.reduce((sum, t) => sum + usdTransactionAmount(t, user), 0))
      : '';
  };
  return {
    energyType: rows.some((t) => t.category === "energy-gas")
      ? "gas"
      : "electric",
    energy: amount("energy"),
    energyPaymentAccountId: rows.find(row => row.ubDailyExpense?.slot === "energy")?.assetAccountId,
    toll: amount("toll"),
    wash: amount("wash"),
  };
}
function signature(rows: Transaction[]) {
  return JSON.stringify(rows.slice().sort((a, b) => a.id.localeCompare(b.id)));
}
/** Only explicitly linked entries are edited. Existing manual/imported expenses are never guessed. */
export function saveDailyExpenses(
  rows: Transaction[],
  user: User,
  record: DailyRecord,
  input: DailyExpenseInput,
  baseline: Transaction[],
  changed: ExpenseSlot[],
) {
  let result = [...rows];
  for (const slot of changed) {
    const current = linkedExpenses(result, user.id, record.id).filter(
      (t) => t.ubDailyExpense?.slot === slot,
    );
    const expected = baseline.filter((t) => t.ubDailyExpense?.slot === slot);
    if (signature(current) !== signature(expected))
      throw new Error(
        "关联支出已在财务中修改，请撤销未提交修改后重新填写支出。",
      );
    if (slot === "energy" && current.length > 1)
      throw new Error("该日有多条能源支出，请在交易明细中逐笔修改。");
    if (current.length > 1 && current.some(row => row.assetAccountId || row.statementLines?.length))
      throw new Error("该栏有多条已关联付款账户的支出，请在交易明细中逐笔修改。");
    const value = Number(input[slot] || 0);
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.00001
    )
      throw new Error("支出金额须为非负数，最多两位小数");
    const prior = current[0];
    const rate = prior?.exchangeRate || (value ? uberRate(user) : 1);
    result = result.filter((t) => !current.some((p) => p.id === t.id));
    if (!value) {
      if (prior?.statementLines?.length) throw new Error("已有银行分笔，清零前请先核对流水。");
      continue;
    }
    const category =
      slot === "energy"
        ? `energy-${input.energyType}`
        : slot === "toll"
          ? "toll"
          : "car-wash";
    const name =
      slot === "energy"
        ? input.energyType === "gas"
          ? "油费"
          : "电费"
        : slot === "toll"
          ? "路桥费"
          : "洗车费";
    const platformLabel = record.platform === "uber" || record.platform === "lyft" ? "UB" : workPlatformLabel(record.platform);
    const now = new Date().toISOString();
    let assetAccountId = prior?.assetAccountId;
    if (category === "energy-electric") {
      const defaultAccount = defaultDailyElectricAccountId(user);
      const fallback = assetAccountId || defaultAccount;
      const selected = input.energyPaymentAccountId === undefined ? fallback : input.energyPaymentAccountId || defaultAccount;
      if (dailyEnergyBankAllocation(current,value,user).fullyAllocated) {
        if (selected !== fallback) throw new Error("这笔电费已由银行分笔全部分配，请在银行核对中修改。");
      } else {
        if (selected && selected !== prior?.assetAccountId &&
          !user.financeAccounts?.some(a => a.id === selected && a.active !== false && !a.deleted))
          throw new Error("所选付款账户已不可用，请重新选择。");
        assetAccountId = selected;
      }
    }
    result.push(
      normalizeTransaction(
        {
          ...prior,
          assetAccountId,
          assetDate: assetAccountId ? prior?.assetDate : undefined,
          id: prior?.id || `ub-expense:${crypto.randomUUID()}`,
          userId: user.id,
          sourceType: "manual",
          type: "expense",
          category,
          projectId: user.uberProjectId,
          vehicleId: record.vehicleId,
          platform: record.platform,
          date: record.date,
          amount: roundMoney(value * rate),
          originalAmount: value,
          originalCurrency: "USD",
          exchangeRate: rate,
        description: prior?.description && !/^(?:UB|Uber Eats|DoorDash)每日记录 · (电费|油费|路桥费|洗车费)$/.test(prior.description) ? prior.description : `${platformLabel}每日记录 · ${name}`,
        businessType: 'ordinary',
          tags: prior?.tags || [`${platformLabel}记账`],
          ubDailyExpense: { dailyId: record.id, slot },
          createdAt: prior?.createdAt || now,
          updatedAt: now,
        },
        user,
      ),
    );
  }
  return result;
}

/** Moving a daily record moves its explicit expenses; deleting it retains the financial entries. */
export function alignDailyExpenses(
  rows: Transaction[],
  userId: string,
  daily: DailyRecord[],
) {
  return rows.map((t) => {
    if (t.userId !== userId || !t.ubDailyExpense) return t;
    const record = daily.find((r) => r.id === t.ubDailyExpense!.dailyId);
    if (!record) {
      const { ubDailyExpense, ...retained } = t;
      return retained;
    }
    if (
      t.date === record.date &&
      t.vehicleId === record.vehicleId &&
      t.platform === record.platform
    )
      return t;
    return {
      ...t,
      date: record.date,
      vehicleId: record.vehicleId,
      platform: record.platform,
      updatedAt: new Date().toISOString(),
    };
  });
}
