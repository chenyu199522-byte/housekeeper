import {useEffect, useState, useSyncExternalStore} from 'react';
import type {BoardCountdown} from '../types';
import {localDay, nextOccurrence, targetTime} from '../services/boardCountdown';

const listeners = new Set<() => void>();
let timer: number | undefined;
let currentSecond = 0;

function tick() {
    window.clearTimeout(timer);
    if (document.hidden) return;
    currentSecond = Math.floor(Date.now() / 1000) * 1000;
    listeners.forEach(listener => listener());
    timer = window.setTimeout(tick, 1000 - (Date.now() % 1000));
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
        document.addEventListener('visibilitychange', tick);
        window.addEventListener('focus', tick);
        tick();
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', tick);
            window.removeEventListener('focus', tick);
        }
    };
}

const inactive = () => () => {};
const zero = () => 0;
const snapshot = () => listeners.size && currentSecond ? currentSecond : Math.floor(Date.now() / 1000) * 1000;

export function useCountdownTick(precise: boolean, read: (time: number) => number) {
    return useSyncExternalStore(precise ? subscribe : inactive, precise ? () => read(snapshot()) : zero);
}

/** Wake the list only when displayed occurrence dates can change. */
export function useOccurrenceClock(entries?: BoardCountdown[]) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        let wake: number | undefined;
        let checked = 0, nextBoundary = 0, offset: number | undefined;
        const refresh = () => {
            window.clearTimeout(wake);
            if (document.hidden) return;
            const time = new Date();
            if (+time >= nextBoundary || +time < checked || time.getTimezoneOffset() !== offset) {
                setNow(+time);
                const day = localDay(time);
                const midnight = new Date(time);
                midnight.setHours(24, 0, 0, 0);
                nextBoundary = +midnight;
                for (const entry of entries ?? []) {
                    if (entry.repeat === 'once' || !entry.time) continue;
                    const occurrence = nextOccurrence(entry, time, day);
                    if (+occurrence === +day) nextBoundary = Math.min(nextBoundary, +targetTime(day, entry.time) + 1000);
                }
            }
            offset = time.getTimezoneOffset();
            checked = +time;
            wake = window.setTimeout(refresh, Math.max(1, Math.min(60000, nextBoundary - Date.now())));
        };
        refresh();
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        return () => {
            window.clearTimeout(wake);
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
        };
    }, [entries]);
    return now;
}
