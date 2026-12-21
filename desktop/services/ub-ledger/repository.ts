import {validateOperatingTarget, type OperatingTarget, type OperatingTargetKey} from "./operatingTargets";
import { storageGetRaw, storageSetBatch } from "../storage";
import { financeWrite as persistenceWrite } from "../financeWriteQueue";
import { getCurrentUserSettings } from "../currentUser";
import { plannedArrivalInstant } from "../assistantTimeUsage";
import { changeArrivalPlan, settleArrivalPlan, type ArrivalPlanAction } from "./arrivalPlan";
import type { TimeUsageState } from "./timeUsage";
import { db } from "../db";
import { validateAccountLink } from "../financeAccountModel";
import { LedgerEngine } from "./engine";
import type { DailyRecord } from "./types";
import { UB_KEY, UB_EVENT, emptyUBState, type UBState } from "./state";
import {
  parseUberBackup,
  validateUBState,
  canonicalJSON,
  backupFingerprint,
  mergeImport,
} from "./migration";
import type { Transaction, User } from "../../types";
import { alignDailyExpenses } from "./dailyExpenses";
import type { Settlement } from "./state";
import {saveSettlementRow,removeSettlementRow} from './settlementChanges';
import {
  currentFinanceUser,
  readCollection,
  profileEntries,
  financeChanged,
} from "../financeCatalog";
import {
  syncUberIncome,
  migratedCosts,
  clearLegacyCosts,
  uberRate,
} from "./financeSync";
import { roundMoney } from "./calculations";
import { applyTimeUsageAction, applyTimeUsageCorrection, undoTimeUsageDeparture, timeUsageSignature, type TimeUsageAction, type TimeUsageActionInput, type TimeUsageCorrection } from './timeUsage';

function all(): UBState[] {
  const raw = storageGetRaw(UB_KEY);
  if (!raw) return [];
  const data = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error("工作收入本地数据损坏，请恢复备份");
  return data;
}
function readBook(books: UBState[], userId: string): UBState {
  const state = books.find((s) => s.userId === userId) || {
    ...emptyUBState(userId),
    mode: "unified" as const,
    settlements: [],
  };
  validateUBState(state);
  return state;
}
// Stay on the original book. Constructing a LedgerEngine for an automatic
// arrival would also recalculate odometers unrelated to the time record.
function writeArrival(userId: string, change: (state: UBState) => TimeUsageState | undefined, active: () => boolean) {
  return persistenceWrite(async () => {
    if (!active() || getCurrentUserSettings()?.id !== userId) return;
    const books = all();
    const state = readBook(books, userId);
    const usage = change(state);
    if (!usage) return;
    const next = { ...state, timeUsage: usage, revision: state.revision + 1 };
    validateUBState(next);
    await storageSetBatch([[UB_KEY, JSON.stringify(books.map(book => book === state ? next : book))]]);
    window.dispatchEvent(new CustomEvent(UB_EVENT));
    db.autosave(userId);
    return structuredClone(usage);
  });
}

export const ubRepository = {
  pendingArrivalAt(userId: string) {
    const book = all().find(row => row.userId === userId);
    return book?.timeUsage?.sessions.find(row => row.arrivalPlan?.status === 'pending')?.arrivalPlan?.at;
  },
  async changeArrivalPlan(userId: string, sessionId: string, action: ArrivalPlanAction,
    data: {at?: string; planId?: string}, expectedSignature: string) {
    const input = { ...data };
    const saved = await writeArrival(userId, state => {
      if (timeUsageSignature(state.timeUsage) !== expectedSignature) throw new Error('时间记录已更新，请重新核对预计回家时间');
      const now = new Date().toISOString();
      if (input.at !== undefined) input.at = plannedArrivalInstant(input.at, now);
      return changeArrivalPlan(state, sessionId, action, input, now, crypto.randomUUID());
    }, () => true);
    if (!saved) throw new Error('当前资料已切换，请重新打开时间记录');
    return saved;
  },
  completeDueArrival(userId: string, active: () => boolean) {
    return writeArrival(userId, state => settleArrivalPlan(state, new Date().toISOString()), active);
  },
  async timeUsageAction(userId: string, action: TimeUsageAction, expectedSignature: string, input: TimeUsageActionInput = {}) {
    const captured = { ...input, at: input.at ?? new Date().toISOString() };
    return persistenceWrite(async () => {
      const state = this.read(userId).state;
      if (timeUsageSignature(state.timeUsage) !== expectedSignature) throw new Error('时间记录已更新，请按当前状态重新操作');
      state.timeUsage = applyTimeUsageAction(state, action, captured);
      state.revision++;
      validateUBState(state);
      await storageSetBatch([[UB_KEY, JSON.stringify([...all().filter(s => s.userId !== userId), state])]]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
      return structuredClone(state.timeUsage);
    });
  },
  async correctTimeUsageSession(userId: string, id: string, patch: TimeUsageCorrection, expectedSignature: string, beforeWrite?: () => void) {
    const captured = structuredClone(patch);
    return persistenceWrite(async () => {
      beforeWrite?.();
      const state = this.read(userId).state;
      if (timeUsageSignature(state.timeUsage) !== expectedSignature) throw new Error('时间记录已更新，请重新打开后修改');
      state.timeUsage = applyTimeUsageCorrection(state, id, captured);
      state.revision++;
      validateUBState(state);
      await storageSetBatch([[UB_KEY, JSON.stringify([...all().filter(s => s.userId !== userId), state])]]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
      return structuredClone(state.timeUsage);
    });
  },
  async deleteTimeUsageSession(userId: string, id: string, expectedSignature: string) {
    return persistenceWrite(async () => {
      const state = this.read(userId).state;
      if (timeUsageSignature(state.timeUsage) !== expectedSignature) throw new Error('时间记录已更新，请重新打开后修改');
      state.timeUsage = undoTimeUsageDeparture(state, id);
      state.revision++;
      validateUBState(state);
      await storageSetBatch([[UB_KEY, JSON.stringify([...all().filter(s => s.userId !== userId), state])]]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
      return structuredClone(state.timeUsage);
    });
  },
  async setOperatingTarget(userId: string, key: OperatingTargetKey, value: OperatingTarget, expected?: OperatingTarget) {
    validateOperatingTarget(key, value);
    const captured = structuredClone(value), previous = expected && structuredClone(expected);
    return persistenceWrite(async () => {
      const state = structuredClone(all().find(s => s.userId === userId) || {...emptyUBState(userId), mode: "unified" as const, settlements: []});
      const latest = state.settings.operatingTargets?.[key];
      if (JSON.stringify(latest) !== JSON.stringify(previous)) throw new Error("进度已在别处更新，请关闭后重新打开再填写");
      state.settings.operatingTargets = {...state.settings.operatingTargets, [key]: captured};
      state.revision++;
      validateUBState(state);
      await storageSetBatch([[UB_KEY, JSON.stringify([...all().filter(s => s.userId !== userId), state])]]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
    });
  },
  async setWeeklyIncomeEnabled(userId: string, enabled: boolean) {
    return persistenceWrite(async () => {
      const engine = this.read(userId);
      engine.saveSettings({weeklyIncomeEnabled: enabled});
      engine.state.revision++;
      validateUBState(engine.state);
      await storageSetBatch([[UB_KEY, JSON.stringify([...all().filter(s => s.userId !== userId), engine.state])]]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
    });
  },
  read(userId: string) {
    return new LedgerEngine(readBook(all(), userId));
  },
  // A local assistant approval covers one new day. The full form's mutate() also
  // rebuilds historical postings, which would silently fill old or deleted gaps.
  async appendLocalDaily(
    userId: string,
    prepare: (engine: LedgerEngine) => { record: DailyRecord; extra: Transaction[] },
  ): Promise<DailyRecord> {
    return persistenceWrite(async () => {
      const books = all();
      const prior = readBook(books, userId);
      const engine = new LedgerEngine(prior);
      const { record, extra } = prepare(engine);
      if (prior.mode !== "unified" || engine.state.nextIds.daily !== record.id + 1)
        throw new Error("新日报编号无效，请重新核对。");
      const next: UBState = {
        ...prior,
        revision: prior.revision + 1,
        daily: [...prior.daily, record],
        nextIds: { ...prior.nextIds, daily: engine.state.nextIds.daily },
        vehicles: prior.vehicles.map((vehicle) => vehicle.id === record.vehicleId
          ? { ...vehicle, currentOdometer: engine.getVehicle(record.vehicleId).currentOdometer }
          : vehicle),
      };
      validateUBState(next);
      const profile = currentFinanceUser(userId);
      const existing = readCollection<Transaction>("chronos_transactions");
      const additions = syncUberIncome({ ...next, daily: [record] }, [], profile);
      if (canonicalJSON(additions) !== canonicalJSON(extra) ||
        existing.some((t) => additions.some((a) => a.id === t.id)))
        throw new Error("新日报与财务流水编号或金额不符，请重新核对。");
      await storageSetBatch([
        [UB_KEY, JSON.stringify([...books.filter((s) => s.userId !== userId), next])],
        ["chronos_transactions", JSON.stringify([...existing, ...additions])],
        ...profileEntries(profile),
      ]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      financeChanged();
      db.autosave(userId);
      return record;
    });
  },
  async mutate<T>(
    userId: string,
    operation: (engine: LedgerEngine) => T,
    financialEdit?: (
      transactions: Transaction[],
      user: User,
      result: T,
    ) => Transaction[],
  ): Promise<T> {
    return persistenceWrite(async () => {
      const engine = this.read(userId),
        result = operation(engine);
      validateUBState(engine.state);
      engine.state.revision++;
      const vehicles = new Set(engine.state.vehicles.map((v) => v.id));
      if (
        readCollection<Transaction>("chronos_transactions").some(
          (t) =>
            t.userId === userId && t.vehicleId && !vehicles.has(t.vehicleId),
        )
      )
        throw new Error("车辆仍有关联财务交易，不能删除");
      const profile = currentFinanceUser(userId);
      const previous = readCollection<Transaction>("chronos_transactions");
      const transactions = syncUberIncome(
        engine.state,
        alignDailyExpenses(
          financialEdit ? financialEdit(previous, profile, result) : previous,
          userId,
          engine.state.daily,
        ),
        profile,
      );
      await storageSetBatch([
        [
          UB_KEY,
          JSON.stringify([
            ...all().filter((s) => s.userId !== userId),
            engine.state,
          ]),
        ],
        ["chronos_transactions", JSON.stringify(transactions)],
        ...profileEntries(profile),
      ]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      financeChanged();
      db.autosave(userId);
      return result;
    });
  },
  async previewImport(userId: string, payload: unknown, origin: string) {
    const imported = parseUberBackup(payload, userId),
      hash = await backupFingerprint(imported);
    const current = this.read(userId).state;
    // Merge validates legacy rows before they are transformed to the unified money ledger.
    const report = mergeImport(
        { ...current, mode: undefined },
        imported,
        origin,
        hash,
      ),
      profile = currentFinanceUser(userId);
    const costs = migratedCosts(
      imported,
      report.state.importMaps[origin] || {},
      origin,
      profile,
    );
    const previous = readCollection<Transaction>("chronos_transactions").filter(
      (t) => t.userId === userId,
    );
    const conflicts: { key: string; label: string; matches: Transaction[] }[] =
      [];
    for (const cost of costs) {
      const matches = previous.filter(
        (t) =>
          (!t.sourceType || t.sourceType === "manual") &&
          t.type === cost.type &&
          t.amount === cost.amount &&
          t.date.slice(0, 10) === cost.date,
      );
      if (matches.length)
        conflicts.push({
          key: cost.sourceId!,
          label: cost.description,
          matches,
        });
    }
    for (const r of imported.daily) {
      const matches = previous.filter(
        (t) =>
          (!t.sourceType || t.sourceType === "manual") &&
          t.type === "income" &&
          t.date.slice(0, 10) === r.date &&
          t.amount === roundMoney(r.totalIncome * uberRate(profile)),
      );
      if (matches.length)
        conflicts.push({
          key: `daily:${r.id}`,
          label: `${r.date} 每日收入`,
          matches,
        });
    }
    return { imported, hash, ...report, costs, conflicts };
  },
  async importBackup(
    userId: string,
    payload: unknown,
    origin: string,
    decisions: Record<string, string> = {},
  ) {
    return persistenceWrite(async () => {
      const report = await this.previewImport(userId, payload, origin);
      if (report.duplicate) return report;
      for (const conflict of report.conflicts)
        if (!(conflict.key in decisions))
          throw new Error("请核对并选择已有手工财务记录的处理方式");
      const profile = currentFinanceUser(userId),
        previous = readCollection<Transaction>("chronos_transactions");
      // A source row whose paid cost becomes zero removes only that imported source.
      // Rows absent from a merge backup stay intact.
      const represented = new Set<string>();
      for (const r of report.imported.daily)
        for (const table of ["daily-energy", "daily-toll"])
          represented.add(`${origin}:${table}:${r.id}`);
      for (const table of [
        "maintenance_records",
        "insurance_records",
        "registration_records",
        "tire_records",
        "healthcare_subsidies",
      ])
        for (const r of report.imported[table])
          represented.add(`${origin}:${table}:${r.id}`);
      const activeCosts = new Set(report.costs.map((t) => t.sourceId));
      if (previous.some(t => t.userId === userId && t.sourceType === 'uber_import' && t.migratedExpenseCorrection &&
        represented.has(t.sourceId!) && !activeCosts.has(t.sourceId)))
        throw new Error("该迁移费用的分类已由本人更正，请先核对旧资料中的零金额。");
      const droppingBankAllocation = previous.some(t =>
        t.userId===userId && t.sourceType==='uber_import' && t.type==='expense' &&
        represented.has(t.sourceId!) && !activeCosts.has(t.sourceId) && !!t.statementLines?.length);
      if (droppingBankAllocation) throw new Error("该费用已有银行分笔，不能通过重新导入将其清零。");
      let transactions = previous.filter(
        (t) =>
          !(
            t.userId === userId &&
            t.sourceType === "uber_import" &&
            represented.has(t.sourceId!) &&
            !activeCosts.has(t.sourceId)
          ),
      );
      const used = new Set<string>();
      for (const conflict of report.conflicts) {
        const match = decisions[conflict.key];
        if (!match || match === "keep") continue;
        if (!conflict.matches.some((t) => t.id === match) || used.has(match))
          throw new Error("手工交易匹配无效或重复使用");
        used.add(match);
        if (conflict.key.startsWith("daily:")) {
          const mappedId = report.state.importMaps[origin][conflict.key];
          transactions = transactions.map((t) =>
            t.id === match
              ? { ...t, sourceType: "uber_daily", sourceId: String(mappedId) }
              : t,
          );
        }
      }
      for (const cost of report.costs) {
        const prior = transactions.find(
          (t) =>
            t.userId === userId &&
            t.sourceType === "uber_import" &&
            t.sourceId === cost.sourceId,
        );
        const matched = decisions[cost.sourceId!];
        const id =
          matched && matched !== "keep" ? matched : prior?.id || cost.id;
        const existing = prior?.id===id ? prior : transactions.find(t=>t.userId===userId && t.id===id);
        if (cost.type === "expense" && prior && prior.id !== id && (prior.assetAccountId || prior.statementLines?.length))
          throw new Error("原费用已关联付款账户，请保留原记录并核对手工交易。");
        if (cost.type === "expense" && existing) {
          // The work backup supplies the cost. The finance ledger owns the payment card and postings.
          cost.assetAccountId=existing.assetAccountId;
          cost.assetDate=existing.assetDate;
          cost.statementLines=existing.statementLines;
          validateAccountLink(cost,profile);
        }
        if (cost.type === "expense" && prior?.migratedExpenseCorrection) {
          if (prior.id !== id) throw new Error("该迁移费用已经更正，请保留原交易 ID。");
          cost.migratedExpenseCorrection = prior.migratedExpenseCorrection;
          cost.category = prior.category;
          if (prior.migratedExpenseCorrection === 'category-and-name') cost.description = prior.description;
        }
        transactions = transactions.filter(
          (t) =>
            t.id !== id &&
            !(
              t.userId === userId &&
              t.sourceType === "uber_import" &&
              t.sourceId === cost.sourceId
            ),
        );
        transactions.push({
          ...cost,
          id,
          createdAt: prior?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      clearLegacyCosts(report.state);
      validateUBState(report.state);
      transactions = syncUberIncome(report.state, transactions, profile);
      const safety = db.createFullBackupPayload();
      let backupPath = "IndexedDB / katanos_ub_import_backup";
      if (window.katanos?.saveUbSafetyBackup) {
        const result = await window.katanos.saveUbSafetyBackup(safety);
        if (!result.path) throw new Error("导入前备份未成功，已取消导入");
        backupPath = result.path;
      }
      report.state.revision++;
      await storageSetBatch([
        ["katanos_ub_import_backup", JSON.stringify(safety)],
        [
          UB_KEY,
          JSON.stringify([
            ...all().filter((s) => s.userId !== userId),
            report.state,
          ]),
        ],
        ["chronos_transactions", JSON.stringify(transactions)],
        ...profileEntries(profile),
      ]);
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      financeChanged();
      db.autosave(userId);
      return { ...report, backupPath };
    });
  },
  exportBackup(_userId: string) {
    return db.createFullBackupPayload();
  },
  saveSettlement(
    userId: string,
    input: Settlement,
    matchTransactionId?: string,
  ) {
    return persistenceWrite(async () => {
      const engine=this.read(userId);
      const {transactions,settlement:s}=saveSettlementRow(engine.state,input,readCollection<Transaction>("chronos_transactions"),matchTransactionId);
      engine.state.revision++;
      validateUBState(engine.state);
      await storageSetBatch([
        [
          UB_KEY,
          JSON.stringify([
            ...all().filter((s) => s.userId !== userId),
            engine.state,
          ]),
        ],
        ["chronos_transactions", JSON.stringify(transactions)],
      ]);
      financeChanged();
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
      return s;
    });
  },
  deleteSettlement(userId: string, id: string) {
    return persistenceWrite(async () => {
      const engine=this.read(userId);
      const transactions=removeSettlementRow(engine.state,id,readCollection<Transaction>("chronos_transactions"));
      engine.state.revision++;
      await storageSetBatch([
        [
          UB_KEY,
          JSON.stringify([
            ...all().filter((s) => s.userId !== userId),
            engine.state,
          ]),
        ],
        ["chronos_transactions", JSON.stringify(transactions)],
      ]);
      financeChanged();
      window.dispatchEvent(new CustomEvent(UB_EVENT));
      db.autosave(userId);
    });
  },
};
