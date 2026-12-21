import { layoutScale } from './layoutPixels';
import type {
  AppearancePage,
  BoxFrame,
  FontRole,
} from "../../services/pageAppearance";
import { stableAppearanceKey as stableKey } from "../../services/pageAppearance";
export { stableAppearanceKey as stableKey } from "../../services/pageAppearance";

export interface EditableBox {
  id: string;
  label: string;
  element: HTMLElement;
  zone: string;
}
export interface EditableText {
  id: string;
  label: string;
  element: HTMLElement;
  role: FontRole;
}
export interface Registry {
  boxes: EditableBox[];
  texts: EditableText[];
  zones: Map<string, HTMLElement>;
  origin: number;
}
const heading = (el: HTMLElement) =>
  el.querySelector("h1,h2,h3,h4,legend")?.textContent?.trim();
const label = (el: HTMLElement) =>
  heading(el) ||
  el.getAttribute("aria-label") ||
  el.querySelector("span,dt,label")?.textContent?.trim() ||
  "内容";
const visible = (el: HTMLElement) =>
  el.getClientRects().length > 0 &&
  getComputedStyle(el).visibility !== "hidden" &&
  !el.closest(
    '[role="dialog"],.ub-modal,.br-detail-backdrop,[aria-hidden="true"]',
  );

/** Stable semantic keys, rather than amounts or DOM indexes in financial lists. */
export function scanPage(surface: HTMLElement, page: AppearancePage, scanLedger = true, scanWallet = true): Registry {
  const attributes = ['data-ve-box', 'data-ve-flat', 'data-ve-zone', 'data-ve-text', 'data-ve-role', 'data-ve-style', 'data-ve-typography'];
  const previous = surface.querySelectorAll<HTMLElement>(attributes.map(attr => `[${attr}]`).join(','));
  const retained = new Map<HTMLElement, Set<string>>();
  const mark = (el: HTMLElement, attr: string, value: string) => {
    let keys = retained.get(el);
    if (!keys) retained.set(el, keys = new Set());
    keys.add(attr);
    // Retain stable annotations so a rescan does not invalidate all saved CSS.
    if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
  };
  const boxes: EditableBox[] = [],
    texts: EditableText[] = [],
    zones = new Map<string, HTMLElement>([["main", surface]]);
  const add = (el: HTMLElement, id: string, name: string, zone = "main") => {
    if (!visible(el) || boxes.some((b) => b.element === el)) return;
    mark(el, 'data-ve-box', id);
    boxes.push({ id, label: name, element: el, zone });
  };
  const select = (selector: string, prefix: string, names?: string[]) =>
    surface
      .querySelectorAll<HTMLElement>(selector)
      .forEach((el, i) => add(el, `${prefix}-${i}`, names?.[i] || label(el)));
  if (page === "dashboard") {
    surface
      .querySelectorAll<HTMLElement>("[data-layout-box]")
      .forEach((el) =>
        add(el, el.dataset.layoutBox!, el.dataset.layoutLabel || label(el)),
      );
  } else if (page === "finance.overview") {
    surface
      .querySelectorAll<HTMLElement>(".finance-overview [data-layout-box]")
      .forEach((el) => add(el, el.dataset.layoutBox!, label(el)));
    select(".finance-overview > .ub-error", "finance-note", ["操作提示"]);
    // Older saved layouts used the same typography scope for budget and goal rows.
    const plans = surface.querySelector<HTMLElement>('.finance-overview .fo-income-plans');
    if (plans && visible(plans)) mark(plans, 'data-ve-style', 'metric-3');
  } else if (page === "finance.transactions")
    select(".finance-shell > .glass-panel", "transactions", ["交易明细"]);
  else if (page === "finance.planning") {
    // Keep the old semantic identities even when sections move in the DOM.
    for (const [selector, id, name] of [
      ['#finance-subscriptions', 'plan-3', '长期订阅'],
      ['#finance-budgets', 'plan-0', '预算'],
      ['#finance-goals', 'plan-1', '目标'],
      ['#finance-debts', 'plan-2', '债务'],
    ]) {
      const element = surface.querySelector<HTMLElement>(selector);
      if (element) add(element, id, name);
    }
  }
  else if (page === "finance.cardFlow") {
    select(".cf-workspace", "card-flow", ["资产"]);
  } else if (page === "finance.bankRewards") {
    select(".br-stats > article", "bank-stat");
    select(".br-toolbar", "bank-filter", ["奖励筛选"]);
    select(".br-table-frame", "bank-table", ["银行奖励记录"]);
  } else if (page === "ub.cost" || page === "ub.simulation") {
    select(".life-time-panel", "life-page", [page === "ub.cost" ? "时间与生活" : "生活模拟"]);
  } else {
    if (page === "ub.archive")
      surface
        .querySelectorAll<HTMLElement>(
          ".ub-page > .ub-tab-body > .ub-metrics > [data-layout-box], .ua-dashboard [data-layout-box], .ub-page > [data-layout-box=vehicle-payback], .ub-page > [data-layout-box=operating-targets]",
        )
        .forEach((el) => add(el, el.dataset.layoutBox!, label(el)));
    else select(".ub-page > .ub-tab-body > .ub-metrics > *", "metric");
    select(".ub-page > .ub-note,.ub-page > .ub-error", "period-note", [
      "统计说明",
      "操作提示",
    ]);
    if (page === "ub.daily") {
      select(".ub-split > form.ub-panel", "daily", ["每日记录"]);
      select(".ub-split > aside > .ub-panel", "daily-side", [
        "本日汇总",
        "关联财务支出",
      ]);
      // Notes now live below the summary, but retain their original form's
      // typography identity so moving them does not discard saved text sizes.
      const notes = surface.querySelector<HTMLElement>('.ub-daily-notes');
      if (notes && visible(notes)) mark(notes, 'data-ve-typography', 'daily-0');
    } else if (page === "ub.archive") {
      select(".ub-month-panel", "calendar", ["运营日历"]);
      select(".ub-period-overview", "summary", ["期间 / 当日概览"]);
    } else {
      select("[data-layout-box]", "history-control");
      select(".ub-history-results > section", "history-table", ["历史明细"]);
      select(".ub-history-results > aside", "history-detail", ["记录详情"]);
    }
  }
  const main = boxes.slice();
  const bankFilters = surface.querySelector<HTMLElement>('.br-filters');
  if (bankFilters) {
    zones.set('bank-filters', bankFilters);
    mark(bankFilters, 'data-ve-zone', 'bank-filters');
    bankFilters.querySelectorAll<HTMLElement>('button[data-bank-filter]').forEach(el =>
      add(el, `bank-filter-${el.dataset.bankFilter}`, `奖励筛选 · ${el.textContent?.trim()}`, 'bank-filters'),
    );
  }
  if (page.startsWith("finance.")) {
    const toolbar = surface.querySelector<HTMLElement>(".finance-header--compact, .finance-button-row");
    if (toolbar) {
      zones.set("finance-toolbar", toolbar);
      mark(toolbar, 'data-ve-zone', 'finance-toolbar');
      toolbar
        .querySelectorAll<HTMLElement>("[data-finance-button]")
        .forEach((el) =>
          add(
            el,
            `toolbar-${el.dataset.financeButton}`,
            `财务按钮 · ${el.textContent?.trim()}`,
            "finance-toolbar",
          ),
        );
    }
  }
  // Flatten structural wrappers only when main cards have a customized layout.
  for (const box of main)
    for (
      let el = box.element.parentElement;
      el && el !== surface;
      el = el.parentElement
    )
      if (!el.hasAttribute('data-asset-pane')) mark(el, 'data-ve-flat', '');
  const nested = (selector: string, children: string, name: string) =>
    surface.querySelectorAll<HTMLElement>(selector).forEach((container, i) => {
      if (!visible(container) || container.dataset.layoutSort) return;
      const parent = main.find((b) => b.element.contains(container));
      if (!parent) return;
      // The income list keeps its original key when new account columns or a
      // mounted manager add other .fo-projects containers earlier in the DOM.
      const zone = page === 'finance.overview' && parent.id === 'structure-1' && name === 'projects'
        ? 'structure-1.projects.0' : `${parent.id}.${name}.${i}`;
      zones.set(zone, container);
      mark(container, 'data-ve-zone', zone);
      container.querySelectorAll<HTMLElement>(children).forEach((el, j) => {
        const identity =
          el.dataset.layoutId ||
          el.querySelector("dt,.ub-field > span,h3")?.textContent?.trim() ||
          `${j}`;
        add(
          el,
          `${zone}.${stableKey(identity)}`,
          `${parent.label} · ${label(el)}`,
          zone,
        );
      });
    });
  nested(".ub-form-section > .ub-grid", ":scope > *", "fields");
  nested(".ub-summary-groups", ":scope > .ub-summary-row", "groups");
  nested(".ub-summary-items", ":scope > .ub-summary-item", "items");
  nested(".ua-core-grid", ":scope > article", "indicators");
  nested(".ua-details-grid", ":scope > article", "details");
  nested(".ua-operation-rows", ":scope > article", "operations");
  nested(".fo-projects", ":scope > .fo-project", "projects");
  nested(".fo-income-columns", ":scope > *", "income");
  nested(page === "ub.history" ? ".ub-history-results > aside .ub-grid" : ".ub-split > aside .ub-grid", ":scope > .ub-metric", "values");

  const counts = new Map<string, number>();
  const planning = page === 'finance.planning';
  // The previous subscription heading contained a paragraph before the rows.
  if (planning && surface.querySelector('#finance-subscriptions.finance-section-panel')) counts.set('plan-3.p.body', 1);
  const innerFirst = [...boxes].reverse();
  const textElements = Array.from(surface.querySelectorAll<HTMLElement>(
      "h1,h2,h3,h4,h5,h6,p,span,small,strong,b,button,a,label,input,select,textarea,th,td,dt,dd,li,time,legend,div",
    ));
  const ledger = !scanLedger && surface.querySelector('.ledger-books');
  // Hidden wallet nodes must not consume header style ordinals. The default
  // wallet needs its box registered but no per-cell annotations until editing.
  const wallet = (!scanWallet || page !== 'finance.cardFlow') && surface.querySelector('[data-asset-pane]');
  const movedHeader = surface.querySelector('.finance-header--overview');
  const movedFilters = movedHeader?.querySelector('.fo-header-filters');
  const movedPalette = movedHeader?.querySelector('.fo-header-palette');
  if (movedHeader && (movedFilters || movedPalette)) {
    // The controls moved visually beside Export. Preserve the old logical scan
    // order so existing text.header.* styles still target the same controls.
    const order = (el: HTMLElement) => movedFilters?.contains(el) ? 1 : movedPalette?.contains(el) ? 2 : movedHeader.contains(el) ? 0 : 3;
    textElements.sort((a, b) => order(a) - order(b));
  }
  let retainedProjectLabel = false;
  textElements.forEach((el) => {
      if ((wallet && wallet.contains(el)) || (ledger && ledger.contains(el))) return;
      if (el.closest('.finance-edit-slot')) return;
      if (movedFilters && movedPalette?.contains(el) && !retainedProjectLabel) {
        // The old controls included a standalone “归属项目” span. Reserve its
        // ordinal even though the new compact header omits that repeated label.
        const key = 'header.span.body';
        counts.set(key, (counts.get(key) || 0) + 1);
        retainedProjectLabel = true;
      }
      const control = el.matches("button,input,select,textarea");
      const direct = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
      );
      if (!direct && !control) return;
      // Collapsed creation forms used to be permanently visible before the lists.
      // Reserve their original ordinals so a saved row font stays with its row.
      const collapsedForm = planning && !!el.closest('[data-plan-entry-form][hidden]');
      if (el.closest("svg") || (!collapsedForm && !visible(el))) return;
      const box = innerFirst.find((b) => b.element.contains(el));
      const styleScope = el.closest<HTMLElement>('[data-ve-style],[data-ve-typography]');
      const scopeId = (styleScope && retained.get(styleScope)?.has('data-ve-typography') ? styleScope.dataset.veTypography
        : styleScope && retained.get(styleScope)?.has('data-ve-style') ? styleScope.dataset.veStyle : undefined) || box?.id || 'header';
      const tag = el.tagName.toLowerCase();
      const contentButton = el.closest("button[data-appearance-content]");
      const role: FontRole =
        control || (!!el.closest("button") && !contentButton)
          ? "control"
          : /^h[1-6]$/.test(tag)
            ? "heading"
            : el.matches("strong,b,dd,.ua-reading")
              ? "value"
              : el.matches("small,dt,label")
                ? "auxiliary"
                : "body";
      // Repeated date/table/list cells share a typography template across dates and filters.
      const repeated = el.closest(
        "td,th,.ub-day,.fo-rank > div,.fo-recurring-list > button,.br-table tbody tr",
      );
      let local: string;
      const compactControl = el.closest<HTMLElement>('.finance-header--compact [data-header-text]');
      const planText = planning && el.closest<HTMLElement>('[data-plan-new-text]');
      const dateOrdinal = el.closest('.finance-header--compact [data-finance-button="last30"]')
        && ({'自选时间':0, '上个月':1, '下个月':2}[el.getAttribute('aria-label') ?? '']);
      if (planText) {
        local = `plan.${planText.dataset.planNewText}.${tag}.${role}`;
      } else if (compactControl) {
        // New header controls must not consume the ordinal of a legacy control.
        local = `compact.${compactControl.dataset.headerText}.${tag}.${role}`;
      } else if (typeof dateOrdinal === 'number') {
        // The arrows now flank the date, but saved per-button fonts keep their old targets.
        local = `${scopeId}.${tag}.${role}.${dateOrdinal}`;
      } else if (repeated) {
        const parts: string[] = [];
        let node: HTMLElement | null = el;
        while (node && node !== repeated) {
          parts.unshift(
            `${node.tagName}:${Array.from(node.parentElement!.children).indexOf(node)}`,
          );
          node = node.parentElement;
        }
        // Dates used to occupy the first cell of every transaction row. Keep the
        // saved typography keys when the date moves above its group of merchants.
        const ledgerColumn = repeated.getAttribute('data-ledger-font-column');
        const cell = ledgerColumn === null
          ? `${repeated.tagName}.${repeated instanceof HTMLTableCellElement ? repeated.cellIndex : ""}`
          : `TD.${ledgerColumn}`;
        local = `repeat.${cell}.${parts.join(".")}.${role}`;
      } else {
        const base = `${scopeId}.${tag}.${role}`;
        const n = counts.get(base) || 0;
        counts.set(base, n + 1);
        local = `${base}.${n}`;
      }
      if (collapsedForm) return;
      const id = `text.${scopeId}.${stableKey(local)}`;
      const text =
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.textContent?.trim() ||
        tag;
      texts.push({ id, label: text.slice(0, 65), element: el, role });
    });
  // Apply text styles after collecting visibility/identity, avoiding a layout
  // read between every font-affecting attribute write on large transaction lists.
  for (const text of texts) {
    mark(text.element, 'data-ve-text', text.id);
    mark(text.element, 'data-ve-role', text.role);
  }
  for (const el of previous)
    for (const attr of attributes)
      if (el.hasAttribute(attr) && !retained.get(el)?.has(attr)) el.removeAttribute(attr);
  const rect = surface.getBoundingClientRect(), scale = layoutScale(surface);
  const fixed =
    page === "dashboard"
      ? "[data-layout-header]"
      : page.startsWith("finance")
        ? ".finance-header,.fo-controls,.br-page-header"
        : ".ub-page-title,.ub-tabs,.ua-navigation,.ub-page > .ub-tab-body > .ub-toolbar";
  const bottoms = Array.from(surface.querySelectorAll<HTMLElement>(fixed))
    .filter(visible)
    .map((el) => (el.getBoundingClientRect().bottom - rect.top)/scale + surface.scrollTop);
  const firstCardTop = Math.min(...main.map(b => (b.element.getBoundingClientRect().top - rect.top)/scale + surface.scrollTop));
  const origin = bottoms.length
    ? Math.min(Math.max(...bottoms) + 16, firstCardTop)
    : Math.min(
        ...main.map((b) => (b.element.getBoundingClientRect().top - rect.top)/scale + surface.scrollTop),
        0,
      );
  return { boxes, texts, zones, origin };
}
export function measureZone(
  registry: Registry,
  zone: string,
): Record<string, BoxFrame> {
  const container = registry.zones.get(zone);
  if (!container) return {};
  const rect = container.getBoundingClientRect(), scale = layoutScale(container),
    origin = zone === "main" ? registry.origin : 0;
  return Object.fromEntries(
    registry.boxes
      .filter((b) => b.zone === zone)
      .map((b) => {
        const r = b.element.getBoundingClientRect();
        return [
          b.id,
          {
            x: Math.max(0, (r.left - rect.left) / rect.width),
            y: Math.max(0, (r.top - rect.top)/scale - origin + container.scrollTop),
            w: Math.min(1, r.width / rect.width),
            h: r.height/scale,
          },
        ];
      }),
  );
}
