import { isWorkPlatform } from "./types";
import {validateOperatingTargets} from "./operatingTargets";
import {validateTimeUsage} from "./timeUsage";
import {validateWeeklyCardIncome, weeklyDriverCumulative} from "./weeklyIncome";
import { LedgerEngine } from "./engine";
import {
  DEFAULT_VEHICLE,
  emptyUBState,
  ENTITY_FIELDS,
  requireDate,
  type UBState,
} from "./state";
import {checkRideSegments} from './rideSegments'
import { normalizeDailyRecord } from "./normalization";
import { roundMiles, validateNonNegative } from "./calculations";
import type { DailyRecord, EntityTable } from "./types";

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const tables = ["vehicles", "daily", ...Object.keys(ENTITY_FIELDS)] as const;
const numericId = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;
export function validateUBState(state: UBState): void {
  if (
    !state ||
    state.version !== 1 ||
    typeof state.userId !== "string" ||
    !state.userId ||
    !state.settings ||
    !state.nextIds ||
    !state.importMaps ||
    !Array.isArray(state.importedHashes)
  )
    throw new Error("工作收入备份结构无效");
  validateOperatingTargets(state.settings.operatingTargets);
  validateWeeklyCardIncome(state.weeklyCardIncome);
  for (const table of tables) {
    if (!Array.isArray(state[table]) || state[table].length > 100000)
      throw new Error(`工作收入 ${table} 格式或条数无效`);
    const ids = new Set<number>();
    for (const row of state[table]) {
      if (!row || !numericId(row.id) || ids.has(row.id!))
        throw new Error(`${table} 存在无效或重复 ID`);
      ids.add(row.id!);
    }
  }
  if (!state.vehicles.length) throw new Error("备份没有车辆");
  const vehicles = new Set(state.vehicles.map((v) => v.id));
  validateTimeUsage(state.timeUsage, vehicles);
  for (const v of state.vehicles) {
    if (typeof v.model !== "string" || typeof v.notes !== "string")
      throw new Error("车辆字段无效");
    validateNonNegative({
      初始里程: v.initialOdometer,
      购车金额: v.purchasePrice,
      购车里程: v.purchaseOdometer,
      历史回收: v.preRecoveredAmount,
    });
    if (v.purchaseDate) requireDate(v.purchaseDate, "购车日期");
  }
  if (!vehicles.has(state.settings.currentVehicleId))
    throw new Error("默认车辆不存在");
  const dates = new Set<string>();
  for (const row of state.daily) {
    requireDate(row.date);
    checkRideSegments(row);
    if (row.weeklyCumulative !== undefined && (typeof row.weeklyCumulative !== 'number' || !Number.isFinite(row.weeklyCumulative) || row.weeklyCumulative < 0 || Math.abs(row.weeklyCumulative*100-Math.round(row.weeklyCumulative*100))>1e-7))
      throw new Error('每周累计收入无效');
    if (row.weeklyDriverBalance !== undefined) {
      if (typeof row.weeklyDriverBalance !== 'number') throw new Error('司机 APP 余额无效');
      const cumulative = weeklyDriverCumulative(row.weeklyDriverBalance, row.date, row.platform, state.weeklyCardIncome);
      if (row.weeklyCumulative !== cumulative) throw new Error(`${row.date} 的司机余额、入卡收入与本周累计不一致，请使用完整 Housekeeper 备份恢复`);
    }
    if (!vehicles.has(row.vehicleId))
      throw new Error("每日记录关联的车辆不存在");
    const key = `${row.vehicleId}:${row.date}:${row.platform}`;
    if (dates.has(key)) throw new Error("同车同日期同平台存在重复记录");
    dates.add(key);
    if (
      !isWorkPlatform(row.platform) ||
      ![1, 2].includes(row.mileageRuleVersion!) ||
      typeof row.isRestDay !== "boolean"
    )
      throw new Error("平台、休息日或里程版本无效");
    if (row.cashTipIncome !== undefined && (!Number.isFinite(row.cashTipIncome) || row.cashTipIncome < 0 || row.cashTipIncome > row.tipIncome || row.cashTipIncome > row.totalIncome)) throw new Error("现金小费超出每日收入明细");
    const amounts = [
      "income",
      "baseIncome",
      "tipIncome",
      "bonusIncome",
      "totalIncome",
      "activeMiles",
      "deadheadMiles",
      "personalMiles",
      "energyCost",
      "tollCost",
      "workMinutes",
      "totalDailyMiles",
      "legacyUnclassifiedMiles",
    ];
    for (const key of amounts) validateNonNegative({ [key]: row[key] });
    if (!Number.isInteger(row.workMinutes)) throw new Error("工时分钟必须为整数");
    for (const key of ["tripCount", "points"] as const) {
      const value = row[key];
      if (value === undefined) continue;
      validateNonNegative({ [key]: value });
      if (!Number.isSafeInteger(value)) throw new Error("今日订单数和今日积分数必须为非负整数");
    }
    if (typeof row.notes !== "string") throw new Error("记录备注无效");
  }
  const engine = new LedgerEngine(state);
  if (
    state.mode === "unified" &&
    (Object.keys(ENTITY_FIELDS).some((k) => state[k].length) ||
      state.daily.some((r) => r.energyCost || r.tollCost || r.chargingCost))
  )
    throw new Error("运营支出必须在财务中心登记");
  const settlementIds = new Set<string>();
  for (const s of state.settlements || []) {
    if (
      !s.id ||
      settlementIds.has(s.id) ||
      !isWorkPlatform(s.platform) ||
      !Array.isArray(s.allocations)
    )
      throw new Error("结算记录格式无效");
    settlementIds.add(s.id);
    requireDate(s.paidOn, "打款日期");
    validateNonNegative({ 打款金额: s.amount });
    if (
      [s.amount, ...s.allocations.map((a) => a.amount)].some(
        (amount) => Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7,
      )
    )
      throw new Error("结算金额最多两位小数");
    const ids = new Set<number>();
    for (const a of s.allocations) {
      const daily = state.daily.find((r) => r.id === a.dailyId);
      if (!daily || daily.platform !== s.platform || ids.has(a.dailyId))
        throw new Error("结算匹配的每日记录无效");
      ids.add(a.dailyId);
      validateNonNegative({ 匹配金额: a.amount });
    }
    if (
      s.matchedTransaction &&
      (s.matchedTransaction.userId !== state.userId ||
        s.matchedTransaction.type !== "income" ||
        !["manual", undefined].includes(s.matchedTransaction.sourceType))
    )
      throw new Error("结算原手工交易无效");
  }
  if(state.archivedSettlements!==undefined && !Array.isArray(state.archivedSettlements)) throw new Error("结算归档格式无效");
  for(const archived of state.archivedSettlements||[]) {
    const s=archived?.settlement,match=s?.matchedTransaction;
    if(!s || !s.id || s.id!==archived.id || settlementIds.has(s.id) || !archived.reason?.trim() ||
      !Number.isFinite(Date.parse(archived.archivedAt)) || !isWorkPlatform(s.platform) || !Array.isArray(s.allocations) ||
      (match && (match.userId!==state.userId || match.type!=="income" || !["manual",undefined].includes(match.sourceType))))
      throw new Error("结算归档证据无效或编号冲突");
    settlementIds.add(s.id);
    requireDate(s.paidOn,"归档打款日期");
    validateNonNegative({归档打款金额:s.amount});
  }
  for (const table of Object.keys(ENTITY_FIELDS) as EntityTable[])
    for (const row of state[table]) {
      // Validate on a disposable engine; never persist a partially valid import.
      engine.saveEntity(table, row);
    }
}

function recordObject(value: unknown): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("备份记录格式无效");
  return value as Record<string, any>;
}
export function parseUberBackup(payload: unknown, userId: string): UBState {
  const p = recordObject(payload);
  if (p.data?.ubLedger)
    throw new Error(
      "这是完整 Housekeeper 备份，请在设置 → 自动备份中恢复，以保留关联财务交易和结算",
    );
  if (
    p.format !== "paodan-ledger-backup" ||
    !p.tables ||
    !Number.isInteger(p.version) ||
    p.version < 1 ||
    p.version > 10
  )
    throw new Error("仅支持跑单账本 schema 1–10 JSON 备份");
  const source = recordObject(p.tables),
    state = emptyUBState(userId);
  for (const name of [
    "vehicle_settings",
    "daily_records",
    ...Object.keys(ENTITY_FIELDS),
  ])
    if (!Array.isArray(source[name])) throw new Error(`备份缺少 ${name} 表`);
  state.vehicles = source.vehicle_settings.map((item: unknown) => {
    const row = recordObject(item);
    return { ...DEFAULT_VEHICLE, ...row, id: Number(row.id) };
  });
  state.daily = source.daily_records.map((item: unknown) => {
    const r = recordObject(item);
    if (r.weeklyDriverBalance !== undefined)
      throw new Error("司机余额记录需要完整 Housekeeper 备份恢复，以保留本周入卡收入与银行关联");
    const row: any = {
      platform: "uber",
      isRestDay: false,
      mileageRuleVersion: 1,
      bonusIncome: 0,
      tipIncome: 0,
      vehicleId: 1,
      notes: "",
      departureTime: "",
      arrivalTime: "",
      personalMiles: 0,
      chargingCost: 0,
      tollCost: 0,
      workMinutes: 0,
      workTimeManuallyAdjusted: true,
      ...r,
    };
    if (p.version < 4) {
      row.baseIncome = row.income;
      row.tipIncome = 0;
      row.departureTime = "";
      row.arrivalTime = "";
      row.workTimeManuallyAdjusted = true;
    }
    if (p.version < 5) {
      Object.assign(row, {
        bonusIncome: 0,
        vehicleId: 1,
        energyType: "electric",
        energyCost: row.chargingCost,
        workMiles: roundMiles(row.activeMiles + row.deadheadMiles),
        emptyMiles: row.deadheadMiles,
        passengerMiles: row.activeMiles,
        totalDailyMiles: roundMiles(
          row.activeMiles + row.deadheadMiles + row.personalMiles,
        ),
        income: Number(row.baseIncome) + Number(row.tipIncome),
      });
    }
    if (p.version < 8) row.mileageRuleVersion = 1;
    if (p.version < 9) row.platform = "uber";
    if (p.version < 10) row.isRestDay = false;
    // Reject invalid raw values before the original compatibility normalizer can mask them.
    for (const key of [
      "income",
      "baseIncome",
      "tipIncome",
      "bonusIncome",
      "activeMiles",
      "deadheadMiles",
      "personalMiles",
      "workMinutes",
      "tripCount",
      "points",
      "chargingCost",
      "energyCost",
      "tollCost",
      "totalMiles",
    ])
      if (row[key] !== undefined) validateNonNegative({ [key]: row[key] });
    if (![0, 1, false, true].includes(row.isRestDay))
      throw new Error("休息日字段无效");
    if (
      ![1, 2].includes(row.mileageRuleVersion) ||
      !isWorkPlatform(row.platform)
    )
      throw new Error("里程版本或平台无效");
    row.legacyUnclassifiedMiles = roundMiles(
      Math.max(
        Number(row.legacyUnclassifiedMiles) || 0,
        (Number(row.totalMiles) || 0) -
          row.activeMiles -
          row.deadheadMiles -
          row.personalMiles,
      ),
    );
    const normalized = normalizeDailyRecord(row as DailyRecord);
    return {
      ...normalized,
      isRestDay: Boolean(row.isRestDay),
      legacyUnclassifiedMiles: row.legacyUnclassifiedMiles,
    };
  });
  for (const table of Object.keys(ENTITY_FIELDS) as EntityTable[])
    (state as any)[table] = source[table].map((item: unknown) => ({
      ...(table === "healthcare_subsidies" ? {} : { vehicleId: 1 }),
      ...recordObject(item),
    }));
  if (Array.isArray(source.app_settings))
    for (const item of source.app_settings) {
      if (["currentVehicleId", "weekStartsOn", "draft"].includes(item.key)) {
        let value;
        try {
          value =
            typeof item.value === "string"
              ? JSON.parse(item.value)
              : item.value;
        } catch {
          throw new Error("旧设置 JSON 无效");
        }
        if (item.key === "draft" && value?.weeklyDriverBalance !== undefined)
          throw new Error("司机余额草稿需要完整 Housekeeper 备份恢复，以保留本周入卡收入");
        (state.settings as any)[item.key] = value;
      }
    }
  if (!state.vehicles.some((v) => v.id === state.settings.currentVehicleId))
    state.settings.currentVehicleId = state.vehicles[0]?.id || 1;
  validateUBState(state);
  return new LedgerEngine(state).state;
}

export function canonicalJSON(value: unknown): string {
  if (Array.isArray(value))
    return "[" + value.map(canonicalJSON).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonicalJSON(value[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export async function backupFingerprint(state: UBState) {
  const semantic = Object.fromEntries(
    tables.map((key) => [
      key,
      state[key]
        .map((row) => {
          const { createdAt, updatedAt, ...data } = row as any;
          return data;
        })
        .sort((a, b) => a.id - b.id),
    ]),
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalJSON(semantic)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function mergeImport(
  current: UBState,
  imported: UBState,
  origin: string,
  hash: string,
) {
  if (
    !origin.trim() ||
    origin.length > 100 ||
    ["__proto__", "constructor", "prototype"].includes(origin)
  )
    throw new Error("请填写有效的导入来源名称");
  const digest = origin + ":" + hash;
  if (
    current.importedHashes.some(
      (value) => value === digest || value.endsWith(":" + hash),
    )
  )
    return { state: copy(current), duplicate: true, added: 0, updated: 0 };
  const engine = new LedgerEngine(current),
    state = engine.state,
    mapping = { ...(state.importMaps[origin] || {}) };
  let added = 0,
    updated = 0;
  for (const table of tables)
    for (const sourceRow of imported[table]) {
      const sourceKey = `${table}:${sourceRow.id}`,
        oldId = mapping[sourceKey];
      const row: any = copy(sourceRow);
      if (
        table === "vehicles" &&
        !oldId &&
        state.vehicles.length === 1 &&
        state.vehicles[0].id === 1 &&
        !state.vehicles[0].model &&
        !state.daily.length &&
        Object.keys(ENTITY_FIELDS).every((k) => !state[k].length)
      )
        row.id = 1;
      else row.id = oldId || engine.nextId(table, state[table]);
      if (table !== "vehicles" && table !== "healthcare_subsidies") {
        row.vehicleId = mapping[`vehicles:${sourceRow["vehicleId"]}`];
        if (!row.vehicleId) throw new Error("导入车辆 ID 映射缺失");
      }
      if (state[table].some((r) => r.id === row.id)) updated++;
      else added++;
      (state as any)[table] = [
        ...state[table].filter((r) => r.id !== row.id),
        row,
      ];
      mapping[sourceKey] = row.id;
    }
  // Preserve a local unfinished draft. Imported drafts are mapped only when none exists.
  if (!state.settings.draft && imported.settings.draft) {
    const draft = copy(imported.settings.draft);
    draft.vehicleId =
      mapping[
        `vehicles:${draft.vehicleId || imported.settings.currentVehicleId}`
      ];
    if (draft.id) draft.id = mapping[`daily:${draft.id}`];
    state.settings.draft = draft;
  }
  state.importMaps[origin] = mapping;
  state.importedHashes.push(digest);
  validateUBState(state);
  return {
    state: new LedgerEngine(state).state,
    duplicate: false,
    added,
    updated,
  };
}
