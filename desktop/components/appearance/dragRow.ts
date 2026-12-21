import { layoutScale } from './layoutPixels';
import { canHandleLayoutKey } from './studioKeyboard';
import type React from 'react';

/** Direct manipulation of a flex row. React receives the order only on release. */
export function dragRow(event: React.PointerEvent, options: {
  row: HTMLElement;
  selector: string;
  key: (element: HTMLElement) => string;
  activate: () => void;
  finish: (order: string[] | null) => void;
}) {
  if (event.button !== 0) return () => {};
  const source = (event.target as Element).closest<HTMLElement>(options.selector);
  if (!source || !options.row.contains(source)) return () => {};
  const items = Array.from(options.row.querySelectorAll<HTMLElement>(options.selector));
  const original = items.map(el => ({ el, order: el.style.order, transform: el.style.transform, zIndex: el.style.zIndex, transition: el.style.transition }));
  let order = [...items].sort((a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order));
  const scale = layoutScale(options.row);
  const start = source.getBoundingClientRect();
  const offsetX = event.clientX - start.left, offsetY = event.clientY - start.top;
  let x = event.clientX, y = event.clientY, active = false, ended = false;
  const animations = new Map<HTMLElement, Animation>();
  const positionSource = () => {
    source.style.transform = 'none';
    const slot = source.getBoundingClientRect();
    source.style.transform = `translate(${(x - offsetX - slot.left)/scale}px,${(y - offsetY - slot.top)/scale}px)`;
  };
  const activate = () => {
    if (ended || active) return;
    active = true;
    options.activate();
    source.style.zIndex = '30';
    source.style.transition = 'none';
    source.dataset.rowDragging = 'true';
    source.setPointerCapture(event.pointerId);
    positionSource();
  };
  const timer = window.setTimeout(activate, 280);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    x = e.clientX; y = e.clientY;
    if (!active && Math.hypot(x - event.clientX, y - event.clientY) >= 6) activate();
    if (!active) return;
    e.preventDefault();
    // Measure final slots rather than animated positions; works with wrapped rows too.
    const others = order.filter(el => el !== source);
    if (!others.length) { positionSource(); return; }
    const rects = new Map(others.map(el => [el, el.getBoundingClientRect()]));
    const slots = others.map(el => {
      const r = rects.get(el)!;
      const transform = getComputedStyle(el).transform;
      const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
      const left = r.left - (matrix?.m41 || 0)*scale, top = r.top - (matrix?.m42 || 0)*scale;
      return { left, top, width: r.width, height: r.height };
    });
    // Constrain the gesture to the nearest row, even if the pointer leaves it.
    const nearest = slots.reduce((a,b) => Math.abs(y-b.top-b.height/2) < Math.abs(y-a.top-a.height/2) ? b : a);
    const index = slots.filter(r => r.top+r.height <= nearest.top+2 ||
      (r.top < nearest.top+nearest.height && r.top+r.height > nearest.top && x > r.left+r.width/2)).length;
    const next = [...others]; next.splice(index, 0, source);
    if (next.some((el, i) => order[i] !== el)) {
      animations.forEach(a => a.cancel());
      animations.clear();
      order = next;
      order.forEach((el, i) => { el.style.order = String(i); });
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        others.forEach(el => {
          const before = rects.get(el)!, after = el.getBoundingClientRect();
          animations.set(el, el.animate([
            { transform: `translate(${(before.left - after.left)/scale}px,${(before.top - after.top)/scale}px)` },
            { transform: 'translate(0,0)' },
          ], { duration: 160, easing: 'cubic-bezier(0.23,1,0.32,1)' }));
        });
      }
    }
    positionSource();
  };
  const cleanup = (commit = false) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', keydown, true);
    animations.forEach(a => a.cancel());
    if (source.hasPointerCapture(event.pointerId)) source.releasePointerCapture(event.pointerId);
    delete source.dataset.rowDragging;
    original.forEach(({ el, ...style }) => Object.assign(el.style, style));
    if (active) options.finish(commit ? order.map(options.key) : null);
  };
  const up = (e: PointerEvent) => { if (e.pointerId === event.pointerId) cleanup(true); };
  const cancel = () => cleanup();
  const keydown = (e: KeyboardEvent) => { if (e.key === 'Escape' && canHandleLayoutKey(e)) { e.preventDefault(); e.stopPropagation(); cleanup(); } };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', keydown, true);
  return cancel;
}
