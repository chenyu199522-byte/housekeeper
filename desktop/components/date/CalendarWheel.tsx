import React, {forwardRef, useImperativeHandle, useLayoutEffect, useRef} from 'react';
import {localDateKey} from '../../services/localDate';
import './wheel-date-picker.css';

type DatePart = 'year' | 'month' | 'day';
type Parts = Record<DatePart, number>;
type Props = { value: string; label: string; onChange: (date: string) => void; monthOnly?: boolean };
export type DateWheelHandle = { readValue: () => string };
const units = { year: '年', month: '月', day: '日' };
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function lastDay(year: number, month: number) {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function dateParts(value: string): Parts {
  const [year, month, day] = value.split('-').map(Number);
  if (/^\d{4}-\d\d-\d\d$/.test(value) && year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= lastDay(year, month))
    return { year, month, day };
  const today = localDateKey().split('-').map(Number);
  return { year: today[0], month: today[1], day: today[2] };
}

export function formatDate({ year, month, day }: Parts) {
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(clamp(day, 1, lastDay(year, month))).padStart(2, '0')].join('-');
}

// Five rows are visible. Two rows of space at each end put even the first/last value in the center.
function rowHeight(el: HTMLDivElement) {
  // clientHeight rounds fractional CSS pixels. That error compounds across thousands of years.
  return parseFloat(window.getComputedStyle(el).height) / 5 || el.clientHeight / 5 || 40;
}
export function centerValue(el: HTMLDivElement, maximum: number, minimum = 1) {
  return clamp(minimum + Math.round(el.scrollTop / rowHeight(el)), minimum, maximum);
}

export function WheelColumn({ part, unit, label, value, maximum, minimum = 1, format = String, onSelect, wheelRef }: {
  key?: string;
  part: string; unit: string; label: string; value: number; maximum: number; minimum?: number;
  format?: (value: number) => string; onSelect: (value: number) => void;
  wheelRef: React.RefObject<HTMLDivElement>;
}) {
  const nativeSelection = useRef<number | null>(null);
  const currentValue = useRef(value);
  currentValue.current = value;
  useLayoutEffect(() => {
    const el = wheelRef.current;
    if (el) {
      // A finger or a mouse wheel is already moving the list. Let native momentum and snap finish.
      if (nativeSelection.current !== value || centerValue(el, maximum, minimum) !== value)
        el.scrollTop = (value - minimum) * rowHeight(el);
      nativeSelection.current = null;
    }
  }, [value, maximum, minimum, wheelRef]);
  useLayoutEffect(() => {
    const el = wheelRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => { el.scrollTop = (currentValue.current - minimum) * rowHeight(el); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [minimum, wheelRef]);

  useLayoutEffect(() => {
    const el = wheelRef.current;
    if (!el) return;
    let movement: Animation | undefined;
    const turn = (event: WheelEvent) => {
      // Chromium reports a mouse detent as roughly 100–120 CSS pixels. Native snap
      // skips several rows at once. Keep high-resolution trackpad momentum native.
      if (event.ctrlKey || !event.deltaY || (event.deltaMode === 0 && Math.abs(event.deltaY) < 80)) return;
      event.preventDefault();
      const steps = event.deltaMode === 0 ? Math.max(1, Math.round(Math.abs(event.deltaY) / 120)) : 1;
      const from = centerValue(el, maximum, minimum);
      const to = clamp(from + Math.sign(event.deltaY) * steps, minimum, maximum);
      if (from === to) return;
      const height = rowHeight(el);
      // Commit the center first so clicking Confirm during the animation reads the chosen row.
      el.scrollTop = (to - minimum) * height;
      movement?.cancel();
      if (el.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        movement = el.animate([{translate: '0 ' + Math.sign(event.deltaY) * height * .6 + 'px'}, {translate: '0 0'}],
          {duration: 135, easing: 'cubic-bezier(.2,.7,.3,1)'});
      }
    };
    el.addEventListener('wheel', turn, {passive:false});
    return () => { el.removeEventListener('wheel', turn); movement?.cancel(); };
  }, [minimum, maximum, wheelRef]);

  // Keep a small set of year nodes in the DOM while retaining the whole 0001–9999 scroll range.
  const first = part === 'year' ? Math.max(1, value - 14) : minimum;
  const last = part === 'year' ? Math.min(maximum, value + 14) : maximum;
  const jump = (candidate: number) => {
    nativeSelection.current = null;
    const next = clamp(candidate, minimum, maximum);
    if (next === value && wheelRef.current) wheelRef.current.scrollTop = (next - minimum) * rowHeight(wheelRef.current);
    onSelect(next);
  };
  return <div className="hk-date-wheel-field">
    <span aria-hidden="true" className="hk-date-wheel-unit">{unit}</span>
    <div className="hk-date-wheel-column" data-unit={part} ref={wheelRef} role="spinbutton" tabIndex={0}
      aria-label={`${label}·${unit}`} aria-valuemin={minimum} aria-valuemax={maximum}
      aria-valuenow={value} aria-valuetext={`${format(value)}${unit}`} aria-orientation="vertical"
      onScroll={event => {
        const next = centerValue(event.currentTarget, maximum, minimum);
        if (next !== value) { nativeSelection.current = next; onSelect(next); }
      }}
      onKeyDown={event => {
        const steps: Record<string, number> = { ArrowUp: value - 1, ArrowDown: value + 1, PageUp: value - 5, PageDown: value + 5, Home: minimum, End: maximum };
        if (!Object.hasOwn(steps, event.key)) return;
        event.preventDefault(); event.stopPropagation(); jump(steps[event.key]);
      }}>
      <div aria-hidden="true" style={{ height: `calc(${first - minimum + 2} * var(--hk-wheel-row))` }} />
      {Array.from({ length: last - first + 1 }, (_, n) => n + first).map(option => (
        <div key={option} data-wheel-option={option} aria-hidden="true" data-selected={option === value}
          className="hk-date-wheel-option" onClick={() => jump(option)}>{format(option)}</div>
      ))}
      <div aria-hidden="true" style={{ height: `calc(${maximum - last + 2} * var(--hk-wheel-row))` }} />
    </div>
  </div>;
}

export const DateWheel = forwardRef<DateWheelHandle, Props>(function DateWheel({ value, label, onChange, monthOnly }, ref) {
  const parts = dateParts(value);
  const year = useRef<HTMLDivElement>(null), month = useRef<HTMLDivElement>(null), day = useRef<HTMLDivElement>(null);
  const columns = { year, month, day };
  const maximum = { year: 9999, month: 12, day: lastDay(parts.year, parts.month) };
  useImperativeHandle(ref, () => ({ readValue() {
    const selectedYear = year.current ? centerValue(year.current, 9999) : parts.year;
    const selectedMonth = month.current ? centerValue(month.current, 12) : parts.month;
    const dayMax = lastDay(selectedYear, selectedMonth);
    return formatDate({ year: selectedYear, month: selectedMonth, day: day.current ? centerValue(day.current, dayMax) : parts.day });
  }}));
  return <div className="hk-date-wheel" data-month-only={monthOnly || undefined} role="group" aria-label={label}>
    {(['year', 'month', 'day'] as const).filter(part => part !== 'day' || !monthOnly).map(part => <WheelColumn key={part} unit={units[part]} part={part} label={label}
      value={parts[part]} maximum={maximum[part]} wheelRef={columns[part]}
      onSelect={selected => {
        const next = formatDate({ ...parts, [part]: selected });
        if (next !== value) onChange(next);
      }} />)}
  </div>;
});

