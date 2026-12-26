import React, { useLayoutEffect, useRef, useState } from 'react';
import {isMacDesktop} from '../layout/desktopPlatform';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Columns2,
  Laptop,
  Maximize,
  PanelRight,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import {
  effectiveLayout,
  studioLimits,
  type AppearancePage,
  type LayoutLayer,
  type LayoutSettings,
  type PageAppearance,
} from '../../services/pageAppearance';
import { fontKeys, moduleSplitLimits, studioFor, targetFor, type PreviewWidth, type Setting, type StudioModule } from './studioModel';
import { isDisplayDensity } from '../../services/displayDensity';
import './studio.css';
import './additional-pages.css';

type LayerName = 'base' | 'narrow';
type Change = (fn: (old: PageAppearance) => PageAppearance, merge?: string) => void;
interface Props {
  page: AppearancePage;
  draft: PageAppearance;
  change: Change;
  original: boolean;
  narrow: boolean;
  separate: boolean;
  setSeparate: (v: boolean) => void;
  fine: boolean;
  setFine: (v: boolean) => void;
  moduleId: string;
  select: (id: string) => void;
  modules: StudioModule[];
  surface: React.RefObject<HTMLDivElement | null>;
  reset: () => void;
  position: boolean;
  setPosition: (v: boolean) => void;
  precision?: React.ReactNode;
}
export function StudioBar({
  page,
  title,
  width,
  choose,
  original,
  toggle,
  cancel,
  save,
  saving,
  dirty,
  history,
  undo,
  redo,
}: {
  page: AppearancePage;
  title?: string;
  width: PreviewWidth;
  choose: (v: PreviewWidth) => void;
  original: boolean;
  toggle: () => void;
  cancel: () => void;
  save: () => void;
  saving: boolean;
  dirty: boolean;
  history: [boolean, boolean];
  undo: () => void;
  redo: () => void;
}) {
  return (
    <>
      <div className="studio-name">
        <SlidersHorizontal size={17} />
        <b>{title ?? studioFor(page).label}</b>
        <small>{original ? '原版' : dirty ? '未保存' : '实时预览'}</small>
      </div>
      <div role="group" className="studio-segment" aria-label="预览内容宽度">
        {(
          [
            ['actual', '当前', Maximize],
            ['narrow', '窄窗', PanelRight],
            ['wide', '宽窗', Laptop],
          ] as const
        ).map(([k, text, Icon]) => (
          <button
            key={k}
            type="button"
            data-studio-width={k}
            aria-pressed={width === k}
            disabled={saving}
            title={
              k === 'actual'
                ? '使用当前内容区宽度'
                : k === 'narrow'
                  ? '预览 1056 × 742 窗口'
                  : '预览 1440 × 900 窗口'
            }
            onClick={() => choose(k)}
          >
            <Icon size={15} />
            {text}
          </button>
        ))}
      </div>
      <div className="studio-actions">
        <button
          type="button"
          title={isMacDesktop()?'撤销 (⌘Z)':'撤销 (Ctrl+Z)'}
          aria-keyshortcuts="Control+z Meta+z"
          aria-label="撤销"
          disabled={saving || !history[0]}
          onClick={undo}
        >
          <Undo2 size={16} />
        </button>
        <button
          type="button"
          title={isMacDesktop()?'重做 (⇧⌘Z)':'重做 (Ctrl+Y)'}
          aria-keyshortcuts="Control+y Meta+Shift+z"
          aria-label="重做"
          disabled={saving || !history[1]}
          onClick={redo}
        >
          <Redo2 size={16} />
        </button>
        <button
          type="button"
          title="切换保存前后的效果"
          aria-label="对比原版"
          aria-pressed={original}
          disabled={saving}
          onClick={toggle}
        >
          <Columns2 size={16} />
          {original ? '回到草稿' : '对比原版'}
        </button>
      </div>
      <div className="studio-commit">
        <button type="button" onClick={cancel} disabled={saving}>
          <X size={15} />
          取消
        </button>
        <button type="button" className="studio-save" onClick={save} disabled={saving || original}>
          <Check size={16} />
          {saving ? '保存中…' : '保存布局'}
        </button>
      </div>
    </>
  );
}

const captions: Record<Setting, string> = {
  margin: '页面边距',
  width: '内容宽度',
  gap: '模块间距',
  padding: '内边距',
  row: '行内留白',
  line: '行高',
  split: '左栏比例',
  columns: '列数',
  title: '页面标题',
  heading: '模块标题',
  body: '正文',
  table: '表格与列表',
  auxiliary: '小字说明',
  value: '关键数字',
  control: '按钮与输入',
  order: '顺序',
  size: '区域宽度',
  height: '最小高度',
};
const fallback: LayoutSettings = {
  margin: 0,
  width: 100,
  gap: 16,
  padding: 16,
  row: 8,
  line: 1.5,
  split: 48,
  columns: 2,
  title: 24,
  heading: 17,
  body: 15,
  table: 14,
  auxiliary: 13,
  value: 24,
  control: 14,
  size: 100,
  height: 160,
};
const setLayer = (v: PageAppearance, key: LayerName, layer: LayoutLayer): PageAppearance => ({
  ...v,
  studio: { ...v.studio, [key]: layer },
});
function Dial({
  name,
  field,
  value,
  own,
  limits,
  update,
}: {
  key?: string;
  name: string;
  field: Setting;
  value: number;
  own: boolean;
  limits: readonly [number, number];
  update: (v?: number, merge?: boolean) => void;
}) {
  const [min, max] = limits,
    step = field === 'line' ? 0.1 : 1;
  const unit = ['width', 'split', 'size'].includes(field)
    ? '%'
    : field === 'line'
      ? '×'
      : field === 'columns'
        ? '列'
        : 'px';
  const [typing, setTyping] = useState<string>();
  const safe = (v: number) =>
    Number.isFinite(v) ? Number(Math.max(min, Math.min(max, Math.round(v / step) * step)).toFixed(1)) : min;
  return (
    <div className="studio-dial" data-custom={own}>
      <div>
        <span>{name}</span>
        <button
          type="button"
          aria-label={'复位' + name}
          title="恢复继承值"
          disabled={!own}
          onClick={() => {
            setTyping(undefined);
            update();
          }}
        >
          <RotateCcw size={12} />
        </button>
        <label>
          <input
            aria-label={name}
            type="number"
            data-studio-key={field}
            min={min}
            max={max}
            step={step}
            value={typing ?? Number(safe(value).toFixed(1))}
            onChange={(e) => {
              const raw = e.target.value;
              setTyping(raw);
              if (raw !== '' && Number.isFinite(+raw)) update(safe(+raw), true);
            }}
            onBlur={(e) => {
              // Chromium may keep an empty number-editing buffer after incomplete input.
              e.currentTarget.value = String(safe(value));
              setTyping(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <small>{unit}</small>
        </label>
      </div>
      <input
        type="range"
        aria-label={'调整' + name}
        data-studio-key={field}
        min={min}
        max={max}
        step={step}
        value={safe(value)}
        style={{ '--fill': ((safe(value) - min) / (max - min)) * 100 + '%' } as React.CSSProperties}
        onChange={(e) => update(+e.target.value, true)}
      />
    </div>
  );
}
export function StudioRail(p: Props) {
  const { page, draft, original, narrow, fine, modules, surface } = p;
  const spec = studioFor(page);
  const layer: LayerName = narrow && p.separate ? 'narrow' : 'base';
  const layout = effectiveLayout(draft, layer === 'narrow');
  const scope = modules.find((m) => m.id === p.moduleId);
  const group = scope?.group
    ? modules
        .filter((m) => m.group === scope.group)
        .sort((a, b) => (layout.modules?.[a.id]?.order ?? 0) - (layout.modules?.[b.id]?.order ?? 0))
    : [];
  const index = scope ? group.indexOf(scope) : -1;
  const values = (scope ? layout.modules?.[scope.id] : layout.page) ?? {};
  const own = (scope ? draft.studio?.[layer]?.modules?.[scope.id] : draft.studio?.[layer]?.page) ?? {};
  const measuredFields = Object.keys(own).sort().join(',');
  const [measured, measure] = useState<LayoutSettings>({});
  const content = useRef<HTMLDivElement>(null);
  const [available, show] = useState({ split: true, gap: true, columns: true });
  useLayoutEffect(() => {
    const panel = surface.current;
    if (!panel || typeof ResizeObserver === 'undefined') return;
    const selector = scope?.selector ?? (page === 'todo.board' ? '.todo-unified-board' : spec.splitTarget ?? spec.gapTarget);
    const node = selector ? panel.querySelector<HTMLElement>(selector) : panel;
    if (!node) {
      show({split:false,gap:!!spec.gapTarget && !!panel.querySelector(spec.gapTarget),columns:false});
      return;
    }
    const check = () => {
      const grid = scope?.split?.target ? node.querySelector(scope.split.target) : node;
      const style = getComputedStyle(grid ?? node);
      const tracks = style.gridTemplateColumns.split(' ');
      let split = tracks.length > 1;
      if (scope?.split) split = !!grid && grid.childElementCount >= 2 && style.display.includes('grid') && tracks.length === 2;
      if (page === 'finance.overview') split = tracks.length === 3;
      if (page === 'journal' || page === 'agenda')
        split =
          style.flexDirection === 'row' &&
          !!node.querySelector<HTMLElement>(page === 'journal' ? '.journal-sidebar' : '.agenda-sidebar')
            ?.offsetWidth;
      const columns = style.display.includes('grid');
      const gap = !scope || ((columns || style.display.includes('flex')) && (grid ?? node).childElementCount > 1);
      show((old) =>
        old.split === split && old.gap === gap && old.columns === columns ? old : { split, gap, columns },
      );
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(node);
    const grid = scope?.split?.target && node.querySelector(scope.split.target);
    if (grid) observer.observe(grid);
    return () => observer.disconnect();
  }, [scope, surface, modules, spec, page, narrow]);
  useLayoutEffect(() => {
    const panel = surface.current;
    if (!panel) return;
    const node = scope ? panel.querySelector<HTMLElement>(scope.selector) : panel;
    if (!node) return;
    const data: LayoutSettings = {};
    const rendered = !!panel.getClientRects().length;
    for (const k of [...fontKeys, 'row'] as const) {
      const sel = targetFor(spec, k);
      if (!sel) continue;
      const el = node.matches(sel) ? node : Array.from<Element>(node.querySelectorAll(sel))
        .find(n => !n.closest('[hidden], [role=dialog], .studio-edit-slot, .finance-edit-slot') &&
          (!rendered || n.getClientRects().length));
      if (!el) continue;
      const style = getComputedStyle(el);
      const v = parseFloat(k === 'row' ? style.paddingTop : style.fontSize);
      data[k] = Number.isFinite(v) ? v : fallback[k];
      if (!data.line && v > 0 && k !== 'row')
        data.line = Math.round((parseFloat(style.lineHeight) * 10) / v) / 10 || 1.5;
    }
    data.padding = parseFloat(getComputedStyle(node).paddingTop) || 0;
    data.height = node.offsetHeight;
    const grid =
      (!scope && page === 'todo.board'
        ? panel.querySelector('.todo-unified-board')
        : !scope && spec.gapTarget
          ? panel.querySelector(spec.gapTarget)
          : scope?.split?.target ? node.querySelector(scope.split.target) : node) ?? node;
    data.gap = parseFloat(getComputedStyle(grid).gap) || 0;
    const splitGrid = !scope && spec.splitTarget ? panel.querySelector(spec.splitTarget) ?? grid : grid;
    const tracks = getComputedStyle(splitGrid).gridTemplateColumns.split(' ').map(parseFloat);
    if (tracks.length > 1) {
      data.columns = tracks.length;
      data.split =
        (100 * (page === 'finance.overview' || scope?.split?.side === 'right' ? tracks.at(-1)! : tracks[0])) / tracks.reduce((a, b) => a + b, 0);
    }
    if (page === 'agenda')
      data.split =
        ((panel.querySelector<HTMLElement>('.agenda-sidebar')?.offsetWidth || 0) * 100) / (panel.clientWidth || 1);
    if (page === 'journal')
      data.split =
        ((panel.querySelector<HTMLElement>('.journal-sidebar')?.offsetWidth || 0) * 100) /
        (panel.clientWidth || 1);
    measure(data);
  }, [scope, modules, spec, page, narrow, fine, layer, surface, draft.density, measuredFields, original]);
  const patch = (fn: (v: LayoutSettings) => LayoutSettings, merge?: string) =>
    p.change((old) => {
      const current = old.studio?.[layer] ?? {};
      return setLayer(
        old,
        layer,
        scope
          ? { ...current, modules: { ...current.modules, [scope.id]: fn(current.modules?.[scope.id] ?? {}) } }
          : { ...current, page: fn(current.page ?? {}) },
      );
    }, merge);
  const move = (dir: number) => {
    if (index < 0 || !group[index + dir]) return;
    const items = [...group];
    items.splice(index + dir, 0, ...items.splice(index, 1));
    p.change((old) => {
      const current = old.studio?.[layer] ?? {},
        next = { ...current.modules };
      items.forEach((m, i) => {
        next[m.id] = { ...next[m.id], order: i };
      });
      return setLayer(old, layer, { ...current, modules: next });
    });
  };
  const dial = (field: Setting) => {
    const text = targetFor(spec, field);
    if (
      (text || (fontKeys as readonly string[]).includes(field) || field === 'row' || field === 'line') &&
      measured[field] == null
    )
      return null;
    if (field === 'split' && (!available.split || (narrow && page === 'ub.cost')))
      return null;
    if ((field === 'gap' && !available.gap) || (field === 'columns' && !available.columns)) return null;
    const label =
      field === 'split' && scope?.split ? scope.split.label :
      field === 'split' && page === 'finance.overview'
        ? '明细栏比例'
        : field === 'split' && page === 'finance.cardFlow'
          ? '卡夹宽度'
          : field === 'gap' && scope
            ? '内部间距'
            : captions[field];
    const limits: readonly [number, number] =
      field === 'split' && scope?.split ? moduleSplitLimits :
      field === 'split' && page === 'finance.overview'
        ? [38, 68]
        : field === 'split' && page === 'finance.cardFlow'
          ? [15, 46]
          : field === 'split'
            ? (spec.splitLimits ?? [22, 78])
            : studioLimits[field];
    return (
      <Dial
        key={field}
        field={field}
        limits={limits}
        name={label}
        value={values[field] ?? measured[field] ?? fallback[field] ?? 0}
        own={own[field] != null}
        update={(v, merge) =>
          patch(
            (settings) => {
              const out = { ...settings };
              if (v == null) delete out[field];
              else out[field] = v;
              return out;
            },
            merge ? [layer, scope?.id, field].join('.') : undefined,
          )
        }
      />
    );
  };
  const controls = scope ? (scope.controls ?? []) : (['margin', 'width', ...(spec.controls ?? [])] as Setting[]);
  const preset = (small: boolean) => {
    if (!small) {
      if (scope) patch(() => ({}));
      else p.change((old) => setLayer(old, layer, {}));
      return;
    }
    const settings: LayoutSettings = scope ? {} : { margin: 8, width: 100 };
    if (controls.includes('gap') && available.gap) settings.gap = 10;
    for (const k of fontKeys)
      if (measured[k] != null)
        settings[k] = { title: 21, heading: 16, body: 14, table: 13, auxiliary: 12, value: 20, control: 13 }[k];
    if (measured.row != null) settings.row = 5;
    patch((v) => ({ ...v, ...settings }));
  };
  return (
    <aside className="studio-rail" aria-label="布局调整">
      <div className="studio-segment" role="group" aria-label="调整模式">
        <button
          type="button"
          aria-pressed={!fine}
          onClick={() => {
            p.setFine(false);
            p.setPosition(false);
          }}
        >
          快速调整
        </button>
        <button type="button" aria-pressed={fine} onClick={() => p.setFine(true)}>
          精细调整
        </button>
      </div>
      <div className="studio-content" ref={content} key={layer + '.' + (scope?.id ?? 'all') + '.' + fine}>
        {!!modules.length && (
          <label className="studio-select studio-scope">
            调整范围
            <select aria-label="调整范围" disabled={original} value={scope?.id ?? ''} onChange={(e) => {
              const id = e.target.value;
              p.select(id);
              p.setPosition(false);
              if (id) surface.current?.querySelector<HTMLElement>('[data-studio-module="'+id+'"]')
                ?.scrollIntoView?.({block:'nearest', inline:'nearest'});
            }}>
              <option value="">整页 · {spec.label}</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {!fine && (
          <label className="studio-select studio-density">
            本页疏密
            <select
              aria-label="本页疏密"
              title="适用于本页所有窗口宽度"
              disabled={original}
              value={draft.density ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                p.change((old) => {
                  const next = { ...old };
                  if (isDisplayDensity(value)) next.density = value;
                  else delete next.density;
                  return next;
                });
              }}
            >
              <option value="">跟随全局</option>
              <option value="auto">自动适配</option>
              <option value="comfortable">舒适</option>
              <option value="compact">紧凑</option>
              <option value="custom">自定义</option>
            </select>
          </label>
        )}
        {narrow ? (
          <label className="studio-switch">
            <input
              type="checkbox"
              disabled={original}
              checked={p.separate}
              onChange={(e) => p.setSeparate(e.target.checked)}
            />
            窄窗单独调整
          </label>
        ) : null}
        <p className="studio-help">
          {original
            ? '正在查看原版，点击「回到草稿」继续调整。'
            : layer === 'narrow'
              ? '仅在 1179 像素及以下生效。取消勾选可移除覆盖，保存前可撤销。'
              : narrow
                ? '默认跟随通用设置，勾选后可单独调整。'
                : '通用设置随窗口适配。窄窗可单独调整。'}
        </p>
        {!original && !!modules.length && <p className="studio-hint">点选预览中的板块，单独调整字号和间距。</p>}
        <fieldset disabled={original}>
          {!fine && (
            <div className="studio-presets">
              <button type="button" onClick={() => preset(true)}>
                <Laptop size={16} />
                小屏舒适
              </button>
              <button type="button" onClick={() => preset(false)}>
                <Maximize size={15} />
                默认
              </button>
            </div>
          )}
          {group.length > 1 && (
            <div className="studio-move">
              <span>
                模块顺序　{index + 1} / {group.length}
              </span>
              <button type="button" aria-label="向前移动" disabled={!index} onClick={() => move(-1)}>
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                aria-label="向后移动"
                disabled={index === group.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDown size={15} />
              </button>
            </div>
          )}
          {(controls.length > 0 || measured.row != null) && (
            <section>
              <h3>{scope ? '模块尺寸与间距' : '版面'}</h3>
              {controls.map(dial)}
              {dial('row')}
            </section>
          )}
          {measured.line != null && (
            <section>
              <h3>文字</h3>
              {fontKeys.map(dial)}
              {fine && dial('line')}
              {!fine && (
                <button
                  className="studio-link"
                  type="button"
                  onClick={() => {
                    p.setFine(true);
                  }}
                >
                  调整行高与细节
                </button>
              )}
            </section>
          )}
          {page === 'finance.overview' && !scope && layer === 'base' && (
            <section>
              <h3>卡片配色</h3>
              <div className="studio-segment">
                {(['classic', 'soft'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={(draft.cardPalette ?? 'classic') === k}
                    onClick={() => p.change((v) => ({ ...v, cardPalette: k }))}
                  >
                    {k === 'classic' ? '经典彩卡' : '柔和彩卡'}
                  </button>
                ))}
              </div>
            </section>
          )}
          {scope && fine && (
            <button type="button" className="studio-restore" onClick={() => patch(() => ({}))}>
              恢复当前模块
            </button>
          )}
          {fine && layer === 'base' && p.precision && (
            <section>
              <label className="studio-switch">
                <input type="checkbox" checked={p.position} onChange={(e) => p.setPosition(e.target.checked)} />
                单项与摆放
              </label>
              {p.position && p.precision}
            </section>
          )}
        </fieldset>
      </div>
      <button type="button" className="studio-restore" disabled={original} onClick={p.reset}>
        <RotateCcw size={14} />
        {layer === 'narrow' ? '恢复窄窗设置' : '恢复本页'}
      </button>
    </aside>
  );
}
