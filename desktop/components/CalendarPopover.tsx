import React, {useContext, useState} from 'react';
import {Calendar, CalendarClock, Clock3} from 'lucide-react';
import {useTranslation} from '../services/useTranslation';
import {ClockFormat} from './date/ClockFormat';
import {displayTime} from './date/TimeWheel';
import WheelDialog from './date/WheelDialog';

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  disabled?: boolean;
  allowClear?: boolean;
  popoverZIndex?: number;
}

export default function CalendarPopover({
  value, onChange, kind = 'date', lang, placeholder, className, inputClassName, disabled, allowClear = true,
}: DatePickerProps & {kind?: 'date' | 'datetime-local' | 'hour'}) {
  const {t, lang:language} = useTranslation(lang);
  const [open, setOpen] = useState(false);
  const use12h = useContext(ClockFormat);
  const Icon = kind === 'date' ? Calendar : kind === 'hour' ? Clock3 : CalendarClock;
  const label = kind === 'hour' ? placeholder : t(kind === 'date' ? 'pickerOpenDate' : 'pickerOpenDateTime', language);
  const [date, time] = kind === 'hour' ? ['', value] : value.split(/[T ]/);
  const display = [date, time && displayTime(time, use12h)].filter(Boolean).join(' ');
  const title = placeholder || (language === 'zh' ? kind === 'date' ? '选择日期' : '选择日期和时间' : label);
  return (
    <div className={`relative ${className || ''}`}>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)}
        aria-haspopup="dialog" aria-expanded={open} aria-label={label}
        className={`w-full flex items-center justify-between gap-2 ${inputClassName || ''} ${disabled ? 'opacity-60 cursor-not-allowed' : 'hover:border-white/20'}`}>
        <span className={display ? 'text-white' : 'text-slate-400'}>{display || placeholder || ''}</span>
        <Icon size={16} className="text-slate-300 shrink-0" aria-hidden="true"/>
      </button>
      {open && !disabled && <WheelDialog kind={kind} label={title} lang={language} value={value} allowClear={allowClear}
        onChange={onChange} onClose={() => setOpen(false)}/>}
    </div>
  );
}
