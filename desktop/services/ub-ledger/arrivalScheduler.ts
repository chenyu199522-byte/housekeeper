import { ubRepository } from './repository';
import { UB_EVENT, UB_KEY } from './state';
import { getCurrentUserSettings } from '../currentUser';
import { storageKeyGeneration } from '../storage';

// The stored plan is the source of truth. A timeout only wakes the queue and
// never carries authority to finish a particular shift on its own.
export function startArrivalScheduler(userId: string, canWrite: () => boolean) {
  let stopped = false, saving = false, warned = false;
  let generation: number | undefined, target: string | undefined;
  let timer: number | undefined;
  const active = () => !stopped && canWrite() && getCurrentUserSettings()?.id === userId;
  function retry() {
    if (stopped) return;
    if (!warned && canWrite()) {
      warned = true;
      window.dispatchEvent(new CustomEvent('katanos:notify', { detail: {
        title: '预计回家暂未确认', message: '无法读写时间记录，稍后会自动重试。', type: 'warning',
      }}));
    }
    timer = window.setTimeout(refresh, 15_000);
  }
  function wake(due: number) {
    if (stopped || saving) return;
    const remaining = due - Date.now();
    if (remaining > 0) {
      // Recheck wall time after system sleep or a clock adjustment. No data
      // reads on these ticks, and no ticking at all without a pending plan.
      timer = window.setTimeout(() => wake(due), Math.min(remaining, 15_000));
      return;
    }
    if (!canWrite()) {
      timer = window.setTimeout(refresh, 2_000);
      return;
    }
    if (!active()) return;
    saving = true;
    void ubRepository.completeDueArrival(userId, active).then(() => {
      saving = false;
      warned = false;
      refresh();
    }, () => {
      saving = false;
      retry();
    });
  }
  function refresh() {
    if (stopped || saving) return;
    window.clearTimeout(timer);
    try {
      // Focus and visibility events often arrive together. Reuse just the
      // timestamp until a committed change invalidates this profile's book.
      const current = storageKeyGeneration(UB_KEY);
      if (current === undefined || current !== generation) {
        target = ubRepository.pendingArrivalAt(userId);
        generation = current;
      }
      if (target === undefined) return;
      const due = Date.parse(target);
      if (!Number.isFinite(due)) return retry();
      wake(due);
    } catch { retry(); }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === UB_KEY || event.key === null) refresh();
  };
  window.addEventListener(UB_EVENT, refresh);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener(UB_EVENT, refresh);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
