import React, {forwardRef, useImperativeHandle, useRef} from 'react';
import {centerValue, WheelColumn} from './CalendarWheel';

const pad = (n: number) => String(n).padStart(2, '0');
const period = (n: number) => n ? 'PM' : 'AM';
const clock = (hour: number, minute: number) => pad(hour) + ':' + pad(minute);

export function displayTime(value: string, use12h: boolean) {
  const [hour, minute] = value.split(':').map(Number);
  return use12h ? clock(hour % 12 || 12, minute) + ' ' + period(hour >= 12 ? 1 : 0) : value;
}

type TimeProps = {
  label: string; value: string; onChange: (value: string) => void;
  hourOnly?: boolean; use12h: boolean;
};

export const TimeWheel = forwardRef<{readValue: () => string}, TimeProps>(function TimeWheel(
  {label, value, onChange, hourOnly, use12h}, ref
) {
  const hour = useRef<HTMLDivElement>(null), minute = useRef<HTMLDivElement>(null), half = useRef<HTMLDivElement>(null);
  const [h, m] = value.split(':').map(Number);
  const first = use12h ? 1 : 0, last = use12h ? 12 : 23;
  const hr = use12h ? h % 12 || 12 : h, ampm = h >= 12 ? 1 : 0;
  const time = (raw: number, min: number, phase: number) => clock(use12h ? raw % 12 + phase * 12 : raw, hourOnly ? 0 : min);
  useImperativeHandle(ref, () => ({ readValue: () => time(
    hour.current ? centerValue(hour.current, last, first) : hr,
    minute.current ? centerValue(minute.current, 59, 0) : m,
    half.current ? centerValue(half.current, 1, 0) : ampm,
  ) }));
  return <div className="hk-date-wheel hk-time-wheel" role="group" aria-label={label}>
    <WheelColumn part="hour" unit="时" label={label} wheelRef={hour} minimum={first} maximum={last}
      value={hr} format={hourOnly ? n => pad(n) + ':00' : pad} onSelect={n => onChange(time(n, m, ampm))}/>
    {!hourOnly && <WheelColumn part="minute" unit="分" label={label} wheelRef={minute} minimum={0} maximum={59}
      value={m} format={pad} onSelect={n => onChange(time(hr, n, ampm))}/>}
    {use12h && <WheelColumn part="period" unit="时段" label={label} wheelRef={half} minimum={0} maximum={1}
      value={ampm} format={period} onSelect={n => onChange(time(hr, m, n))}/>}
  </div>;
});
