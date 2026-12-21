import type { StudioModule, StudioPage } from './studioModel';

// Stable IDs describe regions, never an account, institution, merchant or record.
// A view is the initial, local scope when the inspector opens. The outer page
// remains selectable for people who want the same adjustments across all tabs.
const area = (id: string, label: string, selector: string, group?: string): StudioModule =>
  ({ id, label, selector, group, controls: ['gap', 'padding'] });
const view = (id: string, label: string, selector: string, split?: StudioModule['split']): StudioModule =>
  ({ id, label, selector, view: true, split, controls: split ? ['split', 'gap', 'padding'] : ['gap','padding'] });

export const assetModules: StudioModule[] = [
  view('flow-layout', '收支流向与税表', '.af-workspace > .fm-flow', {
    label: '税表宽度', side: 'left', container: 'card-flow-workspace', breakpoint: 1066, min: 350, neighbor: 620,
  }),
  area('tax-center', '税表管理中心', '.tx-center'),
  area('tax-summary', '年度收入汇总', '.tx-totals'),
  area('tax-records', '税表分类与明细', '.tx-section'),
  area('flow-income', '收入线路', '.nf-group.nf-in'),
  area('flow-expense', '支出线路', '.nf-group.nf-out'),
  area('flow-net', '本期结余', '.nf-net'),
  area('flow-breakdown', '支出构成', '.fm-breakdown'),
  view('wallet-dashboard', '我的卡夹', '.af-rewards > .hk-assets:has(.ah-layout)', {
    label: '卡夹右栏宽度', target: '.ah-layout', side: 'right', container: 'rewards', breakpoint: 1331,
    min: 308, neighbor: 790,
  }),
  area('asset-summary', '资产与负债', '.ah-stats'),
  area('wallet-tools', '卡夹与筛选', '.ah-board > :is(.ah-top,.ah-tools)'),
  area('credit-cards', '信用卡', '.ah-grid'),
  area('debit-cards', '借记卡与钱包', '.pv-debit-cards'),
  area('wallet-tickets', '酒店房券', '.ah-tickets'),
  area('wallet-due', '还款日历', '.ah-layout > aside > .ah-panel:has(.ah-light)'),
  area('wallet-count', '开卡统计 · 5/24', '.wi-cards'),
  area('wallet-inquiries', '信用卡与银行查询', '.wi-queries'),
  view('wallet-layout', '单卡详情与侧栏', '.aw-wallet-grid', {
    label: '卡夹宽度', side: 'left', container: 'card-flow-workspace', breakpoint: 821, min: 230, neighbor: 520,
  }),
  area('wallet-annual', '年度收益', '.wallet-detail .hero .aw-annual'),
  area('wallet-welcome', '开卡奖励进度', '.wallet-detail .hero .aw-welcome'),
  area('wallet-history', '卡片历史', '.arch-history'),
  area('wallet-eligibility', '申请资格与冷却期', '.arch-rules'),
  area('wallet-usage', '使用记录', '.aw-history'),
  view('points-layout', '积分与里程', '.rp-page', {
    label: '账户详情宽度', target: '.rp-layout', side: 'right', container: 'card-flow-workspace',
    breakpoint: 960, min: 360, neighbor: 480,
  }),
  area('points-toolbar', '积分筛选与搜索', '.rp-toolbar'),
  area('points-collection', '积分账户卡片', '.rp-gallery'),
  area('points-account', '积分余额与关联卡', '.rp-info'),
  area('points-records', '积分变动明细', '.rp-records'),
  view('planner-layout', '申请规划', '.ap-page', {
    label: '规划右栏宽度', target: '.ap-grid', side: 'right', container: 'card-flow-workspace',
    breakpoint: 1060, min: 334, neighbor: 595,
  }),
  area('planner-tools', '申请记录与操作', '.ap-title'),
  area('planner-compare', '资格与冷却期', '.ap-compare', 'planner-main'),
  area('planner-history', '申请历史记录', '.ap-history', 'planner-main'),
  area('planner-agenda', '申请日程', '.ap-agenda', 'planner-side'),
  area('planner-frequency', '开卡频率', '.ap-frequency', 'planner-side'),
];

export const assetRoles: StudioPage['roles'] = {
  title: '.finance-header-intro,.ap-title h1,.rp-toolbar h2,.ah-top h2,.aw-identity h2,.af-toolbar h2',
  heading: [
    '.cfl-heading h2,.cfl-details>div>strong,.wallet-detail :is(h3,h4),.aw-library-head h2,.aw-year-head b',
    '.nf-head h3,.tx-title h2,.tx-top>b,.tx-group,.af-rewards h3,.wi-header b',
    '.rp-head h3,.rp-id h2,.rp-id h3,.ap-head h3,.arch-top h3,.hk-assets .ah-name>b,.pv-card .mt-name',
  ].join(','),
  body: [
    '.af-kind,.af-merchant,.cfl-empty,.af-subtotal span,.wallet-detail :is(.condition,.terms-note,.wallet-empty,.offer-entry strong,.wallet-period)',
    '.nf-caption,.nf-caption>span,.nf-cat,.nf-empty,.nf-sum>span,.nf-net>span,.fm-breakdown>summary,.tx-empty',
    '.ah-stats>button,.ah-pair>span,.ah-bill,.ah-side>span,.wi-numbers,.wi-next,.aw-identity>div:not(.aw-card-tools)',
    '.aw-annual dt,.aw-rule p,.aw-event span,.arch-rule p,.arch-event p,.ap-empty,.ap-note,.rp-blank,.rp-empty',
    '.rp-id b,.rp-due,.rp-links button,.rp-tile-head b,.rp-null,.ap-pair strong,.ap-moment .ap-name',
  ].join(','),
  table: [
    '.cfl-row-text :is(strong,span),.wallet-detail .readout dd,.tx-item,.tx-item>span,.tx-item b,.aw-card-option>strong',
    '.ah-side strong,.ah-ticket b,.wi-firm b,.aw-event strong,.aw-rule h4,.wo-name-line b,.arch-event strong',
    '.rp-log>span,.rp-log time,.ap-log,.ap-log b,.ap-identity b,.ap-pair b,.arch-rule b',
  ].join(','),
  value: [
    '.af-amount,.af-subtotal strong,.af-net strong,.cfl-details dd,.cfl-balances dd:not(.cfl-missing),.af-period-summary b',
    '.wallet-detail :is(.figure,.rule-rate,.value-cell strong,.limit),.nf-amt,.nf-sum>b,.nf-net>b,.nf-line-reward',
    '.tx-totals strong,.tx-section strong,.tx-group b,.ah-stats strong,.ah-pair :is(b,strong),.ah-perk>b,.ah-side>b,.pv-card .mt-bottom>strong',
    '.wi-count,.aw-identity :is(dd,dd>button),.aw-annual :is(strong,dd,b:not(.aw-year-head b)),.aw-welcome strong,.aw-rule :is(b,strong),.aw-event b',
    '.rp-tile-end strong,.rp-amounts :is(b,strong),.rp-log>b,.ap-counters b,.ap-moment time,.ap-feature b,.arch-chip',
  ].join(','),
  control: [
    '.finance-header button,.af-view-tabs button,.cf-workspace-tools button,.af-toolbar :is(button,input,select),.cfl-library :is(input,button:not(.cfl-row))',
    '.nf-head button,.tx-title :is(select,button),.tx-top button,.tx-all,.ah-top button,.ah-tools :is(input,select,button),.ah-heading :is(select,button)',
    '.aw-collection :is(input,button:not(.aw-card-option)),.wallet-detail :is(input,select,.tabs button,.aw-card-tools button,.tools button,.wo-btn,.small-edit,.aw-year-head button)',
    '.hk-plan :is(.btn,.seg button,input,.link,.ap-manage button,.wi-tabs button,.arch-shortcuts button),.hk-pts :is(.btn,.seg button,input,.rp-head button)',
  ].join(','),
  auxiliary: [
    '.af-workspace small,.cfl-details dt,.cfl-balances dt,.cfl-missing,.cfl-heading>span,.af-period-range,.af-breakdown-heading span',
    '.wallet-detail :is(.issuer,.subdued,.subject>span,.meta,.readout dt,.value-cell>span,.open-section>header>span)',
    '.nf-warning,.tx-caption span,.rp-legend span,.ap-caption span,.aw-rule-head span,.aw-identity dt,.ah-side time,.wi-inquiry time',
  ].join(','),
};
export const assetRows = [
  '.cfl-row,.wallet-detail :is(.benefit-row,.cover-row,.rule-entry,.readout)',
  '.tx-item,.nf-detail,.ah-side,.aw-rule:not(.aw-rule-head),.aw-event,.rp-log:not(.rp-legend),.ap-log,.ap-row,.wi-inquiry',
].join(',');

export const bonusModules: StudioModule[] = [
  view('bonus-layout', '一次性活动', '.gf-app[data-section=one_time]', {
    target: '.gf-board', label: '资金日历宽度', side: 'right', container: 'golden',
    breakpoint: 1151, min: 310, neighbor: 695,
  }),
  area('bonus-heading', '标题与活动工具', '.br-page-header'),
  area('bonus-activities', '活动与达标进度', '.gf-list'),
  area('bonus-phases', '分期与附加条件', '.gf-details'),
  area('bonus-calendar', '资金日历', '.gf-calendar > .gf-side:first-child', 'bonus-side'),
  area('bonus-hold', '留存与释放', '.gf-held', 'bonus-side'),
  area('bonus-timeline', '账户时间线', '.gf-timeline'),
  view('ongoing-layout', '长期活动', '.gfl-workspace', {
    target: '.gfl-board', label: '明细栏宽度', side: 'right', container: 'golden-long',
    breakpoint: 1111, min: 380, neighbor: 610,
  }),
  area('ongoing-summary', '长期活动汇总', '.gfl-summary'),
  area('ongoing-list', '平台与收益', '.gfl-platforms'),
  area('ongoing-filter', '平台筛选', '.gfl-toolbar'),
  area('ongoing-detail', '活动明细', '.gfl-detail'),
  area('ongoing-history', '收支记录', '.gfl-history'),
  view('bonus-guides', '论坛与指南', '.br-reference-panel'),
];

export const bonusRoles: StudioPage['roles'] = {
  title: 'h1,.finance-header-intro',
  heading: 'h2:not(.finance-header-intro),h3,h4,legend,.gf-name b,.br-stat :is(span,dt),.gfl-brand b,.gfl-identity b',
  body: 'p,li,.gf-due b,.gf-criteria b,.gf-details,.gf-fee b,.gf-event b,.gf-name,.gfl-empty,.gfl-identity p,.gfl-record span,.br-reference-panel a',
  table: 'td,th,td>span,td>button,td>div,.gf-grid :is(.gf-opened,.gf-safe,.gf-repeat) b,.gf-head>*,.gf-event time,.gfl-head>*,.gfl-item,.gfl-record b',
  auxiliary: 'small,.br-hint,.br-badge,.gfl-status,.gfl-foot,.gfl-item time,.br-condition-date,.br-condition-reminders',
  value: 'strong,dd,.gf-reward>b,.gf-held b,.gf-event>b,.br-stat b,.gfl-summary b,.gfl-amount,.gf-phase-value,.br-money',
  control: '.finance-header button,.br-page-header button,.br-toolbar :is(button,input,select),.br-row-action-buttons button,.br-pagination button,.gf-between button,.gfl-toolbar :is(button,input,select),.gfl-buttons button,.gfl-link,.br-table button',
};
export const bonusRows = '.br-table td,.gf-summary,.gf-event,.gfl-item,.gfl-record,.br-condition-period';
