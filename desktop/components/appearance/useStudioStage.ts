import { previewWindows, workspaceScale } from '../layout/workspaceScale';
import { useCallback, useLayoutEffect, useState, type RefObject, type SetStateAction } from 'react';
import { readAppearance, type AppearancePage, type PageAppearance } from '../../services/pageAppearance';
import type { User } from '../../types';
import { studioFor, type PreviewWidth, type StudioModule } from './studioModel';

type Step = {
  now: PageAppearance;
  past: PageAppearance[];
  future: PageAppearance[];
  merge?: string;
  time?: number;
};
const start = (now: PageAppearance): Step => ({ now, past: [], future: [] });
export function useLayoutHistory(user: User, page: AppearancePage) {
  const [step, update] = useState(() => start(readAppearance(user, page)));
  const init = useCallback((v: PageAppearance) => update(start(v)), []);
  const change = useCallback((fn: SetStateAction<PageAppearance>, merge?: string) => {
    const time = performance.now();
    update((old) => {
      const now = typeof fn === 'function' ? fn(old.now) : fn;
      if (now === old.now) return old;
      const same = merge && old.merge === merge && time - (old.time ?? 0) < 650;
      return { now, past: same ? old.past : [...old.past.slice(-59), old.now], future: [], merge, time };
    });
  }, []);
  const undo = useCallback(
    () =>
      update((old) =>
        !old.past.length
          ? old
          : { now: old.past.at(-1)!, past: old.past.slice(0, -1), future: [old.now, ...old.future] },
      ),
    [],
  );
  const redo = useCallback(
    () =>
      update((old) =>
        !old.future.length
          ? old
          : { now: old.future[0], past: [...old.past, old.now], future: old.future.slice(1) },
      ),
    [],
  );
  return {
    draft: step.now,
    change,
    init,
    undo,
    redo,
    history: [!!step.past.length, !!step.future.length] as [boolean, boolean],
  };
}

// The stage is the original business tree. Width changes affect only its containing block.
export function useStudioStage(
  page: AppearancePage,
  editing: boolean,
  width: PreviewWidth,
  overview: boolean,
  host: RefObject<HTMLDivElement | null>,
  surface: RefObject<HTMLDivElement | null>,
) {
  const [modules, setModules] = useState<StudioModule[]>([]);
  const [percent, setPercent] = useState(100);
  useLayoutEffect(() => {
    const node = surface.current,
      wrap = host.current;
    if (!node || !wrap || !editing) return;
    const main = wrap.closest<HTMLElement>('#hk-main-content');
    const rail = wrap.querySelector<HTMLElement>('.studio-rail');
    const controls = wrap.querySelector<HTMLElement>('.ve-toolbar');
    const size = () => {
      const available = wrap.clientWidth;
      if (!available) return;
      const pixels = main
        ? main.clientHeight -
          parseFloat(getComputedStyle(main).paddingBlockStart) -
          parseFloat(getComputedStyle(main).paddingBlockEnd)
        : window.innerHeight;
      wrap.style.setProperty('--stage-height', Math.max(pixels || 0, 360) + 'px');
      const scale = wrap.getBoundingClientRect().width / available;
      wrap.style.setProperty('--studio-zoom', String(Math.min(1.52, Math.max(1, 0.84 / scale))));
      const side = rail ? rail.getBoundingClientRect().width / scale : 0;
      // Bottom docked controls at very small widths do not reduce canvas width.
      const docked = rail && getComputedStyle(rail).gridColumnStart === '1';
      const fit = docked ? available : Math.max(180, available - side - 16);
      const preset = width === 'actual' ? null : previewWindows[width];
      const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // At xl the shell consumes a 16rem sidebar, 2rem margins, 1rem outer gutter
      // and 4rem content insets. Otherwise the drawer is off-canvas and insets are 2rem.
      const shellInsets = (px: number) => (px >= 1280 ? 23 : 2) * rootFont;
      const extra = window.innerWidth / scale - available - shellInsets(window.innerWidth);
      const target = preset
        ? Math.round(
            Math.max(300, preset.width / workspaceScale(preset.width, preset.height, devicePixelRatio) -
              shellInsets(preset.width) -
              extra),
          )
        : available;
      node.dataset.previewWindow = String(preset?.width ?? window.innerWidth);
      const actual = preset ? workspaceScale(preset.width, preset.height, devicePixelRatio) / scale : 1;
      const fitted = Math.min(fit / target, actual);
      const factor = overview ? fitted : actual;
      setPercent(Math.round((100 * fitted) / actual));
      node.style.setProperty('--stage-width', target + 'px');
      node.style.setProperty('--stage-factor', String(factor));
    };
    size();
    const viewport = node.parentElement!;
    viewport.scrollLeft = 0;
    const ro = new ResizeObserver(size);
    ro.observe(wrap);
    if (main) ro.observe(main);
    if (rail) ro.observe(rail);
    if (controls) ro.observe(controls);
    window.addEventListener('resize', size);
    return () => {
      delete node.dataset.previewWindow;
      ro.disconnect();
      window.removeEventListener('resize', size);
      for (const prop of ['--stage-width', '--stage-factor']) node.style.removeProperty(prop);
      wrap.style.removeProperty('--stage-height');
      wrap.style.removeProperty('--studio-zoom');
    };
  }, [page, editing, width, host, surface, overview]);
  useLayoutEffect(() => {
    const el = surface.current;
    if (!editing || !el) return;
    let markers = new Set<HTMLElement>();
    const scan = () => {
      const next = new Set<HTMLElement>();
      const rendered = !!el.getClientRects().length;
      const active = studioFor(page).modules.filter((m) => {
        let seen = false;
        for (const n of el.querySelectorAll<HTMLElement>(m.selector)) {
          if (
            n.closest('[hidden],[role=dialog],[contenteditable] *') ||
            (!n.matches('.reminder-column-head') && n.closest('[aria-hidden=true]'))
          )
            continue;
          if (rendered && !n.getClientRects().length &&
             !(getComputedStyle(n).display === 'contents' && n.querySelector(':scope > *')?.getClientRects().length))
            continue;
          if (n.dataset.studioModule !== m.id) n.dataset.studioModule = m.id;
          next.add(n);
          seen = true;
        }
        return seen;
      });
      for (const n of markers) if (!next.has(n)) delete n.dataset.studioModule;
      markers = next;
      setModules((old) => (old.length === active.length && old.every((m, i) => active[i] === m) ? old : active));
    };
    scan();
    let frame = 0;
    const rescan = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          scan();
        });
    };
    const obs = new MutationObserver(rescan);
    obs.observe(el, { childList: true, subtree: true, attributes:true, attributeFilter:['hidden','open','aria-hidden'] });
    // A media/container query may replace the visible region without a DOM mutation.
    const resize = new ResizeObserver(rescan);
    resize.observe(el);
    window.addEventListener('resize', rescan);
    return () => {
      obs.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', rescan);
      cancelAnimationFrame(frame);
      for (const n of markers) delete n.dataset.studioModule;
    };
  }, [page, editing, surface, width]);
  return { modules, percent };
}
