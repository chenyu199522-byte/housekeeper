import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpRight, Bell, CalendarDays, CheckCircle2,
  ChevronRight, CircleDollarSign, CreditCard, Gift, Repeat, Timer,
} from "lucide-react";
import type { PendingItem } from "../services/financeReminders";
import { validDate } from "../services/localDate";
import { useTranslation } from "../services/useTranslation";
import { weekLabels } from "../services/langlib/navigation";
import { dateShift } from "../services/ub-ledger/view";
import { dueDistance, orderedDueItems, type DueItem } from "../services/reminderTimeline";

const kinds = {
  "日程": [CalendarDays, "blue"], "倒计时": [Timer, "violet"], "手动提醒": [Bell, "teal"],
  "信用卡还款": [CreditCard, "amber"], "长期订阅": [Repeat, "violet"],
  "银行奖励": [Gift, "rose"], "收入分类": [CircleDollarSign, "teal"],
} as const;
const iconFor = (source: string) => kinds[source as keyof typeof kinds] || kinds["手动提醒"];
function DueIcon({ source }: { source: string }) {
  const [Icon] = iconFor(source);
  return <span className="reminder-icon" aria-hidden="true"><Icon size={18}/></span>;
}

function actionLabel(row: DueItem) {
  if ("request" in row) return row.source === "日程" ? "打开日程" : "打开倒计时";
  return row.manual ? "查看手动提醒" : "处理提醒";
}

function Week({ shown, item, choose }: { shown: DueItem[]; item: DueItem; choose: (id:string) => void }) {
  const weekdays = weekLabels(useTranslation().lang);
  if (!validDate(item.date)) return null;
  const start = dateShift(item.date, -((new Date(item.date).getUTCDay() + 6) % 7));
  return <div className="due-week" aria-label="当周事项">
    {Array.from({length: 7}, (_,i) => {
      const day = dateShift(start, i);
      const records = shown.filter(row => row.date === day);
      const next = records[records.indexOf(item) + 1] ?? records[0];
      const label = day + "，" + records.length + " 项" + (next ? "，查看" + next.text : "");
      return <button type="button" key={day} disabled={!next} aria-pressed={day === item.date}
        aria-label={label} title={label} onClick={() => next && choose(next.id)}>
        <span>{weekdays[i]}</span><b>{Number(day.slice(8))}</b>
      </button>;
    })}
  </div>;
}

type Props = {
  today: string;
  rows: DueItem[];
  finance: boolean;
  calendar: boolean;
  money: (item: PendingItem) => string;
  onOpen: (item: DueItem) => void;
};
export default function ReminderTimeline({ today, rows, finance, calendar, money, onOpen }: Props) {
  const [filter, setFilter] = useState("全部");
  const [reverse, setReverse] = useState(false);
  const [picked, setPicked] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const filters=useRef<HTMLDivElement>(null);
  const [inline,setInline]=useState(false);
  useLayoutEffect(()=>{
    const host=filters.current?.parentElement;
    if(!host || typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(([box])=>setInline(box.contentRect.width<=960));
    observer.observe(host);
    return ()=>observer.disconnect();
  },[]);
  const categories = ["全部", ...(calendar ? ["日程"] : []), "倒计时", "手动提醒",
    ...(finance ? ["信用卡还款", "长期订阅", "银行奖励", "收入分类"] : [])];
  const kind = categories.includes(filter) ? filter : "全部";
  const shown = useMemo(() => orderedDueItems(
    kind === "全部" ? rows : rows.filter(row => row.source === kind), reverse,
  ), [rows, reverse, kind]);
  const current = shown.find(row => row.id === picked) || shown[0];
  const showDetails = !!current && (!inline || current.id === picked);
  const selectDay = (id: string) => {
    setPicked(id);
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-reminder-id]");
    const row = buttons ? Array.from<HTMLButtonElement>(buttons)
      .find(button => button.dataset.reminderId === id) : undefined;
    row?.scrollIntoView?.({block:"nearest"});
  };
  const description = (p: DueItem) => {
    if ("request" in p) return p.description && <small>{p.description}</small>;
    const account = p.paymentCard && !p.text.includes(p.paymentCard) && p.paymentCard;
    return (account || p.amountLabel) && <small>
      {p.amountLabel && <span className="reminder-amount">{p.amountLabel} <strong>{money(p)}</strong></span>}
      {account && <span className="reminder-card-name">{account}</span>}
    </small>;
  };
  const summary = (p: DueItem) => "request" in p ? p.source === "日程" ? "日程" : "看板 / 倒计时" :
    p.manual ? "手动提醒" : "财务 / " + p.source;
  return <>
    <div ref={filters} className="reminder-filters" role="group" aria-label="提醒类型">
      {categories.filter(type => !inline || type==="全部" || type===kind || rows.some(row=>row.source===type))
        .map(type => <button type="button" key={type} data-tone={iconFor(type)[1]}
        aria-pressed={kind === type} onClick={() => {setFilter(type);setPicked("");}}>
        {type !== "全部" && <i aria-hidden="true"/>}{type}
        <span>{type === "全部" ? rows.length : rows.filter(row => row.source === type).length}</span>
      </button>)}
    </div>
    {!current ? <div className="reminder-empty"><CheckCircle2 size={28}/><strong>暂无{kind === "全部" ? "近期事项" : kind}</strong></div> :
    <div className="due-layout">
      <div className="due-list reminder-list" ref={list}>
        <div className="due-labels reminder-column-head">
          <button type="button" onClick={() => setReverse(r => !r)} title={reverse ? "切换为最近优先" : "切换为最远优先"}>
            到期时间{reverse ? <ArrowDown size={14}/> : <ArrowUp size={14}/>}
          </button>
          <span>事项</span><span>来源</span><span>剩余时间</span>
        </div>
        {shown.map(p => <div key={p.id} className="due-line" data-active={showDetails && p === current} data-tone={iconFor(p.source)[1]}>
          <button type="button" data-reminder-id={p.id} className="due-row reminder-row"
            aria-pressed={showDetails && p === current} onClick={() => setPicked(inline && picked===p.id ? "" : p.id)}>
            <span className="due-date reminder-date"><strong>{validDate(p.date) ? p.date.slice(p.date.startsWith(today.slice(0,4)) ? 5 : 0).replaceAll("-", "/") : p.date}</strong>
              {"request" in p && <small>{p.time}</small>}</span>
            <span className="due-title reminder-title"><DueIcon source={p.source}/><span><strong>{p.text}</strong>{description(p)}</span></span>
            <span className="due-kind">{p.source}</span>
            <span className="due-relative" data-status={p.date < today ? "late" : p.date === today ? "today" : ""}>{dueDistance(p, today)}</span>
          </button>
          <button type="button" className="due-open" onClick={() => onOpen(p)}
            title={actionLabel(p)} aria-label={actionLabel(p) + " · " + p.text}>
            {"request" in p ? <ArrowUpRight size={17}/> : <ChevronRight size={17}/>}
          </button>
        </div>)}
      </div>
      {showDetails && <aside className="due-aside" aria-label="提醒详情" data-tone={iconFor(current.source)[1]}
        style={{"--selected-row":shown.indexOf(current) + 3} as React.CSSProperties}>
        <div className="due-month"><CalendarDays size={17}/>
          <b>{validDate(current.date) ? current.date.slice(0,4) + " 年 " + Number(current.date.slice(5,7)) + " 月" : current.source}</b>
          <span>{dueDistance(current, today)}</span>
        </div>
        <Week shown={shown} item={current} choose={selectDay}/>
        <div className="due-title"><DueIcon source={current.source}/><span>
          <b>{current.text}</b>{description(current)}</span>
        </div>
        <dl>
          <div><dt>时间</dt><dd>{current.date} {"request" in current && current.time}</dd></div>
          <div><dt>来源</dt><dd>{summary(current)}</dd></div>
        </dl>
        {"request" in current && <p>{current.detail}</p>}
        <button type="button" className="ub-button reminder-add" onClick={() => onOpen(current)}>
          {actionLabel(current)}{"request" in current ? <ArrowUpRight size={16}/> : <ChevronRight size={16}/>}
        </button>
      </aside>}
    </div>}
  </>;
}
