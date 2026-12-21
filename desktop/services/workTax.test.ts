import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction, User } from '../types'
import { normalizeFinanceCatalog } from './financeCategories'
import { ledgerDescription } from './financeIncome'
import { initialWork, type WorkEntry, type WorkJob } from './workIncome'
import { saveWork } from './workIncomeStore'
import { workPostingReview } from './workIncomeIntegrity'
import { projectIncome, type TaxMeta } from './taxIncome'
import { blankMeta, yearRows } from './taxAnnual'

const memory = vi.hoisted(() => new Map<string, string>())
vi.mock('./storage', () => ({
  storageGetRaw: (key: string) => memory.get(key),
  readCollection: (key: string) => JSON.parse(memory.get(key) || '[]'),
  storageSetBatch: async (entries: [string, string][]) => {
    for (const [key, value] of entries) memory.set(key, value)
  },
}))
vi.mock('./db', () => ({ db: { autosave() {} } }))
vi.mock('./currentUser', () => ({
  getCurrentUserValue: () => JSON.parse(memory.get('chronos_current_user')!),
}))

const user = (): User => JSON.parse(memory.get('chronos_current_user')!)
const transactions = (): Transaction[] => JSON.parse(memory.get('chronos_transactions') || '[]')
function setUser(profile: User) {
  memory.set('chronos_users', JSON.stringify([profile]))
  memory.set('chronos_current_user', JSON.stringify(profile))
}
const salary: WorkJob = {
  id: 'salary', kind: 'salary', name: '北方公司',
  config: { salary: '24000', basis: '年薪', cycle: '每月两次', payday: '15' },
}
const payday = (id: string, title: string, date: string): WorkEntry => ({
  id, jobId: salary.id, title, date, values: { gross: '1200', tax: '200', paid: '已到账' },
})
const post = (entry: WorkEntry) =>
  saveWork('u', user().workIncome!.revision, entry, [{ type: 'income', date: entry.date, amount: 100000 }])
const projection = (rows = transactions()) => projectIncome(user(), rows, null, '2026-01-01', '2026-12-31')
const annual = (docs: TaxMeta[] = []) => yearRows(projection().income, docs, '2026')

beforeEach(() => {
  memory.clear()
  setUser(normalizeFinanceCatalog({ id: 'u', username: '模拟', currency: 'USD', workIncome: initialWork() }))
})

describe('non-platform work receipts and tax grouping', () => {
  it('groups monthly titles by employer ID and keeps reviewed amounts across job renames', async () => {
    await saveWork('u', 0, salary)
    await post(payday('a', '11月工资', '2026-11-01'))
    await post(payday('b', '12月工资', '2026-12-01'))
    const old = transactions()
    const [first] = annual()
    expect(annual()).toHaveLength(1)
    expect(first).toMatchObject({ kind: '工资', name: '北方公司', actual: 200000 })
    const doc = { ...first, amount: 190000, status: '已收到', basis: first.signature }
    await saveWork('u', 3, { ...salary, name: '北方公司新名称' })
    expect(user().financeProjects!.find(p => p.id === 'work:salary')?.name).toBe('北方公司新名称')
    expect(annual([doc])).toMatchObject([{ name: '北方公司新名称', value: 190000, status: '已收到', changed: false }])
    expect(transactions()).toEqual(old)
    const profile = user()
    profile.financeProjects!.find(p => p.id === 'work:salary')!.name = '财务别名'
    setUser(profile)
    await saveWork('u', 4, { ...salary, name: '新工作名' })
    expect(user().financeProjects!.find(p => p.id === 'work:salary')?.name).toBe('财务别名')
  })

  it('keeps earlier per-paycheck adjustments and manual employer overrides without a second posting', async () => {
    await saveWork('u', 0, salary)
    await post(payday('a', '11月工资', '2026-11-01'))
    await post(payday('b', '12月工资', '2026-12-01'))
    const corrected = { ...blankMeta('工资', '2026', '北方公司 · 11月工资'), linked: true, amount: 98000 }
    expect(annual([corrected]).map(r => r.value)).toEqual([100000, 98000])
    const manual = { ...blankMeta('工资', '2026', '北方公司'), amount: 199000 }
    expect(annual([manual])).toMatchObject([{ actual: 200000, value: 199000 }])
  })

  it('combines explicit freelance clients only within their own job and preserves unnamed project sources', async () => {
    const config = { mode: '按项目', client: '默认客户' }
    await saveWork('u', 0, { id: 'one', kind: 'studio', name: '设计', config })
    await saveWork('u', 1, { id: 'two', kind: 'studio', name: '摄影', config })
    async function receipt(day: number, jobId: string, client: string, title: string) {
      await post({ id: String(day), jobId, title, date: '2026-11-0' + day,
        values: { client, stage: '已交付', price: '1000', received: '1000' } })
    }
    await receipt(1, 'one', '甲客户', '海报')
    await receipt(2, 'one', ' 甲客户 ', '画册')
    await receipt(3, 'one', '乙客户', '海报')
    await receipt(4, 'two', '甲客户', '海报')
    await receipt(5, 'one', ' ', '照片')
    const rows = annual()
    expect(rows.filter(r => r.name === '甲客户').map(r => r.actual)).toEqual([200000, 100000])
    expect(rows.find(r => r.name === '乙客户')?.actual).toBe(100000)
    expect(rows.find(r => r.name === '设计 · 照片')?.actual).toBe(100000)
    expect(rows).toHaveLength(4)
    const corrected = { ...blankMeta('其他收入', '2026', '设计 · 画册'), linked: true, amount: 98000 }
    expect(annual([corrected]).reduce((sum, r) => sum + r.value, 0)).toBe(498000)
    expect(transactions().every(t => t.incomeType === 'other_labor')).toBe(true)
    // Older receipts with equal dates, amounts and project titles still have distinct clients.
    const [a, , b] = transactions()
    const profile = user()
    profile.workIncome!.links.find(l => l.id === b.id)!.postedDate = a.date
    setUser(profile)
    const sameDay = projection([a, { ...b, date: a.date }])
    expect(sameDay.questions).toHaveLength(0)
    expect(sameDay.income).toHaveLength(2)
  })

  it('shortens untouched legacy duplicate titles only for display, keeping tax review identities intact', async () => {
    await saveWork('u', 0, salary)
    await post(payday('a', '北方公司', '2026-11-01'))
    const legacy = { ...transactions()[0], description: '北方公司 · 北方公司' }
    expect(ledgerDescription(legacy)).toBe('北方公司')
    expect(ledgerDescription({ ...legacy, updatedAt: 'edited' })).toBe(legacy.description)
    const corrected = { ...blankMeta('工资', '2026', legacy.description), linked: true, amount: 90000 }
    expect(yearRows(projection([legacy]).income, [corrected], '2026')).toMatchObject([{ value: 90000 }])
  })

  it('keeps confirmation of distinct work deposits in either order, leaving new matching rows for review', async () => {
    await saveWork('u', 0, salary)
    await post(payday('a', '北方公司', '2026-11-01'))
    const [a] = transactions()
    const b = { ...a, id: 'b', sourceId: 'work:b:income:100000', sourceDetails: { distinctWorkPostings: [a.id] } }
    expect(projection([a, b]).income).toHaveLength(2)
    expect(projection([b, a]).income).toHaveLength(2)
    expect(projection([b, { ...a, id: 'new' }]).questions).toHaveLength(1)
  })

  it.each(['manual', 'statement_import'] as const)('keeps two confirmed equal installments from %s and added cash', async sourceType => {
    await saveWork('u', 0, salary)
    const first = payday('a', '北方公司', '2026-11-01')
    const payment = { type: 'income' as const, date: first.date, amount: 50000 }
    if (sourceType === 'manual') {
      await saveWork('u', 1, { ...first, values: { ...first.values, gross: '700' } }, [payment])
    } else {
      const bank: Transaction = {
        id: 'deposit', userId: 'u', date: first.date, type: 'income', category: 'salary', description: '北方公司',
        sourceType, sourceId: 'deposit-key', amount: 500, incomeClass: 'labor', incomeType: 'salary',
      }
      memory.set('chronos_transactions', JSON.stringify([bank]))
      await saveWork('u', 1, first, [{ ...payment, existing: bank.id }])
    }
    const review = workPostingReview(transactions(), user().workIncome!.links, first, payment)
    await saveWork('u', 2, first, [{ ...payment, confirmation: review.confirmation }])
    expect(projection().questions).toHaveLength(0)
    expect(projection().income).toHaveLength(2)
    expect(annual()).toMatchObject([{ name: '北方公司', actual: 100000 }])
  })

  const cases: [WorkJob['kind'], WorkJob['config'], WorkEntry['values'], string][] = [
    ['salary', salary.config, { gross: '1200', tax: '200' }, 'salary'],
    ['hourly', { rate: '100', factor: '1.5' }, { rate: '100', factor: '1.5', start: '08:00', end: '18:00' }, 'salary'],
    ['studio', { mode: '按项目' }, { stage: '已交付', price: '1000', received: '1000' }, '自由职业收入'],
    ['business', {}, { kind: '卖出', store: '门店', product: '商品', quantity: '1', price: '1000', lot: 'buy' }, '经营收入'],
    ['sales', { percent: '10' }, { kind: '底薪', amount: '1000' }, 'salary'],
    ['sales', { percent: '10' }, { kind: '订单', amount: '10000', percent: '10', stage: '已回款' }, '销售提成'],
    ['custom', { fields: '数量,单价', formula: '数量*单价' }, { v0: '10', v1: '100' }, '其他劳动收入'],
  ]
  it.each(cases)('classifies %s and drops the duplicate default title', async (kind, config, values, category) => {
    await saveWork('u', 0, { id: kind, kind, config, name: '模拟工作' })
    if (kind === 'business') await saveWork('u', 1, {
      id: 'buy', jobId: kind, title: '采购', date: '2026-10-31',
      values: { kind: '买入', store: '门店', product: '商品', quantity: '1', price: '700' },
    })
    await post({ id: 'a', jobId: kind, title: '模拟工作', date: '2026-11-01', values: { ...values, paid: '已到账' } })
    expect(transactions()[0]).toMatchObject({
      category, description: '模拟工作', incomeType: category === 'salary' ? 'salary' : 'other_labor',
    })
    expect(annual()).toMatchObject([{ kind: category === 'salary' ? '工资' : '其他收入', actual: 100000 }])
  })
})
