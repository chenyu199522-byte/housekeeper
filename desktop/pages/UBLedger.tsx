import { WORK_PLATFORMS, workPlatformLabel, type WorkPlatform } from "../services/ub-ledger/types";
import { useAIContext, type AIPage } from "../services/aiContext";
import { bestSavedDay, savedWorkSummary } from "../services/ub-ledger/aiSummary";
import SettingsSelect from "../components/SettingsSelect";
import WheelDatePicker from "../components/date/WheelDatePicker";
import {useLocalToday} from '../services/useLocalToday';
import {followToday} from '../services/localDate';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Ellipsis,
  Car,
  Plus,
  Download,
  Settings,
  ChevronLeft,
  ChevronRight,
  Search,
  Wallet,
  Pencil,
  Copy,
  Trash2,
} from "lucide-react";
import type { User, Transaction } from "../types";
import { ubRepository } from "../services/ub-ledger/repository";
import { LedgerEngine } from "../services/ub-ledger/engine";
import { dailyIncomeChanges, incomeRecordsSignature } from "../services/ub-ledger/weeklyIncomeImpact";
import { OperatingLedger } from "../services/ub-ledger/operations";
import { UB_EVENT, emptyDraft, localToday } from "../services/ub-ledger/state";
import type {
  DailyDraft,
  DailyRecord,
  PlatformFilter,
} from "../services/ub-ledger/types";
import {
  recordToDraft,
  usd,
  archiveUsd,
  decimal,
  rangeFor,
  monthRange,
  shiftMonth,
  exportDailyCsv,
} from "../services/ub-ledger/view";
import { getOperatingWorkMiles } from "../services/ub-ledger/calculations";
import { FINANCE_EVENT, readCollection } from "../services/financeCatalog";
import { getFinanceCategoryLabel } from "../services/financeCategories";
import {
  navigateTo,
  takeNavigation,
  openUBSettings,
} from "../services/navigation";
import { WorkNavigation } from "../components/WorkNavigation";
import { Button, Field, Metric, Modal, ErrorNote } from "../components/ub/UI";
import DailyEditor from "../components/ub/DailyEditor";
import OperatingTargets from "../components/ub/OperatingTargets";
import VehiclePayback from "../components/ub/VehiclePayback";
import OperatingArchive from "../components/ub/OperatingArchive";
import ImportUB from "../components/ub/ImportUB";
import IncomeChangePreview from "../components/ub/IncomeChangePreview";
import TimeUsageHistory from '../components/ub/TimeUsageHistory';

// WorkIncome is already lazy. Register the time summary in the same commit as
// the active tab so a fast assistant open cannot capture the parent page.
import LifeTimePanel from "../components/LifeTimePanel";
const workTabs = [
  ["daily", "每日记录"], ["archive", "运营档案"], ["history", "历史记录"],
  ["cost", "时间与生活"],
] as const;
type WorkTab = typeof workTabs[number][0];

// Each tab owns one assistant slot. The life panel supplies its own calculated report.
function PlatformContext({ page }: { page: AIPage }) {
  useAIContext(page);
  return null;
}

type DeletePreview = {
  id: number;
  signature: string;
  changes: ReturnType<typeof dailyIncomeChanges>;
  error: string;
};

function previewDeletion(source: LedgerEngine, id: number): DeletePreview {
  const signature = incomeRecordsSignature(source.state.daily, source.state.weeklyCardIncome);
  try {
    const candidate = new LedgerEngine(source.state);
    candidate.deleteDaily(id);
    return { id, signature, changes: dailyIncomeChanges(source.state.daily, candidate.state.daily), error: "" };
  } catch (error) {
    return { id, signature, changes: [], error: error.message };
  }
}

export interface UBLedgerProps {
  user: User;
  defaultPlatform?: WorkPlatform;
  allowedPlatforms?: readonly WorkPlatform[];
  onDraftChange?: (dirty: boolean) => void;
  workSwitcher?: React.ReactNode;
}

export default function UBLedger({ user, defaultPlatform, allowedPlatforms = WORK_PLATFORMS, onDraftChange, workSwitcher }: UBLedgerProps) {
  const available = WORK_PLATFORMS.filter(id => allowedPlatforms.includes(id));
  const preferred = available.includes(defaultPlatform) ? defaultPlatform : allowedPlatforms.find(id => available.includes(id));
  const dirty = useRef(false);
  const rememberDraft = useCallback((changed: boolean) => {
    dirty.current = changed;
    onDraftChange?.(changed);
  }, [onDraftChange]);
  const canReplaceEditor = () => !dirty.current || window.confirm("每日记录还有未保存的修改。放弃修改并打开另一条记录？");
  const today = useLocalToday();
  const priorToday = useRef(today);
  const archiveSelectedDate = useRef<string | null>(today);
  const rememberArchiveDate = useCallback((date: string | null) => { archiveSelectedDate.current = date; }, []);
  const { origin, visit } = React.useContext(WorkNavigation);
  const [finance] = useState(() => origin?.userId === user.id ? origin : undefined);
  const tabsId = React.useId();
  const tabList = useRef<HTMLDivElement>(null);
  const historyTable = useRef<HTMLDivElement>(null);
  const historyPosition = useRef({top: 0, left: 0});
  const [version, refresh] = useState(0),
    [tab, setTab] = useState<WorkTab>(finance ? "cost" : "archive"),
    [anchor, setAnchor] = useState(localToday()),
    [period, setPeriod] = useState("month"),
    [custom, setCustom] = useState(monthRange(localToday())),
    [platform, setPlatform] = useState<PlatformFilter>("all"),
    [vehicle, setVehicle] = useState<number | null>(null),
    [selectedId, setSelectedId] = useState<number>(),
    [query, setQuery] = useState(""),
    [statusFilter, setStatusFilter] = useState("all"),
    [sort, setSort] = useState("date-desc"),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(15),
    [deletePreview, setDeletePreview] = useState<DeletePreview>(),
    [deleteBusy, setDeleteBusy] = useState(false),
    [deleteError, setDeleteError] = useState(""),
    [error, setError] = useState(""),
    [importOpen, setImportOpen] = useState(false),
    [statisticsHelpOpen, setStatisticsHelpOpen] = useState(false),
    [timeHistoryOpen, setTimeHistoryOpen] = useState(false),
    [editor, setEditor] = useState<{ key: number; draft: DailyDraft }>();
  useEffect(() => {
    const previous = priorToday.current;
    // Keep an explicitly browsed historical day (or period totals) in view at midnight.
    const keepHistoricalDate = tab === "archive" && archiveSelectedDate.current !== previous;
    setAnchor(value => keepHistoricalDate
      ? value
      : followToday(value, previous, today));
    priorToday.current = today;
  }, [today]);
  useEffect(() => {
    const change = () => refresh((v) => v + 1);
    window.addEventListener(UB_EVENT, change);
    window.addEventListener(FINANCE_EVENT, change);
    return () => {
      window.removeEventListener(UB_EVENT, change);
      window.removeEventListener(FINANCE_EVENT, change);
    };
  }, []);
  const engine = useMemo(() => ubRepository.read(user.id), [user.id, version]),
    transactions = useMemo(
      () =>
        readCollection<Transaction>("chronos_transactions").filter(
          (t) => t.userId === user.id,
        ),
      [user.id, version],
    );
  const ledger = useMemo(
    () => new OperatingLedger(engine, transactions, user),
    [engine, transactions, user],
  );
  const range =
      period === "custom"
        ? custom
        : rangeFor(period, anchor, engine.getSettings().weekStartsOn),
    stats = statisticsHelpOpen && ledger.stats(range.start, range.end, vehicle, platform);
  const summaryMoney = tab === "archive" ? archiveUsd : usd;
  const isLife = tab === "cost";
  const [lifeDays, setLifeDays] = useState<30 | 90>(30);
  const [financeRange, setFinanceRange] = useState(!!finance);
  // Work preferences only limit new records. Search, finance links and history keep every saved platform.
  const newPlatform = platform !== "all" && available.includes(platform) ? platform : preferred;
  const chooseTab = (id: WorkTab) => {
    if (id === "daily" && !editor) {
      setEditor({key: 1, draft: { ...emptyDraft(localToday(), engine.getSettings().currentVehicleId),
        platform: newPlatform }});
    }
    setTab(id);
  };
  const moveTab = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const count = workTabs.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? count - 1 :
      e.key === "ArrowLeft" ? (index + count - 1) % count :
      e.key === "ArrowRight" ? (index + 1) % count : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    chooseTab(workTabs[next][0]);
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();
  };
  React.useLayoutEffect(() => {
    if (!finance) return;
    const tabs = tabList.current;
    const main = tabs?.closest("main");
    if (main) main.scrollTop = 0;
    tabs?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({preventScroll:true});
  }, [finance]);
  React.useLayoutEffect(() => {
    const table = historyTable.current;
    if (tab !== 'history' || !table) return;
    table.scrollTop = historyPosition.current.top;
    table.scrollLeft = historyPosition.current.left;
  }, [tab]);
  const openDelete = (id: number) => {
    try {
      setDeletePreview(previewDeletion(ubRepository.read(user.id), id));
      setDeleteError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const closeDelete = () => {
    if (!deleteBusy) {
      setDeletePreview(undefined);
      setDeleteError("");
    }
  };
  const confirmDelete = async () => {
    if (deleteBusy || !deletePreview || deletePreview.error) return;
    setDeleteBusy(true);
    let stale = false;
    try {
      await ubRepository.mutate(user.id, (candidate) => {
        if (incomeRecordsSignature(candidate.state.daily, candidate.state.weeklyCardIncome) !== deletePreview.signature) {
          stale = true;
          throw new Error("记录已变化，请核对更新后的预览，再确认删除。");
        }
        candidate.deleteDaily(deletePreview.id);
      });
      setDeletePreview(undefined);
      setSelectedId(undefined);
      setDeleteError("");
      setError("");
    } catch (e) {
      if (stale) {
        try {
          setDeletePreview(previewDeletion(ubRepository.read(user.id), deletePreview.id));
        } catch (refreshError) {
          setDeletePreview({ ...deletePreview, error: refreshError.message });
        }
      }
      setDeleteError(e.message);
    } finally {
      setDeleteBusy(false);
    }
  };
  const openRecord = (r: DailyRecord, copy = false) => {
    if (copy && !available.includes(r.platform)) { setError("请先在工作设置启用该平台，再复制这条历史记录。"); return; }
    if (!canReplaceEditor()) return;
    const draft = recordToDraft(r);
    if (copy) {
      delete draft.id;
      delete draft.weeklyCumulative;
      delete draft.weeklyDriverBalance;
      draft.date = localToday();
    }
    setEditor(previous => ({ key: (previous?.key || 0) + 1, draft }));
    setTab("daily");
  };
  const newRecord = (date = localToday()) => {
    if (!preferred || !canReplaceEditor()) return;
    const draft = emptyDraft(
      date,
      vehicle || engine.getSettings().currentVehicleId,
    );
    draft.platform = newPlatform;
    setEditor(previous => ({
      key: (previous?.key || 0) + 1,
      draft,
    }));
    setTab("daily");
  };
  useEffect(() => {
    const jump = () => {
      const request = takeNavigation("ubLedger");
      if (request?.dailyId) {
        const r = ubRepository
          .read(user.id)
          .listDaily()
          .find((r) => r.id === request.dailyId);
        if (r) openRecord(r);
        else setError("原始运营记录已不存在");
      }
    };
    jump();
    window.addEventListener("katanos:navigate", jump);
    return () => window.removeEventListener("katanos:navigate", jump);
  }, [user.id]);
  useEffect(
    () => setPage(1),
    [
      range.start,
      range.end,
      platform,
      vehicle,
      query,
      sort,
      pageSize,
      statusFilter,
    ],
  );
  const all = useMemo(() => engine.listDaily(), [engine]);
  const records = useMemo(() => all
      .filter(
        (r) =>
          r.date >= range.start &&
          r.date <= range.end &&
          (vehicle === null || r.vehicleId === vehicle) &&
          (platform === "all" || r.platform === platform) &&
          (statusFilter === "all" ||
            (statusFilter === "rest"
              ? r.isRestDay
              : statusFilter === "work"
                ? !r.isRestDay
                : false)) &&
          (!query ||
            `${r.date} ${r.notes} ${engine.getVehicle(r.vehicleId).model} ${r.platform}`
              .toLowerCase()
              .includes(query.toLowerCase())),
      )
      .sort((a, b) =>
        sort === "date-asc"
          ? a.date.localeCompare(b.date)
          : sort === "income"
            ? b.totalIncome - a.totalIncome
            : b.date.localeCompare(a.date),
      ), [all, engine, range.start, range.end, vehicle, platform, statusFilter, query, sort]);
  // Totals, table cells and the selected row share costs only for this ledger snapshot.
  const historyCost = useMemo(() => {
    const costs = new WeakMap<DailyRecord, number>();
    return (r: DailyRecord) => {
      const saved = costs.get(r);
      if (saved !== undefined) return saved;
      const cost = ledger.stats(r.date, r.date, r.vehicleId, r.platform).operatingCost;
      costs.set(r, cost);
      return cost;
    };
  }, [ledger]);
  const historyTotals = useMemo(() => {
    const totals = { income: 0, cost: 0 };
    if (tab === "history") for (const record of records) {
      totals.income += record.totalIncome;
      totals.cost += historyCost(record);
    }
    return totals;
  }, [tab, records, historyCost]);
  const [editingId, setEditingId] = useState<number>();
  const saved = tab === "daily" && editingId ? all.find(r => r.id === editingId) : undefined;
  const aiRange = saved ? {start:saved.date,end:saved.date} : range;
  const aiPlatform = saved?.platform ?? platform;
  const aiVehicle = saved?.vehicleId ?? vehicle;
  const aiRows = tab === "history" ? records : all;
  const bestDay = useMemo(() => {
    if (tab === "cost" || (tab === "daily" && !saved)) return undefined;
    const scope = {start:aiRange.start, end:aiRange.end, platform:aiPlatform, vehicle:aiVehicle};
    return (question: string) => bestSavedDay(aiRows, scope, question);
  }, [tab, saved, aiRows, aiRange.start, aiRange.end, aiPlatform, aiVehicle]);
  const pageName = workTabs.find(([id])=>id===tab)![1];
  const aiPage: AIPage | null = isLife ? null : {
    id:user.id,
    key:["work","platform",tab,aiRange.start,aiRange.end,aiPlatform,aiVehicle,saved?.id].join(":"),
    revision:version,
    bestDay,
    label:"平台接单 · "+pageName+(tab==="daily" && !saved ? " · 未附草稿" : " · 已保存汇总"),
    text:tab==="daily" && !saved ? "" : tab==="history"
      ? savedWorkSummary(ledger,{start:aiRange.start,end:aiRange.end,platform:aiPlatform,vehicle:aiVehicle},{records,...historyTotals})
      : () => savedWorkSummary(ledger,{start:aiRange.start,end:aiRange.end,platform:aiPlatform,vehicle:aiVehicle}),
  };
  const shown = records.slice((page - 1) * pageSize, page * pageSize),
    selected = all.find((r) => r.id === selectedId);
  async function exportCsv() {
    try {
      const csv = exportDailyCsv(engine, records, ledger);
      if (window.katanos?.exportUbFile)
        await window.katanos.exportUbFile(csv, "csv");
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([csv], { type: "text/csv;charset=utf-8" }),
        );
        a.download = "工作收入.csv";
        a.click();
        URL.revokeObjectURL(a.href);
      }
    } catch (e) {
      setError(e.message);
    }
  }
  const filters = (
    <div className="ub-toolbar">
      <SettingsSelect
        aria-label="统计时间范围"
        value={period}
        onChange={(e) => setPeriod(e.target.value)}
      >
        {[
          ["day", "日"],
          ["week", "周"],
          ["month", "月"],
          ["quarter", "季度"],
          ["year", "年度"],
          ["total", "全部时间"],
          ["custom", "自定义"],
        ].map(([id, name]) => (
          <option value={id} key={id}>
            {name}
          </option>
        ))}
      </SettingsSelect>
      {period === "custom" ? (
        <>
          <WheelDatePicker
            label="开始日期"
            value={custom.start}
            max={custom.end}
            onChange={(start) => setCustom(current => ({ ...current, start }))}
          />
          <span className="muted">至</span>
          <WheelDatePicker
            label="结束日期"
            value={custom.end}
            min={custom.start}
            onChange={(end) => setCustom(current => ({ ...current, end }))}
          />
        </>
      ) : (
        <WheelDatePicker
          label="统计基准日期"
          value={anchor}
          onChange={setAnchor}
        />
      )}
      <SettingsSelect
        aria-label="平台筛选"
        value={platform}
        onChange={(e) => setPlatform(e.target.value as PlatformFilter)}
      >
        <option value="all">全部平台</option>
        {WORK_PLATFORMS.map(id => <option key={id} value={id}>{workPlatformLabel(id)}</option>)}
      </SettingsSelect>
      <SettingsSelect
        aria-label="车辆筛选"
        value={vehicle ?? ""}
        onChange={(e) =>
          setVehicle(e.target.value ? Number(e.target.value) : null)
        }
      >
        <option value="">全部车辆</option>
        {engine.getVehicles().map((v) => (
          <option key={v.id} value={v.id}>
            {v.model || "未命名车辆"}
          </option>
        ))}
      </SettingsSelect>
      <small>
        {range.start} — {range.end}
      </small>
      <Button
        data-testid="ub-statistics-help"
        aria-haspopup="dialog"
        onClick={() => setStatisticsHelpOpen(true)}
        style={{ flex: "0 0 auto", whiteSpace: "nowrap" }}
      >
        统计说明
      </Button>
    </div>
  );
  const detail = (r: DailyRecord) => {
    const cost = historyCost(r);
    return (
      <div className="ub-stack ub-record-detail">
        <div>
          <h2>{r.date}</h2>
          <small>
            {workPlatformLabel(r.platform)} ·{" "}
            {engine.getVehicle(r.vehicleId).model || "未命名车辆"}
          </small>
        </div>
        {[
          ["总收入", usd(r.totalIncome)],
          [
            "基础 / 小费 / 奖励",
            `${usd(r.baseIncome)} / ${usd(r.tipIncome)} / ${usd(r.bonusIncome)}`,
          ],
          ["明确关联成本", usd(cost)],
          ["对应净收入", usd(r.totalIncome - cost)],
          ...(r.tripCount === undefined ? [] : [["今日订单数", `${r.tripCount} 单`]]),
          ...(r.points === undefined ? [] : [["今日积分数", `${r.points} 分`]]),
          ["工作时间", `${decimal(r.workMinutes / 60, 2)} 小时`],
          [
            "工作 / 载客 / 空跑",
            `${decimal(getOperatingWorkMiles(r))} / ${decimal(r.activeMiles)} / ${decimal(r.deadheadMiles)} mi`,
          ],
          [
            "行驶 / 非工作",
            `${decimal(r.totalDailyMiles)} / ${decimal(r.personalMiles)} mi`,
          ],
          [
            "起止里程表",
            `${decimal(r.startOdometer)} → ${decimal(r.endOdometer)} mi`,
          ],
        ].map(([label, value]) => (
          <div className="ub-pair" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
        {r.notes && <p className="ub-note">{r.notes}</p>}
        <div className="ub-actions">
          <Button primary onClick={() => openRecord(r)}>
            <Pencil size={13} />
            编辑
          </Button>
          <Button onClick={() => openRecord(r, true)}>
            <Copy size={13} />
            复制
          </Button>
          <Button danger onClick={() => openDelete(r.id)}>
            <Trash2 size={13} />
            删除
          </Button>
        </div>
        <div className="ub-divider" />
        <h3>相关财务交易</h3>
        {ledger
          .relevant(r.date, r.date)
          .filter((t) => (!t.vehicleId || t.vehicleId === r.vehicleId) && (!t.platform || t.platform === r.platform))
          .map((t) => (
            <button
              key={t.id}
              type="button"
              className="ub-pair"
              style={{ textAlign: "left" }}
              onClick={() =>
                navigateTo({ page: "finance", transactionId: t.id })
              }
            >
              <span>
                {getFinanceCategoryLabel(
                  t.category,
                  user.language || "zh",
                  user,
                )}
                {!t.vehicleId ? " · 未分配车辆" : ""}
                {!t.platform ? " · 共用平台" : ""}
              </span>
              <strong>
                {t.type === "expense" ? "−" : "+"}
                {usd(
                  t.originalCurrency === "USD" ? t.originalAmount! : t.amount,
                )}
              </strong>
            </button>
          ))}
        <p className="ub-note">
          上方单条成本仅含明确关联到本车辆与平台的费用。共用及未分配费用计入全部运营统计。
        </p>
      </div>
    );
  };
  if (!preferred) return <div>{workSwitcher}<p role="status">请先为这份工作选择平台。</p></div>;
  return (
    <PageAppearanceEditor user={user} page={`ub.${tab as WorkTab}`}>
    <div className={`ub ub-page ub-finance-style ${tab === 'archive' ? 'ub-archive-page' : ''}`} data-testid="ub-ledger">
      {aiPage && <PlatformContext page={aiPage} />}
      <div className="ub-page-title">
        <div className="ub-actions">
          <div className="ub-title-icon">
            <Car size={25} />
          </div>
          <div>
            <h1>工作收入</h1>
            {!workSwitcher && <small>平台接单 · 收入、工时、里程与成本</small>}
          </div>
        </div>
        {workSwitcher && <div className="ub-work-switcher">{workSwitcher}</div>}
        <WorkTools compact={isLife}>
          <Button primary onClick={() => newRecord()}>
            <Plus size={15} />
            新增记录
          </Button>
          <Button onClick={() => setImportOpen(true)}>导入备份</Button>
          <Button onClick={() => setTimeHistoryOpen(true)}>时间记录</Button>
          <Button onClick={exportCsv}>
            <Download size={14} />
            导出 CSV
          </Button>
          <Button onClick={openUBSettings}>
            <Settings size={14} />
            车辆与设置
          </Button>
        </WorkTools>
      </div>
      {timeHistoryOpen && <TimeUsageHistory userId={user.id} onClose={() => setTimeHistoryOpen(false)} />}
      <div className={`ub-work-navigation ${tab === 'archive' ? 'ua-navigation' : isLife ? 'life-nav' : ''}`}>
      <div className="ub-tabs ub-work-tabs" ref={tabList} role="tablist" aria-label="工作收入">
        {workTabs.map(([id, label], index) => (
          <button key={id} id={tabsId + id} type="button" role="tab"
            aria-selected={tab === id} aria-controls={tabsId + "-panel"}
            tabIndex={tab === id ? 0 : -1} className={tab === id ? "active" : ""}
            onClick={() => chooseTab(id)} onKeyDown={e => moveTab(e, index)}>
            {label}
          </button>
        ))}
      </div>
      {isLife && <div className="life-period">
        {finance && visit && <Button onClick={() => visit("finance", finance)}><ArrowLeft size={15} aria-hidden/>返回财务</Button>}
        <div className="life-segment" role="group" aria-label="统计期间">
          {finance && <button type="button" aria-pressed={financeRange} onClick={() => setFinanceRange(true)}>财务期间</button>}
          {([30,90] as const).map(days => (
            <button type="button" key={days} aria-pressed={!financeRange && days===lifeDays}
              onClick={() => {setFinanceRange(false);setLifeDays(days)}}>近 {days} 天</button>
          ))}
        </div>
      </div>}
      {tab === 'archive' && filters}
      </div>
      <ErrorNote message={error} />
      <div className="ub-tab-body" role="tabpanel" aria-labelledby={tabsId + tab} id={tabsId + "-panel"}>
        {/* A hidden editor keeps the unsaved draft and expense inputs without active effects. */}
        {editor && <React.Activity mode={tab === "daily" ? "visible" : "hidden"}>
          <DailyEditor
            key={editor.key}
            user={user}
            engine={engine}
            ledger={ledger}
            initial={editor.draft}
            allowedPlatforms={available}
            onDraftChange={rememberDraft}
            onRecordChange={setEditingId}
            onSaved={(id) => setSelectedId(id)}
          />
        </React.Activity>}
        {isLife ? (
          <LifeTimePanel user={user} days={lifeDays} period={financeRange ? finance : undefined}
            revision={version} today={today}/>
        ) : tab !== "daily" && (
          <>
            {tab !== 'archive' && filters}
            {tab === "history" && (
              <div className="ub-metrics ub-metrics-four">
                <Metric
                  label="记录数"
                  value={`${records.length} 条`}
                  detail="当前筛选"
                />
                <Metric
                  label="总收入"
                  value={usd(historyTotals.income)}
                  tone="green"
                />
                <Metric
                  label="明确关联成本"
                  value={usd(historyTotals.cost)}
                  tone="red"
                  detail="共用及未分配费用见运营档案"
                />
                <Metric
                  label="对应净收入"
                  value={usd(historyTotals.income - historyTotals.cost)}
                />
              </div>
            )}
            {tab === "archive" ? (
              <OperatingArchive
                user={user}
                daily={all}
                ledger={ledger}
                range={range}
                anchor={anchor}
                period={period}
                setAnchor={setAnchor}
                vehicle={vehicle}
                platform={platform}
                today={today}
                onSelectedDateChange={rememberArchiveDate}
                onEditRecord={openRecord}
                onNewRecord={newRecord}
              />
            ) : (
              <>
                <div data-layout-box="history-heading" data-layout-label="历史操作" className="ub-row">
                  <div className="ub-actions">
                    <h2>历史记录</h2>
                    <small>{records.length} 条</small>
                  </div>
                  <div className="ub-actions">
                    <Button onClick={() => newRecord(range.start)}>
                      补录历史
                    </Button>
                  </div>
                </div>
                <div data-layout-box="history-filters" data-layout-label="历史筛选" className="ub-toolbar">
                  <SettingsSelect
                    aria-label="历史状态筛选"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="all">全部状态</option>
                    <option value="work">工作日</option>
                    <option value="rest">休息日</option>
                  </SettingsSelect>
                  <Search size={16} color="#899cbb" />
                  <input
                    aria-label="搜索历史记录"
                    style={{ flex: 1, maxWidth: 420 }}
                    placeholder="搜索日期、平台、车辆、备注…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <SettingsSelect
                    aria-label="历史排序"
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                  >
                    <option value="date-desc">日期 · 新到旧</option>
                    <option value="date-asc">日期 · 旧到新</option>
                    <option value="income">收入 · 高到低</option>
                  </SettingsSelect>
                </div>
                <div className="ub-split ub-history-results" data-selected={Boolean(selected)}>
                  <section>
                    <div className="ub-table-wrap" ref={historyTable}
                      onScroll={e => { historyPosition.current = {top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft}; }}
                      role="region" aria-label="历史记录表" tabIndex={0}>
                      <table className="ub-table">
                        <thead>
                          <tr>
                            {[
                              "日期",
                              "平台",
                              "车辆",
                              "总收入",
                              "明确关联成本",
                              "对应净收入",
                              "工时",
                              "工作里程",
                              "状态",
                              "操作",
                            ].map((h) => (
                              <th key={h}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {shown.map((r) => {
                            const cost = historyCost(r);
                            return (
                              <tr
                                key={r.id}
                                className={selectedId === r.id ? "selected" : ""}
                                onClick={() => setSelectedId(r.id)}
                              >
                                <td>{r.date}</td>
                                <td>{workPlatformLabel(r.platform)}</td>
                                <td>
                                  {engine.getVehicle(r.vehicleId).model ||
                                    "未命名车辆"}
                                </td>
                                <td className="amount positive">
                                  {usd(r.totalIncome)}
                                </td>
                                <td className="amount negative">{usd(cost)}</td>
                                <td className="amount">
                                  {usd(r.totalIncome - cost)}
                                </td>
                                <td>{decimal(r.workMinutes / 60)} h</td>
                                <td>{decimal(getOperatingWorkMiles(r))} mi</td>
                                <td>
                                  <span className="ub-badge">
                                    {r.isRestDay ? "休息" : "已记录"}
                                  </span>
                                </td>
                                <td>
                                  <Button
                                    aria-label={`编辑 ${r.date}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openRecord(r);
                                    }}
                                  >
                                    <Pencil size={13} />
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {!shown.length && (
                        <div className="ub-empty">
                          当前筛选下没有记录。可新增或导入旧账本。
                        </div>
                      )}
                    </div>
                    <div className="ub-footer">
                      <small>共 {records.length} 条 · 金额 USD</small>
                      <div className="ub-actions">
                        <Button
                          aria-label="上一页记录"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => p - 1)}
                        >
                          <ChevronLeft size={14} />
                        </Button>
                        <span>
                          {page} /{" "}
                          {Math.max(1, Math.ceil(records.length / pageSize))}
                        </span>
                        <Button
                          aria-label="下一页记录"
                          disabled={page * pageSize >= records.length}
                          onClick={() => setPage((p) => p + 1)}
                        >
                          <ChevronRight size={14} />
                        </Button>
                        <SettingsSelect
                          aria-label="每页记录数"
                          style={{ width: 95 }}
                          value={pageSize}
                          onChange={(e) => setPageSize(Number(e.target.value))}
                        >
                          {[10, 15, 30, 50].map((n) => (
                            <option value={n} key={n}>
                              {n} 条/页
                            </option>
                          ))}
                        </SettingsSelect>
                      </div>
                    </div>
                  </section>
                  {selected && (
                    <aside className="ub-panel">
                      <header style={{ marginBottom: 15 }}>
                        <h3>记录详情</h3>
                        <Button onClick={() => setSelectedId(undefined)}>
                          关闭
                        </Button>
                      </header>
                      {detail(selected)}
                    </aside>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
      {tab === "archive" && <VehiclePayback user={user} engine={engine} transactions={transactions}/>}
      {tab === "archive" && <OperatingTargets userId={user.id} values={engine.getSettings().operatingTargets} today={today}/>}
      {stats && (
        <Modal title="统计说明" onClose={() => setStatisticsHelpOpen(false)}>
          <div className="ub-stack" data-testid="ub-statistics-explanation">
            <p className="ub-note">统计期间：{range.start} — {range.end}</p>
            <p className="ub-note">
              当前筛选：{vehicle === null ? "全部车辆" : engine.getVehicle(vehicle).model || "未命名车辆"}
              {" · "}{platform === "all" ? "全部平台" : workPlatformLabel(platform)}
            </p>
            <div className="ub-pair" style={{ flexWrap: "wrap", gap: 8 }}>
              <span>项目同期未分配车辆成本</span>
              <strong style={{ whiteSpace: "nowrap" }}>{summaryMoney(stats.unassignedVehicleCost)}</strong>
            </div>
            <p className="ub-note">财务中属于工作收入项目、尚未指定车辆的费用。</p>
            <div className="ub-pair" style={{ flexWrap: "wrap", gap: 8 }}>
              <span>项目同期共用平台成本</span>
              <strong style={{ whiteSpace: "nowrap" }}>{summaryMoney(stats.sharedPlatformCost)}</strong>
            </div>
            <p className="ub-note">财务中属于工作收入项目、尚未指定 Uber 或 Lyft 的费用。</p>
            <p className="ub-note">
              这两项可能包含同一笔费用，不能相加。它们显示项目在上述期间的归属情况，不随当前车辆或平台筛选缩小。
              选择全部车辆与全部平台时，相关费用计入运营总成本；指定车辆或平台时，只计入明确匹配筛选的费用，不自动分摊。
            </p>
            <div className="ub-divider" />
            <div className="ub-pair" style={{ flexWrap: "wrap", gap: 8 }}>
              <span>当前筛选下未额外计入运营的普通收入</span>
              <strong style={{ whiteSpace: "nowrap" }}>{summaryMoney(stats.unclassifiedIncome)}</strong>
            </div>
            <p className="ub-note">
              这项来自财务中的工作收入项目，包括手工记录或银行导入的普通收入；不含每日记录自动生成的收入，以及明确标记的补充运营收入、医疗补贴。
              这些记录仍保留在财务中，此处只说明它们未额外叠加到运营收入，不改变账目、银行关联或业务分类。
            </p>
            <p className="ub-note">医疗补贴单独统计，计入现金流入，不计入跑单收入或时薪。</p>
            <div className="ub-actions">
              <Button onClick={() => setStatisticsHelpOpen(false)}>知道了</Button>
            </div>
          </div>
        </Modal>
      )}
      {deletePreview && (
        <Modal title="删除运营记录" onClose={closeDelete}>
          <div className="ub-stack">
            <p>删除该日运营记录及其自动收入；其他手工交易与运营费用保留。</p>
            {deletePreview.changes.some(change => change.id !== deletePreview.id) && <>
              <p className="ub-note">后续累计读数保持不变，以下日期的收入会一起重算。删除本条后，其收入可能移入下一条累计记录，期间总收入不一定减少。</p>
              <IncomeChangePreview changes={deletePreview.changes} targetId={deletePreview.id} />
            </>}
            <ErrorNote message={deletePreview.error || deleteError} />
            <div className="ub-actions">
              <Button disabled={deleteBusy} onClick={closeDelete}>取消</Button>
              <Button danger disabled={deleteBusy || !!deletePreview.error} onClick={confirmDelete}>
                {deleteBusy ? "正在删除…" : "确认删除"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {importOpen && (
        <ImportUB userId={user.id} onClose={() => setImportOpen(false)} />
      )}
    </div>
    </PageAppearanceEditor>
  );
}

// Keep all work actions available without competing with the time comparison.
function WorkTools({compact, children}: {compact: boolean; children: React.ReactNode}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const id = React.useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!group.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown",dismiss);
    return () => document.removeEventListener("pointerdown",dismiss);
  },[open]);
  useEffect(()=>setOpen(false),[compact]);
  if (!compact) return <div className="ub-actions ub-record-tools">{children}<span className="studio-edit-slot" /></div>;
  return <div className="ub-actions life-tools" ref={group}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null)) setOpen(false)}}
    onKeyDown={e=>{if(open && e.key==="Escape"){e.preventDefault();e.stopPropagation();setOpen(false);trigger.current?.focus()}}}>
    <span className="studio-edit-slot" />
    <button type="button" ref={trigger} className="life-more" aria-label="更多工作操作" aria-expanded={open}
      aria-controls={id} onClick={()=>setOpen(v=>!v)}><Ellipsis size={19} aria-hidden/></button>
    {open && <div id={id} className="life-commands" onClick={e=>{
      if((e.target as Element).closest("button")) {setOpen(false);trigger.current?.focus()}
    }}>{children}</div>}
  </div>;
}
