import { addDays, addMonths } from './bank-rewards/dateOnly'
import { componentReceiptTotals } from './bank-rewards/logic'
import { emptyOffer, type ActivityStatus, type EntryKind, type RewardAccount, type RewardOffer, type RewardState } from './bank-rewards/types'

/** Synthetic examples for the demo profile only. Amounts are integer cents.
 * Use the supplied calendar, including for dates near month ends and DST. */
export function enrichRewards(state: RewardState, day: (n: number) => string, createdAt: string): void {
  const { userId } = state
  const today = day(0)
  const month = today.slice(0, 7) + '-01'
  const recent = (daysAgo: number) => day(-Math.min(daysAgo, Number(today.slice(8)) - 1))

  function open(key: string, bankName: string, productName: string, openedOn: string,
    terms: Partial<RewardOffer>, record: Partial<RewardAccount> = {}) {
    const offer: RewardOffer = {
      ...emptyOffer(userId), id: 'demo-golden-' + key, bankName, productName, applicationStatus: 'opened',
      payoutDays: 30, payoutAnchor: 'qualification', payoutTiming: 'within', payoutDayUnit: 'calendar',
      createdAt, updatedAt: createdAt, notes: '模拟活动，金额和条件仅供体验。', ...terms,
    }
    state.offers.push(offer)
    const account: RewardAccount = {
      userId, id: offer.id + '-account', offerId: offer.id, name: bankName, openedOn, closedOn: null,
      bonusReceivedOn: null, bonusReceivedCents: null, minHoldDays: offer.minHoldDays,
      notes: '演示账户', historyOnly: false, closureMethod: '', syncIncome: false, exchangeRate: null,
      incomeCurrency: offer.currency, createdAt, updatedAt: createdAt, ...record,
    }
    state.accounts.push(account)
    let sequence = 0
    return (kind: 'dd' | 'debit' | 'credit', date: string, amountCents: number, sourceNote: string) => {
      state.ddEvents.push({id: account.id + '-' + ++sequence, userId, accountId: account.id, kind,
        date, amountCents, sourceNote: sourceNote + '（演示）'})
    }
  }

  // Opening-based reward periods and calendar-month fee waivers are independent.
  const stanford = open('stanford', 'Stanford FCU', '斯坦福 · 分期开户奖励', day(-47), {
    bonusCents: 30_000, rewardCycleCount: 3, cycleBasis: 'opening', ddAmountCents: 250_000,
    ddAmountMode: 'total', cycleDebitCents: 100_000, minHoldDays: 180,
    feeGoalCents: 200_000, feeMetric: 'dd', feeBasis: 'calendar', monthlyFee: '$10',
    feeNote: '每自然月工资直存累计满 $2,000 可免当月月费。',
    repeatable: true, repeatAnchor: 'close', repeatIntervalMonths: 24,
    requirements: '演示活动，按开户日连续考核 3 期，每期工资 DD 累计满 $2,500 且借记卡消费满 $1,000。全部达标后 30 天内发放一次奖励。',
  })
  stanford('dd', day(-40), 260_000, '松林书店工资')
  stanford('debit', day(-28), 110_000, '摄影器材')
  stanford('dd', recent(8), 180_000, '松林书店工资')
  stanford('debit', day(-6), 120_000, '工作室设备')

  // An isolated combined example. Keep the third period live even at month end.
  const opened=addMonths(month,-2)
  const txDays=[0,1].flatMap(i=>[2,8,15].map(d=>addDays(addMonths(opened,i),d))).concat(recent(5),today)
  const combined=open('combined','星河银行','三期综合开户奖励',opened,{
    bonusCents:80_000,rewardMode:'combined',promoCode:'DEMO800',startsOn:opened,expiresOn:addDays(addMonths(month,1),-1),
    rewardCycleCount:3,cycleBasis:'opening',ddAmountCents:250_000,ddAmountMode:'total',
    cycleDebitCents:100_000,cycleCreditCents:50_000,
    transactionMode:'periodic',transactionCycleBasis:'statement',transactionStatementDay:31,transactionGoal:3,transactionCycleCount:3,
    depositGoalCents:1_500_000,depositDeadlineAnchor:'redemption',depositDeadlineDays:10,depositHoldBasis:'funded',depositHoldMonths:2,
    monthlyFee:'$12',feeMetric:'credit',feeBasis:'statement',feeStatementDay:20,feeGoalCents:30_000,feeFreeCycles:1,
    feeNote:'首期免费，后续每个账单期信用卡消费满 $300 免月费。',
    additionalConditions:'已开通电子账单并完成首笔线上缴费。',payoutAnchor:'qualification_month_end',
    payoutDayUnit:'business',payoutDays:10,minHoldDays:180,earlyClosePenalty:'提前关户扣 $25',closureMethod:'到网点办理',
    repeatable:true,repeatAnchor:'close',repeatIntervalMonths:24,
    requirements:'每期工资直存、借记卡消费、信用卡消费均须达标。交易按账单期统计，另核对留存和附加条件。'
  },{promoRedeemedOn:opened,depositBalances:[{id:'sample-balance',amountCents:1_500_000,date:opened,note:'示例合格资金'}],
    qualifyingTransactions:txDays.map((date,i)=>({date,id:'sample-trade-'+i,note:'示例合格交易'}))})
  for(const i of [0,1,2]){
    const when=i===2?today:addDays(addMonths(opened,i),12)
    combined('dd',when,i===2?180_000:250_000,'工资直存')
    combined('debit',when,120_000,'借记卡消费')
    combined('credit',when,i===2?32_000:50_000,'信用卡消费')
  }
  open('wells', 'Wells Fargo', '高息储蓄', day(-51), {
    accountType: '储蓄账户', bonusCents: 52_500, depositGoalCents: 1_500_000,
    depositDeadlineDays: 15, depositHoldBasis: 'funded', depositHoldDays: 60, minHoldDays: 90,
    requirements: '演示活动，开户后 15 天内存足 $15,000，连续保持 60 天。',
  }, { depositBalances: [{ id: 'demo-wells-balance', date: day(-51), amountCents: 1_500_000, note: '首次存足合格余额' }] })

  const componentReceipts = { dd: { date: day(-43), cents: 30_000 } }
  const fifth = open('fifth', 'Fifth Third Bank', '双档奖励', day(-79), {
    rewardMode: 'separate', bonusCents: 45_000, ddBonusCents: 30_000, depositBonusCents: 15_000,
    ddAmountCents: 150_000, ddAmountMode: 'total', deadlineDays: 60, depositRequiresDd: true,
    depositGoalCents: 500_000, depositDeadlineDays: 15, depositHoldBasis: 'funded', depositHoldDays: 60,
    minHoldDays: 120, payoutDays: 15,
    requirements: '演示活动，60 天内工资 DD 累计满 $1,500 可获 $300。开户后 15 天内存足 $5,000 并连续保持 60 天，且 DD 已达标，可再获 $150。',
  }, {
    componentReceipts, ...componentReceiptTotals(componentReceipts),
    depositBalances: [{ id: 'demo-fifth-balance', date: day(-68), amountCents: 500_000, note: '已核对的外部存入资金' }],
  })
  fifth('dd', day(-58), 150_000, '画廊工资')

  // A rolling, illustrative six-cycle activity, deliberately separate from the dated ALLY300 rules.
  const ally = open('ally', 'Ally Bank', '工资直存礼 · 六期演示', addMonths(month,-2), {
    bonusCents: 30_000, ddAmountCents: 100_000, ddAmountMode: 'total',
    rewardCycleCount: 6, cycleBasis: 'calendar', minHoldDays: 180,
    requirements: '模拟规则，连续 6 个自然月，每月工资直存累计满 $1,000。仅用于演示分期进度。',
  })
  ally('dd', addDays(addMonths(month,-2),4), 125_000, '海岸工作室工资')
  ally('dd', addDays(addMonths(month,-1),4), 100_000, '海岸工作室工资')
  ally('dd', recent(5), 60_000, '海岸工作室工资')

  const us = open('us', 'U.S. Bank', '支票账户奖励', day(-136), {
    bonusCents: 45_000, ddAmountCents: 150_000, ddCount: 2, ddAmountMode: 'per_deposit',
    deadlineDays: 90, payoutDays: 60, minHoldDays: 180,
    requirements: '演示活动，开户后 90 天内完成 2 笔工资直存，每笔至少 $1,500。',
  }, { bonusReceivedOn: recent(7), bonusReceivedCents: 45_000 })
  us('dd', day(-93), 156_000, '海岸工作室工资')
  us('dd', day(-55), 150_000, '海岸工作室工资')

  const chaseOpened = addMonths(day(32), -24)
  const chase = open('chase', 'Chase', '支票账户奖励', chaseOpened, {
    bonusCents: 30_000, ddAmountCents: 150_000, ddAmountMode: 'total', deadlineDays: 90,
    minHoldDays: 180, repeatable: true, repeatAnchor: 'open', repeatIntervalMonths: 24,
    requirements: '演示活动，90 天内工资直存累计满 $1,500。再次申请需距上次开户满 24 个月。',
  }, {bonusReceivedOn: addDays(chaseOpened, 60), bonusReceivedCents: 30_000,
    closedOn: addDays(chaseOpened, 214), closureMethod: '网点办理'})
  chase('dd', addDays(chaseOpened, 34), 150_000, '画廊工资')

  // The history is the only source of the long-term totals. No transaction,
  // account balance or independently stored summary is created here.
  type Line = [date: string, kind: EntryKind, cents: number, title: string]
  const history = (amounts: number[], title: string, skipMonths = 0): Line[] => amounts.map((cents, i) =>
    [addDays(addMonths(month, -i - skipMonths), -1), 'earning', cents, title])
  const entries = (state.entries ??= [])
  let rank = 0
  function activity(key: string, bankName: string, productName: string, activityStatus: ActivityStatus, lines: Line[]) {
    const id = 'demo-golden-' + key
    const dates = lines.map(row => row[0]).sort()
    const startsOn = dates[0].slice(0, 7) + '-01'
    const last = dates[dates.length - 1]
    // Keep the display order stable even on the first day of a month.
    const updatedAt = last + 'T0' + (8 - rank++) + ':00:00.000Z'
    state.offers.push({...emptyOffer(userId), id, bankName, productName, activityType: 'long_term',
      activityStatus, startsOn, expiresOn: activityStatus === 'ended' ? last : null,
      createdAt: startsOn + 'T00:00:00.000Z', updatedAt})
    lines.forEach(([date, kind, amountCents, title], index) => {
      const added = date + 'T00:' + String(30 - index).padStart(2, '0') + ':00.000Z'
      entries.push({id: id + '-' + index, userId, offerId: id, kind, amountCents, title, notes: '',
        date, createdAt: added, updatedAt: added})
    })
  }
  activity('sofi', 'SoFi', '储蓄利息与加息奖励', 'active', [
    [recent(1), 'earning', -250, '加息奖励冲正'],
    [recent(3), 'earning', 800, '本月加息奖励'],
    [recent(7), 'withdrawal', 200_000, '转回支票账户'],
    [recent(16), 'earning', 1500, '上月加息奖励'],
    [addDays(month, -1), 'earning', 3250, '上月储蓄利息'],
    [addMonths(month, -1), 'deposit', 1_000_000, '首次存入'],
  ])
  activity('rakuten', 'Rakuten', '购物返现', 'active', [
    [recent(2), 'earning', 2825, '服饰返现'], [recent(11), 'earning', 2000, '家居返现'],
    [addDays(month, -3), 'withdrawal', 21_500, '返现转出'],
    ...history([1250, 3050, 4800, 2150, 1690, 2900, 3675, 1900, 3245, 3190], '购物返现'),
  ])
  activity('fidelity', 'Fidelity', '现金管理收益', 'active', [
    [recent(4), 'earning', 6580, '现金管理收益'],
    [addDays(month, -16), 'withdrawal', 450_000, '资金转出'],
    [addMonths(month, -7), 'deposit', 1_800_000, '首次存入'],
    ...history([7210, 5880, 5430, 6010, 6910, 5190, 5050], '月度收益'),
  ])
  activity('paypal', 'PayPal', '储蓄利息', 'active', [
    [recent(9), 'earning', 1280, '储蓄利息'],
    [addDays(month, -9), 'withdrawal', 180_000, '提取至支票账户'],
    [addMonths(month, -9), 'deposit', 500_000, '首次存入'],
    ...history([1460, 1675, 2375, 1865, 1580, 2536, 1950, 1815, 2100], '储蓄利息'),
  ])
  activity('capital', 'Capital One', '储蓄加息活动', 'paused', [
    [addDays(month, -12), 'withdrawal', 1_000_000, '转出本金'],
    [addMonths(month, -6), 'deposit', 1_250_000, '首次存入'],
    ...history([3650, 3850, 4150, 3650, 3800, 3850], '储蓄加息'),
  ])
  activity('discover', 'Discover', '借记卡消费返现', 'ended', [
    [addDays(addMonths(month, -1), -1), 'withdrawal', 14_120, '返现提取'],
    ...history([1320, 1850, 1950, 1175, 1900, 1050, 2180, 1325, 1370], '消费返现', 1),
  ])
}
