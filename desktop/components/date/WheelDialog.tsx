import React, {useContext, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {usePageOverlays} from '../layout/pageOverlays';
import {CalendarDays, Clock3, X} from 'lucide-react';
import {localDateTime} from '../../services/localDate';
import {DateWheel, type DateWheelHandle, dateParts, formatDate} from './CalendarWheel';
import {TimeWheel, displayTime} from './TimeWheel';
import {ClockFormat} from './ClockFormat';
import './wheel-dialog.css';

export type WheelKind = 'date' | 'month' | 'datetime-local' | 'time' | 'hour';
type Props = {
  key?: string;
  label: string; kind: WheelKind; value: string;
  min?: string; max?: string; allowClear?: boolean; lang?: string;
  onChange: (value: string) => void; onClose: () => void;
};

function parts(value: string, kind: WheelKind) {
  const [date, time] = kind === 'time' || kind === 'hour' ? ['', value] : value.split(/[T ]/);
  return {
    date: formatDate(dateParts(kind === 'month' ? date + '-01' : date)),
    time: /^(?:[01]\d|2[0-3]):[0-5]\d/.test(time) ? time.slice(0, 5) : '00:00',
  };
}

const serialize = (kind: WheelKind, date: string, time: string) =>
  kind === 'date' ? date : kind === 'month' ? date.slice(0, 7) :
    kind === 'datetime-local' ? date + 'T' + time : kind === 'hour' ? time.slice(0, 2) + ':00' : time;

const words: Record<string, [string, string, string, string, string]> = {
  zh: ['取消', '确定', '清除', '今天', '现在'],
  en: ['Cancel', 'OK', 'Clear', 'Today', 'Now'],
  de: ['Abbrechen', 'OK', 'Löschen', 'Heute', 'Jetzt'],
  fr: ['Annuler', 'OK', 'Effacer', 'Aujourd’hui', 'Maintenant'],
  es: ['Cancelar', 'Aceptar', 'Borrar', 'Hoy', 'Ahora'],
  it: ['Annulla', 'OK', 'Cancella', 'Oggi', 'Adesso'],
};

// A top-layer dialog also works inside a native countdown dialog and above scrolling panels.
// The wheel mounts after showModal so scrollTop can be positioned while the list is visible.
export default function WheelDialog({label, kind, value, min, max, allowClear, lang = 'zh', onChange, onClose}: Props) {
  const pageTarget = usePageOverlays();
  const modal = useRef<HTMLDialogElement>(null);
  const calendar = useRef<DateWheelHandle>(null), clock = useRef<DateWheelHandle>(null);
  const use12h = useContext(ClockFormat);
  const hasTime = kind === 'time' || kind === 'hour' || kind === 'datetime-local';
  const hasDate = kind === 'date' || kind === 'month' || kind === 'datetime-local';
  const [cancel, done, clear, today, now] = words[lang] || words.en;
  const [ready, setReady] = useState(false);
  const current = () => {
    const [date, time] = localDateTime().split('T');
    return serialize(kind, date, time);
  };
  const [draft, setDraft] = useState(() => {
    const initial = current();
    return parts(value || (min && initial < min ? min : max && initial > max ? max : initial), kind);
  });
  const rangeError = (v: string) => min && v < min ? '不能早于 ' + min : max && v > max ? '不能晚于 ' + max : '';
  const selection = serialize(kind, draft.date, draft.time);
  const error = rangeError(selection);
  const Icon = hasDate ? CalendarDays : Clock3;
  useLayoutEffect(() => {
    const el = modal.current!;
    el.showModal();
    setReady(true);
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (ready) modal.current?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus({preventScroll:true});
  }, [ready]);

  const confirm = () => {
    // Read the centered values even if the last scroll event has not been painted.
    const date = calendar.current?.readValue() ?? draft.date;
    const time = clock.current?.readValue() ?? draft.time;
    const next = serialize(kind, date, time);
    if (rangeError(next)) { setDraft({date, time}); return; }
    onChange(next);
    onClose();
  };
  return createPortal(<dialog ref={modal} className="hk-wheel-dialog" data-kind={kind} aria-label={label}
    onCancel={e => {e.preventDefault(); e.stopPropagation(); onClose();}}
    onClick={e => e.stopPropagation()}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === 'Enter' && (e.target as Element).matches('[role="spinbutton"]')) { e.preventDefault(); confirm(); }
    }}>
    <header>
      <Icon size={18} aria-hidden="true"/><strong>{label}</strong>
      <button type="button" onClick={onClose} aria-label={lang === 'zh' ? '关闭' : 'Close'}><X size={17} aria-hidden="true"/></button>
    </header>
    <div className="hk-wheel-body">
      <div className="hk-wheel-summary">
        {hasDate && <span>{kind === 'month' ? selection : draft.date}</span>}
        {hasTime && <span>{displayTime(draft.time, use12h)}</span>}
      </div>
      {ready && <div className="hk-wheel-columns">
        {hasDate && <DateWheel ref={calendar} value={draft.date} label={label} monthOnly={kind === 'month'}
          onChange={date => setDraft(old => ({...old, date}))}/>}
        {hasTime && <TimeWheel ref={clock} label={label} value={draft.time} hourOnly={kind === 'hour'} use12h={use12h}
          onChange={time => setDraft(old => ({...old, time}))}/>}
      </div>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer>
      <button type="button" className="hk-wheel-quick" disabled={!!rangeError(current())}
        onClick={() => setDraft(parts(current(), kind))}>{hasTime ? now : today}</button>
      {allowClear && <button type="button" className="hk-wheel-quick" onClick={() => {onChange(''); onClose();}}>{clear}</button>}
      <button type="button" className="hk-wheel-cancel" onClick={onClose}>{cancel}</button>
      <button type="button" className="hk-wheel-commit" disabled={!!error} onClick={confirm}>{done}</button>
    </footer>
  </dialog>, pageTarget);
}
