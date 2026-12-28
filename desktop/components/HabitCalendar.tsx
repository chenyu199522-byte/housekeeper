import React, { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Trash2, X } from "lucide-react";
import type { Habit } from "../types";
import { useTranslation } from "../services/useTranslation";
import { weekLabels } from "../services/langlib/navigation";
import { automaticHabit, automaticHabitDate } from "../services/habits";
import { calendarDate, localDateKey } from "../services/localDate";
import "./habit-calendar.css";

interface Props {
  habit: Habit; today: string; streak: number; consistency: number; busy: boolean;
  onToggle: (date: string) => void; onAutomatic: () => void; onDelete: () => void;
}
// Keep the chosen completion color; only the tiny date ink adapts to its lightness.
function dateInk(color: string) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!match) return "#ffffff";
  const hex = match[1].length === 3 ? [...match[1]].map(c => c + c).join("") : match[1];
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const luminance = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  if (1.05 / (luminance + .05) >= 4.5) return "#ffffff";
  // #0b1220 fits the dark surface. Near the contrast boundary use black ink.
  return (luminance + .05) / (.0060804 + .05) >= 4.5 ? "#0b1220" : "#000000";
}
const HabitCalendar: React.FC<Props> = ({ habit, today, streak, consistency, busy, onToggle, onAutomatic, onDelete }) => {
  const { lang } = useTranslation();
  const ink = useMemo(() => dateInk(habit.color), [habit.color]);
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [lastCurrent, setLastCurrent] = useState(currentMonth);
  useEffect(() => {
    if (month === lastCurrent) setMonth(currentMonth);
    setLastCurrent(currentMonth);
  }, [currentMonth]);
  const first = calendarDate(month + "-01"), offset = first.getDay();
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const created = localDateKey(new Date(habit.createdAt));
  const completed = habit.logs.includes(today);
  const autoDay = automaticHabitDate(habit, today);
  const move = (delta: number) => setMonth(localDateKey(new Date(first.getFullYear(), first.getMonth() + delta, 1)).slice(0, 7));
  return (
    <article className="habit-calendar" data-habit-id={habit.id} style={{ "--habit-color": habit.color, "--habit-date-ink": ink } as React.CSSProperties}>
      <header>
        <h3 translate="no" title={habit.title}>{habit.title}</h3>
        <button className="habit-delete" aria-label={`删除习惯：${habit.title}`} disabled={busy} onClick={onDelete}><Trash2 size={14} /></button>
      </header>
      <div className="habit-calendar-meta"><span>连续 {streak} 天 · 完成率 {consistency}%</span>
        <button role="switch" aria-label={habit.title + "自动记录"} aria-checked={automaticHabit(habit)} disabled={busy} onClick={onAutomatic}
          title="从开启当天起每天默认完成，点击日期可改为未完成；关闭保留历史。">
          自动记录<i><b /></i>
        </button>
      </div>
      <nav aria-label={habit.title + "月份"}>
        <button aria-label={habit.title + "上个月"} disabled={month <= created.slice(0, 7)} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
        <button title="回到本月" onClick={() => setMonth(currentMonth)}>{lang === "zh"
          ? `${first.getFullYear()}年 ${first.getMonth() + 1}月`
          : first.toLocaleDateString(lang === "it" ? "it-IT" : "en-US", { month: "short", year: "numeric" })}</button>
        <button aria-label={habit.title + "下个月"} disabled={month >= currentMonth} onClick={() => move(1)}><ChevronRight size={16} /></button>
      </nav>
      <div className="habit-month-grid">
        {weekLabels(lang, false).map(d => <span className="habit-weekday" key={d}>{d}</span>)}
        {Array.from({ length: 42 }, (_, index) => {
          const day = index - offset + 1;
          if (day < 1 || day > count) return <span key={index} />;
          const date = `${month}-${String(day).padStart(2, "0")}`;
          const done = habit.logs.includes(date), missed = habit.misses?.includes(date), skipped = habit.skips?.includes(date);
          const unavailable = date > today || date < created;
          const status = done ? "已完成" : missed ? "未完成" : skipped ? "已跳过" : "未记录";
          return <button key={index} disabled={busy || unavailable} aria-label={`${habit.title} ${date} ${status}`}
            aria-current={date === today ? "date" : undefined} title={`${date} ${status}`}
            data-status={done ? "done" : missed ? "missed" : skipped ? "skipped" : "empty"}
            onClick={() => onToggle(date)}><span>{day}</span>{missed && <X size={10} />}{skipped && <small>−</small>}</button>;
        })}
      </div>
      <button className="habit-today" disabled={busy || today < created} onClick={() => onToggle(today)}>
        {autoDay ? completed ? "今日已完成 · 点击改为未完成" : "今日未完成 · 点击恢复完成"
          : completed ? "今日已完成 · 点击跳过" : habit.skips?.includes(today) ? "今日已跳过 · 点击取消" : "记录今天已完成"}
      </button>
    </article>
  );
}

export default HabitCalendar;
