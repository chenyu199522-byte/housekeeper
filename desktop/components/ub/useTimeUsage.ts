import {useCallback, useEffect, useState} from 'react';
import {ubRepository} from '../../services/ub-ledger/repository';
import {UB_EVENT, UB_KEY, type UBState} from '../../services/ub-ledger/state';
import {localDateKey} from '../../services/localDate';
import type {TimeUsageState} from '../../services/ub-ledger/timeUsage';

export function useTimeUsage(userId: string) {
  const read = useCallback((): {state: UBState | null; error: string} => {
    try {return {state: ubRepository.read(userId).state, error: ''};}
    catch (error) {return {state: null, error: error instanceof Error ? error.message : '时间记录读取失败'};}
  }, [userId]);
  const [snapshot, setSnapshot] = useState(read);
  const [now, setNow] = useState(Date.now);
  const refresh = useCallback(() => {setSnapshot(read()); setNow(Date.now());}, [read]);
  useEffect(() => {
    refresh();
    const onStorage = (event: StorageEvent) => {if (event.key === UB_KEY || event.key === null) refresh();};
    const onVisible = () => {if (document.visibilityState === 'visible') refresh();};
    // Only this small component updates its clock; the application shell does not tick.
    const timer = window.setInterval(() => {if (document.visibilityState !== 'hidden') setNow(Date.now());}, 30_000);
    window.addEventListener(UB_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener(UB_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);
  return {...snapshot, now, refresh};
}

export function timeUsageDuration(minutes: number) {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)} 小时 ${safe % 60} 分`;
}

export function todayTimeUsageTotals(value: TimeUsageState | undefined, now: number) {
  const today = localDateKey(new Date(now));
  let work = 0, home = 0;
  for (const session of value?.sessions || []) {
    if (session.workDate !== today) continue;
    work += Math.max(0, (session.arrivedAt ? Date.parse(session.arrivedAt) : now) - Date.parse(session.departedAt));
    if (session.arrivedAt) home += Math.max(0, (session.homeEndedAt || session.sleptAt ? Date.parse(session.homeEndedAt || session.sleptAt!) : now) - Date.parse(session.arrivedAt));
  }
  return {workMinutes: Math.round(work / 60_000), homeMinutes: Math.round(home / 60_000)};
}

export function localTimeInput(iso?: string) {
  if (!iso) return '';
  const date = new Date(iso), pad = (number: number) => String(number).padStart(2, '0');
  return `${localDateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function correctedTimeInput(value: string, original?: string) {
  if (value === localTimeInput(original)) return original;
  if (!value) return undefined;
  const date = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || localTimeInput(date.toISOString()) !== value)
    throw new Error('请填写有效的日期和时间');
  if (date.getTime() > Date.now()) throw new Error('时间不能晚于现在，尚未发生的时间请留空');
  return date.toISOString();
}
