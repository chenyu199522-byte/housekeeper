import { workPlatformLabel } from "../../services/ub-ledger/types";
import { weekLabels } from "../../services/langlib/navigation";
import SettingsSelect from "../SettingsSelect";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, Pencil, Crown, Layers } from "lucide-react";
import type { User } from "../../types";
import type { DailyRecord, PlatformFilter } from "../../services/ub-ledger/types";
import type { OperatingLedger } from "../../services/ub-ledger/operations";
import { monthCells, periodWorkTimes, formatWorkDuration } from "../../services/ub-ledger/overview";
import { archiveRates } from "../../services/ub-ledger/archiveDashboard";
import { decimal, archiveUsd as usd, shiftMonth } from "../../services/ub-ledger/view";
import { initialArchiveDate, reconcileArchiveDate } from "../../services/ub-ledger/archiveSelection";
import { usdTransactionAmount } from "../../services/ub-ledger/financeSync";
import { getUSHolidays } from "../../services/usHolidays";
import { formatCalendarIncome, getCalendarDayTone, getCalendarIncomeBand, isHighYieldDay } from "../../services/ub-ledger/calendarDisplay";
import { Button } from "./UI";
import "./operating-archive.css";
import "./driving-report.css";

export default function OperatingArchive({
  user,
  daily,
  ledger,
  range,
  anchor,
  period,
  setAnchor,
  vehicle,
  platform,
  today,
  onSelectedDateChange,
  onEditRecord,
  onNewRecord,
}: {
  user: User;
  daily?: readonly DailyRecord[];
  ledger: OperatingLedger;
  range: { start: string; end: string };
  anchor: string;
  period: string;
  setAnchor: (date: string) => void;
  vehicle: number | null;
  platform: PlatformFilter;
  today: string;
  onSelectedDateChange: (date: string | null) => void;
  onEditRecord: (record: DailyRecord) => void;
  onNewRecord: (date: string) => void;
}) {
  const calendarScope = {anchor, period, start: range.start, end: range.end, today};
  const previousScope = useRef(calendarScope);
  const requestedDate = useRef<string | null>(null);
  const [selectedDate, selectDate] = useState<string | null>(() => initialArchiveDate(calendarScope));
  const [editId, setEditId] = useState<number>();
  useEffect(() => {
    const previous = previousScope.current;
    previousScope.current = calendarScope;
    const requested = requestedDate.current;
    requestedDate.current = null;
    selectDate(value => requested || reconcileArchiveDate(value, previous, calendarScope));
    setEditId(undefined);
  }, [anchor, period, range.start, range.end, today]);
  useEffect(() => onSelectedDateChange(selectedDate), [selectedDate, onSelectedDateChange]);
  const engine = ledger.engine;
  const all = useMemo(
    () =>
      (daily ?? engine.listDaily())
        .filter(
          (r) =>
            (vehicle === null || r.vehicleId === vehicle) &&
            (platform === "all" || r.platform === platform),
        ),
    [engine, daily, vehicle, platform],
  );
  const stats = useMemo(
    () => ledger.stats(range.start, range.end, vehicle, platform),
    [ledger, range.start, range.end, vehicle, platform],
  );
  const calendar = useMemo(() => {
    const cells = monthCells(anchor, engine.getSettings().weekStartsOn);
    const byDay = ledger.statsByDay(cells.filter((date): date is string => date !== null), vehicle, platform);
    const restByDay = new Map<string, boolean>();
    for (const r of all) restByDay.set(r.date, r.isRestDay && (restByDay.get(r.date) ?? true));
    const rows = cells.map(
      (date) => {
        if (!date) return null;
        const s = byDay.get(date)!;
        const has =
          restByDay.has(date) || s.operatingCost !== 0 || s.workIncome !== 0;
        return {
          date,
          stats: s,
          has,
          rest: restByDay.get(date) ?? false,
        };
      },
    );
    return {
      rows,
      work: rows.filter((r) => r && r.stats.workDays > 0).length,
      rest: rows.filter((r) => r?.rest).length,
      empty: rows.filter((r) => r && !r.has).length,
    };
  }, [ledger, anchor, all, vehicle, platform]);
  const detailRange = selectedDate
    ? { start: selectedDate, end: selectedDate }
    : range;
  const details = selectedDate
    ? calendar.rows.find(day => day?.date === selectedDate)?.stats || ledger.stats(selectedDate, selectedDate, vehicle, platform)
    : stats;
  const records = all.filter(
    (r) => r.date >= detailRange.start && r.date <= detailRange.end,
  );
  const record = records.find((r) => r.id === editId) || records[0];
  const detailRates = archiveRates(details);
  const detailMinutes = Math.max(0, Math.round(details.workMinutes));
  const categoryCost = (category: string) =>
    details.transactions
      .filter((t) => t.type === "expense" && t.category === category)
      .reduce(
        (cents, t) => cents + Math.round(usdTransactionAmount(t, user) * 100),
        0,
      ) / 100;
  const electric = categoryCost("energy-electric"),
    gas = categoryCost("energy-gas");
  const otherCost =
    Math.round(
      (details.operatingCost -
        electric -
        gas -
        details.tollCost -
        details.washCost) *
        100,
    ) / 100;
  const rates = archiveRates(stats);
  const times = periodWorkTimes(records);
  const clock = (field: "departure" | "arrival") => times.length ? times.map(entry => (
    <span className="ua-reading" key={entry.vehicleId} title={entry[field] ? entry[field]!.date + " " + entry[field]!.time : undefined}>
      {entry[field]?.time || "—"}{times.length > 1 && <small>{engine.getVehicle(entry.vehicleId).model}</small>}
    </span>
  )) : "—";
  const rate = (n: number | null) => n === null ? "—" : usd(n);
  const percent = (n: number | null) => n === null ? "—" : decimal(n) + "%";
  const sumLabel = selectedDate ? "当日总计" : "期间总计";
  const netIncomeLabel = selectedDate === today ? "今日净收入" : selectedDate ? "当日净收入" : "期间净收入";
  const duration = (minutes: number) => formatWorkDuration(minutes).split(/([天时分])/).map((part, index) =>
    /[天时分]/.test(part) ? <small className="ua-value-unit" key={index}>{part}</small> : part,
  );
  const groups: {id:string; name:string; tone:string; cells:{label:string; value:React.ReactNode; secondary?:React.ReactNode; span?:number; hint?:string}[]; total:React.ReactNode}[] = [
    {id:"income",name:"收入",tone:"green",cells:[
      {label:"车费",value:usd(details.baseIncome + details.supplementalIncome)},
      {label:"小费",value:usd(details.tipIncome),secondary:<>占比 {percent(detailRates.tipPercent)}</>},
      {label:"奖励",value:usd(details.bonusIncome)},
      {label:"时薪 · 毛 / 净",value:rate(detailRates.grossHourly),secondary:<><small className="ua-secondary-label">净</small> {rate(detailRates.netHourly)}</>},
      {label:sumLabel,value:usd(details.workIncome)},
    ],total:<><span className="ua-total-label">{netIncomeLabel}</span><strong className={details.netIncome < 0 ? "ua-net-negative" : undefined} data-testid="report-net-income">{usd(details.netIncome)}</strong></>},
    {id:"cost",name:"成本",tone:"red",cells:[
      {label:gas ? "电费 / 油费" : "电费",value:usd(electric+gas),hint:gas ? "电费 "+usd(electric)+" · 油费 "+usd(gas):undefined},
      {label:"洗车",value:usd(details.washCost)},
      {label:"路桥",value:usd(details.tollCost)},
      {label:"成本率",value:percent(detailRates.costPercent)},
      {label:sumLabel,value:usd(details.operatingCost)},
    ],total:<><span className="ua-total-label">总成本</span><div className="ua-total-line ua-cost-total"><strong>{usd(stats.operatingCost)}</strong><small>占收入 {percent(rates.costPercent)}</small></div></>},
    {id:"hours",name:"工时",tone:"purple",cells:[
      {label:"出发",value:clock("departure")},
      {label:"结束",value:clock("arrival")},
      {label:selectedDate ? "当日工时" : "期间工时",value:<>{Math.floor(detailMinutes/60)}<small className="ua-value-unit">小时</small>{detailMinutes%60}<small className="ua-value-unit">分</small></>,span:2},
      {label:"",value:null},
      {label:"已工作",value:<>{stats.workDays}<small className="ua-value-unit"> 天</small></>,hint:"所选期间的工作天数"},
    ],total:<><span className="ua-total-label">总工时</span><strong>{duration(stats.workMinutes)}</strong></>},
    {id:"miles",name:"工作",tone:"blue",cells:[
      {label:"载客",value:decimal(details.activeMiles,2),secondary:"mi"},
      {label:"空跑",value:decimal(details.deadheadMiles,2),secondary:"mi"},
      {label:"私人",value:decimal(details.personalMiles,2),secondary:"mi"},
      {label:"每英里 · 毛 / 净",value:rate(details.workMiles>0 ? details.workIncome/details.workMiles : null),secondary:<><small className="ua-secondary-label">净</small> {rate(detailRates.netPerMile)}</>,hint:"收入 / 工作里程（载客 + 空跑），不含私人里程"},
      {label:sumLabel,value:decimal(details.vehicleMiles,2),secondary:"mi",hint:"车辆行驶总里程，含私人里程"},
    ],total:<><span className="ua-total-label">总里程</span><strong title="工作里程（载客 + 空跑）">{decimal(stats.workMiles,2)}</strong><small>mi</small></>},
  ];
  const weekdays = weekLabels(user.language, engine.getSettings().weekStartsOn === 1);
  const changeDate = (date: string) => {
    selectDate(date);
    setEditId(undefined);
  };
  return (
    <div className="ua-dashboard ua-driving-dashboard">
        <section
          className="ua-card ub-month-panel ua-month"
          data-layout-box="calendar-0"
          data-layout-label="运营日历"
        >
          <header>
            <h2>
              <CalendarDays size={18} /> {anchor.slice(0, 4)}年
              {Number(anchor.slice(5, 7))}月
            </h2>
            <div className="ub-actions">
              <Button
                aria-label="上个月"
                disabled={anchor.slice(0, 7) <= '0001-01'}
                onClick={() => setAnchor(shiftMonth(anchor, -1))}
              >
                <ChevronLeft size={15} />
              </Button>
              <Button
                aria-label="下个月"
                disabled={anchor.slice(0, 7) >= '9999-12'}
                onClick={() => setAnchor(shiftMonth(anchor, 1))}
              >
                <ChevronRight size={15} />
              </Button>
              <Button
                onClick={() => {
                  // Explicit Today also works when a custom period does not contain today.
                  requestedDate.current = anchor !== today ? today : null;
                  setAnchor(today);
                  changeDate(today);
                }}
              >
                今天
              </Button>
            </div>
          </header>
          <section className="ua-calendar-income" aria-label="期间收入汇总">
            <div className="ua-calendar-income-heading">
              <span>期间收入汇总</span>
              <small>{range.start} — {range.end}</small>
            </div>
            <dl className="ua-calendar-income-values">
              <div><dt>总收入</dt><dd data-testid="calendar-gross-income">{usd(stats.workIncome)}</dd></div>
              <div><dt>小费 <small>占比 {percent(rates.tipPercent)}</small></dt><dd data-testid="calendar-tip-income">{usd(stats.tipIncome)}</dd></div>
              <div><dt>运营成本</dt><dd className="ua-cost" data-testid="calendar-operating-cost">{usd(stats.operatingCost)}</dd></div>
              <div><dt>净收入</dt><dd className={stats.netIncome < 0 ? "ua-net-negative" : undefined} data-testid="calendar-net-income">{usd(stats.netIncome)}</dd></div>
              <div><dt>工作时长</dt><dd className="ua-hours" data-testid="calendar-work-duration">{duration(stats.workMinutes)}</dd></div>
            </dl>
          </section>
          <div className="ua-calendar-scroll" role="region" aria-label="收入月历" tabIndex={0}>
          <div className="ub-calendar ua-calendar" style={{'--calendar-ch':Math.max(4,...calendar.rows.map(cell=>cell ? formatCalendarIncome(cell.stats.workIncome).length : 0))} as React.CSSProperties}>
            {weekdays.map((d) => (
              <div className="weekday" key={d}>
                {d}
              </div>
            ))}
            {calendar.rows.map((cell, index) => {
              if (!cell)
                return (
                  <div
                    className="ub-calendar-space"
                    key={`space-${index}`}
                    aria-hidden="true"
                  />
                );
              const { date, has, rest, stats: dayStats } = cell;
              const holidays = getUSHolidays(date);
              const holidayDescription = holidays.map(holiday => `${holiday.name} · ${holiday.kind === 'federal' ? '美国联邦假日' : '美国常见节日'}`).join('；');
              const incomeBand = getCalendarIncomeBand(has ? dayStats.workIncome : undefined);
              const highYield =
                !rest &&
                isHighYieldDay(
                  dayStats.netIncome,
                  archiveRates(dayStats).netHourly ?? undefined,
                );
              const tone =
                dayStats.netIncome < 0
                  ? "loss"
                  : rest
                    ? "rest"
                    : has
                      ? getCalendarDayTone(dayStats.netIncome)
                      : "";
              return (
                <button
                  type="button"
                  key={date}
                  data-date={date}
                  data-income-band={incomeBand}
                  // Rotate within cyan/blue/violet/rose/amber, away from profit green.
                  style={incomeBand === undefined ? undefined : { "--day-hue": 190 + (incomeBand * 53) % 230 } as React.CSSProperties}
                  data-net-tone={dayStats.netIncome < 0 ? "loss" : dayStats.netIncome > 0 ? "profit" : "neutral"}
                  aria-label={`${date} ${rest ? "休息 " : ""}${has ? `总收入 ${usd(dayStats.workIncome)}` : "未记录"}${holidayDescription ? ` · ${holidayDescription}` : ''}`}
                  aria-pressed={selectedDate === date}
                  className={`ub-day ${tone} ${highYield ? "high-yield" : ""} ${selectedDate === date ? "selected" : ""} ${date === today ? "today" : ""}`}
                  onClick={() => changeDate(date)}
                  title={`${date} · 总收入 ${usd(dayStats.workIncome)} · 净收入 ${usd(dayStats.netIncome)}${highYield ? " · 高收益日" : ""}${holidayDescription ? ` · ${holidayDescription}` : ''}`}
                >
                  <span className="ub-calendar-date">
                    <span className="ua-date-badge">{Number(date.slice(8))}</span>
                    {highYield ? (
                      <Crown
                        size={13}
                        className="ua-crown"
                        aria-label="高收益日"
                      />
                    ) : (
                      date === today && <small>今</small>
                    )}
                  </span>
                  <span className="ua-day-holiday" aria-hidden="true" title={holidayDescription || undefined}>{holidays.map(holiday => holiday.shortName).join(' · ')}</span>
                  {rest && !dayStats.workIncome ? (
                    <strong>休息</strong>
                  ) : has ? (
                    <strong>
                      {formatCalendarIncome(dayStats.workIncome)}
                    </strong>
                  ) : (
                    <strong className="ua-unrecorded">—</strong>
                  )}
                </button>
              );
            })}
          </div>
          </div>
          <div
            className="ua-calendar-legend"
            title="字色按每日净收益：盈利绿色，亏损红色；净收入≥$300 且净时薪≥$30 为高收益日。"
          >
            <span>
              <i className="gain" />
              盈利
            </span>
            <span>
              <i className="loss" />
              亏损
            </span>
            <span>
              <Crown size={13} className="ua-crown" />
              高收益
            </span>
          </div>
          <p className="ua-calendar-count">
            工作 {calendar.work} 天 · 休息 {calendar.rest} 天 · 未记录{" "}
            {calendar.empty} 天
          </p>
          <small className="ua-calendar-note">金额为总收入（含小费、奖励）；字色按净收益。</small>
        </section>
      <section className="ua-card ub-period-overview ua-overview" data-layout-box="summary-0" data-layout-label="运营概览">
        <header>
          <div className="ub-actions">
            <h2><Layers size={18} />运营概览</h2>
            <span className="ua-detail-date">
              {selectedDate || `${range.start} — ${range.end}`}
            </span>
          </div>
          <div className="ub-actions">
            {selectedDate && (
              <>
                {records.length > 1 && (
                  <SettingsSelect
                    aria-label="选择当天记录"
                    value={record.id}
                    onChange={(e) => setEditId(Number(e.target.value))}
                  >
                    {records.map((r) => (
                      <option value={r.id} key={r.id}>
                        {engine.getVehicle(r.vehicleId).model ||
                          `车辆 ${r.vehicleId}`}{" "}
                        · {workPlatformLabel(r.platform)}
                      </option>
                    ))}
                  </SettingsSelect>
                )}
                <Button onClick={() => selectDate(null)}>返回期间统计</Button>
                <Button
                  primary
                  onClick={() =>
                    record ? onEditRecord(record) : onNewRecord(selectedDate)
                  }
                >
                  <Pencil size={13} />
                  {record ? "编辑记录" : "补录当天"}
                </Button>
              </>
            )}
          </div>
        </header>
        <div className="ua-overview-scroll" tabIndex={0} aria-label="运营明细表">
          <div className="ua-aligned-table">
            <div className="ua-column-head"><span>{selectedDate ? "当日明细" : "期间明细"}</span><span>汇总<small>{selectedDate ? "当日净收入 · 期间累计" : "期间累计"}</small></span></div>
            <div className="ua-operation-rows">
              {groups.map(g => <article key={g.id} className={"ua-operation-row ua-row-"+g.tone} data-layout-id={g.id} aria-label={g.name}>
                <h3>{g.name}</h3>
                {g.cells.map((cell,i)=><div className={"ua-operation-cell"+(cell.span ? " ua-cell-span-two" : "")+(i===3 && (g.id === "income" || g.id === "miles") ? " ua-cell-rate" : "")} key={i} data-column={i} title={cell.hint} aria-hidden={!cell.label || undefined}>
                  <span className="ua-cell-label">{cell.label}</span><strong className="ua-cell-value" data-testid={g.id === "income" && i === 4 ? "report-income" : undefined}>{cell.value}</strong><small className="ua-cell-secondary" aria-hidden={cell.secondary == null || undefined}>{cell.secondary}</small>
                </div>)}
                <div className="ua-period-total" aria-label={g.id === "income" ? netIncomeLabel : g.name+"期间汇总"}>{g.total}</div>
              </article>)}
            </div>
          </div>
        </div>
        {otherCost !== 0 && <small className="ua-other-cost">明细总成本另含其他成本 {usd(otherCost)}</small>}
      </section>
    </div>
  );
}
