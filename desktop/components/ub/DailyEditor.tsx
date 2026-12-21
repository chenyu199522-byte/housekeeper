import WheelInput from '../date/WheelInput';
import SettingsSelect from "../SettingsSelect";
import {useLocalToday} from '../../services/useLocalToday';
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { RotateCcw, Wallet, Settings } from "lucide-react";
import { User } from "../../types";
import { LedgerEngine } from "../../services/ub-ledger/engine";
import { OperatingLedger } from "../../services/ub-ledger/operations";
import { ubRepository } from "../../services/ub-ledger/repository";
import { type DailyDraft, type WorkPlatform, WORK_PLATFORMS, workPlatformLabel } from "../../services/ub-ledger/types";
import { emptyDraft, requireDate, validDate } from "../../services/ub-ledger/state";
import {
  recordToDraft,
  usd,
  decimal,
  dateShift,
} from "../../services/ub-ledger/view";
import { usdTransactionAmount } from "../../services/ub-ledger/financeSync";
import { getFinanceCategoryLabel } from "../../services/financeCategories";
import { resolveDraftMileage } from "../../services/ub-ledger/normalization";
import { entryNumber, initialMileageEntryMode, mileageEntryBaseline, odometerEntryAvailable, prepareMileageEntry, type MileageEntryMode } from '../../services/ub-ledger/mileageEntry';
import './daily-input.css';
import {
  calculateWorkMinutesFromTimes,
  parseWorkTime,
  formatWorkTime,
  safeDivide,
} from "../../services/ub-ledger/calculations";
import { navigateTo, openUBSettings } from "../../services/navigation";
import { Button, Field, Metric, ErrorNote, Modal } from "./UI";
import IncomeChangePreview from './IncomeChangePreview';
import WeeklyCardIncome from './WeeklyCardIncome';
import DailyElectricPaymentField from './DailyElectricPaymentField';
import { readCollection } from "../../services/financeCatalog";
import {weeklyIncomeDraft, weeklyIncomeBaseline, weeklyIncomeReference, weeklyCardIncomeTotal, preserveIncomeReading} from '../../services/ub-ledger/weeklyIncome';
import {dailyIncomeChanges, incomeRecordsSignature} from '../../services/ub-ledger/weeklyIncomeImpact';
import {getTimeUsageSuggestion} from '../../services/ub-ledger/timeUsage';
import type { Transaction } from "../../types";
import {
  expenseInput,
  linkedExpenses,
  saveDailyExpenses,
  type DailyExpenseInput,
  type ExpenseSlot,
} from "../../services/ub-ledger/dailyExpenses";

// Replace a zero with the next keystroke without changing a saved value on focus.
function selectZero(event: React.FocusEvent<HTMLInputElement>) {
  if (/^0(?:\.0+)?$/.test(event.currentTarget.value)) event.currentTarget.select();
}

const timeFieldsSignature = (draft: DailyDraft) => JSON.stringify([
  draft.departureTime, draft.arrivalTime, draft.workTime, draft.workTimeManuallyAdjusted,
]);
const emptyTimeFields = { departureTime: '', arrivalTime: '', workTime: '', workTimeManuallyAdjusted: false };

export default function DailyEditor({
  user,
  engine: providedEngine,
  ledger,
  initial,
  allowedPlatforms = WORK_PLATFORMS,
  onDraftChange,
  onRecordChange,
  onSaved,
}: {
  key?: string | number;
  user: User;
  engine: LedgerEngine;
  ledger: OperatingLedger;
  initial: DailyDraft;
  allowedPlatforms?: readonly WorkPlatform[];
  onDraftChange?: (dirty: boolean) => void;
  onRecordChange?: (id?: number) => void;
  onSaved: (id: number) => void;
}) {
  const formId = useId();
  // Receipt commits refresh the income preview without replacing an unsaved daily form.
  const [receiptEngine, setReceiptEngine] = useState<LedgerEngine>();
  const engine = receiptEngine || providedEngine;
  useEffect(() => { setReceiptEngine(undefined); }, [providedEngine]);
  const dailyRecords = useMemo(() => engine.listDaily(), [engine, engine.state.daily]);
  const today = useLocalToday();
  const previousToday = useRef(today);
  const [incomeEdited, setIncomeEdited] = useState(false);
  const [weekly, setWeekly] = useState(() => !!engine.getSettings().weeklyIncomeEnabled);
  const weeklyInputCache = useRef<Pick<DailyDraft, 'weeklyCumulative' | 'weeklyDriverBalance'>>(undefined);
  const weeklyModeCache = useRef<boolean>(undefined);
  const [cashOpen, setCashOpen] = useState(false);
  const [cardIncomeOpen, setCardIncomeOpen] = useState(false);
  const [dailyIncomeRequired, setDailyIncomeRequired] = useState(false);
  const [incomeReview, setIncomeReview] = useState<{
    next: boolean; signature: string; request: string; targetId: number;
    changes: ReturnType<typeof dailyIncomeChanges>;
  }>();
  const [restReview, setRestReview] = useState<{
    signature: string; request: string; targetId: number;
    changes: ReturnType<typeof dailyIncomeChanges>;
  }>();
  const markingRest = useRef(false);
  const modeDraft = (value: DailyDraft, enabled = weekly): DailyDraft => {
    if (!enabled) return {...value, weeklyCumulative: undefined, weeklyDriverBalance: undefined};
    if (value.weeklyDriverBalance !== undefined) return value;
    if (!value.id && value.weeklyCumulative === undefined) return {...value, weeklyDriverBalance: ''};
    return {...value, weeklyCumulative: value.weeklyCumulative ?? (value.id
      ? Math.round((weeklyIncomeBaseline(value, ubRepository.read(user.id).listDaily()) + Number(value.totalIncome || 0))*100)/100
      : '')};
  };
  const [draft, setDraft] = useState(() => modeDraft(initial)),
    [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false);
  // An Activity disconnects effects while hidden. Keep the last dirty value until a save or undo.
  React.useLayoutEffect(() => { onDraftChange?.(dirty || busy); }, [dirty, busy, onDraftChange]);
  React.useLayoutEffect(() => { onRecordChange?.(draft.id); }, [draft.id, onRecordChange]);
  const originalPlatform = draft.id && dailyRecords.find(row => row.id === draft.id)?.platform;
  const options = originalPlatform && !allowedPlatforms.includes(originalPlatform)
    ? [originalPlatform, ...allowedPlatforms] : allowedPlatforms;
  const timeTouched = useRef(false);
  const timeSource = useRef<{context: string; fields: string; signature: string} | undefined>(undefined);
  const timeContext = `${draft.id || 'new'}:${draft.date}:${draft.vehicleId}:${draft.platform}`;
  const timeSuggestion = useMemo(() => getTimeUsageSuggestion(engine.state, draft.date, draft.vehicleId, draft.platform),
    [engine.state.timeUsage, draft.date, draft.vehicleId, draft.platform]);
  const takeTimeSuggestion = () => {
    if (busy || timeSuggestion?.status !== 'ready') return;
    const patch = {departureTime: timeSuggestion.departureTime, arrivalTime: timeSuggestion.arrivalTime,
      workTime: timeSuggestion.workTime, workTimeManuallyAdjusted: true};
    timeSource.current = {context: timeContext, fields: timeFieldsSignature({...draft, ...patch}), signature: timeSuggestion.signature};
    timeTouched.current = false;
    setDraft(value => ({...value, ...patch}));
    setDirty(true);
    setNote('');
  };
  useEffect(() => {
    if (busy) return;
    const prior = timeSource.current;
    const stillAutomatic = prior && prior.fields === timeFieldsSignature(draft);
    const changedContext = stillAutomatic && prior.context !== timeContext;
    if (changedContext) { timeSource.current = undefined; timeTouched.current = false; }
    const candidate = changedContext ? {...draft, ...emptyTimeFields} : draft;
    const blank = !candidate.departureTime && !candidate.arrivalTime && !candidate.workTime && !candidate.workTimeManuallyAdjusted;
    if ((!candidate.id || stillAutomatic) && !candidate.isRestDay && !timeTouched.current && (blank || stillAutomatic)) {
      if (timeSuggestion?.status === 'ready') {
        const patch = {departureTime: timeSuggestion.departureTime, arrivalTime: timeSuggestion.arrivalTime,
          workTime: timeSuggestion.workTime, workTimeManuallyAdjusted: true};
        const fields = timeFieldsSignature({...candidate, ...patch});
        timeSource.current = {context: timeContext, fields, signature: timeSuggestion.signature};
        if (fields !== timeFieldsSignature(draft)) { setDraft(value => ({...value, ...patch})); setDirty(true); }
      } else if (stillAutomatic) {
        timeSource.current = undefined;
        setDraft(value => ({...value, ...emptyTimeFields}));
      }
    } else if (changedContext) setDraft(value => ({...value, ...emptyTimeFields}));
  }, [timeSuggestion, timeContext, busy, draft.isRestDay, draft.departureTime, draft.arrivalTime, draft.workTime, draft.workTimeManuallyAdjusted]);
  const [mileageMode, setMileageMode] = useState<MileageEntryMode>(() =>
    initialMileageEntryMode(initial, dailyRecords));
  const [endReading, setEndReading] = useState(() => initial.id ? String(initial.endOdometer ?? '') : '');
  const resetMileage = (value: DailyDraft) => {
    timeSource.current = undefined;
    timeTouched.current = false;
    weeklyInputCache.current = undefined;
    weeklyModeCache.current = undefined;
    setDailyIncomeRequired(false);
    setMileageMode(initialMileageEntryMode(value, ubRepository.read(user.id).listDaily()));
    setEndReading(value.id ? String(value.endOdometer ?? '') : '');
  };
  useEffect(() => {
    const previous = previousToday.current;
    if (!dirty && !draft.id && draft.totalIncome === '' && draft.date === previous) {
      setDraft(current => ({...current, date: today}));
    }
    previousToday.current = today;
  }, [today]);
  const loadExpenses = (value: DailyDraft) => {
    const id =
      value.id ??
      ubRepository
        .read(user.id)
        .listDaily()
        .find((r) => r.date === value.date && r.vehicleId === value.vehicleId && r.platform === value.platform)
        ?.id;
    const baseline = linkedExpenses(
      readCollection<Transaction>("chronos_transactions"),
      user.id,
      id,
    );
    return {
      baseline,
      input: expenseInput(baseline, user),
      changed: [] as ExpenseSlot[],
    };
  };
  const [expenses, setExpenses] = useState(() => loadExpenses(initial));
  const expenseContext = draft.id
    ? `record:${draft.id}`
    : `${draft.date}:${draft.vehicleId}:${draft.platform}`;
  const loadedExpenseContext = useRef(expenseContext);
  useEffect(() => {
    // Activity reconnects effects when the daily tab is shown again. Keep pending
    // amounts and the payment account unless we actually changed the source.
    if (loadedExpenseContext.current === expenseContext) return;
    loadedExpenseContext.current = expenseContext;
    setExpenses(loadExpenses(draft));
  }, [expenseContext]);
  useEffect(() => {
    if (!expenses.changed.length) setExpenses(loadExpenses(draft));
  }, [ledger.transactions]);
  const updateExpense = (
    slot: ExpenseSlot,
    value: string,
    patch: Partial<Pick<DailyExpenseInput, "energyType" | "energyPaymentAccountId">> = {},
  ) => {
    if (busy) return;
    setExpenses((current) => ({
      ...current,
      input: {
        ...current.input,
        [slot]: value,
        ...patch,
      },
      changed: [...new Set([...current.changed, slot])],
    }));
    setDirty(true);
    setNote("");
  };
  const update = (patch: Partial<DailyDraft>) => {
    if (busy) return;
    if (['departureTime', 'arrivalTime', 'workTime', 'workTimeManuallyAdjusted'].some(key => key in patch)) {
      // Editing the clock fields explicitly switches back to their existing duration calculation.
      if (timeSource.current && ('departureTime' in patch || 'arrivalTime' in patch)) patch.workTimeManuallyAdjusted = false;
      timeSource.current = undefined;
      timeTouched.current = true;
    }
    if (['totalIncome', 'date', 'platform', 'vehicleId'].some(key => key in patch)) weeklyInputCache.current = undefined;
    if (["totalIncome", "weeklyCumulative", "weeklyDriverBalance", "date", "platform"].some(key => key in patch)) setIncomeEdited(true);
    if (('date' in patch && patch.date !== draft.date) || ('vehicleId' in patch && patch.vehicleId !== draft.vehicleId)) {
      setEndReading('');
      if (draft.id) setMileageMode('distance');
    }
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setNote("");
  };
  const selectedVehicle = engine.getVehicle(draft.vehicleId);
  const mileageBaseline = mileageEntryBaseline(draft, dailyRecords, selectedVehicle);
  const canUseOdometer = odometerEntryAvailable(draft, dailyRecords);
  const expressionHint = (raw: string | number | undefined, label: string) => {
    const input = String(raw ?? '');
    try {
      const value = entryNumber(input, label);
      return value === '' ? undefined : /[+*/()＋－×÷＊／（）]|\d\s*-/.test(input) ? `= ${decimal(value, 2)}` : undefined;
    } catch (e) { return e.message; }
  };
  const normalizedExpenses = () => ({
    ...expenses.input,
    energy: String(entryNumber(expenses.input.energy, '能源费用')),
    toll: String(entryNumber(expenses.input.toll, '路桥费')),
    wash: String(entryNumber(expenses.input.wash, '洗车费')),
  });
  let preview: ReturnType<LedgerEngine["previewDaily"]> | undefined,
    previewError = "",
    minutes = 0,
    miles = { activeMiles: 0, workMiles: 0, totalMiles: 0 };
  let calculatedDraft = draft;
  let mileageDraft = draft;
  let cashTips: number | '' | undefined;
  let tipAmount: number | '' | undefined;
  let expenseValues: ReturnType<typeof normalizedExpenses> | undefined;
  let incomeReference: ReturnType<typeof weeklyIncomeReference> | undefined;
  let incomeError = '';
  try {
    incomeReference = weeklyIncomeReference(draft, dailyRecords);
    calculatedDraft = weeklyIncomeDraft(draft, dailyRecords, engine.state.weeklyCardIncome);
  } catch (e) { incomeError = e.message; }
  try {
    cashTips = entryNumber(draft.cashTipIncome ?? '', '现金小费');
    tipAmount = entryNumber(draft.tipIncome, '小费');
    mileageDraft = prepareMileageEntry(draft, mileageMode, endReading, dailyRecords, selectedVehicle).draft;
    expenseValues = normalizedExpenses();
    preview = engine.previewDaily({ ...mileageDraft, cashTipIncome: cashTips, tipIncome: tipAmount });
    miles = resolveDraftMileage(mileageDraft, true);
    minutes = !draft.workTimeManuallyAdjusted
      ? (calculateWorkMinutesFromTimes(
          draft.departureTime,
          draft.arrivalTime,
        ) ?? parseWorkTime(draft.workTime))
      : parseWorkTime(draft.workTime);
  } catch (e) {
    previewError = e.message;
  }
  previewError = incomeError || previewError;
  const costs =
      ledger
        .relevant(draft.date, draft.date, draft.vehicleId || 1, draft.platform)
        .filter(
          (t) =>
            t.type === "expense" &&
            !expenses.baseline.some((saved) => saved.id === t.id),
        )
        .reduce((sum, t) => sum + usdTransactionAmount(t, user), 0) +
      Number(expenseValues?.energy || 0) +
      Number(expenseValues?.toll || 0) +
      Number(expenseValues?.wash || 0),
    platformIncome = Number(calculatedDraft.totalIncome || 0),
    total = (Math.round(platformIncome * 100) + Math.round(Number(cashTips || 0) * 100)) / 100,
    baseCents = Math.round(platformIncome * 100) - Math.round(Number(tipAmount || 0) * 100) - Math.round(Number(draft.bonusIncome || 0) * 100),
    net = total - costs,
    regularNet = total - Number(draft.bonusIncome || 0) - costs;
  const toggleWeekly = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const enabled = !weekly;
      const cumulative = String(draft.totalIncome ?? '').trim() === '' ? ''
        : Math.round((weeklyIncomeBaseline(draft, dailyRecords) + Number(draft.totalIncome)) * 100) / 100;
      const saved = dailyRecords.find(record => record.id === draft.id);
      const useDriverBalance = weeklyModeCache.current ?? (!draft.id || saved?.weeklyDriverBalance !== undefined);
      const balance = cumulative === '' ? '' : Math.round((cumulative - weeklyCardIncomeTotal(draft.date, draft.platform, engine.state.weeklyCardIncome)) * 100) / 100;
      const nextDraft = enabled
        ? {...draft, ...(weeklyInputCache.current || (useDriverBalance
          ? {weeklyCumulative: undefined, weeklyDriverBalance: balance === '' || balance < 0 ? '' : balance}
          : {weeklyCumulative: cumulative, weeklyDriverBalance: undefined}))}
        : {...draft, weeklyCumulative: undefined, weeklyDriverBalance: undefined, totalIncome: incomeError ? '' : calculatedDraft.totalIncome};
      await ubRepository.setWeeklyIncomeEnabled(user.id, enabled);
      if (!enabled) {
        weeklyInputCache.current = incomeError ? {weeklyCumulative: draft.weeklyCumulative, weeklyDriverBalance: draft.weeklyDriverBalance} : undefined;
        weeklyModeCache.current = draft.weeklyDriverBalance !== undefined;
      }
      setDailyIncomeRequired(!enabled && !!incomeError);
      setWeekly(enabled);
      setDraft(nextDraft);
      setDirty(true);
      setError('');
      setNote(!enabled && incomeError ? '已切换为每日输入，请填写当天总收入。未完成的累计金额暂存于当前表单，重新开启可继续填写。' : '');
    } catch(e) {setError(e.message);}
    finally {setBusy(false);}
  };
  const cardIncomeTotal = incomeReference ? weeklyCardIncomeTotal(draft.date, draft.platform, engine.state.weeklyCardIncome) : 0;
  const driverBalanceMode = draft.weeklyDriverBalance !== undefined;
  const useDriverBalance = () => {
    // A historical cumulative reading is not a balance. Require the real reading explicitly.
    update({weeklyCumulative: undefined, weeklyDriverBalance: ''});
    setNote('请输入该日司机 APP 余额；已记录的本周入卡收入会自动加回。');
  };
  const weekEnd = incomeReference ? dateShift(incomeReference.weekStart, 6) : '';
  const otherCashCents = dailyRecords.reduce((sum, row) => {
    if (!incomeReference || row.platform !== draft.platform || row.id === draft.id ||
      row.date < incomeReference.weekStart || row.date > weekEnd ||
      (row.date === draft.date && row.vehicleId === draft.vehicleId)) return sum;
    return sum + Math.round((row.cashTipIncome ?? 0) * 100);
  }, 0);
  const weekCash = (otherCashCents + Math.round(Number(cashTips || 0) * 100)) / 100;
  const weeklyButton = <Button disabled={busy} primary={weekly} aria-pressed={weekly} title="累计差额录入辅助" onClick={toggleWeekly}>周统计</Button>;
  const number = (key: keyof DailyDraft, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input
        type="number"
        disabled={busy}
        min={0}
        step="0.01"
        value={String(draft[key] ?? "")}
        onFocus={selectZero}
        onChange={(e) => update({ [key]: e.target.value })}
        placeholder="0"
      />
    </Field>
  );
  const countInput = (key: 'tripCount' | 'points', label: string, unit: string) => (
    <label className="ub-field">
      <span>{label} <small>选填</small></span>
      <span className="ub-count-input">
        <input type="text" inputMode="numeric" aria-label={label} disabled={busy}
          value={String(draft[key] ?? "")} onFocus={selectZero}
          onChange={e => update({ [key]: e.target.value })} />
        <span aria-hidden="true">{unit}</span>
      </span>
    </label>
  );
  const expressionNumber = (key: 'tipIncome' | 'cashTipIncome' | 'drivingMiles' | 'workMiles' | 'emptyMiles' | 'personalMiles', label: string) => (
    <Field label={label} hint={expressionHint(draft[key], key === 'tipIncome' ? '小费' : label)}>
      <input type="text" inputMode="decimal" disabled={busy} aria-label={label}
        onFocus={selectZero}
        value={String(draft[key] ?? '')} placeholder={key === 'tipIncome' ? '例如 3+5+2.5' : '0'}
        onChange={event => update({ [key]: event.target.value })} />
    </Field>
  );
  async function save(next = false, approved?: typeof incomeReview) {
    if (busy) return;
    setBusy(true);
    try {
      if (!weekly && !draft.isRestDay && dailyIncomeRequired && String(draft.totalIncome ?? '').trim() === '')
        throw new Error('请填写当天总收入；当天没有收入请明确填写 0，再保存。');
      if (!options.includes(draft.platform)) throw new Error("当前工作不包含该平台。");
      const input = normalizedExpenses();
      const prepared = prepareMileageEntry({ ...draft, cashTipIncome: entryNumber(draft.cashTipIncome ?? '', '现金小费'), tipIncome: entryNumber(draft.tipIncome, '小费') }, mileageMode, endReading, dailyRecords, selectedVehicle);
      resolveDraftMileage(prepared.draft, true);
      const signature = incomeRecordsSignature(dailyRecords, engine.state.weeklyCardIncome);
      const request = JSON.stringify({draft: prepared.draft, input, incomeEdited, next});
      const automaticTime = timeSource.current?.context === timeContext && timeSource.current.fields === timeFieldsSignature(draft)
        ? timeSource.current.signature : undefined;
      if (approved && (approved.signature !== signature || approved.request !== request)) {
        setIncomeReview(undefined);
        throw new Error('收入记录或当前输入已变化，请重新点击保存查看最新联动结果。');
      }
      const saveToEngine = (e: LedgerEngine) => e.saveDaily({
        ...preserveIncomeReading(prepared.draft, e.state.daily.find(r => r.id === draft.id), incomeEdited),
        energyCost: 0, chargingCost: 0, tollCost: 0,
      });
      const candidate = new LedgerEngine(engine.state);
      const previewResult = saveToEngine(candidate);
      const changes = dailyIncomeChanges(dailyRecords, candidate.listDaily());
      if (!approved && changes.some(change => change.id !== previewResult.record.id)) {
        setError('');
        setIncomeReview({next, signature, request, targetId: previewResult.record.id, changes});
        return;
      }
      const result = await ubRepository.mutate(
        user.id,
        (e) => {
          if (automaticTime && getTimeUsageSuggestion(e.state, draft.date, draft.vehicleId, draft.platform)?.signature !== automaticTime)
            throw new Error('出门时间记录已变化，请重新带入工时后保存。');
          if (incomeRecordsSignature(e.listDaily(), e.state.weeklyCardIncome) !== signature)
            throw new Error('收入记录已变化，本次尚未保存。请重新核对参考金额并查看联动结果。');
          if (mileageMode === 'odometer' && canUseOdometer && endReading.trim() &&
              mileageEntryBaseline(draft, e.listDaily(), e.getVehicle(draft.vehicleId)).value !== prepared.baseline.value)
            throw new Error('上次里程读数已变化，请重新核对当前里程计算后保存。');
          return saveToEngine(e);
        },
        (transactions, profile, saved) =>
          saveDailyExpenses(
            transactions,
            profile,
            saved.record,
            input,
            expenses.baseline,
            expenses.changed,
          ),
      );
      setIncomeReview(undefined);
      weeklyInputCache.current = undefined;
      weeklyModeCache.current = undefined;
      setDailyIncomeRequired(false);
      setDraft(modeDraft(recordToDraft(result.record)));
      timeSource.current = undefined;
      timeTouched.current = false;
      setEndReading(String(result.record.endOdometer));
      setExpenses(loadExpenses(recordToDraft(result.record)));
      setDirty(false);
      setIncomeEdited(false);
      setError("");
      setNote(
        `记录已保存；收入和当日支出已同步财务。${result.warnings.join("；")}`,
      );
      onSaved(result.record.id);
      if (next) {
        const date = dateShift(result.record.date, 1);
        const existing = ubRepository
          .read(user.id)
          .listDaily()
          .find((r) => r.date === date && r.vehicleId === draft.vehicleId && r.platform === draft.platform);
        if (!existing && !allowedPlatforms.includes(draft.platform)) {
          setNote("记录已保存。若要新增此平台记录，请先在工作设置中启用。");
          return;
        }
        const following = existing
            ? modeDraft(recordToDraft(existing))
            : modeDraft({...emptyDraft(date, draft.vehicleId),platform:draft.platform});
        setDraft(following);
        resetMileage(following);
        setNote(
          existing
            ? "已保存，并打开下一天已有记录。"
            : "已保存，可继续填写下一天。",
        );
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function markSelectedRest(approved?: typeof restReview) {
    if (busy || markingRest.current) return;
    markingRest.current = true;
    setBusy(true);
    try {
      const date = draft.date;
      requireDate(date);
      const current = ubRepository.read(user.id);
      const signature = incomeRecordsSignature(current.listDaily(), current.state.weeklyCardIncome);
      const request = JSON.stringify([date, draft.vehicleId, draft.platform]);
      if (approved && (approved.signature !== signature || approved.request !== request)) {
        setRestReview(undefined);
        throw new Error('日期或收入记录已变化，请重新点击记为休息并核对联动结果。');
      }
      const apply = (e: LedgerEngine) => {
        const existing = e
          .listDaily()
          .find((r) => r.date === date && r.vehicleId === draft.vehicleId && r.platform === draft.platform);
        if (!existing && !allowedPlatforms.includes(draft.platform)) throw new Error("请先在工作设置中启用该平台。");
        const record = existing
          ? recordToDraft(existing)
          : { ...emptyDraft(date, draft.vehicleId), platform: draft.platform };
        return e.saveDaily({
          ...record,
          isRestDay: true,
          energyCost: 0,
          chargingCost: 0,
          tollCost: 0,
        });
      };
      const candidate = new LedgerEngine(current.state);
      const preview = apply(candidate);
      const changes = dailyIncomeChanges(current.listDaily(), candidate.listDaily());
      if (!approved && changes.some(change => change.id !== preview.record.id)) {
        setError('');
        setRestReview({signature, request, targetId: preview.record.id, changes});
        return;
      }
      const result = await ubRepository.mutate(user.id, (e) => {
        if (incomeRecordsSignature(e.listDaily(), e.state.weeklyCardIncome) !== signature)
          throw new Error('收入记录已变化，本次尚未保存。请重新核对休息日。');
        return apply(e);
      });
      setRestReview(undefined);
      setReceiptEngine(ubRepository.read(user.id));
      if (!dirty) {
        const value = modeDraft(recordToDraft(result.record));
        setDraft(value);
        resetMileage(value);
        setExpenses(loadExpenses(value));
        setIncomeEdited(false);
      }
      else {
        // Preserve unsaved input; this action only persists the selected day's rest flag.
        setDraft((d) => ({ ...d, id: result.record.id, isRestDay: true }));
        setEndReading(value => value.trim() ? value : String(result.record.endOdometer));
      }
      onSaved(result.record.id);
      setError("");
      setNote(
        `${date} 已记为休息。${dirty ? "当前未保存的填写仍保留，需另点保存记录。" : "已有收入和里程保留。"}`,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      markingRest.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="ub-split">
      <form
        id={formId}
        className="ub-panel ub-daily-editor"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header>
          <div>
            <h2>{draft.id ? "编辑每日记录" : "每日记录"}</h2>
            <small>收入、工时与里程 · 金额 USD / 里程 mi</small>
          </div>
          <div className="ub-actions">
            {weeklyButton}
            <Button disabled={busy || !validDate(draft.date)} title={`将 ${draft.date} 记为休息，保留该日已有数据`} onClick={() => void markSelectedRest()}>
              记为休息
            </Button>
            <Button primary type="submit" disabled={busy}>
              {busy ? "保存中…" : "保存记录"}
            </Button>
            <Button disabled={busy} onClick={() => void save(true)}>
              保存并下一天
            </Button>
          </div>
        </header>
        <div className="ub-form-section">
          <h3>基本信息</h3>
          <div className="ub-grid">
            <Field label="日期">
              <WheelInput
                type="date"
                disabled={busy}
                required
                value={draft.date}
                onChange={(e) => update({ date: e.target.value })}
              />
            </Field>
            <Field label="平台">
              <SettingsSelect
                disabled={busy}
                value={draft.platform}
                onChange={(e) =>
                  update({ platform: e.target.value as WorkPlatform })
                }
              >
                {options.map(id =>
                  <option value={id} key={id}>{workPlatformLabel(id)} · {id === 'uber' || id === 'lyft' ? '网约车' : '外卖'}</option>
                )}
              </SettingsSelect>
            </Field>
            <Field label="车辆">
              <SettingsSelect
                disabled={busy}
                value={draft.vehicleId}
                onChange={(e) => update({ vehicleId: Number(e.target.value) })}
              >
                {engine.getVehicles().map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.model || "未命名车辆"}
                  </option>
                ))}
              </SettingsSelect>
            </Field>
            <div className="ub-field">
              <span>工作 / 休息</span>
              <div
                className="ub-actions"
                role="group"
                aria-label="工作或休息日"
              >
                <Button
                  disabled={busy}
                  primary={!draft.isRestDay}
                  aria-pressed={!draft.isRestDay}
                  onClick={() => update({ isRestDay: false })}
                >
                  工作日
                </Button>
                <Button
                  disabled={busy}
                  primary={draft.isRestDay}
                  aria-pressed={draft.isRestDay}
                  onClick={() => update({ isRestDay: true })}
                >
                  休息日
                </Button>
              </div>
              {draft.isRestDay && (
                <small>
                  保存后标记休息，不计工作天数；已有收入和里程不会自动清空。
                </small>
              )}
            </div>
          </div>
        </div>
        <div className="ub-form-section">
          <div className="ub-actions ub-weekly-heading"><h3>收入信息</h3><div className="ub-actions">
            {weekly && <>
              <span className="ub-weekly-card-total" data-testid="weekly-card-income-total">本周入卡 {usd(cardIncomeTotal)}</span>
              <Button disabled={busy || !incomeReference} onClick={() => setCardIncomeOpen(true)}>记录入卡</Button>
            </>}
            <Button disabled={busy} aria-expanded={cashOpen} onClick={() => setCashOpen(open => !open)}>现金</Button>
            {weekly && <>
              {!driverBalanceMode && <Button disabled={busy} onClick={useDriverBalance}>改用司机余额</Button>}
            </>}
            {weeklyButton}
          </div></div>
          {cashOpen && <div className="ub-cash-entry">
            {expressionNumber('cashTipIncome', '当天现金小费（USD）')}
            <div><strong>本周现金小费 {usd(weekCash)}</strong><small>随当日记录保存，计入本周收入。</small></div>
          </div>}
          <div className={weekly ? "ub-grid ub-income-grid weekly" : "ub-grid ub-income-grid"}>
            {weekly ? <>
              {driverBalanceMode ? number('weeklyDriverBalance', '司机 APP 余额') : number('weeklyCumulative','本周累计收入（含小费及奖励）')}
              <Field label="今日总收入 · 自动计算"><input readOnly value={incomeError ? '请核对累计金额' : usd(total)}/></Field>
            </> : number("totalIncome", "平台收入（含 APP 内小费及奖励）")}
            {expressionNumber('tipIncome', 'APP 内小费')}
            {number("bonusIncome", "其中：平台奖励")}
            <Field label="基础收入 · 自动拆分">
              <input
                readOnly
                value={incomeError || tipAmount === undefined || !Number.isFinite(baseCents) || baseCents < 0 ? '—' : usd(baseCents / 100)}
              />
            </Field>
            {countInput("tripCount", "今日订单数", "单")}
            {countInput("points", "今日积分数", "分")}
          </div>
          {weekly ? <section aria-label="周统计录入说明" className="ub-weekly-help ub-note">
            {!incomeError && draft.isRestDay && calculatedDraft.weeklyCumulative === undefined
              ? <p className="ub-weekly-formula">本日休息，未填收入按 0 记录；本周累计参考保持不变。</p>
              : <>
            {incomeReference && <>
              {!incomeError && <p className="ub-weekly-formula">{driverBalanceMode ? `司机余额 ${usd(Number(draft.weeklyDriverBalance))} + 本周入卡 ${usd(cardIncomeTotal)}` : `本次累计 ${usd(Number(draft.weeklyCumulative))}`} − 参考金额 {usd(incomeReference.baseline)} = {draft.date} 平台收入 {usd(platformIncome)}</p>}
              {incomeReference.missingDates.length > 0 && <p className="ub-weekly-gap">中间尚未记录：{incomeReference.missingDates.join('、')}。若累计包含这些日期的收入，本次差额会全部记在 {draft.date}；可先补录再核对，不会自动平摊。</p>}
            </>}
            <details className="ub-income-explanation">
              <summary>计算说明</summary>
              <p>按周一分周（{incomeReference?.weekStart || '请核对日期'}）。{driverBalanceMode ? '填写司机 APP 余额，本周直接入卡的收入只需记录一次，后续自动加回。' : '当前保留原累计录入方式；如需自动加回入卡收入，请改用司机余额。'}开关不改变已保存账目及银行关联。</p>
              {incomeReference && <>
                <p>{incomeReference.reference
                  ? `参考 ${incomeReference.reference.date} · ${workPlatformLabel(incomeReference.reference.platform)} · ${incomeReference.reference.weeklyCumulative === undefined ? '手动当日收入' : '累计读数'} ${usd(incomeReference.baseline)}`
                  : `本周此前没有同平台有效参考，参考金额为 ${usd(0)}。`}</p>
                {incomeReference.reference?.weeklyCumulative === undefined && incomeReference.reference && <p>上一笔为手动记录，只减那一天的平台收入；更早收入仍计入周／月汇总，因此汇总可能与本次累计读数不同。</p>}
              </>}
              <p>APP 内小费和奖励已含在差额中。现金小费另加到今日收入。</p>
            </details>
              </>}
          </section> : <p className="ub-note" style={{ marginTop: 8 }}>平台收入已含 APP 内小费和奖励。现金小费单独入账。</p>}
        </div>
        <div className="ub-form-section">
          <h3>当日支出</h3>
          <div className={expenses.input.energyType === "electric" ? "ub-grid ub-electric-expenses" : "ub-grid"}>
            <Field label="能源类型">
              <SettingsSelect
                disabled={busy}
                value={expenses.input.energyType}
                onChange={(e) =>
                  updateExpense(
                    "energy",
                    expenses.input.energy,
                    {energyType: e.target.value as "electric" | "gas"},
                  )
                }
              >
                <option value="electric">电费</option>
                <option value="gas">油费</option>
              </SettingsSelect>
            </Field>
            {(
              [
                ["energy", "能源费用（USD）"],
                ["toll", "路桥费（USD）"],
                ["wash", "洗车费（USD）"],
              ] as const
            ).map(([slot, label]) => (
              <React.Fragment key={slot}>
                <Field label={label} hint={expressionHint(expenses.input[slot], label)}>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={busy}
                    aria-label={label}
                    value={expenses.input[slot]}
                    onFocus={selectZero}
                    onChange={(e) => updateExpense(slot, e.target.value)}
                    placeholder={slot === 'energy' ? '例如 10+11+8.5+6' : '0 或 10+11'}
                  />
                </Field>
                {slot === "energy" && expenses.input.energyType === "electric" &&
                  <DailyElectricPaymentField user={user} baseline={expenses.baseline} input={expenses.input} disabled={busy}
                    onChange={energyPaymentAccountId => updateExpense("energy", expenses.input.energy, {energyPaymentAccountId})} />}
              </React.Fragment>
            ))}
          </div>
          <p className="ub-note" style={{ marginTop: 8 }}>
            可连续相加多笔，例如 10+11+8.5+6，自动算成 35.5。随「保存记录」一起计入财务；清零删除对应支出，在财务另行记录的费用无需重复填写。
          </p>
        </div>
        <div className="ub-form-section">
          <div className="ub-actions" style={{justifyContent: 'space-between'}}>
            <h3>工时信息</h3>
            {timeSuggestion?.status === 'ready' && <Button disabled={busy} onClick={takeTimeSuggestion}>带入出门工时</Button>}
          </div>
          <div className="ub-grid">
            <Field label="开始时间">
              <WheelInput
                type="time"
                disabled={busy}
                value={draft.departureTime}
                onChange={(e) => update({ departureTime: e.target.value })}
              />
            </Field>
            <Field label="结束时间 · 支持跨午夜">
              <WheelInput
                type="time"
                disabled={busy}
                value={draft.arrivalTime}
                onChange={(e) => update({ arrivalTime: e.target.value })}
              />
            </Field>
            <Field
              label="总工时（小时.分钟）"
              hint="例如 8.30 = 8 小时 30 分钟"
            >
              <input
                aria-label="总工时（小时.分钟）"
                disabled={busy}
                onFocus={selectZero}
                value={
                  draft.workTimeManuallyAdjusted
                    ? draft.workTime
                    : formatWorkTime(minutes)
                }
                onChange={(e) =>
                  update({
                    workTime: e.target.value,
                    workTimeManuallyAdjusted: true,
                  })
                }
                placeholder="8.30"
              />
            </Field>
            <Field label="计算方式">
              <SettingsSelect
                disabled={busy}
                value={draft.workTimeManuallyAdjusted ? "manual" : "auto"}
                onChange={(e) =>
                  update({
                    workTimeManuallyAdjusted: e.target.value === "manual",
                  })
                }
              >
                <option value="auto">按起止时间计算</option>
                <option value="manual">{timeSource.current ? '按出门记录合计' : '手动调整工时'}</option>
              </SettingsSelect>
            </Field>
          </div>
          {timeSuggestion && <p className="ub-note" style={{marginTop: 6}}>
            {timeSuggestion.status === 'ready'
              ? `${timeSource.current ? '已带入' : '可带入'} ${timeSuggestion.sessionCount} 段出门工时；可自行修改，保存记录后生效。`
              : timeSuggestion.reason}
          </p>}
        </div>
        <div className="ub-form-section">
          <div className="ub-daily-mileage-heading">
            <h3>里程信息</h3>
            {canUseOdometer && <div className="ub-actions" role="group" aria-label="里程录入方式">
              <Button disabled={busy} primary={mileageMode === 'odometer'} aria-pressed={mileageMode === 'odometer'}
                onClick={() => {
                  if (mileageMode === 'odometer') return;
                  if (previewError) { setError('请先修正当前输入，再切换里程录入方式。'); return; }
                  setEndReading(preview ? String(preview.endOdometer) : '');
                  setMileageMode('odometer');
                  setNote('');
                }}>填写里程表</Button>
              <Button disabled={busy} primary={mileageMode === 'distance'} aria-pressed={mileageMode === 'distance'}
                onClick={() => {
                  if (mileageMode === 'distance') return;
                  if (previewError) { setError('请先修正当前输入，再切换里程录入方式。'); return; }
                  setDraft(mileageDraft);
                  setMileageMode('distance');
                  setNote('');
                }}>手动行驶里程</Button>
            </div>}
          </div>
          <div className="ub-grid">
            {canUseOdometer && mileageMode === 'odometer' && <>
              <Field label={mileageBaseline.previousDate ? '上次里程表 · 自动读取' : '车辆初始里程表'}
                hint={mileageBaseline.previousDate ? `${mileageBaseline.previousDate} · 同一车辆` : '来自车辆设置；首次记录请核对起始读数'}>
                <input readOnly aria-label="上次里程表" value={decimal(mileageBaseline.value, 2)} />
              </Field>
              <Field label="当天结束里程表" hint={expressionHint(endReading, '结束里程表')}>
                <input type="text" inputMode="decimal" aria-label="当天结束里程表" disabled={busy}
                  onFocus={selectZero}
                  value={endReading} placeholder="填写仪表盘读数，例如 7000"
                  onChange={event => { if (busy) return; setEndReading(event.target.value); setDirty(true); setNote(''); }} />
              </Field>
            </>}
            {draft.mileageRuleVersion === 1
              ? expressionNumber("workMiles", "历史工作总里程（含空跑）")
              : mileageMode === 'odometer' && canUseOdometer
                ? <Field label="实际行驶里程 · 自动计算">
                    <input readOnly aria-label="实际行驶里程 · 自动计算"
                      value={previewError || !endReading.trim() ? '—' : decimal(miles.totalMiles, 2)} />
                  </Field>
                : expressionNumber("drivingMiles", "实际行驶里程")}
            {expressionNumber("emptyMiles", "空跑里程")}
            {expressionNumber("personalMiles", "非工作里程")}
            <Field label="载客 / 送单里程">
              <input readOnly aria-label="载客 / 送单里程" value={previewError ? '—' : decimal(miles.activeMiles, 2)} />
            </Field>
            <Field label="工作总里程（载客 + 空跑）">
              <input
                readOnly
                value={previewError ? '—' : decimal(
                  miles.activeMiles + Number(mileageDraft.emptyMiles || 0),
                  2,
                )}
              />
            </Field>
            {(!canUseOdometer || mileageMode === 'distance') && <Field label="开始里程表">
              <input readOnly value={previewError ? '—' : decimal(preview?.startOdometer || 0, 2)} />
            </Field>}
            {(!canUseOdometer || mileageMode === 'distance') && <Field label="结束里程表">
              <input readOnly value={previewError ? '—' : decimal(preview?.endOdometer || 0, 2)} />
            </Field>}
          </div>
          <p className="ub-note" style={{ marginTop: 8 }}>
            {canUseOdometer && mileageMode === 'odometer'
              ? `实际行驶 = 结束读数 − 上次读数；载客 = 实际行驶 − 空跑 − 非工作。${mileageBaseline.previousDate ? '' : '没有更早记录，先核对车辆设置中的初始里程表。'}`
              : '里程表按车辆日期顺序自动重算；起始值可在车辆设置中修改。'}
            {draft.mileageRuleVersion === 1
              ? "此记录保留历史 v1 口径。"
              : "当前使用 v2 口径：载客 = 实际行驶 − 空跑 − 非工作。"}
            {preview?.legacyUnclassifiedMiles
              ? `保留历史未分类 ${preview.legacyUnclassifiedMiles} mi。`
              : ""}
          </p>
        </div>
      </form>
      <aside className="ub-stack">
        <div className="ub-panel ub-stack">
          <header>
            <h3>本日汇总 · 实时计算</h3>
            <small>{draft.date}</small>
          </header>
          <div className="ub-grid two">
            <Metric
              label="总收入"
              value={usd(total)}
              tone="green"
              detail="含小费与平台奖励，仅入账一次"
            />
            <Metric
              label="运营净收入"
              value={previewError ? '—' : usd(net)}
              tone={net < 0 ? "red" : "green"}
              detail="当日收入 − 已关联成本"
            />
            <Metric
              label="关联成本"
              value={previewError ? '—' : usd(costs)}
              tone="red"
              detail="财务 · 此车当日费用"
            />
            <Metric
              label="净时薪"
              value={previewError ? '—' : usd(safeDivide(regularNet, minutes / 60))}
              detail="保留原口径：不含平台奖励"
            />
            <Metric
              label="每小时毛收入"
              value={previewError ? '—' : usd(
                safeDivide(
                  total - Number(draft.bonusIncome || 0),
                  minutes / 60,
                ),
              )}
              detail="保留原口径：不含平台奖励"
            />
            <Metric
              label="每工作英里净收入"
              value={previewError ? '—' : usd(
                safeDivide(
                  regularNet,
                  miles.activeMiles + Number(mileageDraft.emptyMiles || 0),
                ),
              )}
              tone="purple"
              detail="载客 + 空跑里程"
            />
          </div>
          <p className="ub-note">
            未指定车辆的费用计入项目总成本，不分摊至本记录。
          </p>
          <div className="ub-daily-notes">
            <div className="ub-form-section">
              <Field label="备注">
                <textarea
                  form={formId}
                  aria-label="备注"
                  disabled={busy}
                  value={draft.notes}
                  onChange={(e) => update({ notes: e.target.value })}
                  placeholder="记录路况、特殊行程或需要核对的内容"
                />
              </Field>
            </div>
            <div style={{ marginTop: 14 }} className="ub-stack">
              <ErrorNote message={error || previewError} />
              {note && <p className="ub-success">{note}</p>}
              <div className="ub-actions">
                <Button disabled={busy} onClick={openUBSettings}>
                  <Settings size={14} />
                  车辆与设置
                </Button>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    const existing = engine.state.daily.find(
                      (r) => r.id === draft.id,
                    );
                    const restored = modeDraft(existing ? recordToDraft(existing) : {...emptyDraft(draft.date, draft.vehicleId), platform: draft.platform});
                    setDraft(restored);
                    resetMileage(restored);
                    setDirty(false);
                    setIncomeEdited(false);
                    setExpenses(loadExpenses(restored));
                    setError('');
                    setNote("已撤销未提交修改");
                  }}
                >
                  <RotateCcw size={14} />
                  撤销未提交修改
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    navigateTo({
                      page: "finance",
                      financeFilter: {
                        date: draft.date,
                        projectId: ledger.user.uberProjectId,
                        vehicleId: draft.vehicleId,
                        platform: draft.platform,
                      },
                    })
                  }
                >
                  查看财务关联
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    navigateTo({
                      page: "finance",
                      expense: {
                        date: draft.date,
                        vehicleId: draft.vehicleId,
                        platform: draft.platform,
                      },
                    })
                  }
                >
                  <Wallet size={14} />
                  记录运营支出
                </Button>
              </div>
            </div>
          </div>
        </div>
        <div className="ub-panel">
          <header>
            <h3>最近关联财务支出</h3>
            <small>与财务共用同一份支出</small>
          </header>
          {ledger
            .relevant(draft.date, draft.date, draft.vehicleId || 1, draft.platform)
            .filter((t) => t.type === "expense")
            .slice()
            .sort((a, b) =>
              (b.updatedAt || b.date).localeCompare(a.updatedAt || a.date),
            )
            .slice(0, 4)
            .map((t) => (
              <button
                key={t.id}
                className="ub-pair ub-finance-link"
                onClick={() =>
                  navigateTo({ page: "finance", transactionId: t.id })
                }
              >
                <span>
                  {getFinanceCategoryLabel(
                    t.category,
                    user.language || "zh",
                    user,
                  )}{" "}
                  · {t.description}
                </span>
                <strong className="negative">
                  {usd(usdTransactionAmount(t, user))}
                </strong>
              </button>
            ))}
          {!costs && (
            <p className="ub-note">
              暂无关联支出，可在左侧填写当日支出；无费用的工作日无需补录。
            </p>
          )}
        </div>
      </aside>
      {cardIncomeOpen && <WeeklyCardIncome user={user} date={draft.date} platform={draft.platform || 'uber'}
        onClose={() => setCardIncomeOpen(false)} onCommitted={setReceiptEngine} />}
      {restReview && <Modal title="确认休息日联动" onClose={() => { if (!busy) setRestReview(undefined); }} wide>
        <div className="ub-stack">
          <p>将 {draft.date} 改为休息会改变后续周统计的参考金额，确认后一起更新以下收入。</p>
          <IncomeChangePreview changes={restReview.changes} targetId={restReview.targetId} />
          <ErrorNote message={error} />
          <div className="ub-actions">
            <Button disabled={busy} onClick={() => setRestReview(undefined)}>返回修改</Button>
            <Button disabled={busy} primary onClick={() => markSelectedRest(restReview)}>确认保存</Button>
          </div>
        </div>
      </Modal>}
      {incomeReview && <Modal title="确认收入联动" onClose={() => { if (!busy) setIncomeReview(undefined); }} wide>
        <div className="ub-stack">
          <p>本次修改会重新计算其他日期的收入。后续累计读数保持原值，以下变化确认后一起保存到工作记录和财务。</p>
          <IncomeChangePreview changes={incomeReview.changes} targetId={incomeReview.targetId} />
          <ErrorNote message={error} />
          <div className="ub-actions">
            <Button disabled={busy} onClick={() => setIncomeReview(undefined)}>返回修改</Button>
            <Button disabled={busy} primary onClick={() => save(incomeReview.next, incomeReview)}>确认保存</Button>
          </div>
        </div>
      </Modal>}
    </div>
  );
}
