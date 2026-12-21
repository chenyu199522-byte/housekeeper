import type { Transaction, User } from '../types'
import { startActivity, finishActivity } from './assistantActivity'
import { buildAvatarDataUri } from './avatar'
import { validateState } from './bank-rewards/logic'
import { emptyOffer, emptyState } from './bank-rewards/types'
import { profileNodeId } from './cardFlowModel'
import { CURRENT_USER } from './currentUser'
import { COLLECTION_KEYS, type BackupPayload } from './db'
import { normalizeTransaction } from './financeCatalog'
import { normalizeFinanceCatalog } from './financeCategories'
import { localDateKey } from './localDate'
import { getStorageStatus, readCollection, storageGetRaw, storageSetBatch } from './storage'
import { saveDailyExpenses } from './ub-ledger/dailyExpenses'
import { LedgerEngine } from './ub-ledger/engine'
import { syncUberIncome } from './ub-ledger/financeSync'
import { validateUBState } from './ub-ledger/migration'
import { emptyDraft, emptyUBState } from './ub-ledger/state'
import { applyTimeUsageAction } from './ub-ledger/timeUsage'
import { applyBenefit, setWalletProfile } from './walletBenefits'

import {previewSize} from './demoPreview'
import {enrichPortfolio} from './demoPortfolio'
import {rewardRows} from './rewardAssets'
import {sampleRewardBook} from './demoRewardAssets'
import {enrichRewards} from './demoGolden'
import {addPreviewCards,previewExpenses,previewIncome} from './demoCards'
const userId = '83bf79d0-c39f-4567-89cc-874a0a9a0071'
const checking = 'demo-checking'
const gold = 'demo-gold'
const travel = 'demo-travel'
type Day = (offset: number) => string
const payday = (day:Day) => day(-Math.min(5, Number(day(0).slice(8))-1))

function makeProfile(day: Day) {
  const count=previewSize()
  const user = normalizeFinanceCatalog({
    id: userId, username: '林小满 · 演示', avatar: buildAvatarDataUri('林小满'),
    currency: 'USD', language: typeof window!=='undefined'&&window.katanos?.initialLanguage==='en'?'en':'zh', theme: 'cyberpunk', wallpaperMode: 'default',
    soundEnabled: false, seasonalEffect: 'none', closeBehavior: 'quit',
    reminderBoard: { noteSize:192, fontSize:16, countdowns: [{
      id: 'demo-exhibit', title: '海边摄影展开幕', date: day(9), time: '10:00',
      repeat: 'once', pinned: true, progressStart: day(-12),
    }] },
    financeAccounts: [
      { id: checking, name: 'Uber Pro Card', accountType: 'debit', openingDate: day(-18),
        openingBalanceCents: 225000, openingBalanceKnown: true, active: true },
      { id: gold, name: 'American Express Gold', accountType: 'credit', openingDate: day(-135),
        openingBalanceCents: 500000, openingBalanceKnown: true, creditLimitCents: 500000, active: true },
      { id: travel, name: 'Chase Sapphire Preferred', accountType: 'credit', openingDate: day(-216),
        openingBalanceCents: 800000, openingBalanceKnown: true, creditLimitCents: 800000, active: true },
      ...(count===13?[]:[{ id: 'demo-spare', name: 'United Explorer', accountType: 'credit' as const, creditLimitCents:900000, openingDate: day(-64),
        openingBalanceCents: 900000, openingBalanceKnown: true, active: true }]),
    ],
  }, ['鲜花', '阅读', '日用品', '餐饮返现', '餐饮','美国超市','机票',...(count===13?['返现','活动奖励','利息','充电返现']:[])])
  const node = profileNodeId(gold)
  setWalletProfile(user, node, {
    product: 'amex', last4:'0584', opened: day(-135), kind: '主卡', memo: '演示用的日常餐饮卡',
    offers: [
      {id:'demo-lazy',merchant:'Lazy Dog Restaurant & Bar',title:'Lazy Dog Restaurant & Bar 优惠',
        terms:'Earn +4 Membership Rewards® points per eligible dollar spent, up to 5,000 points',
        status:'enrolled',end:day(20),uses:[{id:'demo-lazy-1',usedOn:day(0),spendCents:6200}]},
      ...(count===13?[{
        id:'demo-repeat',title:'消费满 $50 返 $10，可用 3 次',merchant:'Harbor Coffee',category:'餐饮',
        status:'enrolled' as const,channel:'both' as const,rewardCents:1000,minCents:5000,end:day(22),
        usageRule:{mode:'repeat' as const,maxUses:3,minCents:5000,rewardCents:1000},
        uses:[{id:'demo-repeat-1',usedOn:day(-3),spendCents:5500,receivedOn:day(0),receivedCents:1000}]
      }]:[]),
      {id:'demo-gold-store',title:'门店消费满额返现',merchant:'Walmart',category:'超市百货',channel:'store',
        status:'enrolled',rewardCents:500,minCents:7500,end:day(12),terms:'模拟优惠，仅用于体验。'},
      { id: 'demo-floral', title: '街角花店 · 满 $30 减 $5（演示）', end: day(16) }],
  }, 0)
  applyBenefit(user, node, {
    product: 'amex', benefitId: 'dining', amountCents: 650,
    expectedRevision: 1, period: day(0).slice(0, 7),
  }, day(0), 'manual')
  setWalletProfile(user, profileNodeId(travel), {
    product: 'sapphire', last4:'3629', opened: day(-216), memo: '演示用的出行卡',
    offers: [
      {id:'demo-blue-store',title:'Walmart',merchant:'Walmart',category:'超市百货',channel:'store',
        rateBps:1000,capCents:2000,status:'enrolled',end:day(2),terms:'模拟优惠。仅限直接付款，礼品卡和第三方代付不参加。'},
      {id:'demo-coffee',title:'门店咖啡',merchant:'Starbucks',category:'咖啡茶饮',channel:'store',minCents:1500,rewardCents:500,status:'available',end:day(3)},
      {id:'demo-delivery',title:'外卖订单',merchant:'DoorDash',category:'餐饮外送',channel:'online',rateBps:1500,capCents:1200,status:'enrolled',end:day(7)},
      {id:'demo-fuel',title:'加油站消费',merchant:'Shell',category:'加油出行',channel:'store',minCents:5000,rewardCents:500,status:'enrolled',end:day(9)},
      {id:'demo-travel',title:'官网预订',merchant:'Marriott',category:'旅行住宿',channel:'online',minCents:25000,rewardCents:5000,status:'available',end:day(12)},
      {id:'demo-sports',title:'官网购物',merchant:'Nike',category:'运动服饰',channel:'online',rateBps:1000,capCents:3000,status:'enrolled',end:day(20)},
      {id:'demo-music',title:'会员订阅',merchant:'Spotify',category:'音乐订阅',channel:'online',minCents:1000,rewardCents:300,status:'enrolled',usedOn:day(0),end:day(24)},
    ],
  }, 0)
  addPreviewCards(user,count,day)
  setWalletProfile(user,profileNodeId(checking),{product:'uber',last4:'8351',uberTier:'diamond'},0)
  if(count===13)setWalletProfile(user,profileNodeId('demo-preview-apple'),{
    last4:'0274',opened:day(-56),kind:'主卡',memo:'演示用的日常消费卡'
  },0)
  const book=sampleRewardBook(user,day)
  if(count===13){
    const programs=new Set([checking,gold,travel,'demo-preview-apple'])
    book.accounts=book.accounts.filter(a=>programs.has(a.accountId))
    book.changes=book.changes.filter(a=>programs.has(a.accountId))
  }
  user.rewardAssets=book
  return user
}

function workAndFinance(user: User, day: Day) {
  const engine = new LedgerEngine(emptyUBState(userId))
  const { state } = engine
  state.mode = 'unified'
  state.vehicles[0].model = '小蓝 · 电动轿车'
  const expenses: [number, string, string, number, string][] = [
    [0, 'United Airlines', '机票', 309, user.financeAccounts?.some(a=>a.id==='demo-spare')?'demo-spare':travel],
    [0, '街角花店 · 白色洋桔梗', '鲜花', 18.5, gold],
    [0, 'Lazy Dog Restaurant & Bar', '餐饮', 62, gold],
    [0, 'Whole Foods Market', '美国超市', 58, gold],
    [-1, '松林书店 · 摄影画册', '阅读', 27, travel],
    [-2, '海湾市集 · 蔬菜水果', 'food', 42.8, gold],
    [-3, '观景台停车', 'transport', 8, travel],
    [-4, '云朵影城 · 双人电影票', 'entertainment', 24, gold],
    [-6, '街角花店 · 玻璃花瓶', '日用品', 12.6, checking],
    [-8, '水电费', 'utilities', 84.23, checking],
    [-10, '松林读书会 · 茶点', 'food', 16.5, gold],
    [-12, '港口渡轮', 'transport', 9.5, travel],
    [-14, '长街面馆 · 番茄手擀面', 'food', 13.5, gold],
    [-17, '画框与相纸', '日用品', 31.2, checking],
    [-20, '山谷音乐会', 'entertainment', 35, travel],
    [-24, '海湾市集 · 一周食材', 'food', 56.32, gold],
  ]
  const sleeves=user.financeAccounts?.length===13
  if(sleeves)expenses.push([0,'街角充电站','energy-electric',27.08,checking],[0,'海湾餐厅','餐饮',28.5,travel])
  expenses.push(...previewExpenses(user))
  let transactions = expenses.map(([n, description, category, amount, assetAccountId], i) =>
    normalizeTransaction({ id: 'demo-spend-' + i, userId, description, category, amount,
      assetAccountId, sourceType: 'manual', type: 'expense', date: day(n) }, user))
  const income: Transaction[] = [
    { id: 'demo-wages', userId, description: '松林书店 · 摄影兼职工资', type: 'income', sourceType: 'manual',
      amount: 600, assetAccountId: checking, category: 'salary', incomeClass: 'labor', incomeType: 'salary', date: payday(day) },
    { id: 'demo-cashback', userId, description: '长街面馆 · 用餐返现', type: 'income', sourceType: 'manual',
      amount: 1.35, assetAccountId: gold, category: '餐饮返现', incomeClass: 'extra', incomeType: 'cashback', date: day(-13),
      projectId: 'project:cashback' },
  ]
  if(sleeves)income.push(
    {id:'demo-x-rebate',userId,description:'X Money · 消费返现',category:'返现',amount:0.45,assetAccountId:'demo-preview-x',date:day(0),type:'income',incomeClass:'extra',incomeType:'cashback',projectId:'project:cashback',sourceType:'manual'},
    {id:'demo-x-promo',userId,description:'X Money · 活动奖励',category:'活动奖励',amount:15,assetAccountId:'demo-preview-x',date:day(0),type:'income',incomeClass:'extra',incomeType:'promotion',sourceType:'manual'},
    {id:'demo-x-interest',userId,description:'X Money · 利息',category:'利息',amount:2.10,assetAccountId:'demo-preview-x',date:day(0),type:'income',incomeClass:'extra',incomeType:'interest',sourceType:'manual'},
    {id:'demo-uber-rebate',userId,description:'Uber Pro · 充电返现',category:'充电返现',amount:3.25,assetAccountId:checking,date:day(0),type:'income',incomeClass:'extra',incomeType:'cashback',projectId:'project:cashback',sourceType:'manual'},
    {id:'demo-apple-rebate',userId,description:'Apple Card · Daily Cash',category:'返现',amount:3.42,assetAccountId:'demo-preview-applecash',date:day(0),type:'income',incomeClass:'extra',incomeType:'cashback',projectId:'project:cashback',sourceType:'manual'}
  )
  previewIncome(user).forEach(([n,description,category,amount,assetAccountId],i)=>income.push({
    id:'demo-card-income-'+i,userId,description,category,amount,assetAccountId,date:day(n),
    type:'income',incomeClass:'extra',incomeType:'cashback',projectId:'project:cashback',sourceType:'manual'
  }))
  transactions.push(...income.map(tx => normalizeTransaction(tx, user)))

  // Close each sample outing before today. Leave today's form and timer free to try.
  for (let n = -36; n <= -2; n++) {
    const index = -n
    if (index % 7 < 2) continue
    const arrival = index % 3 === 0 ? '15:30' : '16:00'
    const { record } = engine.saveDaily({
      ...emptyDraft(day(n)), totalIncome: 146 + index % 13 * 3.25, tipIncome: 11 + index % 9,
      tripCount: 12 + index % 6, drivingMiles: 96 + index % 13, emptyMiles: 8,
      departureTime: '09:00', arrivalTime: arrival,
    })
    transactions = saveDailyExpenses(transactions, user, record, {
      energyType: 'electric', energy: String(9 + index % 5 * 1.25),
      energyPaymentAccountId: travel, toll: '', wash: '',
    }, [], ['energy'])
    for (const [action, date, time] of [
      ['depart', day(n), '09:00'], ['arrive', day(n), arrival],
      ['sleep', day(n), '22:45'], ['wake', day(n + 1), '07:00'],
    ] as const) {
      state.timeUsage = applyTimeUsageAction(state, action, { at: new Date(date + 'T' + time).toISOString() })
    }
  }
  const period=day(0).slice(0,8)+'01'
  const projected=rewardRows(user,transactions,period,day(0),day(0)).find(r=>r.accountId===travel)?.periodEstimate??0
  const manual=user.rewardAssets?.changes.find(x=>x.accountId===travel&&x.kind==='spend'&&!x.estimated)
  if(manual)manual.amount=Math.max(0,manual.amount-projected)
  validateUBState(state)
  return { ubLedger: [state], transactions: syncUberIncome(state, transactions, user) }
}

function rewards(day: Day, createdAt: string) {
  const state = emptyState(userId)
  state.offers.push({
    ...emptyOffer(userId), id: 'demo-welcome', bankName: '青禾银行', productName: '新客直存礼',
    applicationStatus: 'opened', bonusCents: 18000, ddAmountCents: 100000,
    ddAmountMode: 'total', deadlineDays: 60, payoutDays: 30,
    requirements: '演示活动，开户后 60 天内工资直存累计满 $1,000，可获 $180。',
    createdAt, updatedAt: createdAt,
  }, {
    ...emptyOffer(userId), id: 'demo-saving', bankName: '晴川储蓄社', productName: '储蓄新客礼',
    bonusCents: 9000, depositGoalCents: 150000, depositDeadlineDays: 30,
    depositHoldDays: 60, depositHoldBasis: 'funded', expiresOn: day(24),
    requirements: '演示活动，开户后 30 天内存入 $1,500，持有 60 天。',
    createdAt, updatedAt: createdAt,
  })
  state.accounts.push({
    id: 'demo-reward-account', offerId: 'demo-welcome', userId, name: '青禾银行',
    openedOn: day(-18), closedOn: null, bonusReceivedCents: null, bonusReceivedOn: null,
    syncIncome: false, historyOnly: false, minHoldDays: null, notes: '演示账户',
    closureMethod: '', exchangeRate: null, incomeCurrency: 'USD', createdAt, updatedAt: createdAt,
  })
  state.ddEvents.push({
    id: 'demo-wage-progress', userId, accountId: 'demo-reward-account', date: payday(day),
    kind: 'dd', amountCents: 60000, sourceNote: '松林书店 · 摄影兼职工资（演示）',
  })
  enrichRewards(state,day,createdAt)
  validateState(state, day(0))
  return state
}

function makeData(now: Date): NonNullable<BackupPayload['data']> {
  // Calendar arithmetic preserves the displayed local day across DST and month boundaries.
  const day: Day = offset => localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12))
  const noon = (n: number) => new Date(day(n) + 'T12:00').toISOString()
  const user = makeProfile(day)
  const finance = workAndFinance(user, day)
  const activities = rewards(day, noon(-18))
  enrichPortfolio(user, finance.transactions, activities, day)
  const schedule = [
    [-2, '挑选展览照片', '19:00', '20:00', 'work', '#3b82f6', '从海岸系列中选出五张。'],
    [0, '海边摄影展 · 装裱确认', '10:30', '11:00', 'work', '#3b82f6', '核对样张和相框尺寸。'],
    [0, '松林读书会', '19:00', '20:30', 'meeting', '#818cf8', '松林书店二楼，带上本周的摘抄。'],
    [1, '沿河慢跑', '07:30', '08:00', 'health', '#f87171', '从拱桥跑到旧码头。'],
    [3, '街角花店 · 插花课', '15:00', '16:30', 'personal', '#f472b6', '带玻璃花瓶。'],
    [9, '海边摄影展开幕', '10:00', '12:00', 'personal', '#f472b6', '海风画廊一层。'],
  ] as const
  const cards = [
    ['海边摄影展\n冲印五张照片，先试一张哑光纸。', 'blue'],
    ['松林读书会\n带上《慢慢看海》和两枚书签。', 'yellow'],
    ['周末买菜\n番茄、蘑菇、燕麦、柠檬。', 'green'],
    ['还书时顺路取回相框', 'pink'],
  ] as const
  const journal = [
    ['读书会前的小事', '傍晚要去松林书店。想把白色洋桔梗放在窗台，等阳光移到桌边，再给这本读了两遍的书拍张照。', 'happy'],
    ['海边摄影展', '最后入选的那张照片里没有人，只有潮水留下的几道白线。试着把它放在入口，和远处的灯塔对望。', 'energetic'],
    ['换一条路回家', '河边新修了一段木栈道。绕远了十分钟，却看到了几只停在旧码头上的白鹭。', 'neutral'],
    ['一杯热茶', '忙了一天，回到家把手机放进抽屉，泡了壶乌龙茶。明天给窗边的小树换盆。', 'neutral'],
  ]
  const habits = [['阅读 20 分钟', '#6366f1'], ['沿河慢跑', '#16a34a'], ['拍一张照片', '#ec4899'], ['睡前拉伸', '#d97706']]
  return {
    users: [user], ...finance, bankRewards: [activities],
    financeGoals: [{ id: 'demo-goal', userId, name: '海岸旅行', targetAmount: 1200, currentAmount: 760, targetDate: day(90) }],
    financeDebts: [{ id:'demo-camera',userId,name:'摄影器材分期',balance:480,rate:0,minPayment:80,dueDay:18 }],
    financeRecurring: [{ id:'demo-library',userId,type:'expense',amount:8.50,category:'阅读',description:'海湾图书馆 · 电子书订阅',
      frequency:'monthly',startDate:day(3),nextDate:day(3),paymentAccountId:travel }],
    financeBudgets: [{ id: 'demo-budget', userId, category: 'food', amount: 380, period: 'monthly' }],
    events: schedule.map(([n, title, start, end, type, color, description], i) => ({
      id: 'demo-event-' + i, userId, title, type, color, description, start: day(n) + 'T' + start, end: day(n) + 'T' + end,
    })),
    todos: cards.map(([text, color], i) => ({
      id: 'demo-note-' + i, userId, text, color, isCompleted: i === 3, createdAt: noon(-i - 1),
      x: 24 + i % 2 * 222, y: 24 + Math.floor(i / 2) * 222,
    })),
    checklists: [{
      id: 'demo-packing', userId, title: '摄影包', color: 'purple', createdAt: noon(-3), updatedAt: noon(-1),
      items: ['充满电的相机', '备用电池', '清洁布', '三脚架'].map((text, order) => ({
        id: 'demo-item-' + order, text, order, isChecked: order < 2,
      })),
    }],
    journal: journal.map(([title, body, mood], i) => ({
      id: 'demo-diary-' + i, userId, mood, date: i ? noon(-i) : now.toISOString(),
      content: '<p>' + title + '</p><p>' + body + '</p>',
    })),
    habits: habits.map(([title, color], i) => ({
      id: 'demo-habit-' + i, userId, title, color, createdAt: noon(-31),
      logs: Array.from({ length: 28 }, (_, n) => n - 27).filter(n => (n - i) % (i + 3) !== 0 && (n || i === 1)).map(day),
    })),
    books: [
      { id: 'demo-reading', userId, title: '慢慢看海', author: '闻溪', status: 'toread', pageCount: 248,
        currentPage: 112, addedAt: noon(-24), startedAt: noon(-8), notes: '松林读书会准备分享第三章。' },
      { id: 'demo-next', userId, title: '城市的另一面', author: '夏言', status: 'toread', addedAt: noon(-2), pageCount: 216 },
      { id:'demo-photo', userId, title:'光影笔记', author:'顾晴', status:'toread', addedAt:noon(-10), pageCount:180, currentPage:42, startedAt:noon(-3) },
      { id:'demo-street', userId, title:'小巷里的植物', author:'阿南', status:'toread', addedAt:noon(-5), pageCount:320 },
      { id:'demo-trail', userId, title:'山海之间', author:'苏遥', status:'toread', addedAt:noon(-3), pageCount:295 },
      { id: 'demo-finished', userId, title: '黄昏的渡轮', author: '叶轻舟', status: 'read', addedAt: noon(-45),
        rating: 5, pageCount: 180, currentPage: 180, finishedAt: noon(-6), notes: '喜欢作者拍摄港口的角度。' },
      { id: 'demo-wishlist', userId, title: '沿着光线散步', author: '林屿', status: 'tobuy', addedAt: noon(-1) },
    ],
    archives: [
      ['松林书店', '松林读书会', '读书会在二楼，楼梯旁有还书箱。', 'other'],
      ['顾晓舟', '海风画廊', '海边摄影展的策展搭档，负责布展。', 'friend'],
      ['街角花店', '手作教室', '插花课可自带花瓶，工具由教室提供。', 'other'],
      ['晴空诊所', '体检中心', '体检前一天整理好既往资料。', 'medical'],
    ].map(([name, affiliation, description, category], i) => ({
      id: 'demo-archive-' + i, userId, name, affiliation, description, category, phone: '', email: '',
      createdAt: noon(-7), updatedAt: noon(-2),
    })),
  }
}

async function exampleActivity() {
  for (const { status, ...fields } of [
    { source: 'api', module: '日程', action: '查询', status: 'ok', targetId: 'demo-event-2',
      summary: '演示 · 今天 19:00 有松林读书会。' },
    { source: 'external', module: '提醒', action: '添加便签', status: 'ok', targetId: 'demo-note-0',
      summary: '演示 · 已添加「海边摄影展」冲印便签。' },
    { source: 'api', module: '财务', action: '删除交易', status: 'blocked', targetId: 'demo-spend-1',
      summary: '演示 · 保留了街角花店的 $18.50 支出。', risk: true,
      details: '演示拦截。删除交易需要本人确认，未修改账本。' },
    { source: 'external', module: '金羊毛', action: '查询', status: 'ok', targetId: 'demo-welcome',
      summary: '演示 · 青禾银行已记录 $600 合格直存，距离目标还差 $400。' },
  ] as const) {
    const id = await startActivity(userId, fields)
    await finishActivity(userId, id, { status })
  }
}

let seeding = false

/** One fresh, isolated renderer only. Do not use restore/autosave, bank imports or external services. */
export async function seedDemo(): Promise<void> {
  if (typeof window === 'undefined' || window.katanos?.demoMode !== true || !previewSize())
    throw Error('仅能在隔离体验窗口创建演示资料。')
  if (!getStorageStatus().ready) throw Error('请先初始化本地存储。')
  if (seeding || storageGetRaw(CURRENT_USER) !== null || Object.values(COLLECTION_KEYS).some(key => readCollection(key).length))
    throw Error('发现已有资料，已停止创建演示数据。')
  seeding = true
  try {
    const data = makeData(new Date())
    const entries: [string, string][] = [[CURRENT_USER, JSON.stringify(data.users![0])]]
    for (const key of Object.keys(data) as (keyof typeof data)[])
      entries.push([COLLECTION_KEYS[key], JSON.stringify(data[key])])
    await storageSetBatch(entries)
    await exampleActivity()
  } finally {
    seeding = false
  }
}
