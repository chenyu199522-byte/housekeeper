import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '../types'
import { normalizeFinanceCatalog } from './financeCategories'
import { driverJob, initialWork, platformId, type WorkEntry, type WorkJob } from './workIncome'
import { getWork, saveWork, workRemovalBlock } from './workIncomeStore'
import { applyPayroll } from './assistantPayroll'
import { emptyUBState, UB_KEY } from './ub-ledger/state'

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

const job: WorkJob = { id: 'hour', name: '计时工资', kind: 'hourly', config: { rate: '25', factor: '1.5' } }
const shift: WorkEntry = {
  id: 'old', jobId: job.id, title: '上年班次', date: '2024-05-03',
  values: { start: '08:00', end: '10:00', rate: '25', factor: '1.5' },
}
const other = { id: 'other', workIncome: { ...initialWork(), jobs: [job], entries: [shift] } }
const owner = 'demo'
const book = () => getWork(owner)
const block = (id = job.id) => workRemovalBlock(book(), id)
const remove = (id = job.id) => saveWork(owner, book().state.revision, {removeJob: id})
function seed(jobs: WorkJob[], patch: Partial<User> = {}) {
  const user = normalizeFinanceCatalog({
    id: owner, username: '演示', currency: 'USD', workIncome: { ...initialWork(), jobs }, ...patch,
  })
  memory.set('chronos_users', JSON.stringify([other, user]))
  memory.set('chronos_current_user', JSON.stringify(user))
}
beforeEach(() => {
  memory.clear()
  seed([job])
})

describe('工作删除', () => {
  it('keeps empty dated jobs and flags all affected shifts if the shared deposit changes', async () => {
    const user: User = JSON.parse(memory.get('chronos_current_user')!)
    const v = 'payroll-test'
    applyPayroll(user, [], { action: 'create', id: v, data: {
      kind: 'hourly', name: '模拟兼职', effectiveDate: '2024-05-01', cycle: 'weekly', rateCents: 2500,
    } }, 'test')
    seed([], user)
    await expect(remove(v)).rejects.toThrow('薪资历史')
    for (const date of ['2024-05-01','2024-05-02']) {
      applyPayroll(user, [], { action: 'shift', id: v, data: { date, start: '09:00', end: '11:00' } }, 'shift-' + date)
    }
    const tx = { id: 'deposit', userId: owner, type: 'income', incomeType: 'salary', amount: 100,
      category: 'salary', description: 'Test', date: '2024-05-07' } as const
    applyPayroll(user, [tx], { action: 'link', id: v, data: {
      date: '2024-05-01', transactionId: tx.id, expectedAmountCents: 10000,
    } }, 'receipt')
    seed([], user)
    memory.set('chronos_transactions', JSON.stringify([tx]))
    expect(book().rows.map(r => r.received)).toEqual([50,50])
    memory.set('chronos_transactions', JSON.stringify([{ ...tx, incomeType: 'cashback' }]))
    expect(book().rows.map(r => [r.received, r.linkReview])).toEqual([[0,true],[0,true]])
  })
  it('removes only the selected empty job, leaves other profiles intact, and frees its name', async () => {
    const nextJob = { ...job, id: 'again' }
    const keep = { ...job, id: 'keep', name: '兼职' }
    seed([job, keep])
    memory.set('chronos_transactions', JSON.stringify([{ userId: other.id, projectId: 'work:hour' }]))
    const ledger = memory.get('chronos_transactions')
    expect(block()).toBe('')
    await remove()
    expect(book().state).toEqual({ ...initialWork(), jobs: [keep], revision: 1 })
    expect(JSON.parse(memory.get('chronos_current_user')!).workIncome).toEqual(book().state)
    expect(getWork(other.id).state).toEqual(other.workIncome)
    expect(memory.get('chronos_transactions')).toEqual(ledger)
    await expect(remove()).rejects.toThrow('不存在')
    await saveWork(owner, 1, nextJob)
    expect(book().state.jobs).toEqual([keep, nextJob])
  })
  it('requires resolving a punch before removal or archive, and allows legacy archive recovery', async () => {
    const working = { ...job, config: { ...job.config, clock: '2026-12-20T05:27' } }
    seed([{ ...working, archived: true }])
    await saveWork(owner, 0, working)
    expect(block()).toContain('取消打卡')
    await expect(remove()).rejects.toThrow('取消打卡')
    await expect(saveWork(owner, 1, { ...job, archived: true })).rejects.toThrow('取消打卡')
    expect(book().state.jobs).toEqual([working])
    await saveWork(owner, 1, job)
    await remove()
    expect(book().jobs).toHaveLength(0)
  })
  it('checks all months and retains posted shifts and their links through archive', async () => {
    await saveWork(owner, 0, shift, [{ type: 'income', date: shift.date, amount: 5000 }])
    const ledger = memory.get('chronos_transactions')
    const original = book().state
    expect(block()).toContain('归档')
    await expect(remove()).rejects.toThrow('记录')
    await saveWork(owner, 1, { ...job, archived: true })
    await expect(remove()).rejects.toThrow('记录')
    expect(book().state.links).toEqual(original.links)
    expect(book().state.entries).toEqual([shift])
    expect(memory.get('chronos_transactions')).toEqual(ledger)
  })
  it.each(['chronos_transactions', 'chronos_finance_budgets', 'chronos_finance_recurring'])(
    'checks %s again after the user opens the confirmation', async (key) => {
      expect(block()).toBe('')
      memory.set(key, JSON.stringify([{ projectId: 'work:hour', userId: owner }]))
      const before = new Map(memory)
      await expect(saveWork(owner, 0, { removeJob: job.id })).rejects.toThrow('财务')
      expect(memory).toEqual(before)
    },
  )
  it('keeps detached financial projects, stable annual tax keys and recoverable settled payments', async () => {
    seed([job], { financeProjects: [{ id: 'work:hour', name: '已改名', active: false, order: 0 }] })
    await expect(remove()).rejects.toThrow('财务')
    seed([job], { financeModules: { tax: { revision: 3, data: {
      taxes: [{ id: JSON.stringify(['2024', '工资', 'work', 'hour']) }],
    } } } })
    await expect(remove()).rejects.toThrow('税表')
    seed([job])
    const settlement = { matchedTransaction: { projectId: 'work:hour' } }
    memory.set(UB_KEY, JSON.stringify([{ ...emptyUBState(owner), archivedSettlements: [{settlement}] }]))
    await expect(remove()).rejects.toThrow('财务')
  })
  it('only removes an explicitly added platform without an operating ledger or linked revenue', async () => {
    seed([driverJob()])
    memory.set(UB_KEY, JSON.stringify([emptyUBState(other.id)]))
    await remove(platformId)
    expect(book().jobs).toHaveLength(0)
    memory.set(UB_KEY, JSON.stringify([emptyUBState(owner)]))
    await expect(remove(platformId)).rejects.toThrow('运营档案')
    seed([driverJob()])
    await expect(remove(platformId)).rejects.toThrow('运营档案')
    memory.set(UB_KEY, '[]')
    memory.set('chronos_transactions', JSON.stringify([{ userId: owner, sourceType: 'uber_daily' }]))
    await expect(remove(platformId)).rejects.toThrow('运营收支')
  })
  it('refuses stale, cross-profile and mixed writes', async () => {
    const write = saveWork(owner, 0, shift)
    const stale = saveWork(owner, 0, {removeJob: job.id})
    await write
    await expect(stale).rejects.toThrow('变化')
    expect(book().state.entries).toEqual([shift])
    seed([job])
    await expect(saveWork(owner, 0, { removeJob: job.id }, [
      { type: 'expense', amount: 5000, date: shift.date },
    ])).rejects.toThrow('单独')
    memory.set('chronos_current_user', JSON.stringify(other))
    await expect(remove()).rejects.toThrow('变化')
    expect(book().state.jobs).toEqual([job])
  })
})
