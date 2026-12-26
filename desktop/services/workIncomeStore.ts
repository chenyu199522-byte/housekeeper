import type { FinanceBudget, FinanceRecurring, Transaction, User } from '../types'
import type { TaxState } from './taxIncome'
import { storageSetBatch, readCollection } from './storage'
import { getCurrentUserValue } from './currentUser'
import { db } from './db'
import {
  ambiguousWorkTransactions,
  workLinkIssue,
  workPostingOptions,
  workPostingReview,
  workReceiptSnapshot,
} from './workIncomeIntegrity'
import { financeChanged, normalizeTransaction, profileEntries } from './financeCatalog'
import { normalizeFinanceCatalog, UBER_PROJECT } from './financeCategories'
import { financeWrite } from './financeWriteQueue'
import { UB_KEY, type UBState } from './ub-ledger/state'
import { OperatingLedger } from './ub-ledger/operations'
import { ubRepository } from './ub-ledger/repository'
import { monthRange } from './ub-ledger/view'
import { validDate } from './localDate'
import { getActualTotalIncome } from './ub-ledger/income'
import {
  cashFor,
  driverJob,
  initialWork,
  linkedAmount,
  platformId,
  reviseWork,
  workRows,
  type WorkJob,
  type WorkRow,
  type WorkState,
} from './workIncome'
type Change = Parameters<typeof reviseWork>[1]
export type Posting = {
  type: 'income' | 'expense'
  existing?: string
  snapshot?: string
  date: string
  account?: string
  amount: number
  confirmation?: string
}
export const monthOf = (d: string) => d.slice(0, 7)

function receiptCategory(job: WorkJob, row: WorkRow) {
  switch (job.kind) {
    case 'salary':
    case 'hourly':
      return 'salary'
    case 'sales':
      return row.values.kind === '底薪' ? 'salary' : '销售提成'
    case 'studio':
      return '自由职业收入'
    case 'business':
      return '经营收入'
    case 'custom':
      return '其他劳动收入'
    case 'driver':
      throw Error('平台接单请使用运营档案入账')
  }
}

function postingTitle(job: WorkJob, row: WorkRow) {
  const name = job.name.trim()
  const title = row.title.trim()
  return title === name || title.startsWith(name + ' · ') ? title : name + ' · ' + title
}

export function getWork(uid: string) {
  const profile = readCollection<User>('chronos_users').find((u) => u.id === uid)
  if (!profile) throw Error('找不到工作记录所属资料')
  const state = profile.workIncome || initialWork()
  const ledgers = readCollection<UBState>(UB_KEY).filter((s) => s.userId === uid)
  const hadDriver = ledgers.length > 0
  const jobs = [...state.jobs]
  if (hadDriver && !jobs.some((j) => j.kind === 'driver')) jobs.unshift(driverJob())
  const txs = readCollection<Transaction>('chronos_transactions').filter((t) => t.userId === uid)
  const rows = workRows(state)
  if (state.links.length) {
    const byId = new Map(txs.map((tx) => [tx.id, tx]))
    const ambiguous = ambiguousWorkTransactions(txs)
    const review = new Map<string, number>()
    for (const l of state.links) {
      if (!workLinkIssue(l, byId.get(l.id), profile.uberProjectId, ambiguous)) continue
      for (const part of l.allocations ?? [{ entryId: l.entryId, cents: 0 }]) {
        review.set(part.entryId, (review.get(part.entryId) ?? 0) + part.cents)
      }
    }
    for (const row of rows) {
      if (!review.has(row.id)) continue
      row.linkReview = true
      row.linked = false
      const disputed = review.get(row.id)!
      if (disputed) {
        row.received = (Math.round(row.received * 100) - disputed) / 100
        row.due = (Math.round(row.due * 100) + disputed) / 100
        row.status = '待核对'
      }
    }
  }
  // Even a payment removed from the ledger for settlement can later be restored.
  const reservedProjects = new Set<string>()
  for (const ledger of ledgers) {
    for (const { matchedTransaction: tx } of ledger.settlements || []) if (tx?.projectId) reservedProjects.add(tx.projectId)
    for (const { settlement } of ledger.archivedSettlements || []) {
      const tx = settlement.matchedTransaction
      if (tx?.projectId) reservedProjects.add(tx.projectId)
    }
  }
  for (const key of ['chronos_finance_budgets', 'chronos_finance_recurring']) {
    for (const row of readCollection<FinanceBudget | FinanceRecurring>(key))
      if (row.userId === uid && row.projectId) reservedProjects.add(row.projectId)
  }
  return { profile, state, jobs, txs, rows, hadDriver, reservedProjects }
}

/** Empty means this work template alone can be removed. The save queue checks again on a fresh snapshot. */
export function workRemovalBlock(data: ReturnType<typeof getWork>, jobId: string): string {
  const { state, profile, txs, hadDriver, reservedProjects } = data
  if (jobId === platformId && hadDriver) return '平台接单与运营档案共用，无法删除。'
  const job = state.jobs.find((j) => j.id === jobId)
  if (!job) return '这份工作已不存在，请刷新后重试。'
  if (state.payroll?.some((v) => v.jobId === jobId)) return '这份工作已关联薪资历史，无法删除。'
  if (job.kind === 'hourly' && job.config.clock)
    return job.archived ? '请先恢复工作，再下班或取消打卡。' : '请先下班或取消打卡。'
  const advice = job.archived || job.kind === 'driver' ? '，无法删除。' : '，请归档保留历史。'
  if (state.entries.some((entry) => entry.jobId === jobId)) return '已有工作记录' + advice
  if (job.kind === 'driver') {
    const project = profile.uberProjectId || UBER_PROJECT
    if (reservedProjects.has(project) || txs.some((t) =>
      t.projectId === project || t.incomeType === 'uber' || t.sourceType === 'uber_daily' || t.sourceType === 'uber_import'))
      return '平台接单已关联运营收支，无法删除。'
  }
  const projectId = 'work:' + job.id
  if (reservedProjects.has(projectId) || profile.financeProjects?.some((p) => p.id === projectId)
      || txs.some((tx) => tx.projectId === projectId))
    return '已有财务关联' + advice
  const tax = profile.financeModules?.tax?.data as TaxState | undefined
  for (const doc of tax?.taxes || []) {
    // Annual corrections follow [year, kind, "work", jobId, optional client], even across renames.
    if (typeof doc.id !== 'string' || !doc.id.startsWith('[')) continue
    try {
      const key = JSON.parse(doc.id)
      if (key[2] === 'work' && key[3] === job.id) return '已关联税表' + advice
    } catch { /* Other tax identifiers carry no stable work reference. */ }
  }
  return ''
}
// Grouping uses the exact original operating report, including shared costs on days without trips.
export function platformRows(owner: User, txs: Transaction[], month: string): WorkRow[] {
  const engine = ubRepository.read(owner.id)
  const ledger = new OperatingLedger(engine, txs, owner)
  const rows: WorkRow[] = []
  const settled = new Map<number, number>()
  for (const s of engine.state.settlements || [])
    for (const a of s.allocations) settled.set(a.dailyId, (settled.get(a.dailyId) || 0) + Math.round(a.amount * 100))
  for (let i = 0; i < 6; i++) {
    const d = new Date(month + '-01T12:00:00Z')
    d.setUTCMonth(d.getUTCMonth() - i)
    const { start, end } = monthRange(d.toISOString().slice(0, 10))
    const r = ledger.stats(start, end)
    if (!(r.workIncome || r.operatingCost || r.workMinutes)) continue
    let paid = 0,
      total = 0
    for (const day of engine.state.daily) {
      if (day.date < start || day.date > end) continue
      const earned = Math.round(getActualTotalIncome(day) * 100)
      total += earned
      paid += Math.min(earned, (settled.get(day.id) || 0) + Math.round((day.cashTipIncome || 0) * 100))
    }
    const received = (paid + Math.max(0, Math.round(r.workIncome * 100) - total)) / 100
    rows.push({
      id: 'platform-' + start,
      jobId: platformId,
      date: start,
      title: '平台接单',
      values: {},
      gross: r.workIncome,
      cost: r.operatingCost,
      net: r.netIncome,
      received,
      due: Math.max(0, Math.round((r.workIncome - received) * 100) / 100),
      minutes: r.workMinutes,
      status: '运营档案',
      details: [],
    })
  }
  return rows
}
export function saveWork(
  uid: string,
  expected: number,
  change: Change | { unlink: string } | { removeJob: string },
  postings: Posting[] = [],
  guard?: () => void,
) {
  const { change: action, postings: posts } = structuredClone({ change, postings })
  return financeWrite(async () => {
    guard?.()
    const data = getWork(uid)
    const { profile, state, rows, txs: own } = data
    if (getCurrentUserValue()?.id !== uid || expected !== state.revision)
      throw Error('资料或工作记录已变化，请重新打开核对')
    if ('unlink' in action && !state.links.some((l) => l.id === action.unlink))
      throw Error('财务关联已变化，请重新核对')
    if ('jobId' in action && rows.some((row) => row.id === action.id && row.linkReview))
      throw Error('财务关联待核对，请先核实原流水或解除有问题的关联。')
    let next: WorkState
    if ('removeJob' in action) {
      if (Object.keys(action).length !== 1 || posts.length) throw Error('请单独删除工作。')
      const reason = workRemovalBlock(data, action.removeJob)
      if (reason) throw Error(reason)
      next = { ...state, revision: state.revision + 1, jobs: state.jobs.filter((job) => job.id !== action.removeJob) }
    } else if ('unlink' in action) {
      next = { ...state, revision: state.revision + 1, links: state.links.filter((l) => l.id !== action.unlink) }
    } else next = reviseWork(state, action)
    const writes: [string, string][] = []
    let user = profile
    if ('config' in action && action.kind !== 'driver') {
      const old = state.jobs.find((j) => j.id === action.id)
      // Only follow the automatically supplied name. A separate project alias belongs to the user.
      if (old && old.name !== action.name && user.financeProjects) {
        const projectId = 'work:' + old.id
        user = {
          ...user,
          financeProjects: user.financeProjects.map((p) =>
            p.id === projectId && p.name === old.name ? { ...p, name: action.name } : p,
          ),
        }
      }
    }
    if (posts.length) {
      if (!('jobId' in action)) throw Error('请选择工作记录')
      const row = workRows(next).find((r) => r.id === action.id)!
      const job = next.jobs.find((j) => j.id === row.jobId)!
      const cash = cashFor(job, row)
      if ((user.currency || 'USD') !== 'USD') throw Error('这份工作以美元记录，当前财务币种不同，请先单独保存工作记录')
      const all = readCollection<Transaction>('chronos_transactions')
      let added = false
      for (const post of posts) {
        const type = post.type
        if (!['income', 'expense'].includes(type) || !validDate(post.date)) throw Error('财务入账类型或日期无效')
        const remaining = cash[type] - linkedAmount(next, row.id, type)
        const cents = post.amount
        if (!Number.isSafeInteger(cents) || cents <= 0 || cents > remaining) throw Error('入账金额已变化，请重新确认')
        const options = workPostingOptions(own, next, row.id, type, remaining, user.uberProjectId)
        let id = post.existing
        let account = post.account
        if (id !== undefined) {
          const selected = options.matches.find((t) => t.id === id)
          if (
            !selected ||
            selected.userId !== uid ||
            (post.snapshot !== undefined && post.snapshot !== workReceiptSnapshot(selected)) ||
            selected.date.slice(0, 10) !== post.date ||
            Math.round(selected.amount * 100) !== cents ||
            (account !== undefined && (selected.assetAccountId ?? '') !== account)
          )
            throw Error('选择的流水已变化或已关联')
          account = selected.assetAccountId
        } else {
          if (cents !== remaining) throw Error('入账金额已变化，请重新确认')
          const sourceId = 'work:' + row.id + ':' + type + ':' + cash[type]
          if (options.reconnect || own.some((t) => t.sourceId === sourceId))
            throw Error('这笔收支已记入财务，请先核对并关联原流水')
          const review = workPostingReview(own, next.links, row, post, user.uberProjectId)
          if (post.confirmation !== review.confirmation)
            throw Error('请核对已关联金额和相似流水，确认后再新增或补记差额。')
          const label = type === 'income' ? receiptCategory(job, row) : 'other'
          const category = label === 'salary' || label === 'other'
            ? label
            : user.financeCategoryDefinitions?.find((c) => c.active && c.name === label)?.id ?? label
          user = normalizeFinanceCatalog(user, [category])
          const projectId = 'work:' + job.id
          if (!user.financeProjects!.some((p) => p.id === projectId))
            user = {
              ...user,
              financeProjects: [
                ...user.financeProjects!,
                { id: projectId, name: job.name, active: true, order: user.financeProjects!.length },
              ],
            }
          if (post.account && !user.financeAccounts?.some((a) => a.id === post.account && a.active && !a.deleted))
            throw Error('所选账户不可用')
          const stamp = new Date().toISOString()
          id = crypto.randomUUID()
          all.push(
            normalizeTransaction(
              {
                userId: uid,
                id,
                date: post.date,
                amount: cents / 100,
                type,
                category,
                description: postingTitle(job, row),
                projectId,
                sourceId,
                sourceType: 'manual',
                ...(review.distinct.length ? { sourceDetails: { distinctWorkPostings: review.distinct } } : {}),
                createdAt: stamp,
                updatedAt: stamp,
                assetAccountId: post.account || undefined,
                ...(type === 'income'
                  ? {
                      incomeClass: 'labor',
                      incomeType: label === 'salary' ? 'salary' : 'other_labor',
                    }
                  : {}),
              },
              user,
            ),
          )
          added = true
        }
        next.links = [
          ...next.links,
          { entryId: row.id, id, type, cents, postedDate: post.date, postedAccount: account ?? '' },
        ]
      }
      if (added) writes.push(['chronos_transactions', JSON.stringify(all)])
    }
    workRows(next)
    await storageSetBatch([...writes, ...profileEntries({ ...user, workIncome: next })])
    financeChanged()
    db.autosave(uid)
    return next
  })
}
