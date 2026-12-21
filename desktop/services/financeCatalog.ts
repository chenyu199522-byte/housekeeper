import { isWorkPlatform } from "./ub-ledger/types";
import { assertLedgerAmount } from '../electron/backup-constraints.mjs';
import type {
  User,
  Transaction,
  FinanceCategoryDefinition,
  FinanceProject,
  FinanceBudget,
  FinanceRecurring,
} from "../types";
import { readCollection, storageGetRaw, storageSetBatch, storageGeneration } from "./storage";
import { financeWrite } from "./financeWriteQueue";
import {
  normalizeFinanceCatalog,
  PERSONAL_PROJECT,
  BANK_PROJECT,
} from "./financeCategories";
import { validDate } from "./ub-ledger/state";
import { classifyIncome } from "./financeIncome";
import { validateAccountLink } from "./financeAccountModel";

export const FINANCE_EVENT = "katanos:finance-changed";
export { readCollection };

// Remember only one owner's distinct category IDs, never mutable records or whole ledgers.
let lastCategories: { userId: string; generation: number; ids: string[] } | undefined;

function usedCategories(userId: string, transactions?: Transaction[]): string[] {
  const generation = storageGeneration();
  if (generation !== undefined && lastCategories?.generation === generation && lastCategories.userId === userId)
    return lastCategories.ids;

  const used = new Set<string>();
  for (const rows of [
    transactions ?? readCollection<Transaction>("chronos_transactions"),
    readCollection<FinanceBudget>("chronos_finance_budgets"),
    readCollection<FinanceRecurring>("chronos_finance_recurring"),
  ]) {
    for (const row of rows) {
      if (row.userId === userId) used.add(row.category);
    }
  }
  const ids = [...used];
  lastCategories = generation !== undefined && ids.length <= 4096 ? {userId, generation, ids} : undefined;
  return ids;
}

function findUser(users: User[], userId: string): User {
  const raw = users.find(u => u.id === userId);
  if (!raw) throw new Error("个人资料不存在");
  return raw;
}

export function currentFinanceUser(userId: string): User {
  const raw = findUser(readCollection<User>("chronos_users"), userId);
  return normalizeFinanceCatalog(raw, usedCategories(userId));
}

export function profileEntries(user: User): Array<[string, string]> {
  const entries: Array<[string, string]> = [
    [
      "chronos_users",
      JSON.stringify([
        ...readCollection<User>("chronos_users").filter(
          (u) => u.id !== user.id,
        ),
        user,
      ]),
    ],
  ];
  const current = JSON.parse(storageGetRaw("chronos_current_user") || "null");
  if (current?.id === user.id)
    entries.push(["chronos_current_user", JSON.stringify(user)]);
  return entries;
}
export function financeChanged() {
  window.dispatchEvent(new CustomEvent(FINANCE_EVENT));
  window.dispatchEvent(new CustomEvent("katanos:profile-changed"));
}
export function normalizeTransaction(
  item: Transaction,
  user: User,
): Transaction {
  validateAccountLink(item, user);
  assertLedgerAmount(item.amount);
  if (
    !["income", "expense"].includes(item.type) ||
    !validDate(item.date.slice(0, 10))
  )
    throw new Error("交易类型或日期无效");
  const category = user.financeCategoryDefinitions!.find(
    (c) => c.id === item.category,
  );
  if (!category) throw new Error("请选择有效类别");
  const projectId =
    item.projectId ||
    (item.sourceType === "bank_reward"
      ? user.financeProjects!.find((p) => p.role === "bank_rewards")!.id
      : user.financeProjects!.find((p) => p.role === "personal")!.id);
  if (!user.financeProjects!.some((p) => p.id === projectId))
    throw new Error("请选择有效归属项目");
  if (projectId === user.uberProjectId) {
    if (item.platform && !isWorkPlatform(item.platform))
      throw new Error("平台无效");
    if (item.vehicleId) {
      const state = readCollection<any>("chronos_ub_ledger").find(
        (s) => s.userId === user.id,
      );
      if (
        !(state?.vehicles || [{ id: 1 }]).some((v) => v.id === item.vehicleId)
      )
        throw new Error("关联车辆不存在");
    }
    if (!item.originalCurrency) {
      const rate =
        user.currency === "USD" || !user.currency ? 1 : user.uberExchangeRate;
      if (!rate || !Number.isFinite(rate) || rate <= 0)
        throw new Error("请先在 UB设置填写美元汇率");
      item = {
        ...item,
        originalCurrency: "USD",
        originalAmount: Math.round((item.amount / rate) * 100) / 100,
        exchangeRate: rate,
      };
    }
  }
  return classifyIncome({
    ...item,
    projectId,
    vehicleId: projectId === user.uberProjectId ? item.vehicleId : undefined,
    platform: projectId === user.uberProjectId ? item.platform : undefined,
    businessType:
      projectId === user.uberProjectId
        ? item.businessType || "uber_unclassified"
        : "ordinary",
  });
}

export type CatalogCommand = {
  kind: "category" | "project";
  action: "save" | "move" | "remove";
  id?: string;
  name?: string;
  active?: boolean;
  direction?: -1 | 1;
  mergeInto?: string;
};
export const financeCatalog = {
  read: currentFinanceUser,
  initialize(userId: string) {
    return financeWrite(async () => {
      const rows = readCollection<Transaction>("chronos_transactions");
      const profiles = readCollection<User>("chronos_users");
      const raw = findUser(profiles, userId);
      const user = normalizeFinanceCatalog(raw, usedCategories(userId, rows));
      let next: Transaction[] | undefined;
      // The income migration owns only these two fields. Keep old rows for rollback.
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row.userId !== userId) continue;
        if (row.type !== "income" && row.incomeClass === undefined && row.incomeType === undefined) continue;
        const updated = classifyIncome(row);
        if (updated.incomeClass === row.incomeClass && updated.incomeType === row.incomeType) continue;
        next ??= rows.slice();
        next[i] = updated;
      }
      const entries: [string,string][] = [];
      const current = JSON.parse(storageGetRaw("chronos_current_user") ?? "null");
      const serialized = JSON.stringify(user);
      if (serialized !== JSON.stringify(raw)) {
        entries.push(["chronos_users", JSON.stringify(profiles.map(p=>p.id === userId ? user : p))]);
      }
      if (current?.id === userId && storageGetRaw("chronos_current_user") !== serialized) {
        entries.push(["chronos_current_user", serialized]);
      }
      if (next) {
        const backupKey = `katanos_income_migration_v1:${userId}`;
        if (!storageGetRaw(backupKey))
          entries.push([
            backupKey,
            JSON.stringify({
              timestamp: new Date().toISOString(),
              transactions: rows.filter((t) => t.userId === userId),
            }),
          ]);
        entries.push(["chronos_transactions", JSON.stringify(next)]);
      }
      if (entries.length) await storageSetBatch(entries);
      return user;
    });
  },
  change(userId: string, command: CatalogCommand): Promise<User> {
    return financeWrite(async () => {
      const user = currentFinanceUser(userId),
        field =
          command.kind === "category"
            ? "financeCategoryDefinitions"
            : "financeProjects";
      let values = [...user[field]!].sort((a, b) => a.order - b.order) as Array<
        FinanceCategoryDefinition & FinanceProject
      >;
      const old = values.find((v) => v.id === command.id),
        entries: Array<[string, string]> = [];
      if (command.action === "save") {
        const name = command.name?.trim();
        if (!name || name.length > 60) throw new Error("名称需要 1–60 个字符");
        if (
          values.some(
            (v) =>
              v.id !== command.id &&
              v.name.toLowerCase() === name.toLowerCase(),
          )
        )
          throw new Error("名称已存在");
        if (command.id && !old) throw new Error("项目或类别不存在");
        const next = {
          ...old,
          id: old?.id || crypto.randomUUID(),
          name,
          active: command.active ?? old?.active ?? true,
          order: old?.order ?? values.length,
        };
        values = old
          ? values.map((v) => (v.id === old.id ? next : v))
          : [...values, next];
      } else if (command.action === "move") {
        const index = values.findIndex((v) => v.id === command.id),
          target = index + (command.direction || 1);
        if (index >= 0 && target >= 0 && target < values.length)
          values.splice(target, 0, ...values.splice(index, 1));
      } else {
        if (!old) throw new Error("项目或类别不存在");
        if (old.role && command.mergeInto)
          throw new Error("系统项目保留稳定关联，可改名或停用");
        const target = values.find((v) => v.id === command.mergeInto);
        if (command.mergeInto && (!target || target.id === old.id))
          throw new Error("合并目标无效");
        const property = command.kind === "category" ? "category" : "projectId";
        let used = false;
        for (const key of [
          "chronos_transactions",
          "chronos_finance_budgets",
          "chronos_finance_recurring",
        ]) {
          const rows = readCollection<any>(key);
          const changed = rows.map((r) => {
            if (
              r.userId !== userId ||
              (r[property] ||
                (property === "projectId" ? PERSONAL_PROJECT : "")) !== old.id
            )
              return r;
            used = true;
            return target ? { ...r, [property]: target.id } : r;
          });
          if (target) entries.push([key, JSON.stringify(changed)]);
        }
        // A matched payment can be restored later; migrate its saved reference too.
        const ubStates = readCollection<any>("chronos_ub_ledger");
        for (const state of ubStates.filter((s) => s.userId === userId))
          for (const settlement of state.settlements || []) {
            const tx = settlement.matchedTransaction;
            if (
              tx &&
              (tx[property] ||
                (property === "projectId" ? PERSONAL_PROJECT : "")) === old.id
            ) {
              used = true;
              if (target) tx[property] = target.id;
            }
          }
        if (target)
          entries.push(["chronos_ub_ledger", JSON.stringify(ubStates)]);
        if (target)
          values = old.system
            ? values.map((v) => (v.id === old.id ? { ...v, active: false } : v))
            : values.filter((v) => v.id !== old.id);
        else if (used || old.system || old.role)
          values = values.map((v) =>
            v.id === old.id ? { ...v, active: false } : v,
          );
        else values = values.filter((v) => v.id !== old.id);
        if (command.kind === "category" && !values.some((v) => v.id === old.id))
          user.financeCategories = (user.financeCategories || []).filter(
            (id) => id !== old.id,
          );
      }
      (user as any)[field] = values.map((v, index) => ({ ...v, order: index }));
      await storageSetBatch([...entries, ...profileEntries(user)]);
      financeChanged();
      return user;
    });
  },
};
