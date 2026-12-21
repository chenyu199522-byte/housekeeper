import type { AppearancePage, LayoutLayer, LayoutSettings } from '../../services/pageAppearance';
import { additionalPages } from './additionalPages';
import { assetModules, assetRoles, assetRows, bonusModules, bonusRoles, bonusRows } from './financeModules';

export const fontKeys = ['title', 'heading', 'body', 'table', 'auxiliary', 'value', 'control'] as const;
export type TextKey = (typeof fontKeys)[number];
export type Setting = keyof LayoutSettings;
export interface StudioModule {
  id: string;
  label: string;
  selector: string;
  controls?: Setting[];
  group?: string;
  /** Scope quick changes to the active view, not its sibling tabs. */
  view?: boolean;
  /** An existing two-column grid. Never restore two columns in its stacked layout. */
  split?: {
    container: string;
    breakpoint: number;
    side: 'left' | 'right';
    min: number;
    neighbor: number;
    target?: string;
    label: string;
  };
}
export interface StudioPage {
  label: string;
  modules: StudioModule[];
  controls?: Setting[];
  roles?: Partial<Record<TextKey, string>>;
  rows?: string;
  gapTarget?: string;
  splitTarget?: string;
  splitLimits?: readonly [number, number];
}
const part = (
  id: string,
  label: string,
  selector: string,
  controls: Setting[] = ['padding', 'height'],
  group?: string,
): StudioModule => ({ id, label, selector, controls, group });
const work = part('work-title', '工作收入与操作', '.ub-page-title', ['padding']);
const tabs = part('work-tabs', '页签栏', '.ub-tabs', ['gap', 'padding']);
const finance = part('finance-title', '财务顶栏', '.finance-header', ['padding']);
const statement = part('statement', '期间汇总', '.finance-header-summary', ['padding', 'gap']);
const lifeRoles = {
  title: '.ub-page-title h1',
  heading: '.life-time-panel h3',
  body: '.question,.splits dt,.swap>div:not(.heads)>span:first-child',
  table: '.life-time-panel tbody :is(th,td)',
  auxiliary:
    '.ub-page-title small,.life-period small,.life-time-panel :is(small,.basis,.standard,.life-empty,thead th,.swap .heads>span)',
  value: '.answer b,.splits dd,.swap b',
  control: '.ub-page-title button,.ub-tabs button,.life-period button,.life-time-panel :is(input[type=text],button)',
};
const period = part('period', '统计期间', '.life-period', ['gap', 'padding']);
const nativePages: Record<string, StudioPage> = {
  'finance.overview': {
    label: '支出明细',
    controls: ['gap', 'split'],
    gapTarget: '.fo-dashboard',
    modules: [
      finance,
      statement,
      part('subscriptions', '长期订阅', '.fo-planning-panel'),
      part('structure', '支出结构', '.fo-expense-panel'),
      part('ledger', '交易明细', '.finance-transactions-panel'),
      part('filters', '交易筛选', '.ledger-tools,.finance-filter-fields', ['gap', 'padding']),
    ],
    roles: {
      title: '.finance-header-intro',
      heading: '.finance-shell h3',
      body: '.fo-structure-name,.fo-panel-caption,.fo-structure-total>span,.subscription-name,.fo-expense-card span',
      table: '.ledger-table :is(td,.ledger-open,.ledger-category,.ledger-open>span)',
      value:
        '.fo-structure-total strong,.fo-expense-card b,.fo-expense-card strong,.finance-transaction-value,.ledger-table .ledger-amount,.finance-header-summary dd,.subscription-amount',
      auxiliary:
        '.finance-shell small,.finance-header-summary dt,.fo-structure-share,.ledger-date-group th,.subscription-due,.subscription-month-caption',
      control:
        '.finance-header button,.finance-header input,.finance-transactions-panel :is(button:not(.ledger-open),input),.fo-link,.fo-subscription-sort button',
    },
    rows: '.ledger-table tr:not(.ledger-day-heading) td,.fo-expense-card,.subscription-card',
  },
  'finance.cardFlow': {
    label: '资产',
    controls: ['gap', 'split'],
    gapTarget: '.af-columns,.aw-wallet-grid,.ah-layout,.rp-layout,.ap-grid,.af-workspace>.fm-flow',
    splitTarget: '.aw-wallet-grid,.af-columns',
    modules: [
      finance,
      ...assetModules,
      part('statement', '支出构成', '.af-period-summary', ['padding', 'gap']),
      part('asset-title', '资产与操作', '.cf-workspace-heading', ['gap', 'padding']),
      part('wallet', '卡夹侧栏', '.cfl-library,.aw-collection', ['padding', 'gap']),
      part('wallet-head', '卡夹标题', '.cfl-heading,.aw-library-head', ['padding', 'gap'], 'wallet-list'),
      part('wallet-search', '搜索卡片', '.cfl-search,.aw-card-search', ['padding'], 'wallet-list'),
      part('wallet-list', '卡片列表', '.cfl-list,.aw-card-groups', ['padding'], 'wallet-list'),
      part('wallet-detail', '选中卡片', '.cfl-details', ['padding'], 'wallet-list'),
      part('wallet-hero', '卡片与福利摘要', '.wallet-detail .hero', ['padding','gap']),
      part('wallet-tabs', '奖励与福利切换', '.wallet-detail .tabs', ['padding','gap']),
      part('wallet-rules', '消费奖励与倍率', '.wallet-detail .rule-pane,.aw-rates:not(.aw-history)', ['padding']),
      part('wallet-profile', '卡片资料与日期', '.wallet-detail .profile-pane', ['padding','gap']),
      part('wallet-offers', '专属优惠', '.wallet-detail .offer-shelf,.wallet-detail .wo', ['padding','gap']),
      part('wallet-benefits', '卡片福利', '.wallet-detail .open-grid', ['padding','gap']),
      part('wallet-credits', '抵扣与返现', '.wallet-detail .stack.credits', ['padding'], 'benefits'),
      part('wallet-members', '会员权益', '.wallet-detail .stack.members', ['padding'], 'benefits'),
      part('wallet-cover', '保障与服务', '.wallet-detail .stack.travel', ['padding'], 'benefits'),
      part('flow', '收支流向', '.af-main,.nf', ['padding']),
      part('flow-period', '流向期间', '.af-toolbar', ['gap', 'padding']),
      part('flow-board', '收支线路图', '.af-board,.nf-map', ['padding','gap']),
    ],
    roles: assetRoles,
    rows: assetRows,
  },
  'finance.planning': {
    label: '财务规划',
    modules: [
      finance,
      statement,
      ...['长期订阅', '预算', '目标', '债务'].map((name, i) =>
        part('plan-' + i, name, '#finance-' + ['subscriptions', 'budgets', 'goals', 'debts'][i]),
      ),
    ],
    roles: {
      title: '.finance-header-intro',
      heading: '.finance-section-title,.plan-section h3,.plan-section h4',
      body: '.plan-record>div>span:first-child,.plan-section p,.subscription-name,.plan-section label',
      table: '.subscription-plan-toggle,.plan-section td,.plan-section th,.subscription-card strong',
      value: '.plan-record>div:first-child>span:nth-child(2),.plan-record strong,.subscription-amount,.finance-header-summary dd',
      auxiliary: '.finance-section-meta,.plan-section small,.finance-header-summary dt,.subscription-due',
      control: '.finance-shell :is(input,textarea,select,button:not(.subscription-plan-toggle))',
    },
    rows: '.subscription-plan-toggle,tbody td,.plan-record',
  },
  'finance.bankRewards': {
    label: '银行奖励',
    modules: [
      finance,
      statement,
      ...bonusModules,
      part('stats', '奖励摘要', '.br-stats', ['gap', 'padding']),
      part('filter', '奖励筛选', '.br-toolbar', ['gap', 'padding']),
      part('table', '奖励明细', '.br-table-frame'),
    ],
    roles: bonusRoles,
    rows: bonusRows,
  },
  'finance.transactions': {
    label: '交易明细',
    modules: [
      finance,
      statement,
      part('ledger', '明细', '.finance-transactions-panel,.finance-shell>.glass-panel'),
    ],
    rows: 'tbody td',
  },
  'ub.daily': {
    label: '每日记录',
    controls: ['gap', 'split'],
    gapTarget: '.ub-split',
    splitTarget: '.ub-split',
    modules: [
      work,
      tabs,
      part('record', '记录表单', '.ub-split>form'),
      part(
        'daily-summary',
        '本日汇总',
        '.ub-split>aside>.ub-panel:first-child',
        ['padding', 'height'],
        'daily-side',
      ),
      part(
        'daily-extra',
        '关联支出',
        '.ub-split>aside>.ub-panel:nth-child(2)',
        ['padding', 'height'],
        'daily-side',
      ),
      part('notes', '备注', '.ub-daily-notes', ['padding']),
    ],
  },
  'ub.archive': {
    label: '运营档案',
    controls: ['gap', 'split'],
    gapTarget: '.ua-dashboard',
    splitTarget: '.ua-dashboard',
    modules: [
      work,
      tabs,
      part('navigation', '运营期间', '.ua-navigation', ['gap', 'padding']),
      part('monthly', '运营日历', '.ub-month-panel'),
      part('summary', '期间概览', '.ub-period-overview'),
      part('operation', '运营指标', '.ua-operation-rows', ['gap', 'padding']),
    ],
    rows: '.ua-operation-row',
  },
  'ub.history': {
    label: '历史记录',
    controls: ['gap'],
    gapTarget: '.ub-history-results',
    modules: [
      work,
      tabs,
      part('filters', '历史筛选', '.ub-tab-body>.ub-toolbar', ['gap', 'padding']),
      part('history', '记录列表', '.ub-history-results>section'),
      part('detail', '记录详情', '.ub-history-results>aside'),
    ],
    rows: 'tbody td',
  },
  // Keep the existing cost and module IDs. The retired ub.simulation record
  // stays in the saved profile and is never merged into this page on read.
  'ub.cost': {
    label: '时间与生活',
    roles: lifeRoles,
    controls: ['gap', 'split'],
    gapTarget: '.life-analysis',
    splitTarget: '.life-analysis',
    splitLimits: [35, 65],
    modules: [
      work,
      tabs,
      period,
      part('cost-summary', '时间成本摘要', '.life-summary', ['padding', 'height'], 'life'),
      part('time', '时间分配', '.life-distribution', ['padding', 'height'], 'life'),
      part('category', '消费分类', '.spend', ['padding', 'height'], 'life'),
      part('projection', '生活模拟', '.life-projection', ['padding', 'height'], 'life'),
    ],
    rows: '.life-time-panel tbody :is(th,td),.swap>div:not(.heads)',
  },
  dashboard: { label: '概览', modules: [part('dashboard', '概览卡片', '[data-layout-box]')], rows: 'tbody td' },
};

export function studioFor(page: AppearancePage): StudioPage {
  return nativePages[page] ?? additionalPages[page] ?? { label: '当前页面', modules: [] };
}
const defaults: Record<TextKey, string> = {
  title: 'h1,.finance-header-intro',
  heading: 'h2:not(.finance-header-intro),h3,h4,legend',
  body: 'p,.ub-field>span,.ub-summary-item dt,.ub-summary-item span,.ub-page label,.ub-note,.ub-empty,.ua-total-label,.ub-metric span,.ub-panel dt,li',
  table: 'td,th,td>span,td>button,td>div',
  auxiliary: 'small,.ub-muted,.ua-value-unit,.ub-field small,.weekday',
  value: 'strong,dd,.ua-reading,.ub-metric b,.ua-income-totals b',
  control: 'button,input,textarea,select',
};
export const textTargets = (spec: StudioPage, key: TextKey) =>
  spec.roles?.[key] ?? (spec.roles ? '' : defaults[key]);
export const targetFor = (spec: StudioPage, key: Setting) =>
  key === 'row' ? spec.rows : fontKeys.includes(key as TextKey) ? textTargets(spec, key as TextKey) : undefined;
export const narrowWindow = 1179;
export type PreviewWidth = 'actual' | 'narrow' | 'wide';
export const moduleSplitLimits = [15, 46] as const;

function moduleColumns(split: NonNullable<StudioModule['split']>, amount: number) {
  const share = Math.max(moduleSplitLimits[0], Math.min(moduleSplitLimits[1], amount));
  const sidebar = 'clamp(' + split.min + 'px,' + share + '%,calc(100% - ' + (split.neighbor + 40) + 'px))';
  return split.side === 'left' ? sidebar + ' minmax(0,1fr)' : 'minmax(0,1fr) ' + sidebar;
}

function localProperties(v: LayoutSettings, module: boolean, preview: boolean) {
  const rules: string[] = [];
  for (const k of ['gap', 'split', 'columns', 'size'] as const) {
    if (v[k] != null) rules.push('--studio-' + k + ':' + v[k] + (k === 'gap' ? 'px' : k === 'columns' ? '' : '%'));
  }
  if (module) {
    if (v.padding != null) rules.push('padding:' + v.padding + 'px!important');
    if (v.gap != null) rules.push('gap:' + v.gap + 'px!important');
    if (v.height != null) rules.push('min-height:' + v.height + 'px!important');
    if (v.order != null) rules.push('order:' + v.order + '!important');
  } else {
    if (v.width != null)
      rules.push(
        'max-width:' +
          (preview ? 'calc(var(--stage-width) * ' + v.width / 100 + ')' : v.width + '%') +
          '!important',
        'margin-inline:auto!important',
      );
    if (v.margin != null)
      rules.push('padding-inline:' + v.margin + 'px!important', 'box-sizing:border-box!important');
  }
  return rules.join(';');
}

// Only fixed selectors from the component declarations can enter this stylesheet.
export function studioStyles(
  id: string,
  page: AppearancePage,
  layer: LayoutLayer,
  narrow: boolean,
  preview: boolean,
) {
  const spec = studioFor(page),
    root = id + id + '.ve-surface',
    css: string[] = [];
  const put = (selector: string, properties: string) => {
    if (properties) css.push(selector + '{' + properties + '}');
  };
  const apply = (scope: string, v: LayoutSettings, module: boolean) => {
    put(scope, localProperties(v, module, preview));
    for (const key of fontKeys) {
      const selector = textTargets(spec, key);
      if (!selector || (v[key] == null && v.line == null)) continue;
      const rule =
        (v[key] != null ? 'font-size:' + v[key] + 'px!important;' : '') +
        (v.line != null ? 'line-height:' + v.line + '!important;' : '');
      const target = ':where(' + selector + '):not(:where(.studio-edit-slot *,.finance-edit-slot *,[role=dialog] *))';
      put(scope + ' ' + target + (module ? ',' + scope + target : ''), rule);
      // The physical card has fixed proportions. Preserve the last four
      // digits and amount even at the largest requested type size.
      if (page === 'finance.cardFlow' && key === 'value' && v[key] != null)
        put(scope + ' :where(.pv-card .mt-bottom>strong)',
          'font-size:min(' + v[key] + 'px,var(--mt-val,9.6cqi))!important');
    }
    if (v.row != null && spec.rows) {
      // Let the chosen row spacing take precedence over the default fixed cell height.
      const height = page === 'ub.cost' ? 'height:auto!important;min-height:0!important;' : '';
      put(scope + ' :where(' + spec.rows + '):not(:where([role=dialog] *))', height + 'padding-block:' + v.row + 'px!important');
    }
  };
  // Bound former ratios while rendering. Never rewrite a preference just for opening the page.
  const v = { ...layer.page };
  if (v.split != null && spec.splitLimits)
    v.split = Math.max(spec.splitLimits[0], Math.min(spec.splitLimits[1], v.split));
  apply(root, v, false);
  if (v.gap != null && spec.gapTarget) put(root + ' :where(' + spec.gapTarget + ')', 'gap:' + v.gap + 'px!important');
  for (const m of spec.modules) {
    const val = layer.modules?.[m.id];
    if (!val) continue;
    // Page < active view < child. A selector's complexity must not give the
    // surrounding view precedence over a user-adjusted widget inside it.
    const selected = root + (m.view ? ' :where(' : ' :is(') + m.selector + ')';
    apply(selected, val, true);
    if (m.split) {
      const grid = selected + (m.split.target ? ' ' + m.split.target : '');
      if (m.split.target && val.gap != null) put(grid, 'gap:' + val.gap + 'px!important');
      if (val.split != null) {
        const rule = '@container ' + m.split.container + ' (min-width:' + m.split.breakpoint + 'px){' +
          grid + '{grid-template-columns:' + moduleColumns(m.split, val.split) + '!important}}';
        css.push(m.id === 'planner-layout' ? '@media(min-width:1151px){' + rule + '}' : rule);
      }
    }
  }
  const split = v.split;
  if (page === 'work.library' && layer.modules?.['library-grid']?.columns != null) {
    // Keep the driver's span from creating a phantom second column when the
    // number of templates or available space can only support one.
    put(root + ' .wi-grid', '--g:var(--studio-gap,var(--wi-gap));' +
      'grid-template-columns:repeat(auto-fill,minmax(min(100%,max(16rem,calc((100% + var(--g)) / var(--studio-columns) - var(--g)))),1fr))!important');
    put(root + ' .wi-template.wi-driver', 'grid-column:auto!important');
  }
  if (page === 'finance.cardFlow') {
    if (split != null && layer.modules?.['wallet-layout']?.split == null)
      css.push(
        '@container card-flow-workspace (min-width:821px){' +
          root +
          ' :where(.af-columns,.aw-wallet-grid){grid-template-columns:clamp(190px,' +
          split +
          '%,max(36%,100% - 440px)) minmax(0,1fr)!important}}',
      );
    if (Object.values(layer.modules ?? {}).some((m) => m.order != null))
      put(root + ' .cfl-library>:is(.cfl-archive,.cfl-balance-link,.cfl-balances)', 'order:10');
  }
  if (page === 'finance.overview' && split != null)
    css.push(
      '@container (min-width:961px){' +
        root +
        ' .fo-dashboard{grid-template-columns:repeat(2,minmax(0,' +
        (100 - split) / 2 +
        'fr)) minmax(0,' +
        split +
        'fr)!important}}',
    );
  if (page === 'ub.cost') {
    if (!narrow && split != null)
      css.push(
        '@container life-time (min-width:871px){' +
          root +
          ' .life-analysis{grid-template-columns:' +
          columns(split) +
          '!important}}',
      );
  } else if (page !== 'finance.cardFlow' && spec.splitTarget && split != null) {
    const rule = root + ' ' + spec.splitTarget + '{grid-template-columns:' + columns(split) + '!important}';
    if (page === 'ub.archive') css.push('@container (min-width:1351px){' + rule + '}');
    else if (page.startsWith('work.')) css.push('@container dashboard (min-width:881px){' + rule + '}');
    else if (page === 'ub.daily')
      css.push(
        '@media (min-width:1001px){' + rule + '}',
        root +
          '[data-preview-window]:is([data-preview-window="1056"],[data-preview-window="1440"]) .ub-split{grid-template-columns:' +
          columns(split) +
          '!important}',
      );
    else css.push(rule);
  }
  return css.join('\n');
}
function columns(split: number) {
  return 'minmax(0,' + split + 'fr) minmax(0,' + (100 - split) + 'fr)';
}
