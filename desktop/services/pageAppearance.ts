import type { User } from "../types";
import { isDisplayDensity, type DisplayDensity } from "./displayDensity";
import { financeWrite } from "./financeWriteQueue";
import { readCollection, profileEntries } from "./financeCatalog";
import { storageSetBatch } from "./storage";
import { db } from "./db";

// Stable template keys only. Never store a job name, record ID or search in a layout key.
export const workTemplates = ['all','salary','hourly','studio','business','sales','custom'] as const;
export type WorkLayoutView = 'main' | 'calendar' | 'history';
export function workAppearancePage(kind: typeof workTemplates[number], view: WorkLayoutView) {
  return view === 'main' ? `work.${kind}` as const : `work.${kind}.${view}` as const;
}
export const workAppearancePages = workTemplates.flatMap(kind =>
  (['main', 'calendar', 'history'] as const).map(view => workAppearancePage(kind, view)));

export const appearancePages = [
  'assistantActivity',
  'work.library',
  ...workAppearancePages,
  "dashboard",
  "finance.overview",
  "finance.transactions",
  "finance.planning",
  "finance.bankRewards",
  "finance.cardFlow",
  "ub.daily",
  "ub.archive",
  "ub.history",
  "ub.cost",
  "ub.simulation",
  "journal",
  "agenda",
  "habits",
  "bookshelf",
  "archives",
  "todo.board",
  "todo.checklist",
  "todo.reminders",
] as const;
export type AppearancePage = (typeof appearancePages)[number];
export type FontRole = "body" | "heading" | "value" | "auxiliary" | "control";
export interface ElementAppearance {
  fontSize?: number;
  lineHeight?: number;
  padding?: number;
  gap?: number;
}
/** Horizontal geometry is a fraction of the container; fonts and vertical geometry stay in CSS pixels. */
export interface BoxFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type LayoutSettings = {
  margin?: number;
  width?: number;
  gap?: number;
  padding?: number;
  row?: number;
  line?: number;
  split?: number;
  columns?: number;
  title?: number;
  heading?: number;
  body?: number;
  table?: number;
  auxiliary?: number;
  value?: number;
  control?: number;
  order?: number;
  size?: number;
  height?: number;
};
export const studioLimits: Record<keyof LayoutSettings, readonly [number, number]> = {
  margin: [0, 64],
  width: [50, 100],
  gap: [0, 40],
  padding: [0, 48],
  row: [0, 24],
  line: [1, 2.2],
  split: [15, 78],
  columns: [1, 6],
  title: [16, 48],
  heading: [12, 36],
  body: [11, 26],
  table: [11, 26],
  auxiliary: [10, 22],
  value: [12, 56],
  control: [11, 26],
  order: [0, 99],
  size: [25, 100],
  height: [48, 1200],
};
export type LayoutLayer = {
  page?: LayoutSettings;
  modules?: Record<string, LayoutSettings>;
};
const layers = ['base', 'narrow'] as const;
type Studio = Partial<Record<(typeof layers)[number], LayoutLayer>>;
export interface PageAppearance {
  version: 1;
  /** Absent inherits the global density. An explicit auto is a local choice. */
  density?: DisplayDensity;
  layoutRevision?: number;
  layoutMode?: "swap" | "free";
  toolbarOrder?: string[];
  bankFilterOrder?: string[];
  cardPalette?: "classic" | "soft";
  fonts: Partial<Record<FontRole, number>>;
  elements: Record<string, ElementAppearance>;
  layouts: Record<string, Record<string, BoxFrame>>;
  /** Sparse page-local adjustments. The narrow layer only stores explicit overrides. */
  studio?: Studio;
  /** Shared finance header draft; persisted once on User, not separately per tab. */
  header?: HeaderAppearance;
}
export type HeaderAppearance = Pick<PageAppearance, 'fonts' | 'elements'>;
export const emptyAppearance = (): PageAppearance => ({
  version: 1,
  fonts: {},
  elements: {},
  layouts: {},
});
const roles: FontRole[] = ["body", "heading", "value", "auxiliary", "control"];
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const numeric = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : undefined;
const keyOK = (key: string) =>
  /^[a-zA-Z0-9_.:-]{1,160}$/.test(key) &&
  !["__proto__", "constructor", "prototype"].includes(key);

const studioFields = Object.keys(studioLimits) as (keyof LayoutSettings)[];
function layoutSettings(raw: unknown): LayoutSettings | undefined {
  if (!record(raw)) return;
  const result: LayoutSettings = {};
  for (const field of studioFields) {
    if (!Object.hasOwn(raw, field)) continue;
    const n = numeric(raw[field], ...studioLimits[field]);
    if (n !== undefined) result[field] = field === 'order' || field === 'columns' ? Math.round(n) : n;
  }
  return Object.keys(result).length ? result : undefined;
}

function layoutLayer(...sources: unknown[]): LayoutLayer {
  const result: LayoutLayer = {};
  for (const source of sources) {
    if (!record(source)) continue;
    const page = layoutSettings(source.page);
    if (page) result.page = { ...result.page, ...page };
    if (!record(source.modules)) continue;
    for (const [id, raw] of Object.entries(source.modules).slice(0, 250)) {
      if (!keyOK(id) || Object.hasOwn(Object.prototype, id)) continue;
      const settings = layoutSettings(raw);
      if (!settings) continue;
      const modules = result.modules ??= {};
      modules[id] = { ...modules[id], ...settings };
    }
  }
  return result;
}

/** Merge only matching scopes. Page inheritance belongs to the stylesheet. */
export function effectiveLayout(value: PageAppearance, narrow: boolean): LayoutLayer {
  return layoutLayer(value.studio?.base, narrow && value.studio?.narrow);
}

function normalizeStudio(raw: unknown): Studio | undefined {
  if (!record(raw)) return;
  const result: Studio = {};
  for (const name of layers) {
    const layer = layoutLayer(raw[name]);
    if (layer.page || layer.modules) result[name] = layer;
  }
  return result.base || result.narrow ? result : undefined;
}

export const stableAppearanceKey = (text: string) => {
  let hash = 2166136261;
  for (const ch of text) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
};
export function normalizeAppearance(raw: unknown): PageAppearance {
  const result = emptyAppearance();
  if (!record(raw) || raw.version !== 1) return result;
  if (isDisplayDensity(raw.density)) result.density = raw.density;
  const studio = normalizeStudio(raw.studio);
  if (studio) result.studio = studio;
  if (raw.cardPalette === "soft" || raw.cardPalette === "classic") result.cardPalette = raw.cardPalette;
  if (record(raw.header)) result.header = normalizeHeaderAppearance(raw.header);
  if ([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].includes(raw.layoutRevision as number))
    result.layoutRevision = raw.layoutRevision as number;
  if (raw.layoutMode === "swap" || raw.layoutMode === "free")
    result.layoutMode = raw.layoutMode;
  if (Array.isArray(raw.toolbarOrder))
    result.toolbarOrder = [
      ...new Set(
        raw.toolbarOrder.filter(
          (id): id is string => typeof id === "string" && keyOK(id),
        ),
      ),
    ].slice(0, 30);
  if (Array.isArray(raw.bankFilterOrder))
    result.bankFilterOrder = [...new Set(raw.bankFilterOrder.filter(
      (id): id is string => typeof id === 'string' && keyOK(id),
    ))].slice(0, 30);
  if (record(raw.fonts))
    for (const role of roles) {
      const n = numeric(raw.fonts[role], 10, 96);
      if (n !== undefined) result.fonts[role] = n;
    }
  if (record(raw.elements))
    for (const [key, value] of Object.entries(raw.elements).slice(0, 2500)) {
      if (!keyOK(key) || !record(value)) continue;
      const style: ElementAppearance = {};
      for (const [name, min, max] of [
        ["fontSize", 10, 96],
        ["lineHeight", 1, 3],
        ["padding", 0, 80],
        ["gap", 0, 80],
      ] as const) {
        const n = numeric(value[name], min, max);
        if (n !== undefined) style[name] = n;
      }
      if (Object.keys(style).length) result.elements[key] = style;
    }
  if (record(raw.layouts))
    for (const [zone, frames] of Object.entries(raw.layouts).slice(0, 120)) {
      if (!keyOK(zone) || !record(frames)) continue;
      const accepted: Record<string, BoxFrame> = {};
      for (const [key, value] of Object.entries(frames).slice(0, 250)) {
        if (!keyOK(key) || !record(value)) continue;
        const x = numeric(value.x, 0, 1),
          y = numeric(value.y, 0, 50000),
          w = numeric(value.w, 0.04, 1),
          h = numeric(value.h, 28, 5000);
        if (
          x !== undefined &&
          y !== undefined &&
          w !== undefined &&
          h !== undefined
        )
          accepted[key] = { x: Math.min(x, 1 - w), y, w, h };
      }
      if (Object.keys(accepted).length) result.layouts[zone] = accepted;
    }
  return result;
}
export function normalizeHeaderAppearance(raw: unknown): HeaderAppearance {
  const normalized = normalizeAppearance({ version: 1,
    fonts: record(raw) ? raw.fonts : {}, elements: record(raw) ? raw.elements : {} });
  return { fonts: normalized.fonts, elements: Object.fromEntries(Object.entries(normalized.elements)
    .filter(([id]) => id.startsWith('text.header.') || id.startsWith('toolbar-') || id.startsWith('text.toolbar-'))) };
}
export function readFinanceHeaderAppearance(user: User): HeaderAppearance {
  if (user.financeHeaderAppearance) return normalizeHeaderAppearance(user.financeHeaderAppearance);
  // Existing users keep the overview header they already customized. This is a
  // read-only compatibility fallback: opening a tab never rewrites their profile.
  return normalizeHeaderAppearance(user.pageAppearance?.['finance.overview']);
}
export function readAppearance(user: User, page: AppearancePage) {
  const value = normalizeAppearance(user.pageAppearance?.[page]);
  if (page.startsWith('finance.')) {
    value.header = readFinanceHeaderAppearance(user);
    // Old profiles can have a row order on just one finance page. Read it for all
    // four tabs, preferring the overview when several old orders are present.
    const order = user.financeToolbarOrder ?? appearancePages
      .filter(key => key.startsWith('finance.'))
      .map(key => user.pageAppearance?.[key]?.toolbarOrder)
      .find(Array.isArray);
    if (order) {
      const buttons = normalizeAppearance({version: 1, toolbarOrder: order}).toolbarOrder || [];
      // Project existing preferences without rewriting the profile on navigation.
      // Subsequent manual rearrangements use the updated navigation order.
      const overview = buttons.indexOf('toolbar-overview');
      const assets = buttons.indexOf('toolbar-cardFlow');
      if (user.financeToolbarOrderRevision !== 2 && overview >= 0 && (assets < 0 || assets > overview)) {
        if (assets >= 0) buttons.splice(assets, 1);
        buttons.splice(overview, 0, 'toolbar-cardFlow');
      }
      value.toolbarOrder = buttons;
    }
  }
  if (page === 'finance.planning' && value.layoutRevision !== 2) {
    // Subscriptions now precede the other planning panels. Old absolute frames
    // otherwise cover this new section. Retire only obsolete outer geometry,
    // read-only; keep typography, child preferences and every other page.
    delete value.layouts.main;
    value.layoutRevision = 2;
  }
  // Version 6 already has the approved dashboard. Change only the two affected panels.
  if (page === "finance.overview" && value.layoutRevision === 6) {
    for (const [zone, frames] of Object.entries(value.layouts)) {
      if (zone === "bottom-2" || zone.startsWith("bottom-2.")) {
        delete value.layouts[zone];
        continue;
      }
      const asset = frames["asset-0"], recurring = frames["bottom-2"];
      delete frames["bottom-2"];
      if (asset && recurring && Math.abs(asset.x - recurring.x) < .001 &&
          Math.abs(asset.w - recurring.w) < .001 && recurring.y >= asset.y + asset.h - 1) {
        const expanded = {...asset, h: recurring.y + recurring.h - asset.y};
        if (!Object.entries(frames).some(([id, other]) => id !== "asset-0" && overlaps(expanded, other)))
          frames["asset-0"] = expanded;
      }
    }
    value.layoutRevision = 7;
  }
  if (page === "finance.overview" && value.layoutRevision === 7) {
    for (const [zone, frames] of Object.entries(value.layouts)) {
      if (zone === "bottom-1" || zone.startsWith("bottom-1.")) {
        delete value.layouts[zone];
        continue;
      }
      const expense = frames["bottom-0"], pending = frames["bottom-1"];
      delete frames["bottom-1"];
      if (expense && pending && Math.abs(expense.x - pending.x) < .001 &&
          Math.abs(expense.w - pending.w) < .001 && pending.y >= expense.y + expense.h - 1) {
        const expanded = {...expense, h: pending.y + pending.h - expense.y};
        if (!Object.entries(frames).some(([id, other]) => id !== "bottom-0" && overlaps(expanded, other)))
          frames["bottom-0"] = expanded;
      }
    }
    value.layoutRevision = 8;
  }
  if (page === "finance.overview" && value.layoutRevision === 9) {
    // Undo only the previous width redistribution in saved side-by-side geometry.
    const frames = value.layouts.main;
    const ids = ["bottom-0", "asset-0", "bottom-3", "metric-3"];
    if (frames && ids.every(id => frames[id])) {
      const group = ids.map(id => frames[id]);
      const aligned = group.every(f => Math.abs(f.y - group[0].y) < 1) &&
        group.slice(1).every((f,i) => f.x >= group[i].x + group[i].w - .001);
      if (aligned) {
        const share = group[3].w / 3;
        const candidates = group.map((f,i) => ({...f,x:f.x - i * share,w:i === 3 ? f.w * 2 : f.w - share}));
        if (candidates.every(candidate => candidate.w >= .04 && candidate.x >= 0 && !Object.entries(frames).some(([id,other]) => !ids.includes(id) && overlaps(candidate,other))))
          ids.forEach((id,i) => {frames[id] = candidates[i];});
      }
    }
    value.layoutRevision = 10;
  }
  if (page === "finance.overview" && value.layoutRevision === 8) value.layoutRevision = 10;
  if (page === "finance.overview" && value.layoutRevision === 10) {
    const frames = value.layouts.main;
    const subscription = frames?.["bottom-3"], budget = frames?.["metric-3"];
    if (subscription && budget && Math.abs(subscription.y - budget.y) < 1 &&
        budget.x >= subscription.x + subscription.w - .001) {
      const transfer = budget.w * .15;
      const wider = {...subscription, w: subscription.w + transfer};
      const narrower = {...budget, x: budget.x + transfer, w: budget.w - transfer};
      if (narrower.w >= .04 && !Object.entries(frames).some(([id, other]) =>
          !["bottom-3", "metric-3"].includes(id) && (overlaps(wider, other) || overlaps(narrower, other)))) {
        frames["bottom-3"] = wider;
        frames["metric-3"] = narrower;
      }
    }
    value.layoutRevision = 11;
  }
  if (page === "finance.overview" && value.layoutRevision === 11) {
    // The approved five-column arrangement replaces only old outer geometry.
    delete value.layouts.main;
    for (const zone of Object.keys(value.layouts))
      if (zone.startsWith("metric-5.")) delete value.layouts[zone];
    value.layoutRevision = 12;
  }
  if (page === "finance.overview" && value.layoutRevision === 12) {
    // This requested redesign combines income/budgets/goals and gives assets
    // two of five columns. Only the former five outer frames are obsolete;
    // let the responsive four-panel grid measure its new natural geometry.
    // Retain nested item order, typography and shared header preferences.
    // This is a read-only projection: the stored revision stays 12 until Save.
    delete value.layouts.main;
    value.layoutRevision = 13;
  }
  if (page === "finance.overview" && (value.layoutRevision === 13 || value.layoutRevision === 14)) {
    // The three main panels now follow the responsive subscription / spending / ledger order.
    // Keep nested layouts and typography. Opening this page does not write to the profile.
    delete value.layouts.main;
    value.layoutRevision = 15;
  }
  const revision = page === "finance.overview" ? 15 : 8;
  if (
    ["finance.overview", "ub.archive"].includes(page) &&
    value.layoutRevision !== revision
  ) {
    // These pages were rearranged by request. Keep typography, replace obsolete box geometry.
    value.layouts = {};
    value.layoutRevision = revision;
  }
  // Transfer only transaction-specific typography; unrelated overview controls retain their styles.
  if (page === "finance.overview" && (user.pageAppearance?.[page]?.layoutRevision ?? 0) < 14) {
    const legacy = normalizeAppearance(user.pageAppearance?.['finance.transactions']);
    for (const [key,styling] of Object.entries(legacy.elements)) {
      if (/^(?:text\.)?transactions-0(?:\.|$)/.test(key) && !value.elements[key]) value.elements[key] = styling;
    }
  }
  return value;
}
export function overlaps(a: BoxFrame, b: BoxFrame) {
  return (
    a.x < b.x + b.w - 0.001 &&
    a.x + a.w > b.x + 0.001 &&
    a.y < b.y + b.h - 1 &&
    a.y + a.h > b.y + 1
  );
}
/** Reset this page's box geometry/order, retaining text styles and shared toolbar settings. */
export function resetPageLayout(value: PageAppearance): PageAppearance {
  return {...value, layouts: {}, layoutMode: "swap"};
}
/** Clear only the selected region and its children; keep page-wide/shared settings. */
export function resetRegionAppearance(value: PageAppearance, id: string): PageAppearance {
  // The former standalone plans panel keeps its typography identity after it
  // joins income. Restoring the combined region also restores that child.
  const regions = id === 'structure-1' && value.layoutRevision === 13 ? [id, 'metric-3'] : [id];
  const belongs = (key: string) => regions.some(region => key === region || key.startsWith(`${region}.`) || key.startsWith(`text.${region}.`));
  const elements = (styles: PageAppearance['elements']) => Object.fromEntries(
    Object.entries(styles).filter(([key]) => !belongs(key)));
  return {...value, elements: elements(value.elements),
    ...(value.header ? {header:{...value.header,elements:elements(value.header.elements)}} : {}),
    layouts: Object.fromEntries(Object.entries(value.layouts).filter(([zone]) => !regions.some(region => zone.startsWith(`${region}.`))))};
}
/** Restore one box without moving any other region. Find free space if its old slot is occupied. */
export function restoreRegionFrame(frames: Record<string,BoxFrame>, id: string, natural: BoxFrame) {
  const next = {...natural};
  const others = Object.entries(frames).filter(([key])=>key !== id).map(([,f])=>f);
  for (let i=0;i<=others.length;i++) {
    const hits = others.filter(f=>overlaps(f,next));
    if (!hits.length) break;
    next.y = Math.max(...hits.map(f=>f.y+f.h)) + 12;
  }
  return {...frames,[id]:next};
}
/** Swap whole slots, preserving every position, size and gap. */
export function swapFrames(
  frames: Record<string, BoxFrame>,
  from: string,
  to: string,
) {
  if (from === to || !frames[from] || !frames[to]) return frames;
  return { ...frames, [from]: { ...frames[to] }, [to]: { ...frames[from] } };
}
/** Moving one card pushes intersecting cards down; no cards become hidden behind another. */
export function placeFrame(
  frames: Record<string, BoxFrame>,
  key: string,
  next: BoxFrame,
  gap = 12,
) {
  const result = Object.fromEntries(
    Object.entries(frames).map(([id, f]) => [id, { ...f }]),
  );
  result[key] = {
    ...next,
    x: Math.max(0, Math.min(1 - next.w, next.x)),
    y: Math.max(0, next.y),
  };
  const placed = [result[key]];
  for (const [id, f] of Object.entries(result)
    .filter(([id]) => id !== key)
    .sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x)) {
    for (let i = 0; i <= placed.length; i++) {
      const hit = placed.filter((other) => overlaps(f, other));
      if (!hit.length) break;
      f.y = Math.max(...hit.map((other) => other.y + other.h)) + gap;
    }
    placed.push(f);
  }
  return result;
}
/** Missing/dynamic cards are appended, never assigned another record's saved frame. */
export function completeFrames(
  saved: Record<string, BoxFrame>,
  measured: Record<string, BoxFrame>,
) {
  const result: Record<string, BoxFrame> = {};
  for (const [id, f] of Object.entries(measured))
    if (saved[id]) result[id] = { ...saved[id] };
  let bottom = Math.max(0, ...Object.values(result).map((f) => f.y + f.h));
  for (const [id, f] of Object.entries(measured))
    if (!result[id]) {
      result[id] = { ...f, y: Object.keys(result).length ? bottom + 12 : f.y };
      bottom = result[id].y + result[id].h;
    }
  return result;
}
// Compare normalized drafts by key. Rebuilding a module map in a different
// insertion order is not an edit. Arrays (toolbar and filter order) are ordered.
function sameFields(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((id, i) => id === b[i]);
  if (!record(a) || !record(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameFields(a[key], b[key]));
}

// The editor can stay open while an assistant changes another widget. Apply
// only fields the user changed relative to their draft's original snapshot.
function mergeLayoutEdits(
  current: LayoutLayer | undefined,
  initial: LayoutLayer | undefined,
  draft: LayoutLayer | undefined,
): LayoutLayer | undefined {
  const merge = (now?: LayoutSettings, before?: LayoutSettings, after?: LayoutSettings) => {
    const result = { ...now };
    for (const key of studioFields) {
      const previous = before?.[key], next = after?.[key], stored = now?.[key];
      if (previous === next) continue;
      if (stored !== previous && stored !== next)
        throw new Error('同一项布局已在其他地方修改。草稿已保留，取消后重新打开可查看最新设置。');
      if (next == null) delete result[key];
      else result[key] = next;
    }
    return result;
  };
  const page = merge(current?.page, initial?.page, draft?.page);
  const modules = { ...current?.modules };
  for (const id of new Set([...Object.keys(initial?.modules ?? {}), ...Object.keys(draft?.modules ?? {})])) {
    const next = merge(modules[id], initial?.modules?.[id], draft?.modules?.[id]);
    if (Object.keys(next).length) modules[id] = next;
    else delete modules[id];
  }
  const layer: LayoutLayer = {};
  if (Object.keys(page).length) layer.page = page;
  if (Object.keys(modules).length) layer.modules = modules;
  return layer.page || layer.modules ? layer : undefined;
}

export async function saveAppearance(
  userId: string,
  page: AppearancePage,
  value: PageAppearance,
  initial?: PageAppearance,
) {
  if (!appearancePages.includes(page)) throw new Error("不支持的布局页面");
  // Snapshot both inputs before waiting on the shared finance queue.
  const { header, toolbarOrder, studio, density, ...body } = normalizeAppearance(value);
  const { header: oldHeader, toolbarOrder: oldOrder, studio: oldStudio, density: oldDensity, ...oldBody } =
    initial ? normalizeAppearance(initial) : {};
  const changeDensity = !initial || density !== oldDensity;
  const changeBody = !initial || !sameFields(body, oldBody);
  const changeOrder = !initial || !sameFields(toolbarOrder, oldOrder);
  const changeHeader = !initial || !sameFields(header, oldHeader);
  const changedLayers = layers.filter(key => !initial || !sameFields(studio?.[key], oldStudio?.[key]));
  const finance = page.startsWith('finance.');
  return financeWrite(async () => {
    const user = readCollection<User>("chronos_users").find(
      (user) => user.id === userId,
    );
    if (!user) throw new Error("个人资料不存在");
    if (changeDensity || changeBody || changeOrder || changedLayers.length) {
      // A density or studio edit must not persist the compatibility projection from
      // readAppearance, including old geometry migrations and shared defaults.
      const stored = user.pageAppearance?.[page];
      const current = stored?.version === 1 ? stored : emptyAppearance();
      const next: PageAppearance = { ...(changeBody ? body : current) };
      if (changeBody) {
        if (page === 'finance.overview') next.layoutRevision = 15;
        if (page === 'ub.archive') next.layoutRevision = 8;
        if (page === 'finance.planning') next.layoutRevision = 2;
      }
      const localDensity = changeDensity ? density : current.density;
      if (localDensity !== undefined) next.density = localDensity;
      else delete next.density;
      if (changeBody || changeOrder || changedLayers.length) {
        const order = changeOrder ? toolbarOrder : current.toolbarOrder;
        if (order) next.toolbarOrder = order;
        else delete next.toolbarOrder;
        const merged: Studio = initial ? normalizeStudio(current.studio) ?? {} : {};
        for (const key of changedLayers) {
          const layer = initial ? mergeLayoutEdits(merged[key], oldStudio?.[key], studio?.[key]) : studio?.[key];
          if (layer) merged[key] = layer;
          else delete merged[key];
        }
        if (merged.base || merged.narrow) next.studio = merged;
        else delete next.studio;
      }
      user.pageAppearance = { ...user.pageAppearance, [page]: next };
    } else if (!finance || !changeHeader || !header) {
      return;
    }
    if (finance && changeHeader && header) user.financeHeaderAppearance = header;
    if (finance && changeOrder && toolbarOrder) {
      user.financeToolbarOrder = toolbarOrder;
      user.financeToolbarOrderRevision = 2;
    }
    await storageSetBatch(profileEntries(user));
    window.dispatchEvent(new CustomEvent("katanos:profile-changed"));
    db.autosave(userId);
    return readAppearance(user, page);
  });
}
