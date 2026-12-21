import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Timer } from 'lucide-react';
import { usePomodoro } from '../../services/PomodoroContext';
import { useTranslation } from '../../services/useTranslation';

type Point = { x: number; y: number };

export function boundWidget(point: Point, width: number, height: number, viewportWidth: number, viewportHeight: number): Point {
  return { x: Math.max(0, Math.min(point.x, viewportWidth - width)), y: Math.max(0, Math.min(point.y, viewportHeight - height)) };
}

// Only this small surface subscribes to the timer, keeping the shell out of its second-by-second updates.
export default function FloatingPomodoro({ activePage, onNavigate, lang, uiScale = 1 }: { activePage: string; onNavigate: (page: string) => void; lang: string; uiScale?: number }) {
  const { timeLeft, isActive, mode, durations, formatTime } = usePomodoro();
  const { t } = useTranslation(lang);
  const visible = isActive || timeLeft !== durations[mode] * 60;
  const scale = Number.isFinite(uiScale) && uiScale > 0 ? uiScale : 1;
  const [position, setPosition] = useState<Point>(() => ({ x: Math.max(0, window.innerWidth - 280) / scale, y: Math.max(0, window.innerHeight - 120) / scale }));
  const element = useRef<HTMLDivElement>(null);
  const positionRef = useRef(position);
  const gesture = useRef<{ id: number; x: number; y: number; origin: Point; width: number; height: number } | null>(null);
  const frame = useRef(0);
  const previousScale = useRef(scale);

  const paint = () => {
    frame.current = 0;
    if (element.current) element.current.style.transform = `translate3d(${positionRef.current.x}px, ${positionRef.current.y}px, 0)`;
  };
  const commit = () => {
    cancelAnimationFrame(frame.current);
    paint();
    setPosition({ ...positionRef.current });
  };

  useLayoutEffect(() => {
    // Layout scales its entire surface on small high-DPI windows. Keep our position
    // in that surface's CSS coordinates while pointer events use screen coordinates.
    const ratio = previousScale.current / scale;
    previousScale.current = scale;
    positionRef.current = { x: positionRef.current.x * ratio, y: positionRef.current.y * ratio };
    const node = element.current;
    const stopGesture = () => {
      const pointerId = gesture.current?.id;
      gesture.current = null;
      if (node) node.dataset.dragging = 'false';
      if (pointerId !== undefined && node?.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId);
    };
    const constrain = () => {
      const width = node?.offsetWidth ?? 260, height = node?.offsetHeight ?? 100;
      if (gesture.current) Object.assign(gesture.current, { width, height });
      const next = boundWidget(positionRef.current, width, height, innerWidth / scale, innerHeight / scale);
      const changed = next.x !== positionRef.current.x || next.y !== positionRef.current.y;
      positionRef.current = next;
      return changed;
    };
    const resize = () => {
      stopGesture();
      constrain();
      commit();
    };
    resize();
    // The return button grows on hover/focus/touch drag. Re-clamp after those
    // occasional size changes, never measure layout in a pointer-move handler.
    const observer = new ResizeObserver(() => { if (constrain()) commit(); });
    if (node) observer.observe(node);
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('resize', resize); observer.disconnect(); cancelAnimationFrame(frame.current); stopGesture(); };
  }, [visible, scale]);

  if (!visible) return null;
  const finish = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    if (cancelled) positionRef.current = current.origin;
    gesture.current = null;
    event.currentTarget.dataset.dragging = 'false';
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    commit();
  };

  return <div ref={element} data-floating-pomodoro className="group/floating fixed left-0 top-0 z-50 touch-none select-none cursor-grab data-[dragging=true]:cursor-grabbing"
    style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
    onPointerDown={event => {
      if (gesture.current || !event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
      // Expand before measuring: touch has no preceding hover, so measuring first
      // would leave the final 32px of the widget outside the viewport while dragging.
      event.currentTarget.dataset.dragging = 'true';
      const width = event.currentTarget.offsetWidth, height = event.currentTarget.offsetHeight;
      positionRef.current = boundWidget(positionRef.current, width, height, innerWidth / scale, innerHeight / scale);
      gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: { ...positionRef.current }, width, height };
      event.currentTarget.setPointerCapture(event.pointerId);
      paint();
      event.preventDefault();
    }}
    onPointerMove={event => {
      const current = gesture.current;
      if (!current || current.id !== event.pointerId) return;
      positionRef.current = boundWidget({ x: current.origin.x + (event.clientX - current.x) / scale, y: current.origin.y + (event.clientY - current.y) / scale }, current.width, current.height, innerWidth / scale, innerHeight / scale);
      if (!frame.current) frame.current = requestAnimationFrame(paint);
    }}
    onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}>
    <div className="bg-slate-900/90 backdrop-blur-xl border border-white/10 rounded-2xl px-4 py-3 [@media(max-height:900px)]:px-3 [@media(max-height:900px)]:py-2 flex items-center gap-4 shadow-2xl transition-opacity duration-150 opacity-30 hover:opacity-100 focus-within:opacity-100 group-data-[dragging=true]/floating:opacity-100 group motion-reduce:transition-none">
      <button onClick={() => onNavigate('todo')} className="w-0 group-hover:w-8 focus:w-8 group-data-[dragging=true]/floating:w-8 h-8 flex items-center justify-center text-white opacity-0 group-hover:opacity-100 focus:opacity-100 group-data-[dragging=true]/floating:opacity-100 transition-[width,opacity] duration-150 group-data-[dragging=true]/floating:transition-none motion-reduce:transition-none overflow-hidden hover:bg-white/10 rounded-lg" title={t('todo', lang)}>
        <ArrowLeft size={16} />
      </button>
      <div className={`w-2 h-2 rounded-full ${isActive ? 'animate-pulse motion-reduce:animate-none bg-emerald-400' : 'bg-slate-600'}`} />
      <div className="flex flex-col">
        <span className={`font-mono font-bold text-[clamp(0.9rem,2.2vmin,1.25rem)] tracking-widest leading-none ${isActive ? 'text-white' : 'text-slate-300'}`}>{formatTime(timeLeft)}</span>
        <span className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{t(`pomo_${mode}`, lang)}</span>
      </div>
      <div className="w-8 h-8 [@media(max-height:900px)]:w-7 [@media(max-height:900px)]:h-7 rounded-full bg-white/5 flex items-center justify-center group-hover:bg-white/10 transition-colors"><Timer size={16} className={isActive ? 'text-emerald-400' : 'text-slate-500'} /></div>
    </div>
  </div>;
}
