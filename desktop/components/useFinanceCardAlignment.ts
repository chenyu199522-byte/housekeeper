import { useLayoutEffect, type RefObject } from "react";

const panels = ".fo-assets-panel,.fo-project-panel,.fo-planning-panel,.fo-expense-panel,.fo-management-panel";
const variables = ["--fo-heading-height", "--fo-caption-height"] as const;

/** Align the column headers and first rows while each list sizes its own cards. */
export function useFinanceCardAlignment(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    let disposed = false;
    const measure = () => {
      frame = 0;
      if (disposed) return;
      const columns = [...root.querySelectorAll<HTMLElement>(panels)];
      if (!columns.some(column => column.getClientRects().length)) return;
      const headers = columns.flatMap(column => [...column.querySelectorAll<HTMLElement>(":scope > header")]);
      const captions = columns.flatMap(column => [...column.querySelectorAll<HTMLElement>(":scope > .fo-panel-caption, .fo-income-summary")]);
      // Read unconstrained heights in a single synchronous pass, then restore the shared
      // minimums before paint. Resetting first lets the layout shrink after text/window edits.
      // Keep these inherited properties off the ledger's hundreds of descendants.
      const groups = [headers, captions];
      groups.forEach((nodes, index) => nodes.forEach(node => node.style.removeProperty(variables[index])));
      for (const column of columns) column.style.removeProperty("--fo-first-row-offset");
      const heights = groups.map((nodes, index) => Math.ceil(Math.max(
        [24, 28][index],
        ...nodes.filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect().height),
      )));
      groups.forEach((nodes, index) => {
        if (heights[index] > [24, 28][index]) {
          for (const node of nodes) node.style.setProperty(variables[index], `${heights[index]}px`);
        }
      });
      // Align content starts only within the same visual row. Include the asset
      // lane headings, and ignore current scroll positions while measuring.
      const starts = columns.flatMap(column => {
        const list = column.querySelector<HTMLElement>(
          ".fo-assets-columns .fo-asset-column-list, #finance-income-projects, .fo-recurring, :scope > .fo-structure-list > .fo-expense-card",
        );
        if (!list || !list.getClientRects().length) return [];
        let top = list.getBoundingClientRect().top;
        for (let parent = list.parentElement; parent && parent !== column; parent = parent.parentElement) top += parent.scrollTop;
        return [{column, band:column.getBoundingClientRect().top, top}];
      });
      for (const item of starts) {
        const baseline = Math.max(...starts.filter(other => Math.abs(other.band - item.band) < 2).map(other => other.top));
        if (baseline > item.top) item.column.style.setProperty("--fo-first-row-offset", `${baseline - item.top}px`);
      }
    };
    const schedule = () => {
      if (!frame && !disposed) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    const observed = new Set<Element>();
    const watch = () => {
      // Text boxes detect font changes even when a previous shared minimum keeps the
      // outer card's dimensions unchanged. Observing widths also covers responsive wrap.
      const targets = new Set<Element>(root.querySelectorAll(
        `${panels},.fo-panel-caption,.fo-panel-caption > *,.fo-subscription-sort > button,` +
        ".fo-asset-column-heading,header > *",
      ));
      for (const node of observed) if (!targets.has(node)) { resize.unobserve(node); observed.delete(node); }
      for (const node of targets) if (!observed.has(node)) { resize.observe(node); observed.add(node); }
      // The appearance editor marks freshly mounted text in its parent layout
      // effect. Re-read those saved font metrics in this mutation batch, before
      // the browser paints the default caption height for one frame.
      cancelAnimationFrame(frame);
      measure();
    };
    const changes = new MutationObserver(records => {
      // Registry annotations change metrics only when the appearance editor
      // actually applies panel styles. Always observe content and visibility.
      const styled = root.closest('.ve-surface')?.hasAttribute('data-ve-panel-styles');
      if (records.some(record => {
        if (!styled && record.attributeName?.startsWith('data-ve-')) return false;
        return record.target === root || (record.target instanceof Element && record.target.closest(panels));
      })) watch();
    });
    changes.observe(root, { subtree: true, childList: true, attributes:true, attributeFilter:["inert","aria-expanded","data-ve-role","data-ve-text","data-ve-box"] });
    watch();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      changes.disconnect();
      root.querySelectorAll<HTMLElement>(panels).forEach((column: HTMLElement) => {
        column.querySelectorAll<HTMLElement>(":scope > header,.fo-panel-caption,.fo-income-summary").forEach(node => {
          for (const key of variables) node.style.removeProperty(key);
        });
        column.style.removeProperty("--fo-first-row-offset");
      });
    };
  }, [ref]);
}
