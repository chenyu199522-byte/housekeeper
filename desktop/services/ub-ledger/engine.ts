import { checkRideSegments } from './rideSegments'
import { isWorkPlatform } from "./types";
// Business rules ported from UBER @ 91875f48. No I/O or persistent summaries here.
import {weeklyIncomeDraft, recalculateWeeklyIncome, validateWeeklyCardIncome} from './weeklyIncome';
import {
  calculateOdometerChain,
  calculateDaily,
  getOperatingWorkMiles,
  calculateRepayment,
  calculateWorkMinutesFromTimes,
  parseWorkTime,
  formatWorkTime,
  roundMiles,
  roundMoney,
  safeDivide,
  validateClockTime,
  validateNonNegative,
} from "./calculations";
import { getActualTotalIncome } from "./income";
import {
  normalizeDailyRecord,
  optionalCount,
  resolveDraftMileage,
  draftNumber,
  chineseRecordDate,
} from "./normalization";
import {
  emptyUBState,
  DEFAULT_VEHICLE,
  ENTITY_FIELDS,
  requireDate,
  type UBState,
} from "./state";
import type {
  AppSettings,
  BootstrapData,
  DailyDraft,
  DailyRecord,
  DailySnapshot,
  EntityTable,
  HealthcareSubsidy,
  InsuranceRecord,
  MaintenanceRecord,
  RegistrationRecord,
  SaveDailyResult,
  StatsSummary,
  TireRecord,
  VehicleSettings,
  WeeklyCardIncomeEntry,
  WorkPlatform,
} from "./types";

type OneTimeCostCategory =
  "maintenance" | "insurance" | "registration" | "tire";
interface OneTimeCostEntry {
  vehicleId: number;
  date: string;
  category: OneTimeCostCategory;
  amount: number;
}
interface OneTimeCostTotals {
  maintenance: number;
  insurance: number;
  registration: number;
  tire: number;
}
const emptyOneTimeCostTotals = (): OneTimeCostTotals => ({
  maintenance: 0,
  insurance: 0,
  registration: 0,
  tire: 0,
});
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export class LedgerEngine {
  state: UBState;
  constructor(state = emptyUBState("")) {
    this.state = clone(state);
    this.recalculateOdometers();
  }
  getSettings() {
    return clone(this.state.settings);
  }
  getVehicles() {
    return clone(this.state.vehicles);
  }
  getVehicle(id = this.state.settings.currentVehicleId) {
    const v = this.state.vehicles.find((v) => v.id === id);
    if (!v) throw new Error("请选择有效车辆");
    return clone(v);
  }
  nextId(table: string, rows: { id?: number }[]) {
    const next = Math.max(
      this.state.nextIds[table] || 1,
      ...rows.map((r) => (r.id || 0) + 1),
    );
    this.state.nextIds[table] = next + 1;
    return next;
  }
  listDaily() {
    return clone(this.state.daily).sort(
      (a, b) => b.date.localeCompare(a.date) || b.id - a.id,
    );
  }
  listEntity<T>(table: EntityTable): T[] {
    if (!ENTITY_FIELDS[table]) throw new Error("成本类型无效");
    const field =
      table === "tire_records"
        ? "installDate"
        : table === "healthcare_subsidies"
          ? "receivedDate"
          : table === "maintenance_records"
            ? "date"
            : "startDate";
    return clone(this.state[table]).sort((a, b) =>
      String(b[field]).localeCompare(String(a[field])),
    ) as T[];
  }
  saveSettings(patch: Partial<AppSettings>) {
    if (patch.currentVehicleId !== undefined)
      this.getVehicle(patch.currentVehicleId);
    if (
      patch.weekStartsOn !== undefined &&
      patch.weekStartsOn !== 0 &&
      patch.weekStartsOn !== 1
    )
      throw new Error("周起始日无效");
    this.state.settings = {
      ...this.state.settings,
      ...clone(patch),
      demoEnabled: false,
    };
  }
  saveDraft(draft: DailyDraft | null) {
    this.state.settings.draft = clone(draft);
  }
  saveVehicle(input: VehicleSettings): VehicleSettings {
    const v = { ...DEFAULT_VEHICLE, ...clone(input) };
    if (!v.model.trim()) throw new Error("请填写车辆名称");
    for (const key of [
      "purchasePrice",
      "purchaseOdometer",
      "initialOdometer",
      "preRecoveredAmount",
    ])
      validateNonNegative({ [key]: v[key] });
    if (v.purchaseDate) requireDate(v.purchaseDate, "购车日期");
    if (v.id && !this.state.vehicles.some((x) => x.id === v.id))
      throw new Error("要编辑的车辆不存在");
    if (!v.id) {
      v.id = this.nextId("vehicles", this.state.vehicles);
      this.state.settings.currentVehicleId = v.id;
    }
    v.model = v.model.trim();
    v.initialOdometer = roundMiles(v.initialOdometer);
    this.state.vehicles = [
      ...this.state.vehicles.filter((x) => x.id !== v.id),
      v,
    ];
    this.recalculateOdometers();
    return this.getVehicle(v.id);
  }
  deleteVehicle(id: number) {
    this.getVehicle(id);
    if (this.state.vehicles.length <= 1)
      throw new Error("至少需要保留一辆车辆");
    if (
      [
        ...this.state.daily,
        ...this.state.maintenance_records,
        ...this.state.insurance_records,
        ...this.state.registration_records,
        ...this.state.tire_records,
        ...(this.state.timeUsage?.sessions || []),
      ].some((r) => r.vehicleId === id)
    )
      throw new Error(
        "该车辆已有运营记录，不能删除；可保留车辆并切换到其他车辆",
      );
    this.state.vehicles = this.state.vehicles.filter((v) => v.id !== id);
    if (this.state.settings.currentVehicleId === id)
      this.state.settings.currentVehicleId = this.state.vehicles[0].id!;
  }
  private automaticStartOdometer(
    date: string,
    vehicleId: number,
    excludeId?: number,
  ) {
    return roundMiles(
      this.getVehicle(vehicleId).initialOdometer +
        this.state.daily
          .filter(
            (r) =>
              r.vehicleId === vehicleId && r.id !== excludeId &&
              (r.date < date || (r.date === date && (excludeId === undefined || r.id < excludeId))),
          )
          .reduce((s, r) => s + r.totalMiles, 0),
    );
  }
  private legacyMileageForDraft(draft: DailyDraft) {
    return roundMiles(
      this.state.daily.find((r) => r.id === draft.id)
        ?.legacyUnclassifiedMiles || 0,
    );
  }
  previewDaily(draft: DailyDraft) {
    const record = this.makeRecord(draft, false);
    return {
      ...calculateDaily(
        record,
        this.oneTimeCostTotals(record.date, record.date, record.vehicleId),
      ),
      startOdometer: record.startOdometer,
      endOdometer: record.endOdometer,
      addedMiles: record.totalMiles,
      legacyUnclassifiedMiles: record.legacyUnclassifiedMiles,
    };
  }
  saveDaily(draft: DailyDraft): SaveDailyResult {
    requireDate(draft.date);
    const existing = this.state.daily.find((r) => r.id === draft.id);
    if (draft.id && !existing) throw new Error("要编辑的每日记录不存在");
    const candidate = this.makeRecord(draft, true);
    if (draft.rideSegments || existing?.rideSegments) {
      if (existing && (existing.platform!==candidate.platform || existing.date!==candidate.date || existing.vehicleId!==candidate.vehicleId))
        throw Error('请先核对分段记录的日期、平台和车辆')
      candidate.rideSegments = clone((draft.rideSegments || existing?.rideSegments)!)
      checkRideSegments(candidate)
    }
    if (
      this.state.daily.some(
        (r) =>
          r.vehicleId === candidate.vehicleId &&
          r.platform === candidate.platform &&
          r.date === draft.date &&
          r.id !== draft.id,
      )
    )
      throw new Error(
        draft.id
          ? "该日期已经存在记录，请选择其他日期，或编辑该日期的原记录。"
          : `${chineseRecordDate(draft.date)}已经存在记录，请编辑原记录。`,
      );
    candidate.id = draft.id || this.nextId("daily", this.state.daily);
    candidate.createdAt = existing?.createdAt || new Date().toISOString();
    candidate.updatedAt = new Date().toISOString();
    this.state.daily = recalculateWeeklyIncome([
      ...this.state.daily.filter((r) => r.id !== candidate.id),
      candidate,
    ], this.state.weeklyCardIncome);
    this.state.settings.draft = null;
    this.recalculateOdometers();
    return {
      record: clone(this.state.daily.find((r) => r.id === candidate.id)!),
      warnings:
        candidate.legacyUnclassifiedMiles > 0
          ? [
              `已保留历史未分类里程 ${candidate.legacyUnclassifiedMiles.toFixed(2)} 英里`,
            ]
          : [],
    };
  }
  deleteDaily(id: number) {
    if (!this.state.daily.some((r) => r.id === id))
      throw new Error("记录已不存在");
    this.state.daily = recalculateWeeklyIncome(this.state.daily.filter((r) => r.id !== id), this.state.weeklyCardIncome);
    for (const settlement of this.state.settlements || [])
      settlement.allocations = settlement.allocations.filter(
        (a) => a.dailyId !== id,
      );
    if (this.state.settings.draft?.id === id) this.state.settings.draft = null;
    this.recalculateOdometers();
  }
  saveWeeklyCardIncome(input: { id?: string; date: string; platform: WorkPlatform; amount: number | string; accountId?: string; bankSourceKey?: string }): WeeklyCardIncomeEntry {
    const previous = this.state.weeklyCardIncome || [];
    if (input.id !== undefined && !previous.some(entry => entry.id === input.id))
      throw new Error("要编辑的入卡收入记录不存在，请刷新后重试");
    if (typeof input.amount !== "number" && typeof input.amount !== "string") throw new Error("入卡收入金额无效");
    const previousEntry = previous.find(row => row.id === input.id);
    const accountId = input.accountId === undefined ? previousEntry?.accountId : input.accountId;
    const bankSourceKey = input.bankSourceKey === undefined && accountId === previousEntry?.accountId ? previousEntry?.bankSourceKey : input.bankSourceKey;
    const entry: WeeklyCardIncomeEntry = {
      id: input.id ?? crypto.randomUUID(), date: input.date,
      platform: input.platform, amount: Number(input.amount),
      ...(accountId ? {accountId} : {}), ...(bankSourceKey ? {bankSourceKey} : {}),
    };
    const proposed = [...previous.filter(row => row.id !== entry.id), entry];
    validateWeeklyCardIncome(proposed);
    const daily = recalculateWeeklyIncome(this.state.daily, proposed);
    this.state.weeklyCardIncome = proposed;
    this.state.daily = daily;
    return clone(entry);
  }
  deleteWeeklyCardIncome(id: string): void {
    const previous = this.state.weeklyCardIncome || [];
    if (!previous.some(entry => entry.id === id)) throw new Error("入卡收入记录已不存在");
    const proposed = previous.filter(entry => entry.id !== id);
    const daily = recalculateWeeklyIncome(this.state.daily, proposed);
    this.state.weeklyCardIncome = proposed;
    this.state.daily = daily;
  }
  saveEntity<T extends { id?: number; [key: string]: any }>(
    table: EntityTable,
    input: T,
  ): T {
    if (!ENTITY_FIELDS[table]) throw new Error("成本类型无效");
    const raw = clone(input) as Record<string, any>;
    if (table !== "healthcare_subsidies") {
      raw.vehicleId ||= this.state.settings.currentVehicleId;
      this.getVehicle(raw.vehicleId);
    }
    const optional = new Set([
      "notes",
      "brand",
      "model",
      "company",
      "endDate",
      "endOdometer",
      "finalMiles",
      "finalCostPerMile",
    ]);
    for (const key of ENTITY_FIELDS[table])
      if (!optional.has(key) && (raw[key] === "" || raw[key] == null))
        throw new Error("请完整填写必填项");
    for (const key of [
      "amount",
      "paymentAmount",
      "odometer",
      "installOdometer",
      "endOdometer",
      "finalMiles",
      "finalCostPerMile",
    ])
      if (raw[key] != null) validateNonNegative({ [key]: raw[key] });
    for (const key of [
      "date",
      "installDate",
      "paymentDate",
      "startDate",
      "endDate",
      "receivedDate",
    ])
      if (raw[key]) requireDate(raw[key], key);
    if (
      (table === "insurance_records" || table === "registration_records") &&
      raw.endDate < raw.startDate
    )
      throw new Error("到期日期不得早于生效日期");
    if (
      table === "healthcare_subsidies" &&
      (!Number.isInteger(raw.year) ||
        raw.year < 1900 ||
        raw.year > 9999 ||
        ![1, 2, 3, 4].includes(raw.quarter))
    )
      throw new Error("补贴年份或季度无效");
    if (
      table === "tire_records" &&
      (!Number.isInteger(raw.quantity) || raw.quantity < 1)
    )
      throw new Error("轮胎数量必须是正整数");
    const collection = this.state[table] as Array<{ id?: number }>;
    if (raw.id && !collection.some((r) => r.id === raw.id))
      throw new Error("要编辑的成本记录不存在");
    if (table === "tire_records") {
      if (raw.endDate && raw.endDate < raw.installDate)
        throw new Error("轮胎结束日期不得早于安装日期");
      if (raw.endOdometer != null && raw.endOdometer <= raw.installOdometer)
        throw new Error("结束里程必须大于安装里程");
      if (raw.endOdometer != null) {
        raw.finalMiles = roundMiles(raw.endOdometer - raw.installOdometer);
        raw.finalCostPerMile = safeDivide(raw.amount, raw.finalMiles);
      }
      if (!raw.id) {
        const open = this.state.tire_records
          .filter((r) => r.vehicleId === raw.vehicleId && !r.endDate)
          .sort((a, b) => b.installDate.localeCompare(a.installDate))[0];
        if (open) {
          if (
            raw.installOdometer <= open.installOdometer ||
            raw.installDate < open.installDate
          )
            throw new Error("新轮胎安装日期和里程必须晚于上一套轮胎");
          open.endDate = raw.installDate;
          open.endOdometer = raw.installOdometer;
          open.finalMiles = roundMiles(
            raw.installOdometer - open.installOdometer,
          );
          open.finalCostPerMile = safeDivide(open.amount, open.finalMiles);
        }
      }
    }
    raw.id ||= this.nextId(table, collection);
    (this.state as any)[table] = [
      ...collection.filter((r) => r.id !== raw.id),
      raw,
    ];
    return clone(raw) as T;
  }
  deleteEntity(table: EntityTable, id: number) {
    const rows = this.state[table];
    if (!rows) throw new Error("成本类型无效");
    const old = rows.find((r) => r.id === id);
    if (!old) throw new Error("记录已不存在");
    (this.state as any)[table] = rows.filter((r) => r.id !== id);
    if (table === "tire_records") {
      const latest = this.state.tire_records
        .filter((r) => r.vehicleId === (old as TireRecord).vehicleId)
        .sort((a, b) => b.installDate.localeCompare(a.installDate))[0];
      if (latest)
        Object.assign(latest, {
          endDate: null,
          endOdometer: null,
          finalMiles: null,
          finalCostPerMile: null,
        });
    }
  }
  private recalculateOdometers() {
    for (const v of this.state.vehicles) {
      const daily = this.state.daily.filter((r) => r.vehicleId === v.id);
      const chain = calculateOdometerChain(v.initialOdometer, daily);
      const byId = new Map(daily.map(r => [r.id, r]));
      for (const entry of chain) {
        const r = byId.get(entry.id)!;
        Object.assign(r, {
          startOdometer: entry.startOdometer,
          endOdometer: entry.endOdometer,
          totalMiles: entry.totalMiles,
        });
      }
      v.currentOdometer =
        chain.at(-1)?.endOdometer ?? roundMiles(v.initialOdometer);
    }
  }
  regenerateSnapshots() {
    this.recalculateOdometers();
  }
  getSnapshots(): DailySnapshot[] {
    return this.listDaily().map((r) => ({
      dailyRecordId: r.id,
      date: r.date,
      ...calculateDaily(r, this.oneTimeCostTotals(r.date, r.date, r.vehicleId)),
    }));
  }
  private oneTimeCostTotals(
    startDate: string,
    endDate: string,
    vehicleId: number | null,
    platform: "all" | WorkPlatform = "all",
  ): OneTimeCostTotals {
    const totals = emptyOneTimeCostTotals();
    for (const e of this.listOneTimeCostEntries())
      if (
        e.date >= startDate &&
        e.date <= endDate &&
        (vehicleId === null || e.vehicleId === vehicleId) &&
        (platform === "all" ||
          this.state.daily.some(
            (r) =>
              r.vehicleId === e.vehicleId &&
              r.date === e.date &&
              r.platform === platform,
          ))
      )
        totals[e.category] += e.amount;
    for (const key of Object.keys(totals))
      totals[key] = roundMoney(totals[key]);
    return totals;
  }

  private resolveDraftIncome(draft: DailyDraft): {
    baseIncome: number;
    tipIncome: number;
    bonusIncome: number;
    regularIncome: number;
    totalIncome: number;
  } {
    const currency = (value: number | string | undefined, label: string) => {
      const parsed = draftNumber(value, label);
      if (Math.abs(parsed * 100 - Math.round(parsed * 100)) > 1e-7) {
        throw new Error(`${label}最多保留两位小数`);
      }
      return roundMoney(parsed);
    };
    const tipIncome = currency(draft.tipIncome, "平台小费");
    const cashTips = currency(draft.cashTipIncome, "现金小费");
    const bonusIncome = currency(draft.bonusIncome, "奖励收入");
    const hasExplicitTotal = draft.totalIncome !== undefined;
    const legacyBaseIncome = currency(
      draft.baseIncome === undefined ? draft.income : draft.baseIncome,
      "工作收入",
    );
    const totalIncome = hasExplicitTotal
      ? currency(draft.totalIncome, "订单总收入")
      : roundMoney(legacyBaseIncome + tipIncome + bonusIncome);
    const incomeParts = roundMoney(tipIncome + bonusIncome);
    if (incomeParts > totalIncome) {
      throw new Error("小费收入与奖励收入之和不能超过订单总收入。");
    }
    const baseIncome = hasExplicitTotal
      ? roundMoney(totalIncome - incomeParts)
      : legacyBaseIncome;
    const regularIncome = roundMoney(totalIncome - bonusIncome);
    return {
      baseIncome,
      tipIncome: roundMoney(tipIncome + cashTips),
      bonusIncome,
      regularIncome: roundMoney(regularIncome + cashTips),
      totalIncome: roundMoney(totalIncome + cashTips),
    };
  }

  private resolveDraftWorkMinutes(draft: DailyDraft): number {
    const departureTime = draft.departureTime?.trim() ?? "";
    const arrivalTime = draft.arrivalTime?.trim() ?? "";
    validateClockTime(departureTime, "出发时间");
    validateClockTime(arrivalTime, "结束时间");
    const automaticMinutes = calculateWorkMinutesFromTimes(
      departureTime,
      arrivalTime,
    );
    if (!draft.workTimeManuallyAdjusted && automaticMinutes !== null)
      return automaticMinutes;
    return parseWorkTime(draft.workTime ?? "");
  }

  private makeRecord(draft: DailyDraft, strict: boolean) {
    if (draft.platform !== undefined && !isWorkPlatform(draft.platform)) throw new Error("工作平台无效");
    draft = weeklyIncomeDraft(draft, this.state.daily, this.state.weeklyCardIncome);
    const workMinutes = this.resolveDraftWorkMinutes(draft);
    const { baseIncome, tipIncome, bonusIncome, totalIncome } =
      this.resolveDraftIncome(draft);
    const {
      totalMiles: todayTotalMiles,
      activeMiles,
      deadheadMiles,
      personalMiles,
      workMiles,
    } = resolveDraftMileage(draft, strict);
    const legacyUnclassifiedMiles = this.legacyMileageForDraft(draft);
    const totalMiles = roundMiles(todayTotalMiles + legacyUnclassifiedMiles);
    const energyCost = roundMoney(
      draftNumber(
        draft.energyCost === undefined ? draft.chargingCost : draft.energyCost,
        "能源费用",
      ),
    );
    const tripCount = optionalCount(draft.tripCount, "今日订单数");
    const points = optionalCount(draft.points, "今日积分数");
    const vehicleId = Math.max(
      1,
      Math.trunc(
        Number(draft.vehicleId) || this.getSettings().currentVehicleId,
      ),
    );
    if (!this.state.vehicles.some((v) => v.id === vehicleId)) {
      throw new Error("请选择有效车辆");
    }
    const startOdometer = this.automaticStartOdometer(
      draft.date,
      vehicleId,
      draft.id,
    );
    const candidate: DailyRecord = {
      id: draft.id ?? 0,
      date: draft.date,
      weeklyCumulative: draft.weeklyCumulative === undefined ? undefined : Number(draft.weeklyCumulative),
      weeklyDriverBalance: draft.weeklyDriverBalance === undefined ? undefined : Number(draft.weeklyDriverBalance),
      ...(Number(draft.cashTipIncome) > 0 ? {cashTipIncome: Number(draft.cashTipIncome)} : {}),
      income: totalIncome,
      baseIncome,
      tipIncome,
      bonusIncome,
      totalIncome,
      ...(tripCount !== undefined ? {tripCount} : {}),
      ...(points !== undefined ? {points} : {}),
      vehicleId,
      platform: draft.platform ?? "uber",
      isRestDay: Boolean(draft.isRestDay),
      energyType: draft.energyType === "gas" ? "gas" : "electric",
      energyCost,
      workMiles,
      mileageRuleVersion: draft.mileageRuleVersion === 1 ? 1 : 2,
      emptyMiles: deadheadMiles,
      passengerMiles: activeMiles,
      totalDailyMiles: todayTotalMiles,
      activeMiles,
      deadheadMiles,
      personalMiles,
      chargingCost: energyCost,
      tollCost: roundMoney(draftNumber(draft.tollCost, "路桥费")),
      workMinutes,
      departureTime: draft.departureTime?.trim() ?? "",
      arrivalTime: draft.arrivalTime?.trim() ?? "",
      workTimeManuallyAdjusted: Boolean(draft.workTimeManuallyAdjusted),
      startOdometer,
      endOdometer: roundMiles(startOdometer + totalMiles),
      totalMiles,
      legacyUnclassifiedMiles,
      notes: draft.notes,
    };
    return candidate;
  }

  private listOneTimeCostEntries(): OneTimeCostEntry[] {
    return [
      ...this.listEntity<MaintenanceRecord>("maintenance_records").map(
        (item) => ({
          vehicleId: Number(item.vehicleId) || 1,
          date: item.date,
          category: "maintenance" as const,
          amount: roundMoney(Number(item.amount) || 0),
        }),
      ),
      ...this.listEntity<InsuranceRecord>("insurance_records").map((item) => ({
        vehicleId: Number(item.vehicleId) || 1,
        date: item.paymentDate,
        category: "insurance" as const,
        amount: roundMoney(Number(item.paymentAmount) || 0),
      })),
      ...this.listEntity<RegistrationRecord>("registration_records").map(
        (item) => ({
          vehicleId: Number(item.vehicleId) || 1,
          date: item.paymentDate,
          category: "registration" as const,
          amount: roundMoney(Number(item.amount) || 0),
        }),
      ),
      ...this.listEntity<TireRecord>("tire_records").map((item) => ({
        vehicleId: Number(item.vehicleId) || 1,
        date: item.installDate,
        category: "tire" as const,
        amount: roundMoney(Number(item.amount) || 0),
      })),
    ].filter((item) => item.date && item.amount > 0);
  }

  private repaymentEventsForVehicle(
    vehicleId: number,
    daily = this.listDaily(),
    snapshots = this.getSnapshots(),
  ): Array<{ date: string; netIncome: number }> {
    const vehicleDaily = daily.filter(
      (record) => record.vehicleId === vehicleId,
    );
    const dailyIds = new Set(vehicleDaily.map((record) => record.id));
    const workDates = new Set(vehicleDaily.map((record) => record.date));
    const events = snapshots
      .filter((snapshot) => dailyIds.has(snapshot.dailyRecordId))
      .map((snapshot) => ({
        date: snapshot.date,
        netIncome: snapshot.netIncome,
      }));
    const costOnlyByDate = new Map<string, number>();
    for (const entry of this.listOneTimeCostEntries()) {
      if (entry.vehicleId !== vehicleId || workDates.has(entry.date)) continue;
      costOnlyByDate.set(
        entry.date,
        roundMoney((costOnlyByDate.get(entry.date) ?? 0) + entry.amount),
      );
    }
    for (const [date, amount] of costOnlyByDate) {
      events.push({ date, netIncome: roundMoney(-amount) });
    }
    return events;
  }

  getStats(
    startDate: string,
    endDate: string,
    vehicleId?: number | null,
    platform: "all" | WorkPlatform = "all",
  ): StatsSummary {
    const resolvedVehicleId =
      vehicleId === undefined ? this.getSettings().currentVehicleId : vehicleId;
    const daily = this.state.daily
      .filter(
        (r) =>
          r.date >= startDate &&
          r.date <= endDate &&
          (resolvedVehicleId === null || r.vehicleId === resolvedVehicleId) &&
          (platform === "all" || r.platform === platform),
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    const dailyIds = new Set(daily.map((record) => record.id));
    const snapshots = (
      this.state.mode === "unified"
        ? daily.map((r) => ({
            dailyRecordId: r.id,
            date: r.date,
            ...calculateDaily(r),
          }))
        : this.getSnapshots()
    ).filter(
      (item) =>
        dailyIds.has(item.dailyRecordId) &&
        item.date >= startDate &&
        item.date <= endDate,
    );
    const subsidies = this.state.healthcare_subsidies.filter(
      (r) => r.receivedDate >= startDate && r.receivedDate <= endDate,
    );
    const sum = (values: number[]) =>
      values.reduce((total, value) => total + value, 0);
    const baseIncome = roundMoney(sum(daily.map((item) => item.baseIncome)));
    const tipIncome = roundMoney(sum(daily.map((item) => item.tipIncome)));
    const bonusIncome = roundMoney(sum(daily.map((item) => item.bonusIncome)));
    const incomes = daily.map(getActualTotalIncome);
    const workIncome = roundMoney(sum(incomes));
    const regularIncome = roundMoney(
      sum(daily.map((item, i) => incomes[i] - item.bonusIncome)),
    );
    const healthcareSubsidy = roundMoney(
      sum(subsidies.map((item) => item.amount)),
    );
    const energyCost = roundMoney(sum(daily.map((item) => item.energyCost)));
    const tollCost = roundMoney(sum(daily.map((item) => item.tollCost)));
    const oneTimeCosts = this.oneTimeCostTotals(
      startDate,
      endDate,
      resolvedVehicleId,
      platform,
    );
    const operatingCost = roundMoney(
      energyCost +
        tollCost +
        oneTimeCosts.maintenance +
        oneTimeCosts.insurance +
        oneTimeCosts.registration +
        oneTimeCosts.tire,
    );
    const netIncome = roundMoney(workIncome - operatingCost);
    const regularNetIncome = roundMoney(regularIncome - operatingCost);
    const baseNetIncome = roundMoney(baseIncome - operatingCost);
    const workMinutes = sum(daily.map((item) => item.workMinutes));
    const tripCount = sum(daily.map((item) => item.tripCount ?? 0));
    const workDays = new Set(
      daily.filter((item) => !item.isRestDay).map((item) => item.date),
    ).size;
    const activeMiles = roundMiles(sum(daily.map((item) => item.activeMiles)));
    const deadheadMiles = roundMiles(
      sum(daily.map((item) => item.deadheadMiles)),
    );
    const personalMiles = roundMiles(
      sum(daily.map((item) => item.personalMiles)),
    );
    const workMiles = roundMiles(sum(daily.map(getOperatingWorkMiles)));
    const vehicleMiles = roundMiles(
      sum(daily.map((item) => item.totalDailyMiles)),
    );
    const hours = workMinutes / 60;
    // Strict comparison preserves the first snapshot on ties, like the old stable sort.
    const incomeById = new Map(daily.map((item, i) => [item.id, incomes[i]]));
    const highest = (selector: (snapshot: DailySnapshot) => number): DailySnapshot | null => {
      let best: DailySnapshot | null = null;
      let maximum = -Infinity;
      for (const snapshot of snapshots) {
        const value = selector(snapshot);
        if (!best || value > maximum) {
          best = snapshot;
          maximum = value;
        }
      }
      return best;
    };
    const allDaily = this.state.mode === "unified" ? [] : this.listDaily();
    const allSnapshots =
      this.state.mode === "unified" ? [] : this.getSnapshots();
    const vehicleRepayments =
      this.state.mode === "unified"
        ? []
        : resolvedVehicleId === null
          ? this.getVehicles().map((vehicle) =>
              calculateRepayment(
                vehicle,
                this.repaymentEventsForVehicle(
                  Number(vehicle.id),
                  allDaily,
                  allSnapshots,
                ),
              ),
            )
          : [
              calculateRepayment(
                this.getVehicle(resolvedVehicleId),
                this.repaymentEventsForVehicle(
                  resolvedVehicleId,
                  allDaily,
                  allSnapshots,
                ),
              ),
            ];
    const repaymentPurchasePrice = roundMoney(
      sum(vehicleRepayments.map((item) => item.purchasePrice)),
    );
    const repaymentRecoveredAmount = roundMoney(
      sum(vehicleRepayments.map((item) => item.recoveredAmount)),
    );
    const repaymentRemainingAmount = roundMoney(
      sum(vehicleRepayments.map((item) => item.remainingAmount)),
    );
    const repaymentProgress = Number(
      (
        safeDivide(repaymentRecoveredAmount, repaymentPurchasePrice) * 100
      ).toFixed(1),
    );
    return {
      startDate,
      endDate,
      workIncome,
      regularIncome,
      baseIncome,
      tipIncome,
      bonusIncome,
      tipRate:
        workIncome > 0
          ? Number((safeDivide(tipIncome, workIncome) * 100).toFixed(1))
          : null,
      bonusRate:
        workIncome > 0
          ? Number((safeDivide(bonusIncome, workIncome) * 100).toFixed(1))
          : null,
      healthcareSubsidy,
      totalCashInflow: roundMoney(workIncome + healthcareSubsidy),
      operatingCost,
      netIncome,
      regularNetIncome,
      baseNetIncome,
      workMinutes,
      averageGrossHourly: roundMoney(safeDivide(regularIncome, hours)),
      averageBaseGrossHourly: roundMoney(safeDivide(baseIncome, hours)),
      averageNetHourly: roundMoney(safeDivide(regularNetIncome, hours)),
      averageBaseNetHourly: roundMoney(safeDivide(baseNetIncome, hours)),
      workDays,
      tripCount,
      averageTripsPerWorkDay:
        workDays > 0
          ? Number(safeDivide(tripCount, workDays).toFixed(1))
          : null,
      activeMiles,
      deadheadMiles,
      workMiles,
      personalMiles,
      vehicleMiles,
      deadheadRate: Number(
        (safeDivide(deadheadMiles, workMiles) * 100).toFixed(1),
      ),
      grossPerWorkMile: roundMoney(safeDivide(regularIncome, workMiles)),
      baseGrossPerWorkMile: roundMoney(safeDivide(baseIncome, workMiles)),
      netPerWorkMile: roundMoney(safeDivide(regularNetIncome, workMiles)),
      baseNetPerWorkMile: roundMoney(safeDivide(baseNetIncome, workMiles)),
      grossPerPassengerMile: roundMoney(safeDivide(regularIncome, activeMiles)),
      energyCost,
      chargingCost: energyCost,
      insuranceCost: oneTimeCosts.insurance,
      registrationCost: oneTimeCosts.registration,
      maintenanceCost: oneTimeCosts.maintenance,
      tireCost: oneTimeCosts.tire,
      tollCost,
      topIncomeDay: highest(snapshot => incomeById.get(snapshot.dailyRecordId) ?? 0),
      topNetDay: highest((snapshot) => snapshot.netIncome),
      topHourlyDay: highest((snapshot) => snapshot.netHourly),
      topCostDay: highest((snapshot) => snapshot.operatingCost),
      repaymentProgress,
      repaymentPurchasePrice,
      repaymentRecoveredAmount,
      repaymentRemainingAmount,
    };
  }

  getBootstrap(): BootstrapData {
    const vehicle = this.getVehicle();
    const vehicles = this.getVehicles();
    const snapshots = this.getSnapshots();
    const daily = this.listDaily();
    return {
      settings: this.getSettings(),
      vehicle,
      vehicles,
      dailyRecords: this.listDaily(),
      snapshots,
      maintenance: this.listEntity("maintenance_records"),
      tires: this.listEntity("tire_records"),
      insurance: this.listEntity("insurance_records"),
      registrations: this.listEntity("registration_records"),
      subsidies: this.listEntity("healthcare_subsidies"),
      repayment: calculateRepayment(
        vehicle,
        this.repaymentEventsForVehicle(Number(vehicle.id), daily, snapshots),
      ),
      schemaVersion: 10,
      dataPath: "IndexedDB / chronos_ub_ledger",
    };
  }
}
