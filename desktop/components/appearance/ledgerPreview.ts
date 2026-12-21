import { layoutScale } from './layoutPixels';

// While the user holds a layout slider, let the table lay out the visible days
// and an overscan region. Keep the original nodes and the measured space above
// and below them. Any scroll, cancellation, or release restores the full table.
export function startLedgerPreview(surface: HTMLElement) {
  const viewport = surface.querySelector<HTMLElement>('.ledger-scroll');
  if (!viewport || !viewport.offsetHeight) return;
  const tables = Array.from(viewport.querySelectorAll<HTMLTableElement>('.ledger-table'));
  if (!tables.some((table) => table.tBodies.length >= 80)) return;
  const bounds = viewport.getBoundingClientRect();
  const scale = layoutScale(viewport);
  const overscan = Math.max(250, bounds.height);
  const groups: { days: HTMLTableSectionElement[]; height: number }[] = [];
  for (const table of tables) {
    const days = Array.from(table.tBodies);
    const rects = days.map((day) => day.getBoundingClientRect());
    const first = rects.findIndex((r) => r.bottom >= bounds.top - overscan);
    const last = rects.findIndex((r) => r.top > bounds.bottom + overscan);
    if (first < 0 || last === 0) continue;
    for (const [start, end] of [
      [0, first],
      [last, days.length],
    ]) {
      if (start < 0 || end - start < 10) continue;
      const height = (rects[end - 1].bottom - rects[start].top) / scale;
      if (height > 0) groups.push({ days: days.slice(start, end), height });
    }
  }
  if (!groups.length) return;
  for (const { days, height } of groups) {
    days[0].style.setProperty('--studio-day-height', height + 'px');
    days.forEach((day, i) => (day.dataset.studioDay = i ? 'offscreen' : 'space'));
  }
  const events = new AbortController();
  const restore = () => {
    if (events.signal.aborted) return;
    events.abort();
    for (const { days } of groups) {
      days[0].style.removeProperty('--studio-day-height');
      days.forEach((day) => delete day.dataset.studioDay);
    }
  };
  // The slider itself takes focus on pointerdown. Only a window blur ends
  // the gesture, not the previous control's focus transition.
  window.addEventListener('blur', restore, { signal: events.signal });
  for (const name of ['pointerup', 'pointercancel', 'resize', 'keydown', 'wheel'])
    window.addEventListener(name, restore, { capture: true, signal: events.signal, passive: true });
  viewport.addEventListener('scroll', restore, { signal: events.signal, passive: true });
  return restore;
}
