import type { Transaction, User } from '../types'
import { validDate } from './localDate'
import type { WorkLink, WorkState } from './workIncome'

// Missing transactions from an older ledger stay visible for review. A link
// resolving only to another profile is never a valid backup reference.
export function validateWorkOwners(profiles: User[], transactions: Transaction[]) {
  const owners = new Map<string, Set<string>>()
  for (const profile of profiles) {
    for (const link of profile.workIncome?.links ?? []) {
      const ids = owners.get(link.id) ?? new Set<string>()
      ids.add(profile.id)
      owners.set(link.id, ids)
    }
  }
  if (!owners.size) return
  const found = new Set<string>()
  for (const tx of transactions) {
    const ids = owners.get(tx.id)
    if (ids) {
      found.add(tx.id)
      ids.delete(tx.userId)
    }
  }
  for (const id of found) {
    if (owners.get(id)!.size) throw Error('工作记录关联的流水属于其他资料，已停止恢复。')
  }
}

function eligible(tx: Transaction, driverProject?: string) {
  return (
    validDate(tx.date?.slice(0, 10)) &&
    !(driverProject && tx.projectId === driverProject) &&
    !tx.ubDailyExpense &&
    tx.incomeType !== 'uber' &&
    (!tx.businessType || tx.businessType === 'ordinary') &&
    tx.sourceType !== 'uber_daily' &&
    tx.sourceType !== 'uber_import' &&
    tx.sourceType !== 'bank_reward'
  )
}

// Existing work-generated ledger entries carry a cumulative receipt amount
// in their source key. Each individual transaction can be a smaller instalment.
function origin(tx: Transaction) {
  if (tx.sourceType !== 'manual') return null
  return /^work:(.+):(income|expense):[1-9]\d*$/.exec(tx.sourceId ?? '')
}

export function workLinkIssue(link: WorkLink, tx?: Transaction, driverProject?: string, ambiguous?: Set<string>) {
  if (!tx) return '找不到原流水'
  if (ambiguous?.has(link.id)) return '流水编号或银行来源重复'
  if (!validDate(tx.date?.slice(0, 10))) return '原流水日期无效'
  if (link.allocations && (tx.incomeClass === 'extra' ||
      (tx.incomeType && !['salary', 'other_labor'].includes(tx.incomeType)))) return '原流水归属已变化'
  const source = origin(tx)
  if (!eligible(tx, driverProject) || (source && (source[1] !== link.entryId || source[2] !== link.type)))
    return '原流水归属已变化'
  if (tx.type !== link.type || Math.round(tx.amount * 100) !== link.cents) return '原流水方向或金额已变化'
  if (link.postedDate !== undefined && tx.date.slice(0, 10) !== link.postedDate) return '原流水日期已变化'
  if (link.postedAccount !== undefined && (tx.assetAccountId ?? '') !== link.postedAccount) return '原流水账户已变化'
  return ''
}

// A bank row can carry the same key in sourceId and statementLines. That is
// fine on one transaction, but a second row with the key is not a second pay.
export function ambiguousWorkTransactions(transactions: Transaction[]) {
  const first = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const tx of transactions) {
    const keys = new Set(['id:' + tx.id])
    if (tx.sourceType === 'statement_import' && tx.sourceId) keys.add('bank:' + tx.sourceId)
    for (const line of tx.statementLines ?? []) if (line.key) keys.add('bank:' + line.key)
    if (origin(tx)) keys.add('source:' + tx.sourceId)
    for (const key of keys) {
      if (first.has(key)) {
        ambiguous.add(first.get(key)!)
        ambiguous.add(tx.id)
      } else first.set(key, tx.id)
    }
  }
  return ambiguous
}

// A selection never splits a ledger transaction. Several complete receipts
// may be linked to one work entry, even across dates and accounts.
export function workPostingOptions(
  transactions: Transaction[],
  state: WorkState,
  entryId: string,
  type: WorkLink['type'],
  remaining: number,
  driverProject?: string,
) {
  const used = new Map(state.links.map((l) => [l.id, l.entryId]))
  const ambiguous = ambiguousWorkTransactions(transactions)
  const originals: Transaction[] = []
  const matches: Transaction[] = []
  let reconnect = false
  for (const tx of transactions) {
    const source = origin(tx)
    if (source) {
      if (source[1] !== entryId || source[2] !== type) continue
      if (used.get(tx.id) !== entryId) reconnect = true
    }
    const cents = Math.round(tx.amount * 100)
    if (
      typeof tx.id === 'string' &&
      tx.id.trim() &&
      !ambiguous.has(tx.id) &&
      !used.has(tx.id) &&
      tx.type === type &&
      Number.isSafeInteger(cents) &&
      cents > 0 &&
      cents <= remaining &&
      eligible(tx, driverProject)
    )
      (source ? originals : matches).push(tx)
  }
  return { reconnect, matches: reconnect ? originals : matches }
}

export function workReceiptSnapshot(t: Transaction) {
  return JSON.stringify([
    t.userId,
    t.id,
    t.type,
    t.date,
    t.assetAccountId,
    t.amount,
    t.description,
    t.category,
    t.sourceType,
    t.sourceId,
    t.statementLines,
  ])
}

// The editor and the queued write each compute this from their own snapshot.
// An acknowledgement applies only to the amount and evidence actually shown.
export function workPostingReview(
  transactions: Transaction[],
  links: WorkLink[],
  entry: { id: string; date: string },
  post: { type: WorkLink['type']; date: string; amount: number; account?: string },
  driverProject?: string,
) {
  const assigned = links.filter((l) => l.entryId === entry.id && l.type === post.type)
  const linked = new Set(assigned.map((l) => l.id))
  const total = assigned.reduce((n, l) => n + l.cents, post.amount)
  const days = new Set([entry.date, post.date])
  const similar = transactions.filter((tx) => {
    if (tx.type !== post.type || linked.has(tx.id) || !eligible(tx, driverProject)) return false
    const cents = Math.round(tx.amount * 100)
    return (
      cents > 0 &&
      cents <= total &&
      (days.has(tx.date.slice(0, 10)) || (tx.assetDate && days.has(tx.assetDate.slice(0, 10))))
    )
  })
  const confirmation =
    assigned.length || similar.length
      ? JSON.stringify([
          entry.id,
          entry.date,
          post.type,
          post.date,
          post.amount,
          post.account ?? '',
          assigned.map((l) => [l.id, l.cents]),
          similar.map(workReceiptSnapshot),
        ])
      : undefined
  const distinct = [...assigned, ...similar].map((t) => t.id)
  return { similar, confirmation, distinct }
}
