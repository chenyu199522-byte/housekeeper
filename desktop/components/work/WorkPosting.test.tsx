import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../../types'
import { normalizeFinanceCatalog } from '../../services/financeCategories'
import { initialWork, workRows, type WorkEntry, type WorkJob } from '../../services/workIncome'
import { getWork, saveWork, type Posting } from '../../services/workIncomeStore'
import { workPostingReview, workReceiptSnapshot } from '../../services/workIncomeIntegrity'
import { projectIncome } from '../../services/taxIncome'
import WorkEditor, { newEntry } from './WorkEditor'

const data = vi.hoisted(() => new Map<string, string>())
vi.mock('../../services/storage', () => ({
  storageGetRaw: (key: string) => data.get(key),
  readCollection: (key: string) => JSON.parse(data.get(key) || '[]'),
  storageSetBatch: async (entries: [string, string][]) => {
    for (const [key, value] of entries) data.set(key, value)
  },
}))
vi.mock('../../services/currentUser', () => ({
  getCurrentUserValue: () => JSON.parse(data.get('chronos_current_user')!),
}))
vi.mock('../../services/db', () => ({ db: { autosave() {} } }))

const job: WorkJob = {
  id: 'salary',
  kind: 'salary',
  name: '示例公司',
  config: { salary: '24000', basis: '年薪', cycle: '每月两次', payday: '15' },
}
const date = '2026-11-01'
const entry: WorkEntry = {
  id: 'pay',
  jobId: job.id,
  title: '十一月工资',
  date,
  values: { gross: '1200', tax: '200', paid: '已到账' },
}
const bank = (id: string, amount: number): Transaction => ({
  id,
  amount,
  date,
  userId: 'demo',
  type: 'income',
  category: 'salary',
  incomeClass: 'labor',
  incomeType: 'salary',
  assetAccountId: 'a',
  sourceType: 'statement_import',
  sourceId: id,
  description: 'BANK PAYROLL',
})
const ledger = (...txs: Transaction[]) => data.set('chronos_transactions', JSON.stringify(txs))
const post = (amount = 100000, existing?: string): Posting => ({ type: 'income', amount, existing, account: 'a', date })
const current = () => getWork('demo')
const save = (posts: Posting[], record = entry) => saveWork('demo', current().state.revision, record, posts)
const totals = () => {
  const { profile, txs } = current()
  const { income, questions } = projectIncome(profile, txs, null, '2026-01-01', '2026-12-31')
  expect(questions).toHaveLength(0)
  return income.reduce((sum, t) => sum + t.cents, 0)
}
const edit = () => {
  const commit = vi.fn(async (_record: WorkEntry, _posts: Posting[]) => {})
  render(<WorkEditor job={job} initial={entry} data={current()} busy={false} error="" close={() => {}} save={commit} />)
  fireEvent.change(screen.getByLabelText('收入入账方式'), { target: { value: 'link' } })
  return commit
}

beforeEach(() => {
  data.clear()
  const user = normalizeFinanceCatalog({
    id: 'demo',
    username: '模拟',
    currency: 'USD',
    workIncome: { ...initialWork(), jobs: [job] },
    financeAccounts: ['a', 'b'].map((id) => ({
      id,
      name: id,
      accountType: 'debit',
      active: true,
      openingBalanceCents: 0,
      openingDate: '2026-01-01',
    })),
  })
  data.set('chronos_users', JSON.stringify([user]))
  data.set('chronos_current_user', JSON.stringify(user))
})
afterEach(cleanup)

describe('工作收入录入提示', () => {
  it('纯时长班次按分钟编辑，保留工资档案并且不编造上下班时间', async () => {
    const hourly: WorkJob = { id: 'hour', name: '仓库', kind: 'hourly', config: { rate: '23', factor: '1.5', cycle: '每周' } }
    const shift: WorkEntry = { id: 'shift', title: '净工时 481 分钟', date, jobId: hourly.id, values: {
      netMinutes: '481', extraMinutes: '1', rate: '23', factor: '1.5', paid: '待收款', payrollPeriod: date,
      hoursBasis: 'net', overtimeBasis: 'threshold',
    } }
    const user = { ...current().profile, workIncome: { ...initialWork(), jobs: [hourly], entries: [shift],
      payroll: [{ id: 'hour', trackId: 'hour', jobId: 'hour', kind: 'hourly', effectiveDate: date,
        cycle: 'weekly', rateCents: 2300, normalMinutes: 480, overtimeMultiplier: 1.5 }] } }
    data.set('chronos_users', JSON.stringify([user]))
    const commit = vi.fn(async (_record: WorkEntry, _posts: Posting[]) => {})
    render(<WorkEditor job={hourly} initial={shift} data={current()} busy={false} error="" close={() => {}} save={commit} />)
    expect(screen.queryByLabelText('上班时间')).toBeNull()
    expect(screen.getByText('$184.58')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('净工时'), { target: { value: '660' } })
    fireEvent.change(screen.getByLabelText('其中加班'), { target: { value: '180' } })
    expect(screen.getByText('$287.50')).toBeTruthy()
    fireEvent.click(screen.getByText('保存记录'))
    const [record, posts] = commit.mock.calls[0]
    expect(posts).toEqual([])
    await save(posts, record)
    expect(current().rows[0]).toMatchObject({ title: '净工时 660 分钟', gross: 287.5, received: 0,
      values: { ...shift.values, netMinutes: '660', extraMinutes: '180', overtimeBasis: 'explicit' } })
    expect(current().state.payroll).toEqual(user.workIncome.payroll)
    expect(current().txs).toEqual([])
  })

  it('经营收入保留成本缺失，补成本后才显示净收入，不要求采购批次', () => {
    const shop: WorkJob = { id: 'service', name: '模拟服务', kind: 'business', config: { mode: '经营收支', cycle: '每月' } }
    const state = { ...initialWork(), jobs: [shop] }
    const commit = vi.fn(async (_record: WorkEntry, _posts: Posting[]) => {})
    render(<WorkEditor job={shop} initial={newEntry(shop, date)} data={{ ...current(), state, rows: [] }} busy={false}
      error="" close={() => {}} save={commit} />)
    expect(screen.queryByLabelText('采购批次')).toBeNull()
    fireEvent.change(screen.getByLabelText('经营收入'), { target: { value: '100' } })
    expect(screen.getByText('待核实', { selector: 'strong' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('成本'), { target: { value: '30' } })
    expect(screen.getByText('$70.00')).toBeTruthy()
    fireEvent.click(screen.getByText('保存记录'))
    expect(commit.mock.calls[0][0]).toMatchObject({ title: '模拟服务', values: {
      businessGross: '100', businessCost: '30', paid: '待收款',
    } })
    expect(commit.mock.calls[0][1]).toEqual([])
  })

  it('卖出先选批次，换到采购日前提示没有可售库存', () => {
    const shop: WorkJob = { id: 'shop', name: '店铺', kind: 'business', config: {} }
    const stock: WorkEntry = {
      ...newEntry(shop, date, '买入'),
      values: { kind: '买入', quantity: '2', price: '9', product: '笔', store: '文具行' },
    }
    const state = { ...initialWork(), jobs: [shop], entries: [stock] }
    const book = { ...current(), state, rows: workRows(state) }
    render(<WorkEditor job={shop} initial={newEntry(shop, date, '卖出')} data={book} busy={false}
      error="" close={() => {}} save={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toBe('请选择采购批次')
    fireEvent.change(screen.getByLabelText('采购批次'), { target: { value: stock.id } })
    expect(screen.queryByText('请选择采购批次')).toBeNull()
    fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-10-31' } })
    expect(screen.getByRole('status').textContent).toContain('没有可售库存')
  })
})

describe('工作收入关联流水', () => {
  it('分账户、跨日两笔关联净薪资，只产生关联，不重写银行流水', async () => {
    const receipts = [bank('x', 600), { ...bank('y', 400), date: '2026-11-02', assetAccountId: 'b' }]
    ledger(...receipts)
    const commit = edit()
    fireEvent.click(screen.getByLabelText(/600\.00/))
    expect(screen.getByRole('status').textContent).toContain('差额 $400.00')
    fireEvent.click(screen.getByLabelText(/400\.00/))
    expect(screen.getByRole('status').textContent).toContain('已选 2 笔 · $1,000.00')
    fireEvent.click(screen.getByText('保存并关联流水'))
    const [record, posts] = commit.mock.calls[0]
    const saved = await save(posts, record)
    expect(saved.links).toMatchObject([
      { id: 'x', cents: 60000 },
      { id: 'y', cents: 40000, postedAccount: 'b' },
    ])
    expect(current().txs).toEqual(receipts)
    expect(totals()).toBe(100000)
  })

  it('部分关联不自动补记，核对后只新增差额，确认随账户变化失效', async () => {
    ledger(bank('x', 500))
    const commit = edit()
    fireEvent.click(screen.getByLabelText(/500\.00/))
    fireEvent.click(screen.getByText('保存并关联流水'))
    expect(commit.mock.calls[0][1]).toHaveLength(1)
    fireEvent.click(screen.getByLabelText('同时补记差额'))
    const button = screen.getByText('保存并记入财务') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/确认补记差额/))
    fireEvent.change(screen.getByLabelText('收入账户'), { target: { value: 'a' } })
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/确认补记差额/))
    fireEvent.click(button)
    const [, posts] = commit.mock.calls[1]
    await expect(save([posts[0], post(50000)])).rejects.toThrow('核对')
    expect(current().state.links).toEqual([])
    await save(posts)
    expect(current().txs.map((t) => t.amount)).toEqual([500, 500])
    expect(totals()).toBe(100000)
    await expect(save(posts)).rejects.toThrow()
  })

  it('同日同额或分笔已有流水时，即使描述不同也会拦截未经确认的新增', async () => {
    for (const rows of [[bank('x', 600), bank('y', 400)], [bank('x', 1000)]]) {
      ledger(...rows)
      await expect(save([post()])).rejects.toThrow('相似流水')
      expect(current().txs).toEqual(rows)
      expect(current().state.entries).toHaveLength(0)
    }
    await save([post(100000, 'x')])
    expect(totals()).toBe(100000)
  })

  it('确认另记仅作用于本次核对的流水，新导入后须重核', async () => {
    ledger(bank('x', 1000))
    const pending = post()
    pending.confirmation = workPostingReview(current().txs, [], entry, pending).confirmation
    ledger(bank('x', 1000), bank('y', 1000))
    await expect(save([pending])).rejects.toThrow('核对')
    pending.confirmation = workPostingReview(current().txs, [], entry, pending).confirmation
    await save([pending])
    expect(current().txs.at(-1)?.sourceDetails?.distinctWorkPostings).toEqual(['x', 'y'])
    expect(totals()).toBe(300000)
  })

  it('禁止重复编号、重复银行来源、其他用户、司机和已被复用的流水', async () => {
    const x = bank('x', 400)
    for (const rows of [
      [x, x],
      [x, { ...x, id: 'y' }],
      [{ ...x, userId: 'other' }],
      [{ ...x, sourceType: 'uber_daily' as const }],
    ]) {
      ledger(...rows)
      await expect(save([post(40000, 'x')])).rejects.toThrow('已变化或已关联')
    }
    ledger(x)
    await expect(save([post(40000, 'x'), post(40000, 'x')])).rejects.toThrow()
    await expect(save([{ ...post(40000, 'x'), account: 'b' }])).rejects.toThrow()
    await expect(
      save([{ ...post(40000, 'x'), snapshot: workReceiptSnapshot({ ...x, description: 'changed' }) }]),
    ).rejects.toThrow()
    await save([post(40000, 'x')])
    await expect(save([post(40000, 'x')], { ...entry, id: 'different' })).rejects.toThrow()
    ledger(x, x)
    expect(current().rows[0].linkReview).toBe(true)
    await expect(save([])).rejects.toThrow('待核对')
  })

  it('编辑时保留关联，解除自建流水后必须重联原流水', async () => {
    await save([post()])
    const [original] = current().txs
    await save([], { ...entry, title: '已改名' })
    await saveWork('demo', current().state.revision, { unlink: original.id })
    ledger(original, bank('other', 1000))
    await expect(save([post()])).rejects.toThrow('关联原流水')
    await expect(save([post(100000, 'other')])).rejects.toThrow()
    await save([post(100000, original.id)])
    expect(current().txs).toHaveLength(2)
    expect(current().state.links).toHaveLength(1)
  })
})
