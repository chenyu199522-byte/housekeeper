import React, {useState} from 'react';
import {CalendarDays} from 'lucide-react';
import WheelDialog from './WheelDialog';
export {DateWheel, type DateWheelHandle} from './CalendarWheel';

type Props = {
  value: string; label: string; min?: string; max?: string;
  onChange: (date: string) => void;
};

export default function WheelDatePicker({value, label, onChange, min, max}: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="hk-wheel-date-trigger" aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}><span>{value || '选择日期'}</span><CalendarDays size={15} aria-hidden="true" /></button>
    {open && <WheelDialog key={value} kind="date" value={value} label={label} onChange={onChange}
      min={min} max={max} onClose={() => setOpen(false)} />}
  </>;
}
