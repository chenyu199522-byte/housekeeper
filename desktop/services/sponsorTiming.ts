// Keep the optional prompt independent of synced data and protected backups.
// Missing state always means "do not prompt", including upgrades and restores.
const keyFor = (id: string) => 'hk:sponsor:v1:' + id;
const threshold = 2 * 60 * 60 * 1000;
const checkpoint = 15_000;

export function enrollNewProfile(id: string) {
  if (!id || typeof window === 'undefined' || window.katanos?.demoMode) return;
  try {
    const key = keyFor(id);
    if (localStorage.getItem(key) === null) localStorage.setItem(key, '0');
  } catch { /* A storage restriction must never prevent profile creation. */ }
}

function busy() {
  if (document.activeElement?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
  return Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]'))
    .some(el => el.getClientRects().length > 0);
}

export function trackSponsorTime(id: string, canShow: () => boolean, show: () => void) {
  if (!id || typeof window === 'undefined' || window.katanos?.demoMode) return;
  const key = keyFor(id);
  function read() {
    try {
      const raw = localStorage.getItem(key);
      if (raw && /^\d{1,7}$/.test(raw) && Number(raw) <= threshold) return Number(raw);
    } catch { /* Disable automatic reminders when storage is unavailable. */ }
    return null;
  }
  if (read() === null) return;
  let last: number | null = null;
  let timer: number | undefined;
  let done = false;

  function stop() {
    done = true;
    window.clearTimeout(timer);
    window.removeEventListener('focus', resume);
    window.removeEventListener('blur', pause);
    window.removeEventListener('pagehide', pause);
    window.removeEventListener('pageshow', resume);
    document.removeEventListener('visibilitychange', resume);
  }
  function tick(allowDisplay: boolean) {
    if (done) return;
    window.clearTimeout(timer);
    const active = allowDisplay && document.visibilityState === 'visible' && document.hasFocus();
    const elapsed = read();
    if (elapsed === null) return stop();
    const now = performance.now();
    const delta = last === null ? 0 : Math.max(0, Math.round(now - last));
    last = active ? now : null;
    // A suspended computer or a stalled renderer is not hours of active use.
    const total = Math.min(threshold, elapsed + Math.min(delta, checkpoint));
    const ready = active && total >= threshold && canShow() && !busy();
    try {
      if (ready) localStorage.setItem(key, 'shown');
      else if (total !== elapsed) localStorage.setItem(key, String(total));
    } catch { return stop(); }
    if (ready) {
      stop();
      show();
    } else if (active) {
      timer = window.setTimeout(resume, total >= threshold ? 3000 : Math.min(checkpoint, threshold - total));
    }
  }
  function resume() { tick(true); }
  function pause() { tick(false); }
  window.addEventListener('focus', resume);
  window.addEventListener('blur', pause);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', resume);
  document.addEventListener('visibilitychange', resume);
  resume();
  return () => { pause(); stop(); };
}
