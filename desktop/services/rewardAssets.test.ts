import { describe, expect, it } from 'vitest'
import type { Transaction, User } from '../types'
import { addDays } from './bank-rewards/logic'
import { profileNodeId } from './cardFlowModel'
import type { CardOffer } from './cardOffers'
import { addPreviewCards, previewExpenses, previewIncome } from './demoCards'
import { previewSizes } from './demoPreview'
import { sampleRewardBook } from './demoRewardAssets'
import type { BankSpendingRow } from './financeBankSpending'
import { normalizeFinanceCatalog } from './financeCategories'
import { formatReward, rewardBook, rewardRows, type Adjustment, type RewardBook, type Target } from './rewardAssets'
import { profileOf, setWalletProfile } from './walletBenefits'

const today = '2026-12-19'
const day = (n: number) => addDays(today, n)
const gold = 'demo-gold'
const travel = 'demo-travel'
const airline = 'program:air'
const uid = 'synthetic-owner'

function profile(accounts: RewardBook['accounts'] = [], changes: Adjustment[] = []) {
  const user = normalizeFinanceCatalog({
    id: uid, username: '测试', language: 'zh', currency: 'USD',
    financeAccounts: [gold, travel, 'demo-checking', 'demo-spare'].map(id => ({
      id, name: id, accountType: id === gold || id === travel ? 'credit' : 'debit',
      active: true, openingBalanceCents: 0, openingDate: day(-100),
    })),
    rewardAssets: { accounts, changes, vouchers: [] },
  }, ['餐饮', '日用品'])
  setWalletProfile(user, profileNodeId(gold), { product: 'amex', opened: day(-100) }, 0)
  setWalletProfile(user, profileNodeId(travel), { product: 'sapphire', opened: day(-100) }, 0)
  return user
}

function purchase(id: string, amount: number, overrides: Partial<Transaction> = {}): Transaction {
  return { id, userId: uid, type: 'expense', date: today, category: '餐饮', description: '海港餐厅',
    assetAccountId: gold, sourceType: 'manual', amount, ...overrides }
}
function entry(accountId: string, offset: number, amount: number): Adjustment {
  return { id: [accountId, offset, amount].join('-'), accountId, amount, date: day(offset), note: '测试调整' }
}
function row(user: User, ledger: Transaction[], id = gold, bank?: BankSpendingRow[]) {
  const result = rewardRows(user, ledger, day(-7), day(3), today, bank).find(r => r.accountId === id)
  if (!result) throw Error('Missing reward account ' + id)
  return result
}
function target(overrides: Partial<Target> = {}): Target {
  return { start: day(-10), deadline: today, goalCents: 10000, priorCents: 2000, reward: '开卡奖励', ...overrides }
}

describe('reward balances', () => {
  it('distinguishes an unregistered balance from a confirmed zero and formats each unit separately', () => {
    const user: User = { id: uid, username: '测试' }
    expect(rewardBook(user)).toEqual({ accounts: [], changes: [], vouchers: [] })
    expect(rewardRows(user, [], today, today, today)).toEqual([])
    expect(row(profile(), [])).toMatchObject({ known: false, balance: 0, auto: 'MR' })
    expect(row(profile([{ accountId: gold, unit: 'MR', opening: { amount: 0, date: today } }]), []))
      .toMatchObject({ known: true, balance: 0 })
    expect(formatReward(-2.5, 'USD')).toBe('−$2.50')
    expect(formatReward(1399, 'MR')).toBe('1,399 MR')
    expect(formatReward(2050, '里程')).toBe('2,050 里程')
  })

  it('uses the opening-day baseline once while retaining earlier period activity and separate redemptions', () => {
    const user = profile([
      { accountId: airline, label: '航空里程', unit: '里程', opening: { date: day(-3), amount: 8000 } },
    ], [
      entry(airline, -4, 100), entry(airline, -3, 50), entry(airline, -2, -1200), entry(airline, 1, 1000),
    ])
    expect(row(user, [], airline)).toMatchObject({
      manual: true, name: '航空里程', known: true, balance: 6850, adjusted: 150, added: 150,
      redeemed: 1200, estimated: 0, periodEstimate: 0,
    })
    const past = rewardRows(user, [], day(-3), day(-3), today).find(r => r.accountId === airline)
    expect(past).toMatchObject({ balance: 6850, added: 50, redeemed: 0 })
  })

  it('never converts MR or UR to cash or miles when a card uses a manual unit', () => {
    const user = profile([
      { accountId: gold, unit: 'USD', opening: { amount: 12.3, date: day(-1) } },
      { accountId: travel, unit: '里程', opening: { amount: 500, date: day(-1) } },
      { accountId: airline, label: '航空里程', unit: '里程', opening: { amount: 200, date: day(-1) } },
    ], [entry(gold, 0, 0.19), entry(gold, 0, -2.49), entry(travel, 0, 5), entry(airline, 0, -25)])
    const tx = [purchase('g', 20), purchase('s', 20, { assetAccountId: travel })]
    expect(row(user, tx)).toMatchObject({ unit: 'USD', balance: 10, estimated: 0, added: 0.19, redeemed: 2.49 })
    expect(row(user, tx).auto).toBeUndefined()
    expect(row(user, tx, travel)).toMatchObject({ unit: '里程', balance: 505, periodEstimate: 0, added: 5 })
    expect(row(user, tx, airline)).toMatchObject({ unit: '里程', balance: 175, redeemed: 25 })
  })
})

describe('ledger-derived points', () => {
  it('keeps provisional authorizations and settled charges awaiting review out of reward balances', () => {
    const user=profile()
    const bookings=[purchase('diner',41.69,{date:day(-2),assetDate:day(-1),sourceId:'a'}),
                    purchase('wash',6,{date:day(-2),assetDate:day(-1),sourceId:'b',category:'car-wash'})]
    for(const bankSpendingStatus of ['pending','posted-review'] as const){
      const pending=bookings.map(t=>({...t,bankSpendingStatus}))
      expect(row(user,[],gold,pending)).toMatchObject({balance:0,estimated:0,added:0,events:[]})
      expect(row(user,bookings,gold,pending)).toMatchObject({balance:173,estimated:173,added:173})
    }
    const posted=row(user,bookings)
    expect(posted.events.map(e=>e.amount)).toEqual([6,166.76])
    expect(posted.events.every(e=>e.date===day(-1))).toBe(true)
    const calibrated=profile([{accountId:gold,unit:'MR',corrections:[{date:day(-2),delta:500,balance:500}]}],
      [{...entry(gold,-1,1.25),kind:'spend'}])
    expect(row(calibrated,bookings)).toMatchObject({balance:674.25,manualSpend:1.25,estimated:173,added:174.25,known:true})
    const refund:BankSpendingRow={...purchase('return',-41.69,{sourceId:'refund'}),
      bankSpendingStatus:'refund',refundFor:{transactionId:'diner',sourceKey:'a'}}
    expect(row(user,bookings,gold,[refund])).toMatchObject({balance:6,added:6,estimated:6})
    expect(rewardBook(user)).toEqual({accounts:[],changes:[],vouchers:[]})
  })
  it('recalculates for edits, recategorization and deletion without appending to the ledger or reward book', () => {
    const user = profile([{ accountId: gold, unit: 'MR', opening: { amount: 500, date: day(-1) } }],
      [entry(gold, 0, 12), entry(gold, 0, -50)])
    const earlier = purchase('earlier', 2, { date: day(-3) })
    const openingDay = purchase('opening', 4, { date: day(-1) })
    const tx = [earlier, openingDay, purchase('meal', 10)]
    const original = JSON.stringify({ user, tx })
    const first = row(user, tx)
    expect(first).toMatchObject({
      auto: 'MR', estimated: 56, periodEstimate: 64, balance: 518, adjusted: 12, added: 76, redeemed: 50,
    })
    expect(row(user, tx)).toEqual(first)
    expect(JSON.stringify({ user, tx })).toEqual(original)
    tx[2] = { ...tx[2], amount: 20 }
    expect(row(user, tx).balance).toBe(558)
    tx[2] = { ...tx[2], category: '日用品' }
    expect(row(user, tx).balance).toBe(498)
    tx.pop()
    expect(row(user, tx)).toMatchObject({ balance: 478, estimated: 16, periodEstimate: 24 })
  })

  it('allocates split charges to the correct product and actual posting date, keeping the remainder on its original card', () => {
    const user = profile([
      { accountId: gold, unit: 'MR', target: target({ priorCents: 0 }) },
      { accountId: travel, unit: 'UR', target: target({ priorCents: 0 }) },
    ])
    const tx = [purchase('shared', 25, { date: day(-12), assetDate: today, statementLines: [
      { key: 'first', fingerprint: 'first', merchant: '餐厅', accountId: travel, date: day(-2), amountCents: 1000 },
      { key: 'later', fingerprint: 'later', merchant: '餐厅', accountId: gold, date: day(1), amountCents: 500 },
    ] })]
    expect(row(user, tx)).toMatchObject({ unit: 'MR', periodEstimate: 40, spentCents: 1000 })
    expect(row(user, tx, travel)).toMatchObject({ unit: 'UR', periodEstimate: 30, spentCents: 1000 })
    expect(row(user, tx, travel).events).toMatchObject([{ kind: 'spend', name: '餐厅', amount: 30, date: day(-2) }])
    expect(row(user, tx).events).toMatchObject([{ kind: 'spend', amount: 40, date: today }])
  })

  it('rounds fractional points after aggregation and ignores duplicate, future and unrelated transactions', () => {
    const tx = [
      purchase('a', 0.12), purchase('b', 0.12),
      purchase('dup', 100), purchase('dup', 100), purchase('future', 50, { date: day(1) }),
      purchase('different-user', 30, { userId: 'someone-else' }), purchase('income', 80, { type: 'income' }),
    ]
    expect(row(profile(), tx)).toMatchObject({ periodEstimate: 1, estimated: 1 })
  })

  it.each(['信用卡年费', 'Annual fee'])('excludes %s from both points and opening spend even under a broad purchase category', description => {
    const user = profile([{ accountId: gold, unit: 'MR', target: target() }])
    const tx = [purchase('annual', 95, { category: '日用品', description })]
    expect(row(user, tx)).toMatchObject({ estimated: 0, periodEstimate: 0, spentCents: 2000 })
  })
})

describe('opening spend progress', () => {
  it('includes the first and last day and prior spend, independently of the dashboard period', () => {
    const user = profile([{ accountId: gold, unit: 'MR', target: target() }])
    const tx = [
      purchase('too-early', 100, { date: day(-11) }), purchase('first', 20, { date: day(-10) }),
      purchase('today', 59.99), purchase('fee', 300, { description: 'Annual fee' }),
      purchase('payment', 350, { description: '信用卡还款' }), purchase('gift', 200, { description: '礼品卡' }),
      purchase('bank', 200, { sourceType: 'bank_reward' }), purchase('other', 420, { assetAccountId: travel }),
    ]
    expect(row(user, tx).welcome).toMatchObject({ spentCents: 9999, remainingCents: 1, deadline: today })
    tx.push(purchase('cent', 0.01))
    expect(row(user, tx).spentCents).toBe(10000)
    expect(row(user, tx).welcome).toBeUndefined()
    expect(row(user, [...tx, purchase('extra', 1)]).welcome).toBeUndefined()
  })

  it('hides expired and upcoming targets and does not count postings after the deadline', () => {
    const user = profile([
      { accountId: gold, unit: 'MR', target: target({ deadline: day(-1) }) },
      { accountId: travel, unit: 'UR', target: target({ start: day(1), deadline: day(20), priorCents: 0 }) },
    ])
    const tx = [purchase('last', 4, { date: day(-1) }), purchase('late', 12), purchase('future-card', 30, { assetAccountId: travel })]
    expect(row(user, tx).spentCents).toBe(2400)
    expect(row(user, tx).welcome).toBeUndefined()
    expect(row(user, tx, travel).spentCents).toBe(0)
    expect(row(user, tx, travel).welcome).toBeUndefined()
  })

  it('reopens an achieved target and reverses original points only for confirmed linked refunds', () => {
    const user = profile([{ accountId: gold, unit: 'MR', target: target() }])
    const tx = [purchase('restaurant', 80, { sourceId: 'posted-order', date: day(-2) })]
    const refund: BankSpendingRow = {
      ...purchase('return', -15, { sourceId: 'posted-refund' }), bankSpendingStatus: 'refund',
      refundFor: { transactionId: 'restaurant', sourceKey: 'posted-order' },
    }
    expect(row(user, tx).welcome).toBeUndefined()
    expect(row(user, tx, gold, [{ ...refund, bankSpendingStatus: 'pending' }])).toMatchObject({ spentCents: 10000, estimated: 320 })
    expect(row(user, tx, gold, [refund])).toMatchObject({
      spentCents: 8500, estimated: 260, welcome: { remainingCents: 1500 },
    })
    expect(row(user, tx, gold, [refund]).events).toMatchObject([
      { kind: 'spend', amount: -60, date: today }, { kind: 'spend', amount: 320, date: day(-2) },
    ])
    expect(row(user, [], gold, [refund])).toMatchObject({ spentCents: 2000, estimated: 0 })
    expect(row(user, tx, gold, [refund,refund])).toMatchObject({ spentCents: 10000, estimated: 320 })
    expect(row(user, tx, gold, [{...refund,amount:-85}])).toMatchObject({ spentCents: 10000, estimated: 320 })
    expect(row(user,tx.map(t=>({...t,date:day(-90)})),gold,[refund]).spentCents).toBe(2000)
    expect(row(user,[...tx,{...tx[0],id:'dup'}]).spentCents).toBe(2000)
  })
})

describe('reward event history', () => {
  const offer: CardOffer = {
    id: 'dining', title: 'Lazy Dog 优惠', merchant: 'Lazy Dog', status: 'enrolled', end: day(1),
    terms: 'Earn +4 Membership Rewards® points per eligible dollar spent, up to 5,000 points',
    uses: [{ id: 'lunch', usedOn: today, spendCents: 6200 }],
  }

  it('combines base points with the bonus exactly once, replacing the estimate when a receipt arrives', () => {
    const user = profile([{ accountId: gold, unit: 'MR', opening: { amount: 300, date: day(-4) } }])
    const tx = [purchase('dining', 62, { description: 'Lazy Dog', date: day(-1) })]
    const use = { id: 'dinner', usedOn: day(-1), spendCents: 6200 }
    setWalletProfile(user, profileNodeId(gold), { offers: [{ ...offer, uses: [use] }] }, 1)
    const before = JSON.stringify(user)
    const pending = row(user, tx)
    expect(pending).toMatchObject({ periodEstimate: 248, offerEstimate: 248, offerCredited: 0,
      adjusted: 0, estimated: 496, added: 496, balance: 796 })
    expect(pending.events).toMatchObject([
      { kind: 'extra', estimated: true, amount: 248, name: 'Lazy Dog', date: day(-1) },
      { kind: 'spend', estimated: true, amount: 248, name: 'Lazy Dog', date: day(-1) },
      { kind: 'calibrate', estimated: false, amount: 300 },
    ])
    expect(row(user, tx)).toEqual(pending)
    expect(JSON.stringify(user)).toBe(before)
    setWalletProfile(user, profileNodeId(gold), { offers: [{ ...offer,
      uses: [{ ...use, receivedOn: today, receivedPoints: 230 }] }] }, 2)
    const settled = row(user, tx)
    expect(settled).toMatchObject({ periodEstimate: 248, offerEstimate: 0, offerCredited: 230,
      adjusted: 0, estimated: 248, added: 478, balance: 778 })
    expect(settled.events.filter(e => e.kind === 'extra')).toMatchObject([
      { date: today, estimated: false, amount: 230 },
    ])
    const prior = rewardRows(user, tx, day(-1), day(-1), today).find(r => r.accountId === gold)!
    expect(prior).toMatchObject({ added: 248, balance: 778, offerCredited: 0 })
    expect(prior.events.map(e => e.kind)).toEqual(['spend'])
    setWalletProfile(user, profileNodeId(gold), { offers: [] }, 3)
    expect(row(user, tx)).toMatchObject({ balance: 548, estimated: 248, offerEstimate: 0, offerCredited: 0 })
  })

  it('honors caps outside the period, counts threshold rewards once and does not revive a pre-opening estimate', () => {
    const user = profile([{ accountId: gold, unit: 'MR', opening: { amount: 12, date: day(-1) } }])
    const capped = { ...offer, uses: [
      { id: 'previous', usedOn: day(-20), spendCents: 124000 },
      { id: 'rest', usedOn: today, spendCents: 6200 },
    ] }
    const fixed: CardOffer = { ...offer, id: 'fixed',
      terms: 'Spend $100 or more, earn 1,500 Membership Rewards® points',
      usageRule: { mode: 'single', minCents: 10000, fixedPoints: 1500, cumulativeSpend: true },
      uses: [{ id: 'partial', usedOn: day(-4), spendCents: 4000 }, { id: 'qualified', usedOn: day(-2), spendCents: 6000 }],
    }
    setWalletProfile(user, profileNodeId(gold), { offers: [capped, fixed] }, 1)
    const result = row(user, [])
    expect(result).toMatchObject({ periodEstimate: 0, offerEstimate: 1540, estimated: 40, balance: 52, added: 1540 })
    expect(result.events.filter(e => e.kind === 'extra').map(e => e.amount)).toEqual([40, 1500])
  })

  it('does not infer extra awards for mismatched units, unconfirmed uses, cash, ambiguous rules or duplicated records', () => {
    const user = profile()
    const p = profileOf(user, profileNodeId(gold))!
    const source = { card: 'credit', offer: 'dining', at: today }
    const use = offer.uses![0]
    const cases: CardOffer[][] = [
      [{ ...offer, status: 'available' }], [{ ...offer, uses: [] }],
      [{ ...offer, terms: 'Earn 4 Membership Rewards points per dollar' }],
      [{ ...offer, terms: 'Earn +4 points per dollar', translationZh: '额外运通会员奖励积分' }],
      [{ ...offer, merchant: 'Membership Rewards', terms: 'Membership Rewards\nEarn +4 points per dollar' }],
      [{ ...offer, terms: 'Earn +4 points per dollar, not Membership Rewards points' }],
      [{ ...offer, terms: 'Earn 20% back on purchases', rateBps: 2000 }],
      [{ ...offer, uses: [use, use] }], [{ ...offer, uses: [{ ...use, usedOn: day(1) }] }],
      [{ ...offer, uses: [{ ...use, receivedOn: today, receivedPoints: 0 }] }],
      [offer, { ...offer }], [{ ...offer, source }, { ...offer, source, id: 'other' }],
      [{ ...offer, uses: [{ ...use, spendCents: 0 }] }],
    ]
    for (const offers of cases) {
      p.offers = offers
      expect(row(user, [])).toMatchObject({ added: 0, estimated: 0, offerEstimate: 0, offerCredited: 0, events: [] })
    }
    profileOf(user, profileNodeId(travel))!.offers = [offer]
    expect(row(user, [], travel).added).toBe(0)
    p.offers = [offer]
    user.rewardAssets!.accounts.push({ accountId: gold, unit: 'USD' })
    expect(row(user, []).added).toBe(0)
  })

  it('counts only the matching card program and applies an annual offer cap per year', () => {
    const user = profile()
    const ur: CardOffer = { ...offer, terms: 'Earn +2 Ultimate Rewards® points per dollar',
      usageRule: { mode: 'ongoing', pointsPerDollar: 2, period: 'year', pointsCap: 100 },
      uses: [{ id: 'dec', usedOn: today, spendCents: 6000 }, { id: 'jan', usedOn: '2027-01-01', spendCents: 3000 }],
      end: '2027-01-31' }
    setWalletProfile(user, profileNodeId(travel), { offers: [ur] }, 1)
    setWalletProfile(user, profileNodeId(gold), { offers: [ur] }, 1)
    const rows = rewardRows(user, [], '2027-01-01', '2027-01-31', '2027-01-02')
    expect(rows.find(r => r.accountId === gold)).toMatchObject({ offerEstimate: 0, balance: 0, events: [] })
    expect(rows.find(r => r.accountId === travel)).toMatchObject({ offerEstimate: 60, balance: 160,
      events: [{ amount: 60, kind: 'extra', date: '2027-01-01' }] })
  })

  it('reports both manual categories, redemption and calibration in sequence with no duplicated gains', () => {
    const spend = { ...entry(gold, 0, 10), kind: 'spend' as const, estimated: true }
    const extra = { ...entry(gold, -1, 15), kind: 'extra' as const }
    const redeem = entry(gold, 0, -12)
    const user = profile([{
      accountId: gold, unit: 'MR', opening: { date: day(-1), amount: 100 },
      calibrations: [{ date: day(-2), amount: 200 }],
      corrections: [
        { date: day(-3), delta: 40, balance: 40 }, { date: today, delta: 5, balance: 118 },
        { date: today, delta: -3, balance: 115 }, { date: day(1), delta: 500, balance: 615 },
      ],
    }], [spend, extra, redeem])
    const result = row(user, [])
    expect(result).toMatchObject({ manualSpend: 10, periodEstimate: 0, adjusted: 15, estimated: 10,
      added: 25, redeemed: 12, balance: 115, known: true })
    expect(result.events.map(e => e.amount)).toEqual([115, 118, -12, 10, 15, 100, 200, 40])
    expect(result.events.filter(e => e.entryId)).toMatchObject([
      { entryId: redeem.id, kind: 'redeem', estimated: false },
      { entryId: spend.id, kind: 'spend', estimated: true },
      { entryId: extra.id, kind: 'extra', estimated: false },
    ])
    expect(new Set(result.events.map(e => e.id)).size).toBe(result.events.length)
    expect(row(user, [purchase('later', 1)])).toMatchObject({ balance: 119, estimated: 14, added: 29 })
  })

  it('calibrates without an opening, reports confirmed zero and never counts corrections as awards', () => {
    const user = profile([{ accountId: gold, unit: 'MR', target: target({ received: true }),
      corrections: [{ date: today, delta: -4, balance: 0 }] }])
    const result = row(user, [purchase('one', 1)])
    expect(result).toMatchObject({ balance: 0, known: true, estimated: 4, added: 4, adjusted: 0, redeemed: 0 })
    expect(result.welcome).toBeUndefined()
    expect(result.events.map(e => e.kind)).toEqual(['calibrate', 'spend'])
  })
})

describe('reward preview', () => {
  it.each(previewSizes)('links %d preview cards to their reward accounts and reconciles each unit separately', count => {
    const user = profile()
    addPreviewCards(user, count, day)
    user.rewardAssets = sampleRewardBook(user, day)
    const tx = [
      ...previewExpenses(user).map(([n, description, category, amount, assetAccountId], i) =>
        purchase('expense-' + i, amount, { date: day(n), description, category, assetAccountId })),
      ...previewIncome(user).map(([n, description, category, amount, assetAccountId], i) =>
        purchase('income-' + i, amount, { date: day(n), type: 'income', description, category, assetAccountId })),
    ]
    const rows = rewardRows(user, tx, day(-30), today, today)
    const cards = rows.filter(r => !r.manual)
    expect(cards).toHaveLength(count)
    expect(new Set(cards.map(r => r.accountId))).toEqual(new Set(user.financeAccounts!.map(a => a.id)))
    expect(new Set(rows.map(r => r.unit)).size).toBeGreaterThan(1)
    expect(new Set(rows.map(r => r.accountId)).size).toBe(rows.length)
    const eventIds = rows.flatMap(r => r.events.map(e => e.id))
    expect(new Set(eventIds).size).toBe(eventIds.length)
    for (const r of rows) {
      const account = user.rewardAssets.accounts.find(a => a.accountId === r.accountId)
      expect(r.unit).toBe(account?.unit)
      expect(r.known).toBe(!!account?.opening || !!account?.corrections?.length)
      expect(Number.isFinite(r.balance)).toBe(true)
      expect(r.added).toBeCloseTo(r.periodEstimate + r.manualSpend + r.offerEstimate + r.offerCredited + r.adjusted)
      const manual = user.rewardAssets.changes.filter(x => x.accountId === r.accountId && x.date >= day(-30) && x.date <= today)
      expect(r.events.filter(e => e.entryId).map(e => e.entryId).sort()).toEqual(manual.map(x => x.id).sort())
      expect(r.redeemed).toBeCloseTo(-manual.filter(x => x.amount < 0).reduce((total, x) => total + x.amount, 0))
      expect(r.manualSpend + r.adjusted).toBeCloseTo(manual.filter(x => x.amount > 0).reduce((total, x) => total + x.amount, 0))
    }
  })
})
