import { recurringSchedule } from "./recurringSchedule";
import { localDateKey } from "./localDate";
import type { FinanceBudget, FinanceRecurring } from "../types";
import { financeWrite } from "./financeWriteQueue";
import { storageSetBatch } from "./storage";
import {
  currentFinanceUser,
  readCollection,
  financeChanged,
  profileEntries,
} from "./financeCatalog";
import { validDate } from "./ub-ledger/state";

export function planRepository<T extends FinanceBudget | FinanceRecurring>(
  key: string,
) {
  function valid(row: T, original?: T) {
    const u = currentFinanceUser(row.userId);
    if (
      !Number.isFinite(row.amount) ||
      row.amount < 0 ||
      Math.abs(row.amount * 100 - Math.round(row.amount * 100)) > 1e-7
    )
      throw new Error("请输入有效金额");
    if (!u.financeCategoryDefinitions!.some((c) => c.id === row.category))
      throw new Error("类别不存在");
    if (
      row.projectId &&
      !u.financeProjects!.some((p) => p.id === row.projectId)
    )
      throw new Error("项目不存在");
    if (
      "startDate" in row &&
      (!validDate(row.startDate.slice(0, 10)) ||
        (row.nextDate !== undefined && !validDate(row.nextDate.slice(0, 10))) ||
        !["weekly", "monthly", "yearly"].includes(row.frequency))
    )
      throw new Error("长期订阅日期或频率无效");
    if ('startDate' in row) {
      if (!row.description?.trim() || !['income', 'expense'].includes(row.type))
        throw new Error('请填写有效的订阅名称和类型');
      const previous = original && 'startDate' in original ? original.paymentAccountId : undefined;
      // Keep a historical disabled/missing association on unrelated edits, but
      // never allow a new reference to another user's, removed or disabled card.
      if (row.paymentAccountId && row.paymentAccountId !== previous &&
        !u.financeAccounts?.some(account => account.id === row.paymentAccountId && account.active))
        throw new Error('付款卡片不存在或已停用，请重新选择');
    }
    return u;
  }
  return {
    list: async (userId: string) =>
      readCollection<T>(key).filter((r) => r.userId === userId),
    add: (item: Omit<T, "id">): Promise<T> =>
      financeWrite(async () => {
        if ('expenseLinks' in item) throw new Error('请在订阅的核对扣款中关联已有支出');
        const row = { ...item, id: crypto.randomUUID() } as T,
          u = valid(row);
        await storageSetBatch([
          [key, JSON.stringify([...readCollection<T>(key), row])],
          ...profileEntries(u),
        ]);
        financeChanged();
        return row;
      }),
    update: (id: string, patch: Partial<T>) =>
      financeWrite(async () => {
        const rows = readCollection<T>(key),
          old = rows.find((r) => r.id === id);
        if (!old) throw new Error("计划不存在");
        if ('expenseLinks' in patch && JSON.stringify(patch.expenseLinks) !== JSON.stringify((old as FinanceRecurring).expenseLinks))
          throw new Error('请在订阅的核对扣款中修改已有支出关联');
        const row = { ...old, ...patch, id, userId: old.userId };
        valid(row, old);
        await storageSetBatch([
          [key, JSON.stringify(rows.map((r) => (r.id === id ? row : r)))],
        ]);
        financeChanged();
      }),
    delete: (id: string) =>
      financeWrite(async () => {
        await storageSetBatch([
          [
            key,
            JSON.stringify(readCollection<T>(key).filter((r) => r.id !== id)),
          ],
        ]);
        financeChanged();
      }),
  };
}

/** Reminder-only estimates. Reading a plan never posts or advances ledger entries.
 * Weekly plans use 52 / 12 payments per average month; yearly plans use 1 / 12.
 */
export function recurringSummary(rows: FinanceRecurring[], today = localDateKey()) {
  const items = rows.map(row => ({
    description: row.description,
    type: row.type,
    amount: row.amount,
    frequency: row.frequency,
    nextDate: recurringSchedule(row, today).date,
    projectId: row.projectId,
  }));
  const monthly = (type: "income" | "expense") => Math.round(
    rows.filter(row => row.type === type).reduce((total, row) => {
      const cents = Math.round(row.amount * 100);
      return total + cents * (row.frequency === "weekly" ? 52 / 12 : row.frequency === "yearly" ? 1 / 12 : 1);
    }, 0),
  ) / 100;
  return {
    count: rows.length,
    incomeCount: rows.filter(row => row.type === "income").length,
    expenseCount: rows.filter(row => row.type === "expense").length,
    estimatedMonthlyExpense: monthly("expense"),
    estimatedMonthlyIncome: monthly("income"),
    items,
  };
}
