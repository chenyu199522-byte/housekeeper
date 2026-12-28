import { startLedgerPreview } from './ledgerPreview';
import { layoutScale } from './layoutPixels';
import { canHandleLayoutKey } from './studioKeyboard';
import SettingsSelect from "../SettingsSelect";
import React, {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Grip,
  Move,
  RotateCcw,
  Settings2,
  X,
} from "lucide-react";
import type { User } from "../../types";
import { DisplayDensityContext } from "../../services/displayDensity";
import {
  completeFrames,
  emptyAppearance,
  placeFrame,
  swapFrames,
  readAppearance,
  normalizeAppearance,
  saveAppearance,
  resetRegionAppearance,
  resetPageLayout,
  restoreRegionFrame,
  type AppearancePage,
  type BoxFrame,
  type PageAppearance,
} from "../../services/pageAppearance";
import { measureZone, scanPage, type Registry } from "./registry";
import "./appearance.css";
import NumberControl from "./NumberControl";
import {StudioBar,StudioRail} from './StudioRail';
import {sizeWorkspace} from '../layout/workspacePolicy';
import {previewWindows} from '../layout/workspaceScale';
import {studioFor,studioStyles,narrowWindow,type PreviewWidth} from './studioModel';
import {useLayoutHistory,useStudioStage} from './useStudioStage';
import {additionalPages} from './additionalPages';
import {effectiveLayout} from '../../services/pageAppearance';
import { dragRow } from './dragRow';
import { dragBox } from './dragBox';
import { flowOrder, isFlowZone, restoreFlowItem } from './flowLayout';
import { createPortal, flushSync } from 'react-dom';
import { financeButtons } from "../../services/financeButtonAppearance";
import { AppearanceEditingContext } from './AppearanceEditingContext';

const clone = (value: PageAppearance): PageAppearance =>
  JSON.parse(JSON.stringify(value));
interface Props {
  key?: string;
  user: User;
  page: AppearancePage;
  children: React.ReactNode;
}

// Reorder within one row while keeping the saved positions of all other controls.
function updateFinanceToolbarRow(saved: string[] | undefined, row: string[]) {
  const defaults = financeButtons.filter(([id]) => id !== "export").map(([id]) => `toolbar-${id}`);
  const order = [...new Set([...(saved || []), ...defaults])];
  let next = 0;
  return order.map(id => row.includes(id) ? row[next++] : id);
}

export function styles(
  scope: string,
  value: PageAppearance,
  registry: Registry | null,
) {
  const css: string[] = [];
  const localOnly = value.header ? ':not(:is(.finance-header,.fo-controls) *)' : '';
  const toolbarIds =
    registry?.boxes
      .filter((b) => b.zone === "finance-toolbar")
      .map((b) => b.id) || [];
  const toolbarOrder = [
    ...(value.toolbarOrder || []).filter((id) => toolbarIds.includes(id)),
    ...toolbarIds.filter((id) => !value.toolbarOrder?.includes(id)),
  ];
  toolbarOrder.forEach((id, i) =>
    css.push(`${scope} [data-ve-box="${id}"]{order:${i}}`),
  );
  const filterIds = registry?.boxes.filter(b => b.zone === 'bank-filters').map(b => b.id) || [];
  const filterOrder = [...(value.bankFilterOrder || []).filter(id => filterIds.includes(id)),
    ...filterIds.filter(id => !value.bankFilterOrder?.includes(id))];
  filterOrder.forEach((id, i) => css.push(`${scope} [data-ve-box="${id}"]{order:${i}}`));
  for (const [role, size] of Object.entries(value.fonts))
    css.push(
      `${scope} [data-ve-role="${role}"]${localOnly}{font-size:calc(${size}px * var(--ve-font-scale,1))!important;line-height:1.45!important}`,
    );
  for (const [id, style] of Object.entries(value.elements)) {
    const declarations = Object.entries(style)
      .map(
        ([key, v]) =>
          `${{ fontSize: "font-size", lineHeight: "line-height", padding: "padding", gap: "gap" }[key]}:${v}${key === "lineHeight" ? "" : "px"}!important`,
      )
      .join(";");
    css.push(
      `${scope} [data-ve-text="${id}"]${localOnly},${scope} [data-ve-box="${id}"]${localOnly},${scope} [data-ve-style="${id}"]${localOnly}{${declarations}}`,
    );
    // A moved form subsection inherits text preferences, not its former
    // enclosing panel's padding/gap, which would add a second set of margins.
    const typography = Object.entries(style).filter(([key]) => key === 'fontSize' || key === 'lineHeight')
      .map(([key, v]) => `${key === 'fontSize' ? 'font-size' : 'line-height'}:${v}${key === 'fontSize' ? 'px' : ''}!important`).join(';');
    if (typography) css.push(`${scope} [data-ve-typography="${id}"]${localOnly}{${typography}}`);
    if (style.fontSize !== undefined)
      css.push(
        `${scope} :is([data-ve-box="${id}"],[data-ve-style="${id}"]) [data-ve-text]${localOnly}{font-size:${style.fontSize}px!important}`,
        // A migrated nested style region wins over its new parent regardless
        // of the order of properties in the saved appearance object.
        `${scope} [data-ve-box] [data-ve-style="${id}"] [data-ve-text]${localOnly}{font-size:${style.fontSize}px!important}`,
        `${scope} [data-ve-box] [data-ve-typography="${id}"] [data-ve-text]${localOnly}{font-size:${style.fontSize}px!important}`,
      );
  }
  // A deliberately selected text element wins over a surrounding card's font size.
  for (const [id, style] of Object.entries(value.elements))
    if (id.startsWith("text.") && style.fontSize !== undefined)
      css.push(
        `${scope} [data-ve-box] [data-ve-style] [data-ve-text="${id}"]${localOnly},${scope} [data-ve-box] [data-ve-text="${id}"]${localOnly},${scope} [data-ve-text="${id}"]${localOnly}{font-size:${style.fontSize}px!important}`,
      );
  if (value.header) css.push(styles(`${scope} :is(.finance-header,.fo-controls)`,
    { ...emptyAppearance(), ...value.header }, null));
  if (!registry) return css.join("\n");
  for (const [zone, saved] of Object.entries(value.layouts)) {
    const container = registry.zones.get(zone);
    if (!container) continue;
    if (isFlowZone(registry, zone)) {
      const ids = registry.boxes.filter(b => b.zone === zone).map(b => b.id);
      css.push(`${scope} [data-ve-zone="${zone}"]{grid-auto-rows:max-content!important;align-content:start!important;}`);
      flowOrder(saved, ids).forEach((id, i) => css.push(
        `${scope} [data-ve-box="${id}"]{order:${i};position:relative!important;left:auto!important;top:auto!important;width:100%!important;height:auto!important;min-height:0!important;max-height:none!important;flex:0 0 auto!important;overflow:visible!important;}`,
      ));
      continue;
    }
    const frames = completeFrames(saved, measureZone(registry, zone));
    const main = zone === "main",
      parent = main ? scope : `${scope} [data-ve-zone="${zone}"]`;
    const origin = main ? registry.origin : 0;
    const bottom =
      Math.max(0, ...Object.values(frames).map((f) => f.y + f.h)) + origin + 16;
    css.push(
      `${parent}{position:relative!important;min-height:${bottom}px!important;${main ? "display:flex;flex-direction:column;gap:var(--ve-main-gap,16px);" : "height:" + bottom + "px!important;"}}`,
    );
    if (main) css.push(`${scope} [data-ve-flat]{display:contents!important}`);
    else css.push(`${parent} > .ub-grid{display:contents!important}`);
    for (const [id, f] of Object.entries(frames)) {
      css.push(
        `${scope} [data-ve-box="${id}"]{position:absolute!important;box-sizing:border-box!important;left:${f.x * 100}%!important;top:${f.y + origin}px!important;width:${f.w * 100}%!important;height:${f.h}px!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;overflow:auto!important;transform:none;transition:none!important;align-self:auto!important;}`,
      );
    }
  }
  // At narrow widths use a readable stack; saved desktop positions remain intact.
  if (Object.keys(value.layouts).length)
    css.push(
      `@media(max-width:850px){${scope},${scope} [data-ve-zone]:not([data-ve-zone="finance-toolbar"]):not([data-ve-zone="bank-filters"]){height:auto!important;min-height:0!important;display:flex!important;flex-direction:column!important;gap:12px!important}${scope} [data-ve-box]:not([data-finance-button]):not(button[data-bank-filter]){position:relative!important;left:auto!important;top:auto!important;width:100%!important;height:auto!important;min-height:40px!important;overflow:visible!important;}}`,
    );
  return css.join("\n");
}

export default function PageAppearanceEditor(props: Props) {
  // Keep shared page headers mounted. Only the appearance draft resets on a tab switch.
  return <Editor key={props.user.id} {...props} />;
}
function Editor({ user, page, children }: Props) {
  const globalDensity = useContext(DisplayDensityContext);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, ""),
    scope = `#ve-${uid}`;
  const toolbar = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null),
    host = useRef<HTMLDivElement>(null);
  const [editSlot, setEditSlot] = useState<HTMLElement | null>(null);
  // Finance tabs share this header. Reuse its observer across tab changes.
  const financeHeader = page.startsWith('finance.');
  useLayoutEffect(() => {
    const el=surface.current!;
    const locate=()=>{
      const slot=el.querySelector<HTMLElement>('.studio-edit-slot,.finance-edit-slot');
      const header=slot?.closest<HTMLElement>('.finance-header');
      const target=slot&&(!header||header.clientWidth>=1090)?slot:null;
      setEditSlot(old=>old===target?old:target);
    };
    locate();
    const obs=new MutationObserver(locate);
    obs.observe(el,{subtree:true,childList:true});
    const resize=typeof ResizeObserver==="undefined"?null:new ResizeObserver(locate);resize?.observe(el);
    return ()=>{obs.disconnect();resize?.disconnect()};
  }, [financeHeader,page]);
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [saved, setSaved] = useState(() => readAppearance(user, page));
  const {draft,change:setDraft,init,history,undo,redo}=useLayoutHistory(user,page);
  const [fine,setFine]=useState(false);
  const [position,setPosition]=useState(false);
  const [selection,select]=useState<string | undefined>();
  const [original,toggle]=useState(false);
  const [width,choose]=useState<PreviewWidth>('actual');
  const [windowNarrow,setNarrow]=useState(()=>window.innerWidth<=narrowWindow);
  const [separate,setSeparate]=useState(false);
  const entry=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const onResize=()=>setNarrow(window.innerWidth<=narrowWindow);
    // The window can change size while an inactive module is detached.
    onResize();
    window.addEventListener('resize',onResize);return ()=>window.removeEventListener('resize',onResize);
  },[]);

  const [editing, setEditing] = useState(false),
    [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  const [savedUntil, setSavedUntil] = useState(0);
  // A cached page can resume after the confirmation has already expired.
  useLayoutEffect(() => {
    if (!savedUntil) return;
    const remaining = savedUntil - Date.now();
    if (remaining <= 0) return setSavedUntil(0);
    const timer = window.setTimeout(() => setSavedUntil(0), remaining);
    return () => window.clearTimeout(timer);
  }, [savedUntil]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const freePlacement = draft.layoutMode === "free";
  const [selected, setSelected] = useState<{
    kind: "box" | "text";
    id: string;
  } | null>(null);
  const [bounds, setBounds] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const registryRef = useRef(registry);
  registryRef.current = registry;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const pageRef = useRef(page);
  pageRef.current = page;
  const saveEpoch = useRef(0);
  const [overview,setOverview]=useState(false);
  const {modules,percent}=useStudioStage(page,editing,width,overview,host,surface);
  const currentView=modules.find(m=>m.view);
  // Undefined means follow the currently mounted tab. Empty means an explicit
  // whole-page choice. Never silently widen a disappearing module to all tabs.
  const moduleId=selection !== undefined && (!selection || modules.some(m=>m.id===selection)) ? selection : currentView?.id ?? '';
  useEffect(() => () => { saveEpoch.current++; }, []);
  useLayoutEffect(()=>{
    const wrap=host.current, node=surface.current;
    if (!editing || !wrap || !node || page!=='finance.overview') return;
    let restore:(()=>void)|undefined;
    const begin=(event:PointerEvent)=>{
      if(event.button!==0 || !(event.target instanceof HTMLInputElement) ||
         event.target.type!=='range' || !event.target.closest('.studio-rail'))return;
      restore?.();
      restore=startLedgerPreview(node);
    };
    wrap.addEventListener('pointerdown',begin,true);
    return ()=>{wrap.removeEventListener('pointerdown',begin,true);restore?.()};
  },[editing,page]);
  const fitPasses = useRef(0);
  const freeLayouts = useRef<PageAppearance["layouts"]>({});
  const gestureCleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => { gestureCleanup.current?.(); }, []);
  useEffect(() => {
    if (!editing) {
      gestureCleanup.current?.();
      gestureCleanup.current = null;
      suppressClick.current = false;
    }
  }, [editing, page]);
  const [appearancePage, setAppearancePage] = useState(page);
  if (appearancePage !== page) {
    saveEpoch.current++;
    // Reset before commit so the previous tab's styles/draft never paint on the new tab.
    const value = readAppearance(user, page);
    setAppearancePage(page);
    setRegistry(null);
    setSaved(value);
    init(value);
    setEditing(false);
    setSaving(false);
    setSelected(null);
    setBounds(null);
    setDropTarget(null);
    setMessage("");
    setSavedUntil(0);
    fitPasses.current = 0;
    freeLayouts.current = {};
    suppressClick.current = false;
  }
  const current = editing && !original ? draft : saved;
  const preset=editing&&width!=='actual'?previewWindows[width]:null;
  useLayoutEffect(()=>{
    const el=surface.current!;
    const update=()=>sizeWorkspace(el,preset?.width??window.innerWidth,preset?.height??window.innerHeight,el.clientWidth);
    update();
    const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update);
    resize?.observe(el);
    window.addEventListener('resize',update);
    const main=el.closest('main');
    main?.dispatchEvent(new Event('hk-section-change'));
    return ()=>{resize?.disconnect();window.removeEventListener('resize',update);};
  },[page,preset,editing]);
  const narrow=editing&&width!=='actual'?width==='narrow':windowNarrow;
  const precise=editing&&position&&fine&&!original&&!(narrow&&separate)&&!additionalPages[page];
  const useOverrides=narrow;
  useLayoutEffect(()=>{
    if(editing&&draft.studio?.narrow)setSeparate(true);
  },[draft.studio?.narrow,editing]);
  const layer=useMemo(()=>effectiveLayout(current,useOverrides),[current.studio,useOverrides]);
  const rules=useMemo(()=>studioStyles(scope,page,layer,narrow,editing),[scope,page,layer,narrow,editing]);
  const latest = useRef(current);
  latest.current = current;
  const incomingProfile = useRef<PageAppearance | undefined>(undefined);
  const css = useMemo(
    () => styles(scope, current, registry),
    [scope, current, registry],
  );
  // Default rows have no style selectors to resolve. Keep the surrounding
  // controls registered, and register all cells before editing or applying fonts.
  const panelStyles = editing || Object.keys(current.fonts).length > 0 ||
    Object.keys(current.elements).length > 0 || Object.keys(current.layouts).length > 0;
  const scanLedger = page !== 'finance.overview' || panelStyles;
  const scanWallet = page === 'finance.cardFlow' && panelStyles;
  const plainWallet = page === 'finance.cardFlow' && !panelStyles && !current.toolbarOrder?.length &&
    !Object.keys(current.header?.fonts ?? {}).length && !Object.keys(current.header?.elements ?? {}).length;
  const refresh = useCallback(() => {
    if (!additionalPages[page]&&surface.current) setRegistry(scanPage(surface.current, page, scanLedger, scanWallet));
  }, [page, scanLedger, scanWallet]);
  useLayoutEffect(() => {
    // No custom rules need measurements on a default wallet. Entering edit
    // mode still registers the live controls before showing the inspector.
    if (plainWallet||additionalPages[page]) return;
    refresh();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(surface.current!, { subtree: true, childList: true });
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
    };
  }, [refresh,plainWallet]);
  useEffect(() => {
    const value = readAppearance(user, page);
    if (!editing) {
      setSaved(value);
      init(value);
    } else incomingProfile.current = value;
  }, [user.pageAppearance, user.financeToolbarOrder, user.financeToolbarOrderRevision, user.financeHeaderAppearance, page]);
  // Typography may need more height, especially in small summary/field boxes.
  // Grow only after typography changes; intentional manual height edits still scroll.
  useLayoutEffect(() => {
    if (!editing || !freePlacement || !fitPasses.current) return;
    const frame = requestAnimationFrame(() => {
      if (!editingRef.current) return;
      fitPasses.current--;
      const reg = registryRef.current;
      if (!reg) return;
      const layouts: PageAppearance["layouts"] = { ...latest.current.layouts };
      let changed = false;
      for (const [zone, savedFrames] of Object.entries(layouts).sort(
        ([a], [b]) => Number(a === "main") - Number(b === "main"),
      )) {
        if (isFlowZone(reg, zone)) continue;
        let frames = { ...savedFrames };
        for (const box of reg.boxes.filter((b) => b.zone === zone)) {
          const f = frames[box.id],
            el = box.element;
          if (f && f.h < 5000 && el.scrollHeight > el.clientHeight + 1) {
            frames = placeFrame(frames, box.id, {
              ...f,
              h: Math.min(5000, f.h + el.scrollHeight - el.clientHeight + 2),
            });
            changed = true;
          }
        }
        layouts[zone] = frames;
      }
      if (changed) setDraft((old) => ({ ...old, layouts }));
      else fitPasses.current = 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, editing]);
  const selectedBox = registry?.boxes.find((b) => b.id === selected?.id),
    selectedText = registry?.texts.find((t) => t.id === selected?.id);
  const selectedElement = selectedBox?.element || selectedText?.element;
  const selectedRegion = selectedBox || registry?.boxes.slice().reverse().find(b => selectedElement && b.element.contains(selectedElement));
  useLayoutEffect(() => {
    if (!precise || !selectedElement || !host.current) {
      setBounds(null);
      return;
    }
    const update = () => {
      const r = selectedElement.getBoundingClientRect(),
        h = host.current!.getBoundingClientRect();
      const ratio=h.width/host.current!.offsetWidth || 1;
      setBounds({
        left: (r.left - h.left)/ratio,
        top: (r.top - h.top)/ratio,
        width: r.width/ratio,
        height: r.height/ratio,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(selectedElement);
    observer.observe(host.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [precise, selectedElement, css,rules]);
  const patchElement = (
    id: string,
    patch: Record<string, number | undefined>,
  ) => {
    if ("fontSize" in patch || "lineHeight" in patch) fitPasses.current = 4;
    if (draft.header && selectedElement?.closest('.finance-header,.fo-controls')) {
      setDraft(old => ({ ...old, header: { ...old.header!,
        elements: { ...old.header!.elements, [id]: { ...old.header!.elements[id], ...patch } } } }));
      return;
    }
    setDraft((old) => ({
      ...old,
      elements: { ...old.elements, [id]: { ...old.elements[id], ...patch } },
    }));
  };
  const frameFor = (id: string) => {
    const reg = registryRef.current,
      box = reg?.boxes.find((b) => b.id === id);
    if (!reg || !box) return null;
    return {
      box,
      frames: latest.current.layouts[box.zone] && !isFlowZone(reg, box.zone)
        ? completeFrames(
            latest.current.layouts[box.zone],
            measureZone(reg, box.zone),
          )
        : measureZone(reg, box.zone),
      width: reg.zones.get(box.zone)!.getBoundingClientRect().width,
      scale: layoutScale(reg.zones.get(box.zone)!),
    };
  };
  const updateFrame = (id: string, change: Partial<BoxFrame>) => {
    if (!freePlacement) return;
    const data = frameFor(id);
    if (!data || isFlowZone(registryRef.current, data.box.zone)) return;
    const next = { ...data.frames[id], ...change };
    next.w = Math.max(0.04, Math.min(1, next.w));
    next.h = Math.min(5000, Math.max(40, next.h));
    setDraft((old) => ({
      ...old,
      layouts: {
        ...old.layouts,
        [data.box.zone]: placeFrame(data.frames, id, next),
      },
    }));
  };
  const swapToolbar = (from: string, to: string) => {
    const zone = from.startsWith('bank-filter-') ? 'bank-filters' : 'finance-toolbar';
    const field = zone === 'bank-filters' ? 'bankFilterOrder' : 'toolbarOrder';
    const boxes = registryRef.current!.boxes;
    const row = boxes.find(b => b.id === from)?.element.parentElement;
    const ids = boxes.filter(b => b.zone === zone && b.element.parentElement === row)
      .map((b) => b.id);
    setDraft((old) => {
      const order = [
        ...(old[field] || []).filter((id) => ids.includes(id)),
        ...ids.filter((id) => !old[field]?.includes(id)),
      ];
      const a = order.indexOf(from),
        b = order.indexOf(to);
      if (a < 0 || b < 0) return old;
      order.splice(b, 0, order.splice(a, 1)[0]);
      return { ...old, [field]: zone === 'finance-toolbar' ? updateFinanceToolbarRow(old.toolbarOrder, order) : order };
    });
  };
  const directDrag = (event: React.PointerEvent) => {
    if (!editing || saving || event.button !== 0) return;
    const row = (event.target as Element).closest<HTMLElement>('.finance-button-row,.finance-header--compact .finance-header-actions,.br-filters');
    if (!row) {
      const target = event.target as Element;
      if (target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
      const box = target.closest<HTMLElement>('[data-ve-box]');
      if (!box || window.innerWidth <= 850) return;
      const data = frameFor(box.dataset.veBox!);
      if (!data || !registryRef.current) return;
      gestureCleanup.current?.();
      const before = clone(latest.current);
      const animations = new Map<HTMLElement, Animation>();
      const peers = registryRef.current.boxes.filter(b => b.zone === data.box.zone && b.id !== data.box.id);
      suppressClick.current = false;
      gestureCleanup.current = dragBox(event, {
        source: box, zone: registryRef.current.zones.get(data.box.zone)!, id: data.box.id,
        frames: data.frames, origin: (data.box.zone === 'main' ? registryRef.current.origin : 0) - registryRef.current.zones.get(data.box.zone)!.scrollTop,
        free: freePlacement && !isFlowZone(registryRef.current, data.box.zone),
        activate: () => {
          suppressClick.current = true;
          setSelected(null);
          setMessage('直接拖动调整位置；保存布局后生效');
        },
        preview: frames => {
          if (!editingRef.current || pageRef.current !== page) return;
          const rects = peers.map(b => b.element.getBoundingClientRect());
          animations.forEach(a => a.cancel()); animations.clear();
          flushSync(() => setDraft(old => ({ ...old, layouts: { ...old.layouts, [data.box.zone]: frames } }), 'drag.'+event.timeStamp));
          if (!freePlacement && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            peers.forEach((b, i) => {
              const after = b.element.getBoundingClientRect(), old = rects[i];
              animations.set(b.element, b.element.animate([
                {transform:`translate(${(old.left-after.left)/data.scale}px,${(old.top-after.top)/data.scale}px)`}, {transform:'translate(0,0)'},
              ], {duration:160,easing:'cubic-bezier(0.23,1,0.32,1)'}));
            });
          }
        },
        finish: commit => {
          animations.forEach(a => a.cancel());
          if (!commit && editingRef.current && pageRef.current === page) setDraft(before);
        },
      });
      return;
    }
    const bank = row.classList.contains('br-filters');
    const field = bank ? 'bankFilterOrder' : 'toolbarOrder';
    gestureCleanup.current?.();
    suppressClick.current = false;
    gestureCleanup.current = dragRow(event, {
      row,
      selector: bank ? 'button[data-bank-filter]' : '[data-finance-button]',
      key: el => bank ? `bank-filter-${el.dataset.bankFilter}` : `toolbar-${el.dataset.financeButton}`,
      activate: () => {
        suppressClick.current = true;
        setSelected(null);
        setMessage('拖动按钮，其他按钮自动让位；保存布局后生效');
      },
      finish: order => {
        if (order && editingRef.current && pageRef.current === page) setDraft(old => ({
          ...old, [field]: bank ? order : updateFinanceToolbarRow(old.toolbarOrder, order),
        }));
      },
    });
  };
  const beginDrag = (event: React.PointerEvent, resize = false) => {
    if (!editing || !selectedBox || saving || event.button !== 0 || window.innerWidth <= 850) return;
    if (resize && (!freePlacement || isFlowZone(registryRef.current, selectedBox.zone))) return;
    event.preventDefault();
    event.stopPropagation();
    const data = frameFor(selectedBox.id);
    if (!data) return;
    gestureCleanup.current?.();
    const before = clone(latest.current);
    const fixed = !freePlacement || isFlowZone(registryRef.current, data.box.zone) || ['finance-toolbar', 'bank-filters'].includes(data.box.zone);
    const start = data.frames[selectedBox.id],
      x = event.clientX,
      y = event.clientY,
      id = selectedBox.id;
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    let ended = false;
    let target: string | null = null;
    const zoneRect = registryRef
      .current!.zones.get(data.box.zone)!
      .getBoundingClientRect();
    const origin = (data.box.zone === "main" ? registryRef.current!.origin : 0) - registryRef.current!.zones.get(data.box.zone)!.scrollTop;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId || ended || !editingRef.current || pageRef.current !== page) return;
      e.preventDefault();
      if (fixed) {
        const px = (e.clientX - zoneRect.left) / data.width;
        const py = (e.clientY - zoneRect.top)/data.scale - origin;
        target =
          Object.entries(data.frames).find(
            ([key, f]) =>
              key !== id &&
              px >= f.x &&
              px <= f.x + f.w &&
              py >= f.y &&
              py <= f.y + f.h,
          )?.[0] || null;
        setDropTarget(target);
        return;
      }
      const dx = (e.clientX - x) / data.width,
        dy = (e.clientY - y)/data.scale;
      const next = resize
        ? {
            ...start,
            w: Math.max(
              Math.min(140 * data.scale / data.width, 1),
              Math.min(1 - start.x, start.w + dx),
            ),
            h: Math.min(5000, Math.max(48, start.h + dy)),
          }
        : { ...start, x: start.x + dx, y: start.y + dy };
      setDraft((old) => ({
        ...old,
        layouts: {
          ...old.layouts,
          [data.box.zone]: placeFrame(data.frames, id, next),
        },
      }), 'drag.'+event.timeStamp);
    };
    const finish = (commit = false) => {
      if (ended) return;
      ended = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', pointerCancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', keydown, true);
      element.removeEventListener('lostpointercapture', cancel);
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
      if (gestureCleanup.current === cancel) gestureCleanup.current = null;
      setDropTarget(null);
      if (!editingRef.current || pageRef.current !== page) return;
      if (!commit) { setDraft(before); return; }
      if (fixed && target) {
        const destination = target;
        if (['finance-toolbar', 'bank-filters'].includes(data.box.zone)) swapToolbar(id, destination);
        else
          setDraft((old) => ({
            ...old,
            layoutMode: isFlowZone(registryRef.current, data.box.zone) ? old.layoutMode : "swap",
            layouts: {
              ...old.layouts,
              [data.box.zone]: swapFrames(data.frames, id, destination),
            },
          }));
      }
    };
    const up = (e: PointerEvent) => { if (e.pointerId === event.pointerId) finish(true); };
    const cancel = () => finish();
    const pointerCancel = (e: PointerEvent) => { if (e.pointerId === event.pointerId) cancel(); };
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canHandleLayoutKey(e)) { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    gestureCleanup.current = cancel;
    window.addEventListener('pointermove', move, {passive:false});
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', pointerCancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', keydown, true);
    element.addEventListener('lostpointercapture', cancel);
  };
  const block = (event: React.SyntheticEvent) => {
    if (editing) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const pick = (event: React.MouseEvent) => {
    if (suppressClick.current) {
      event.preventDefault(); event.stopPropagation(); suppressClick.current = false; return;
    }
    if (!editing) return;
    block(event);
    const el = event.target as HTMLElement;
    if (original||saving) return;
    if(!precise){
      const id=el.closest<HTMLElement>('[data-studio-module]')?.dataset.studioModule??'';
      select(id || currentView?.id || '');setFine(true);
      return;
    }
    const text = el.closest<HTMLElement>("[data-ve-text]"),
      box = el.closest<HTMLElement>("[data-ve-box]");
    if (text && !event.altKey)
      setSelected({ kind: "text", id: text.dataset.veText! });
    else if (box) setSelected({ kind: "box", id: box.dataset.veBox! });
  };
  const confirm = async () => {
    // A page can be left and reopened while its previous write is still pending.
    // Matching the page name alone must not let that write close a new draft.
    const epoch = ++saveEpoch.current;
    setSaving(true);
    setMessage("");
    try {
      const value=normalizeAppearance(draft);
      const committed = await saveAppearance(user.id,page,value,saved);
      if (saveEpoch.current !== epoch) return;
      setSaved(clone(committed ?? incomingProfile.current ?? value));
      setEditing(false);
      setSelected(null);
      setSavedUntil(Date.now() + 2400);
      requestAnimationFrame(()=>entry.current?.focus({preventScroll:true}));
    } catch (error) {
      if (saveEpoch.current !== epoch) return;
      setMessage(
        error instanceof Error ? error.message : "保存失败，预览仍保留，请重试",
      );
    } finally {
      if (saveEpoch.current === epoch) setSaving(false);
    }
  };
  const resetLayout = () => {
    gestureCleanup.current?.();
    gestureCleanup.current = null;
    freeLayouts.current = {};
    fitPasses.current = 0;
    suppressClick.current = false;
    setSelected(null);
    setDropTarget(null);
    setDraft(old => resetPageLayout(old));
    setMessage("已预览整页默认布局；文字样式和共享顶栏保留，点击保存布局后生效");
    requestAnimationFrame(refresh);
  };
  const reset = () => {
    if (!selected || !registry || !surface.current) return;
    const id = selectedRegion?.id || selected.id;
    const next = resetRegionAppearance(draft, id);
    if (selectedRegion) {
      const {zone} = selectedRegion;
      if (['finance-toolbar','bank-filters'].includes(zone)) {
        const field = zone === 'finance-toolbar' ? 'toolbarOrder' : 'bankFilterOrder';
        const defaults = registry.boxes.filter(b=>b.zone === zone &&
          b.element.parentElement === selectedRegion.element.parentElement).map(b=>b.id);
        const order = [...(next[field] || []).filter(key=>defaults.includes(key)), ...defaults.filter(key=>!next[field]?.includes(key))].filter(key=>key !== id);
        order.splice(defaults.indexOf(id),0,id);
        next[field] = zone === 'finance-toolbar' ? updateFinanceToolbarRow(draft.toolbarOrder, order) : order;
      } else if (next.layouts[zone] && isFlowZone(registry, zone)) {
        next.layouts[zone] = restoreFlowItem(frameFor(id)!.frames, id,
          registry.boxes.filter(b => b.zone === zone).map(b => b.id));
      } else if (next.layouts[zone]) {
        const frames = frameFor(id)!.frames;
        // Measure the original flow synchronously; restore the stylesheet before paint.
        // Other regions keep their exact saved frames in the final preview.
        const naturalValue = clone(next);
        delete naturalValue.layouts[zone];
        const sheet = host.current!.querySelector('style')!;
        const preview = document.createElement('style');
        let natural: BoxFrame | undefined;
        try {
          sheet.sheet!.disabled = true;
          preview.textContent = styles(scope,naturalValue,registry);
          document.head.appendChild(preview);
          natural = measureZone(scanPage(surface.current,page),zone)[id];
        } finally { preview.remove(); sheet.sheet!.disabled = false; }
        if (Object.keys(frames).length === 1) delete next.layouts[zone];
        else if (natural) next.layouts[zone] = restoreRegionFrame(frames,id,natural);
      }
      setSelected({kind:'box',id});
    }
    // Do not allow toggling free placement to resurrect this region's old draft.
    freeLayouts.current = resetRegionAppearance({...draft,layouts:freeLayouts.current},id).layouts;
    for (const zone of Object.keys(freeLayouts.current)) {
      if (freeLayouts.current[zone][id]) {
        const frames = {...freeLayouts.current[zone]}; delete frames[id];
        if (Object.keys(frames).length) freeLayouts.current[zone] = frames;
        else delete freeLayouts.current[zone];
      }
    }
    setDraft(next);
    setMessage(`已预览「${selectedRegion?.label || selectedText?.label || '当前文字'}」默认设置；原位置被占用时会避让。整页复原请用恢复整页布局；保存布局后生效`);
    requestAnimationFrame(refresh);
  };
  const selectedStyle = selected ? (draft.header && selectedElement?.closest('.finance-header,.fo-controls')
    ? draft.header.elements[selected.id] : draft.elements[selected.id]) : undefined;
  const geometry = selectedBox ? frameFor(selectedBox.id) : null;
  const selectedFlow = !!selectedBox && isFlowZone(registry, selectedBox.zone);
  const textFont = selectedElement
    ? parseFloat(getComputedStyle(selectedElement).fontSize)
    : 16;
  const field = (
    name: string,
    value: number | undefined,
    onChange: (value: number | undefined) => void,
    min: number,
    max: number,
    step = 1,
  ) => (
    <NumberControl
      name={name}
      value={value}
      onChange={onChange}
      min={min}
      max={max}
      step={step}
    />
  );
  const cancel=()=>{
    if(saving)return;
    gestureCleanup.current?.();gestureCleanup.current=null;
    const latest = incomingProfile.current ?? saved;
    setEditing(false);setSaved(latest);init(latest);toggle(false);setSelected(null);setMessage('');
    requestAnimationFrame(()=>entry.current?.focus({preventScroll:true}));
  };
  const resetFull=()=>{
    setPosition(false);select('');setSelected(null);freeLayouts.current={};
    if(narrow&&separate){
      setDraft(old=>({...old,studio:{base:old.studio?.base}}));
    }else{
      setDraft(old=>({...emptyAppearance(),layoutRevision:old.layoutRevision,toolbarOrder:old.toolbarOrder,header:old.header}));
      setSeparate(false);
    }
    setMessage('已预览默认设置，保存后生效');
  };
  const travel=(go:()=>void)=>{if(!saving){toggle(false);go();setMessage('')}};
  useLayoutEffect(()=>{
    if(!editing)return;
    const wrap=host.current!,main=wrap.closest('main');
    const before=main?.scrollTop;
    if(main)main.scrollTop=0;
    toolbar.current?.querySelector<HTMLButtonElement>('[data-studio-width=actual]')?.focus({preventScroll:true});
    return ()=>{if(main)main.scrollTop=before??0};
  },[editing]);
  useEffect(()=>{
    if(!editing)return;
    const key=(e:KeyboardEvent)=>{
      if(!canHandleLayoutKey(e))return;
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cancel();return}
      if((e.ctrlKey||e.metaKey)&&['y','z'].includes(e.key.toLowerCase())){
        e.preventDefault();e.stopImmediatePropagation();travel(e.shiftKey||e.key.toLowerCase()==='y'?redo:undo);
      }
      if(e.key==='Tab'&&host.current){
        const items=Array.from<HTMLElement>(host.current.querySelectorAll<HTMLElement>('input,button,select,[tabindex="0"]'))
          .filter(n=>!n.closest('.ve-surface')&&!n.matches(':disabled')&&n.getClientRects().length&&n.tabIndex>=0);
        if(!items.length)return;
        const i=items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();e.stopImmediatePropagation();
        items[(i+(e.shiftKey?-1:1)+items.length)%items.length].focus();
      }
    };
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  },[editing,saving,saved,undo,redo]);
  // Keep the original toolbar width when editing a wrapping job/activity header.
  // The preview consumes no clicks; this is the same inline control, made inert.
  const previewEntry = page.startsWith('work.') || page === 'assistantActivity';
  const editButton = (
    <button type="button" ref={entry} className="studio-entry" aria-label="编辑布局" disabled={editing} aria-hidden={editing || undefined} onClick={()=>{
      setSavedUntil(0);
      incomingProfile.current = undefined;
      freeLayouts.current=saved.layoutMode==='free'?clone(saved).layouts:{};
      init(clone(saved));setMessage('');setFine(false);setPosition(false);select(undefined);toggle(false);choose('actual');setOverview(true);
      setSeparate(!!saved.studio?.narrow);setEditing(true);
    }}>
      {savedUntil ? <Check size={16}/> : <Settings2 size={16}/>}
      <span className="inline-grid place-items-center">
        <span className="col-start-1 row-start-1" style={{visibility:savedUntil?'hidden':undefined}}>编辑布局</span>
        {!!savedUntil && <span className="col-start-1 row-start-1">已保存</span>}
      </span>
    </button>
  );
  return (
    <div
      className="ve-host"
      ref={host}
      data-testid="appearance-editor"
      data-section-label={page==='ub.cost'?'时间成本':page==='ub.simulation'?'生活模拟':studioFor(page).label}
      data-studio-editing={editing?'true':undefined}
      data-studio-fit={editing?String(overview):undefined}
      data-studio-comparing={editing&&original?'true':undefined}
      data-page={page}
      data-finance-card-palette={page === "finance.overview" ? current.cardPalette || "classic" : undefined}
    >
      <span className="sr-only" role="status">{savedUntil ? '已保存此页面的布局' : ''}</span>
      <div ref={toolbar} className="ve-toolbar" role="region" aria-label="页面布局编辑" data-inline-edit={(!editing && editSlot) ? true : undefined}>
        <span className="ve-message" role={editing||message?"status":undefined} aria-live="polite">
          {message}
        </span>
        {editing ? <StudioBar page={page} title={currentView?.label} width={width} choose={v=>{choose(v);setOverview(true)}} original={original} toggle={()=>toggle(!original)}
          dirty={history[0]} history={history} cancel={cancel} save={confirm} saving={saving}
          undo={()=>travel(undo)} redo={()=>travel(redo)} /> : !editSlot && editButton}
        {editSlot && (!editing || previewEntry) && createPortal(editButton, editSlot)}
      </div>
      <style>{css}</style>
      <style>
        {rules}
        {editing&&!original&&!precise&&modules.some(m=>m.id===moduleId&&!m.view)
          ? scope+' [data-studio-module="'+moduleId+'"]{outline:2px solid var(--studio-tint)!important;outline-offset:-2px}' : ''}
        {dropTarget
          ? `${scope} [data-ve-box="${dropTarget}"]{outline:2px solid var(--studio-tint)!important;outline-offset:-2px}`
          : ""}
      </style>
      <div className="ve-stage" tabIndex={editing?0:undefined} role={editing?"region":undefined}
        aria-label={editing?"页面预览，可用左右方向键平移":undefined}>
      <div
        id={`ve-${uid}`}
        ref={surface}
        data-page={page}
        data-density={current.density ?? globalDensity}
        data-page-density={current.density}
        data-studio-narrow={narrow?'true':undefined}
        data-studio-selected={editing&&!original&&!precise?moduleId:undefined}
        className={['ve-surface',editing?'ve-studio-preview':'',precise?'ve-is-editing':''].join(' ')}
        data-ve-panel-styles={panelStyles ? 'true' : undefined}
        data-ve-custom-main={current.layouts.main ? 'true' : undefined}
        data-ve-custom-operations={Object.keys(current.layouts).some(zone => /^summary-0\.operations\.\d+$/.test(zone)) ? 'true' : undefined}
        onClickCapture={pick}
        onDoubleClickCapture={block}
        onSubmitCapture={block}
        onChangeCapture={block}
        onKeyDownCapture={(event) => {
          if (event.key !== "Tab") block(event);
        }}
        onPointerDownCapture={(event)=>{
          if(!editing)return;
          if(precise)directDrag(event);
          event.stopPropagation();
          if(event.pointerType!=='touch')event.preventDefault();
        }}
        onMouseDownCapture={block} onDragStartCapture={block} onDropCapture={block}
        onBeforeInputCapture={block} onPasteCapture={block} onCutCapture={block}
        onContextMenuCapture={block} onPointerUpCapture={precise?undefined:block}
      >
        <AppearanceEditingContext.Provider value={precise}>{children}</AppearanceEditingContext.Provider>
      </div>
      </div>
      {editing&&<div className="studio-scale" role="group" aria-label="预览比例">
        <button type="button" aria-label="适应预览区域" aria-pressed={overview} onClick={()=>setOverview(true)}>全览 {percent}%</button>
        <button type="button" aria-label="实际大小" aria-pressed={!overview} onClick={()=>setOverview(false)}>实际大小</button>
        <span>{width==='actual'?'当前窗口':width==='narrow'?'1056 × 742':'1440 × 900'}</span>
      </div>}
      {precise && bounds && (
        <div
          className={`ve-selection ${selected?.kind === "text" ? "ve-text-selection" : ""}`}
          style={bounds}
        >
          {selectedBox && (
            <>
              <button
                type="button"
                title={
                  freePlacement && !selectedFlow
                    ? "拖动方框；方向键移动，Shift + 方向键调整大小"
                    : "拖到另一个方框上交换位置；方向键交换相邻方框"
                }
                className="ve-drag"
                onPointerDown={(event) => beginDrag(event)}
                onKeyDown={(e) => {
                  if (!e.key.startsWith("Arrow") || !geometry) return;
                  e.preventDefault();
                  if (
                    !freePlacement || selectedFlow ||
                    ['finance-toolbar', 'bank-filters'].includes(selectedBox.zone)
                  ) {
                    const f = geometry.frames[selectedBox.id];
                    const horizontal =
                      e.key === "ArrowLeft" || e.key === "ArrowRight";
                    const sign =
                      e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
                    const candidates = Object.entries(geometry.frames)
                      .filter(
                        ([id, r]) =>
                          id !== selectedBox.id &&
                          sign *
                            (horizontal
                              ? r.x + r.w / 2 - f.x - f.w / 2
                              : r.y + r.h / 2 - f.y - f.h / 2) >
                            0.001,
                      )
                      .sort(([, a], [, b]) => {
                        const distance = (r: BoxFrame) =>
                          Math.hypot(
                            (r.x + r.w / 2 - f.x - f.w / 2) * geometry.width,
                            r.y + r.h / 2 - f.y - f.h / 2,
                          );
                        return distance(a) - distance(b);
                      });
                    if (candidates[0] && ['finance-toolbar', 'bank-filters'].includes(selectedBox.zone))
                      swapToolbar(selectedBox.id, candidates[0][0]);
                    else if (candidates[0])
                      setDraft((old) => ({
                        ...old,
                        layoutMode: selectedFlow ? old.layoutMode : "swap",
                        layouts: {
                          ...old.layouts,
                          [selectedBox.zone]: swapFrames(
                            geometry.frames,
                            selectedBox.id,
                            candidates[0][0],
                          ),
                        },
                      }));
                    return;
                  }
                  const f = geometry.frames[selectedBox.id],
                    dx =
                      e.key === "ArrowLeft"
                        ? -8
                        : e.key === "ArrowRight"
                          ? 8
                          : 0,
                    dy =
                      e.key === "ArrowUp" ? -8 : e.key === "ArrowDown" ? 8 : 0;
                  updateFrame(
                    selectedBox.id,
                    e.shiftKey
                      ? { w: f.w + dx / geometry.width, h: f.h + dy }
                      : { x: f.x + dx / geometry.width, y: f.y + dy },
                  );
                }}
              >
                <Move size={15} />
                {selectedBox.label}
              </button>
              {freePlacement && !selectedFlow && !['finance-toolbar', 'bank-filters'].includes(selectedBox.zone) && (
                <button
                  type="button"
                  className="ve-resize"
                  title="拖动调整大小"
                  onPointerDown={(event) => beginDrag(event, true)}
                >
                  <Grip size={16} />
                </button>
              )}
            </>
          )}
        </div>
      )}
      {editing&&<StudioRail page={page} draft={current} change={setDraft} original={original||saving} narrow={narrow}
        separate={separate} setSeparate={next=>{
          if(!next&&draft.studio?.narrow)setDraft(old=>({...old,studio:{base:old.studio?.base}}));
          setSeparate(next);
        }} fine={fine} setFine={setFine} moduleId={moduleId}
        select={select} modules={modules} surface={surface} reset={resetFull} position={position} setPosition={setPosition}
        precision={additionalPages[page]?undefined:<div className="studio-precision">
          <p className="studio-help">点选文字或拖动方框。此处调整适用于所有宽度。{financeHeader?'财务顶栏的单项设置和排序跨财务页共用。':''}</p>
            <label className="ve-free-toggle">
              <input
                type="checkbox"
                checked={freePlacement}
                disabled={saving}
                onChange={(e) => {
                  const free = e.target.checked;
                  if (!free) freeLayouts.current = clone(draft).layouts;
                  setDraft((old) => ({
                    ...old,
                    layoutMode: free ? "free" : "swap",
                    layouts: free
                      ? Object.keys(old.layouts).some(zone => !isFlowZone(registry, zone))
                        ? old.layouts
                        : {...freeLayouts.current, ...old.layouts}
                      : Object.fromEntries(Object.entries(old.layouts).filter(([zone]) => isFlowZone(registry, zone))),
                  }));
                  setSelected(null);
                  setMessage(
                    free
                      ? "自由摆放：可移动和拉伸"
                      : "已预览自动排版：拖动方框互换位置",
                  );
                }}
              />
              自由摆放
            </label>
            <button type="button" disabled={saving} title="恢复本页所有方框的位置、大小和内部顺序，保留文字样式及共享顶栏；保存布局后生效" onClick={resetLayout}>
              <RotateCcw size={16} />恢复整页布局
            </button>
            <button type="button" disabled={saving || !selected} title={selected ? '仅恢复选中区域；原位置被占用时会放到空位。整页回到原样请用恢复整页布局' : '先点击文字、方框，或在设置面板中选择方框'} onClick={reset}>
              <RotateCcw size={16} />
              恢复当前区域
            </button>
              <label className="ve-field ve-select">
                <span>选择方框 / 项目</span>
                <SettingsSelect
                  aria-label="选择方框"
                  value={selected?.kind === "box" ? selected.id : ""}
                  onChange={(e) =>
                    setSelected(
                      e.target.value
                        ? { kind: "box", id: e.target.value }
                        : null,
                    )
                  }
                >
                  <option value="">请选择</option>
                  {registry?.boxes.map((box) => (
                    <option key={box.id} value={box.id}>
                      {box.zone === "main" ? "" : "↳ "}
                      {box.label}
                    </option>
                  ))}
                </SettingsSelect>
              </label>
              {selected && (
                <section className="ve-settings-section">
                  <h3>{selectedBox ? "当前方框" : "当前文字"}</h3>
                  <p className="ve-selected-label">
                    {selectedBox?.label || selectedText?.label}
                  </p>
                  {selectedFlow && <p>拖动调整顺序；卡片高度随展开内容自动变化。完成布局编辑后，点击卡片即可展开或收起。</p>}
                  {selectedBox &&
                    geometry &&
                    freePlacement && !selectedFlow &&
                    !['finance-toolbar', 'bank-filters'].includes(selectedBox.zone) && (
                      <>
                        <p>
                          {selectedBox.zone === "main"
                            ? "在本页面内容区内移动"
                            : "在所属区域内移动"}
                          。相邻项目会自动让位。
                        </p>
                        <div className="ve-fields">
                          {field(
                            "横向位置（px）",
                            Math.round(
                              geometry.frames[selectedBox.id].x *
                                geometry.width,
                            ),
                            (v) =>
                              updateFrame(selectedBox.id, {
                                x: (v ?? 0) / geometry.width,
                              }),
                            0,
                            Math.round(geometry.width),
                          )}
                          {field(
                            "纵向位置（px）",
                            Math.round(geometry.frames[selectedBox.id].y),
                            (v) => updateFrame(selectedBox.id, { y: v ?? 0 }),
                            0,
                            50000,
                          )}
                          {field(
                            "宽度（px）",
                            Math.round(
                              geometry.frames[selectedBox.id].w *
                                geometry.width,
                            ),
                            (v) =>
                              updateFrame(selectedBox.id, {
                                w: (v ?? 300) / geometry.width,
                              }),
                            40,
                            Math.round(geometry.width),
                          )}
                          {field(
                            "高度（px）",
                            Math.round(geometry.frames[selectedBox.id].h),
                            (v) => updateFrame(selectedBox.id, { h: v ?? 100 }),
                            40,
                            5000,
                          )}
                        </div>
                      </>
                    )}
                  <div className="ve-fields">
                    {field(
                      "字号（px）",
                      selectedStyle?.fontSize ?? Math.round(textFont),
                      (v) => patchElement(selected.id, { fontSize: v }),
                      10,
                      96,
                    )}
                    {field(
                      "行高（倍）",
                      selectedStyle?.lineHeight,
                      (v) => patchElement(selected.id, { lineHeight: v }),
                      1,
                      3,
                      0.1,
                    )}
                    {field(
                      "内边距（px）",
                      selectedStyle?.padding,
                      (v) => patchElement(selected.id, { padding: v }),
                      0,
                      80,
                    )}
                    {selectedBox &&
                      field(
                        "间距（px）",
                        selectedStyle?.gap,
                        (v) => patchElement(selected.id, { gap: v }),
                        0,
                        80,
                      )}
                  </div>
                  {selectedText && (
                    <button
                      type="button"
                      onClick={() => {
                        const box = registry?.boxes
                          .slice()
                          .reverse()
                          .find((b) =>
                            b.element.contains(selectedText.element),
                          );
                        if (box) setSelected({ kind: "box", id: box.id });
                      }}
                    >
                      选择文字所在方框
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((old) => {
                        if (old.header && selectedElement?.closest('.finance-header,.fo-controls')) {
                          const elements = { ...old.header.elements };
                          delete elements[selected.id];
                          return { ...old, header: { ...old.header, elements } };
                        }
                        const elements = { ...old.elements };
                        delete elements[selected.id];
                        return { ...old, elements };
                      })
                    }
                  >
                    恢复此项文字与间距
                  </button>
                </section>
              )}

        </div>}/>}
    </div>
  );
}
