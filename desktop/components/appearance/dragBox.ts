import { layoutScale } from './layoutPixels';
import { canHandleLayoutKey } from './studioKeyboard';
import type React from 'react';
import { placeFrame, type BoxFrame } from '../../services/pageAppearance';

/** Keep slots aligned while directly dragging any registered card or nested item. */
export function dragBox(event: React.PointerEvent, options: {
  source: HTMLElement; zone: HTMLElement; id: string;
  frames: Record<string, BoxFrame>; origin: number; free: boolean;
  activate: () => void;
  preview: (frames: Record<string, BoxFrame>) => void;
  finish: (commit: boolean) => void;
}) {
  const { source, zone, id, frames, origin } = options;
  const scale=layoutScale(zone);
  const start = source.getBoundingClientRect(), startX = event.clientX, startY = event.clientY;
  const offsetX = startX - start.left, offsetY = startY - start.top;
  const properties = ['transform', 'width', 'height', 'z-index', 'transition', 'user-select'];
  const saved = properties.map(key => [key, source.style.getPropertyValue(key), source.style.getPropertyPriority(key)]);
  const slots = Object.entries(frames).sort(([,a],[,b]) => a.y-b.y || a.x-b.x);
  const sourceIndex = slots.findIndex(([key]) => key === id);
  let x = startX, y = startY, active = false, ended = false, frame = 0, lastSlot = sourceIndex;
  const follow = () => {
    source.style.setProperty('transform', 'none', 'important');
    const r = source.getBoundingClientRect();
    source.style.setProperty('transform', `translate(${(x-offsetX-r.left)/scale}px,${(y-offsetY-r.top)/scale}px)`, 'important');
    frame = requestAnimationFrame(follow);
  };
  const activate = () => {
    if (active || ended) return;
    active = true;
    options.activate();
    source.setPointerCapture(event.pointerId);
    source.dataset.rowDragging = 'true';
    source.style.setProperty('width', `${start.width/scale}px`, 'important');
    source.style.setProperty('height', `${start.height/scale}px`, 'important');
    source.style.setProperty('z-index', '30', 'important');
    source.style.setProperty('transition', 'none', 'important');
    source.style.setProperty('user-select', 'none', 'important');
    window.getSelection()?.removeAllRanges();
    follow();
  };
  const timer = window.setTimeout(activate, 280);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    x=e.clientX; y=e.clientY;
    if (!active && Math.hypot(x-startX,y-startY)>=6) activate();
    if (!active) return;
    e.preventDefault();
    const r=zone.getBoundingClientRect();
    if (options.free) {
      options.preview(placeFrame(frames,id,{...frames[id],x:frames[id].x+(x-startX)/r.width,y:frames[id].y+(y-startY)/scale}));
      return;
    }
    const px=(x-r.left)/r.width, py=(y-r.top)/scale-origin;
    const index=slots.findIndex(([,f])=>px>=f.x && px<=f.x+f.w && py>=f.y && py<=f.y+f.h);
    if (index<0 || index===lastSlot) return;
    lastSlot=index;
    const order=slots.map(([key])=>key).filter(key=>key!==id);
    order.splice(index,0,id);
    options.preview(Object.fromEntries(order.map((key,i)=>[key,{...slots[i][1]}])));
  };
  const cleanup = (commit=false) => {
    if (ended) return;
    ended=true; clearTimeout(timer); cancelAnimationFrame(frame);
    window.removeEventListener('pointermove',move);
    window.removeEventListener('pointerup',up);
    window.removeEventListener('pointercancel',cancel);
    window.removeEventListener('keydown',keydown,true);
    window.removeEventListener('blur',cancel);
    if (source.hasPointerCapture(event.pointerId)) source.releasePointerCapture(event.pointerId);
    saved.forEach(([key,value,priority])=>value ? source.style.setProperty(key,value,priority) : source.style.removeProperty(key));
    delete source.dataset.rowDragging;
    if(active) options.finish(commit);
  };
  const up=(e:PointerEvent)=>{if(e.pointerId===event.pointerId) cleanup(true);};
  const cancel=()=>cleanup();
  const keydown=(e:KeyboardEvent)=>{if (e.key === 'Escape' && canHandleLayoutKey(e)){e.preventDefault();e.stopPropagation();cleanup();}};
  window.addEventListener('pointermove',move,{passive:false});
  window.addEventListener('pointerup',up);
  window.addEventListener('pointercancel',cancel);
  window.addEventListener('keydown',keydown,true);
  window.addEventListener('blur',cancel);
  return cancel;
}
