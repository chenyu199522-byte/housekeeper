import type { FinanceAssetAccount, User } from '../types'

type Posting = [offset: number, description: string, category: string, amount: number, accountId: string]
type Sample = [
  key: string, name: string, type: 'debit' | 'credit', openingDollars: number,
  expense: [number, string, string, number], cashback?: [number, string, number],
]

// The first four accounts and their existing ledger IDs belong to demoData.
// Append in a stable order so larger previews retain the smaller preview's rows.
const prefix = 'demo-preview-'
const samples: Sample[] = [
  ['checking2', '青禾银行', 'debit', 860,
    [0, '海港咖啡 · 冰拿铁', 'food', 7.25], [0, '海港咖啡 · 餐饮返现', 0.36]],
  ['apple', 'Apple Card', 'credit', 5500,
    [0, 'Apple Store', '日用品', 19]],
  ['usbank', 'U.S. Bank', 'debit', 2380,
    [-1, 'Costco · 家庭采购', '日用品', 86.27]],
  ['freedom', 'Chase Freedom Unlimited', 'credit', 6200,
    [0, '河畔餐厅 · 午餐', 'food', 32.6], [0, '河畔餐厅 · 用餐返现', 0.98]],
  ['paypal', 'PayPal', 'debit', 420,
    [-2, 'Target · 收纳用品', '日用品', 38.47]],
  ['strata', 'Citi Strata Premier', 'credit', 8500,
    [0, '港口披萨店 · 双人套餐', 'food', 46.5], [0, '港口披萨店 · 餐饮返现', 1.4]],
  ['venmo', 'Venmo', 'debit', 260,
    [0, '停车场 · 临时停车', 'transport', 5.5]],
  ['chase', 'Chase', 'debit', 3150,
    [-4, '家庭网络月费', 'utilities', 59.99]],
  ['venture', 'Capital One Venture X', 'credit', 12000,
    [-6, 'United Airlines · 往返机票', 'transport', 318.46]],
  ['onepay', 'OnePay', 'debit', 460,
    [-5, 'Walmart · 水果与牛奶', 'food', 28.35]],
  ['citi', 'Citi', 'debit', 1680,
    [-3, '市立美术馆 · 摄影展', 'entertainment', 22]],
  ['pnc', 'PNC Bank', 'debit', 1960,
    [-8, '城市交通卡 · 月票', 'transport', 68]],
  ['walmart', 'Walmart Card', 'debit', 350,
    [-2, 'Walmart · 清洁用品', '日用品', 21.78]],
  ['delta', 'Delta SkyMiles Gold', 'credit', 6500,
    [-9, 'Delta Air Lines · 机票', 'transport', 184.8]],
  ['applecash', 'Apple Cash', 'debit', 290,
    [-1, '松林书店 · 旅行手册', '阅读', 18.99]],
  ['bonvoy', 'Chase Marriott Bonvoy Boundless', 'credit', 9400,
    [-10, 'Marriott · 周末住宿', 'entertainment', 216.4]],
  ['current', 'Current', 'debit', 720,
    [0, '街角花店 · 花束包装', '鲜花', 12]],
  ['wells', 'Wells Fargo Active Cash', 'credit', 7200,
    [-2, 'Whole Foods · 晚餐', 'food', 23.48], [-1, 'Whole Foods · 餐饮返现', 0.47]],
  ['varo', 'Varo', 'debit', 540,
    [-12, '城市公园 · 租车骑行', 'entertainment', 16.75]],
  ['bofa', 'Bank of America Customized Cash Rewards', 'credit', 5800,
    [-7, 'Amazon · 相机收纳包', '日用品', 48.99]],
  ['spruce', 'Spruce', 'debit', 370,
    [-3, '车站便利店 · 午餐', 'food', 14.5]],
  ['travel2', '城市旅行卡', 'credit', 6800,
    [-14, 'United Airlines · 行李费', 'transport', 40]],
  ['x', 'X Money', 'debit', 610,
    [-5, '电子杂志 · 摄影月刊', '阅读', 8.99]],
  ['discover', 'Discover it', 'credit', 4800,
    [0, '海边市集 · 熟食', 'food', 24.2], [0, '海边市集 · 餐饮返现', 0.24]],
  ['blue', 'Amex Blue Cash Everyday', 'credit', 7400,
    [-6, 'Trader Joe’s · 一周食材', 'food', 53.86]],
  ['hyatt', 'Chase World of Hyatt', 'credit', 9800,
    [-15, 'Hyatt · 度假酒店', 'entertainment', 245]],
]

export function addPreviewCards(user: User, count: number, day: (offset: number) => string): void {
  const keep = (user.financeAccounts ?? []).filter(a => !a.id.startsWith(prefix))
  const size = Number.isFinite(count) ? Math.max(0, Math.trunc(count) - keep.length) : 0
  // The 13-card profile pairs three credit cards with the ten debit sleeves.
  const priority=count===13?['apple','current','applecash','varo','chase','x','spruce','walmart','paypal','venmo']:['hyatt','apple','delta','bonvoy','strata','venture']
  const rank=(s:string)=>priority.includes(s)?priority.indexOf(s):priority.length
  const additions = [...samples].sort((a,b)=>rank(a[0])-rank(b[0])).slice(0, size).map<FinanceAssetAccount>(([key, name, accountType, dollars], i) => ({
    id: prefix + key, name, accountType, active: true, openingDate: day(-56 - i * 11),
    openingBalanceCents: dollars * 100, openingBalanceKnown: true,
    ...(accountType === 'credit' ? { creditLimitCents: dollars * 100 } : {}),
  }))
  user.financeAccounts = [...keep, ...additions]
  if(count===13&&keep.some(a=>a.id==='demo-gold'))sampleStatements(user.financeAccounts,day)
}

function activeSamples(user: User) {
  const ids = new Set(user.financeAccounts?.map(a => a.id))
  return samples.filter(([key]) => ids.has(prefix + key))
}

export function previewExpenses(user: User): Posting[] {
  return activeSamples(user).map(([key, , , , expense]): Posting => [...expense, prefix + key])
}

export function previewIncome(user: User): Posting[] {
  const income: Posting[] = []
  for (const [key, , , , , reward] of activeSamples(user)) {
    if (reward) income.push([reward[0], reward[1], '餐饮返现', reward[2], prefix + key])
  }
  return income
}

// Synthetic snapshots, exclusively for the isolated 13-card profile. No bank connection.
function sampleStatements(cards: FinanceAssetAccount[],day:(offset:number)=>string) {
  const observedAt=new Date(day(0)+'T00:00:00').toISOString()
  const bills:Record<string,[number,number,number]>={
    'demo-gold':[87540,38460,4],'demo-travel':[128030,56000,9],apple:[35290,18900,12]
  }
  const pending:Record<string,number>={'demo-checking':2708,varo:850,chase:1850}
  for(const card of cards){
    const key=card.id.replace(/^demo-preview-/,'')
    const bill=bills[key]
    const currentCents=bill?.[0]??card.openingBalanceCents
    const pendingCents=pending[key]??0
    const paid=key==='apple' ? bill[1] : key==='demo-travel' ? 20000 : 0
    const sourceAccountId='sandbox-'+card.id
    card.bankSynced=true
    card.bankSyncStatus='success'
    card.bankExpectedSourceIds=[sourceAccountId]
    card.bankSnapshots=[{
      sourceAccountId,provider:'finances',institution:card.name+' · 模拟',accountType:card.accountType!,
      observedAt,sourceFreshness:'current',currency:'USD',currentCents,pendingCents,
      availableCents:bill?(card.creditLimitCents??0)-currentCents:currentCents-pendingCents,
      ...(bill?{limitCents:card.creditLimitCents,statement:{
        statementDate:day(bill[2]-25),dueDate:day(bill[2]),statementBalanceCents:bill[1],remainingDueCents:bill[1]-paid,
        status:paid===bill[1]?'paid':paid?'partial':'unpaid',remainingDueUpdatedAt:observedAt,statusUpdatedAt:observedAt
      }}:{})
    }]
  }
}
