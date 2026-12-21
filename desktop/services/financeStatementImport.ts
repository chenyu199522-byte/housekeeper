import type { FinanceCategoryDefinition, Transaction, User } from "../types";
import { financeWrite } from "./financeWriteQueue";
import {
  currentFinanceUser,
  financeChanged,
  normalizeTransaction,
  profileEntries,
  readCollection,
} from "./financeCatalog";
import { storageSetBatch } from "./storage";
import { validDate } from "./ub-ledger/state";
import { db } from "./db";

export interface StatementImportPlan {
  format: "housekeeper-reviewed-statement-v1";
  id: string;
  userId: string;
  currency: string;
  categories: Pick<FinanceCategoryDefinition, "id" | "name">[];
  additions: Transaction[];
  updates: { before: Transaction; after: Transaction }[];
}

/** Reviewed imports append or explicitly reconcile existing expenses, never restore a database. */
export function prepareStatementImport(
  plan: StatementImportPlan,
  user: User,
  existing: Transaction[],
) {
  if (
    plan?.format !== "housekeeper-reviewed-statement-v1" ||
    plan.userId !== user.id ||
    !plan.id ||
    plan.currency !== (user.currency || "USD") ||
    !Array.isArray(plan.additions) ||
    !Array.isArray(plan.updates) ||
    !Array.isArray(plan.categories)
  )
    throw new Error("请选择当前账户、当前币种的已核对流水导入文件");
  if (plan.additions.length + plan.updates.length > 10000)
    throw new Error("单次最多导入一万条记录");
  const profile = structuredClone(user);
  profile.financeCategoryDefinitions ||= [];
  for (const category of plan.categories) {
    if (
      !category.id?.trim() ||
      !category.name?.trim() ||
      category.name.length > 60
    )
      throw new Error("导入分类无效");
    const old = profile.financeCategoryDefinitions.find(
      (c) => c.id === category.id,
    );
    if (old && old.name !== category.name)
      throw new Error("分类名称已变化，请重新核对导入文件");
    if (!old)
      profile.financeCategoryDefinitions.push({
        ...category,
        active: true,
        order: profile.financeCategoryDefinitions.length,
      });
  }
  const known = new Map<string, string>();
  for (const batch of profile.financeStatementImports || [])
    for (const source of batch.sources)
      known.set(source.key, source.fingerprint);
  for (const row of existing.filter((t) => t.userId === user.id))
    for (const line of row.statementLines || [])
      known.set(line.key, line.fingerprint);
  const sources: { key: string; fingerprint: string }[] = [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  let added = 0,
    updated = 0,
    skipped = 0;
  let rows = existing.slice();
  const validate = (raw: Transaction) => {
    const row = structuredClone(raw);
    if (
      row.userId !== user.id ||
      !row.id ||
      ids.has(row.id) ||
      !Array.isArray(row.statementLines) ||
      !row.statementLines.length
    )
      throw new Error("记录归属、编号或银行来源不完整");
    ids.add(row.id);
    let cents = 0;
    for (const line of row.statementLines) {
      if (
        !line.key ||
        !line.fingerprint ||
        seen.has(line.key) ||
        !validDate(line.date) ||
        !Number.isSafeInteger(line.amountCents) ||
        line.amountCents < 0 ||
        !profile.financeAccounts?.some((a) => a.id === line.accountId)
      )
        throw new Error("银行流水编号重复、日期金额或账户无效");
      seen.add(line.key);
      cents += line.amountCents;
      const prior = known.get(line.key);
      if (prior && prior !== line.fingerprint)
        throw new Error("已导入流水发生变化，需要重新核对");
    }
    if (cents > Math.round(row.amount * 100))
      throw new Error("银行分笔金额超过账目总额");
    return normalizeTransaction(row, profile);
  };
  for (const raw of plan.additions) {
    if (raw.sourceType !== "statement_import")
      throw new Error("新增流水必须保留银行导入来源");
    const row = validate(raw),
      lines = row.statementLines!;
    const hits = lines.filter((l) => known.has(l.key)).length;
    if (hits === lines.length) {
      skipped++;
      continue;
    }
    if (hits) throw new Error("银行分笔部分已导入，请重新核对");
    if (rows.some((t) => t.id === row.id)) throw new Error("交易编号已存在");
    rows.push(row);
    added++;
    sources.push(
      ...lines.map((l) => ({ key: l.key, fingerprint: l.fingerprint })),
    );
  }
  for (const { before, after } of plan.updates) {
    if (
      before.userId !== user.id ||
      before.type !== "expense" ||
      before.sourceType === "uber_daily" ||
      before.sourceType === "bank_reward"
    )
      throw new Error("只能关联或修正当前账户的既有支出");
    const allowed = new Set([
      "amount",
      "originalAmount",
      "assetAccountId",
      "assetDate",
      "statementLines",
      "updatedAt",
    ]);
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      if (
        !allowed.has(key) &&
        JSON.stringify(before[key]) !== JSON.stringify(after[key])
      )
        throw new Error("核对修正不能改变原交易身份、日期、类别或来源");
    const row = validate(after),
      lines = row.statementLines!;
    const current = rows.find(
      (t) => t.id === before.id && t.userId === user.id,
    );
    if (lines.every((l) => known.has(l.key))) {
      skipped++;
      continue;
    }
    if (!current || JSON.stringify(current) !== JSON.stringify(before))
      throw new Error("原账目已变化，请重新核对后导入");
    if (lines.some((l) => known.has(l.key)))
      throw new Error("银行流水已与其他账目关联");
    rows = rows.map((t) =>
      t.id === before.id && t.userId === user.id ? row : t,
    );
    updated++;
    sources.push(
      ...lines.map((l) => ({ key: l.key, fingerprint: l.fingerprint })),
    );
  }
  if (added || updated)
    profile.financeStatementImports = [
      ...(profile.financeStatementImports || []),
      {
        id: plan.id,
        importedAt: new Date().toISOString(),
        sources,
        added,
        updated,
      },
    ];
  return { profile, rows, added, updated, skipped };
}

export async function importReviewedStatement(
  userId: string,
  plan: StatementImportPlan,
) {
  const result = await financeWrite(async () => {
    const prepared = prepareStatementImport(
      plan,
      currentFinanceUser(userId),
      readCollection<Transaction>("chronos_transactions"),
    );
    if (prepared.added || prepared.updated) {
      await storageSetBatch([
        ...profileEntries(prepared.profile),
        ["chronos_transactions", JSON.stringify(prepared.rows)],
      ]);
      financeChanged();
    }
    return {
      added: prepared.added,
      updated: prepared.updated,
      skipped: prepared.skipped,
    };
  });
  await db.saveBeforeClose(userId);
  return result;
}
