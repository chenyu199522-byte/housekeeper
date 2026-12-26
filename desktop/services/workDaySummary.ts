import type { Transaction, User } from '../types'
import { validateAccountLink } from './financeAccountModel'
import { getActualTotalIncome, platformIncomeOf } from './ub-ledger/income'
import { validateUBState } from './ub-ledger/migration'
import type { UBState } from './ub-ledger/state'
import { WORK_PLATFORMS, type WorkPlatform } from './ub-ledger/types'
import { initialWork, isBusinessIncomeJob, nextPayrollVersion, workRows, type WorkJob } from './workIncome'
import { ambiguousWorkTransactions, workLinkIssue } from './workIncomeIntegrity'
import { shiftTimeReview } from './workIntervals'

const cents = (amount: number) => Math.round(amount * 100)
const nameOf = (job: WorkJob) => job.config.payrollName || job.name

// Only a direct allocation to a report or a statement line on its own non-cash
// income can settle that report. Weekly balance readings are not allocations.
export function driverReceipts(user: User, driver: UBState, own: Transaction[], date?: string,
  ambiguous = ambiguousWorkTransactions(own)) {
  const allocated = new Map<number, number>()
  const paidToday = new Map<WorkPlatform, number>()
  const review = new Set<number>(), uncertainToday = new Set<WorkPlatform>()
  const manualToday = new Map<number, number>()
  const unassignedToday = new Set<WorkPlatform>()
  for (const payout of driver.settlements || []) {
    const today = payout.paidOn === date
    if (today) {
      paidToday.set(payout.platform, (paidToday.get(payout.platform) || 0) + cents(payout.amount))
      if (payout.allocations.reduce((n, a) => n + cents(a.amount), 0) < cents(payout.amount))
        unassignedToday.add(payout.platform)
    }
    for (const part of payout.allocations) {
      allocated.set(part.dailyId, (allocated.get(part.dailyId) || 0) + cents(part.amount))
      if (today) manualToday.set(part.dailyId, (manualToday.get(part.dailyId) || 0) + cents(part.amount))
    }
  }
  if ((user.currency || 'USD') !== 'USD') return { allocated, paidToday, review, uncertainToday }
  const reports = new Map(driver.daily.map(r => [String(r.id), r]))
  const seen = new Set<number>()
  const bank = new Map(user.bankImport?.records?.map(r => [r.key, r]))
  for (const tx of own) {
    if (tx.userId !== user.id || tx.sourceType !== 'uber_daily' || !tx.sourceId || !tx.statementLines?.length) continue
    const row = reports.get(tx.sourceId) // excludes "id:cash"
    if (!row) continue
    const amount = tx.statementLines.reduce((sum, line) => sum + line.amountCents, 0)
    const today = tx.statementLines.reduce((sum, line) => sum + (line.date === date ? line.amountCents : 0), 0)
    let invalid = tx.type !== 'income' || tx.platform !== row.platform || tx.date !== row.date ||
      cents(tx.amount) !== cents(platformIncomeOf(row)) || ambiguous.has(tx.id) || seen.has(row.id)
    try { validateAccountLink(tx, user) } catch { invalid = true }
    for (const line of tx.statementLines) {
      const record = bank.get(line.key)
      if (record && (record.state !== 'applied' || record.source.pending || record.transactionId !== tx.id)) invalid = true
      // A grouped payout can have a fee and other days. Its gross allocation
      // settles the day, but cannot stand in for the bank's net deposit.
      if (line.date === date && line.key?.startsWith('bank-payout:')) uncertainToday.add(row.platform)
    }
    const manual = allocated.get(row.id) || 0
    if (invalid || (manual && manual !== amount)) review.add(row.id)
    if ((today || manualToday.get(row.id)) &&
        (review.has(row.id) || (manual && (manualToday.get(row.id) || 0) !== today)))
      uncertainToday.add(row.platform)
    if (!manual && !invalid) {
      allocated.set(row.id, amount)
      // Never stack a bank credit on an unallocated manual payout for the same platform and date.
      if (today && unassignedToday.has(row.platform)) uncertainToday.add(row.platform)
      if (today) paidToday.set(row.platform, (paidToday.get(row.platform) || 0) + today)
    }
    seen.add(row.id)
  }
  return { allocated, paidToday, review, uncertainToday }
}

/** Earnings use the shift/report date. Receipts use the posting date and are never extra earnings. */
export function workDaySummary(user: User, date: string, transactions: Transaction[], driver?: UBState) {
  if ((user.currency || 'USD') !== 'USD') throw Error('工作日汇总仅支持美元，请先核对资料币种。')
  if (driver && driver.userId !== user.id) throw Error('工作日报与当前资料不匹配。')
  const state = user.workIncome || initialWork()
  const entries = workRows(state)
  const jobs = new Map(state.jobs.map(j => [j.id, j]))
  const byEntry = new Map(entries.map(row => [row.id, row]))
  const hourly = new Map<string, {
    jobId: string; name: string; shiftCount: number; minutes: number; grossCents: number
  }>()
  for (const row of entries) {
    const job = jobs.get(row.jobId)!
    if (row.date !== date || job.kind !== 'hourly') continue
    const group = hourly.get(job.id) || { jobId: job.id, name: nameOf(job), shiftCount: 0, minutes: 0, grossCents: 0 }
    group.shiftCount++
    group.minutes += row.minutes
    group.grossCents += cents(row.gross)
    hourly.set(job.id, group)
  }
  const hourlyJobs = [...hourly.values()]
  const hourlyGrossCents = hourlyJobs.reduce((sum, job) => sum + job.grossCents, 0)
  const hourlyMinutes = hourlyJobs.reduce((sum, job) => sum + job.minutes, 0)
  // The salary is a contract amount, not earnings to prorate onto a single day.
  const versions = state.payroll || []
  const salaryJobs = versions.flatMap(v => {
    if (v.kind !== 'salary' || date < v.effectiveDate) return []
    const next = nextPayrollVersion(versions, v)
    if (next && date >= next.effectiveDate) return []
    return [{ jobId: v.jobId, name: nameOf(jobs.get(v.jobId)!), salaryCents: v.salaryCents, basis: v.basis,
      monthlyCents: v.basis === 'annual' ? Math.round(v.salaryCents! / 12) : v.salaryCents }]
  })
  const businessJobs = entries.flatMap(row => {
    const job = jobs.get(row.jobId)!
    if (row.date !== date || job.kind !== 'business') return []
    // Legacy sales already carry their share of purchase cost and fees. Exclude stock purchases.
    const direct = isBusinessIncomeJob(job)
    if (!direct && row.values.kind !== '卖出') return []
    const grossCents = cents(row.gross)
    const costCents = direct && !row.values.businessCost?.trim() ? null : cents(row.cost)
    return [{ jobId: job.id, name: nameOf(job), entryId: row.id, grossCents, costCents,
      netCents: costCents === null ? null : grossCents - costCents }]
  })
  const businessGrossCents = businessJobs.reduce((sum, job) => sum + job.grossCents, 0)
  const businessKnownNetCents = businessJobs.reduce((sum, job) => sum + (job.netCents ?? 0), 0)
  const businessNetCents = businessJobs.some(job => job.netCents === null) ? null : businessKnownNetCents

  // One deposit may be allocated across multiple shifts. Read its link exactly once.
  const own = transactions.filter(t => t.userId === user.id)
  const byId = new Map(own.map(t => [t.id, t]))
  const ambiguous = ambiguousWorkTransactions(own)
  let needsReview = businessNetCents === null
  const payReceipts = state.links.flatMap(link => {
    if (link.type !== 'income') return []
    const entry = byEntry.get(link.entryId)!
    const job = jobs.get(entry.jobId)!
    if (job.kind !== 'hourly' && job.kind !== 'salary') return []
    const tx = byId.get(link.id)
    const posted = tx?.date?.slice(0, 10)
    if (workLinkIssue(link, tx, user.uberProjectId, ambiguous)) {
      if (posted === date || link.postedDate === date || entry.date === date ||
          link.allocations?.some(a => byEntry.get(a.entryId)?.date === date)) needsReview = true
      return []
    }
    if (posted !== date) return []
    if (link.splitPeriods && link.allocations) {
      const amounts = new Map<string, number>()
      for (const part of link.allocations) {
        const id = byEntry.get(part.entryId)!.jobId
        amounts.set(id, (amounts.get(id) || 0) + part.cents)
      }
      return [...amounts].map(([jobId, amountCents]) => {
        const target = jobs.get(jobId)!
        return { transactionId: link.id, jobId, name: nameOf(target), kind: target.kind, amountCents }
      })
    }
    return [{ transactionId: link.id, jobId: job.id, name: nameOf(job), kind: job.kind, amountCents: link.cents }]
  })
  const linkedPayReceivedCents = payReceipts.reduce((sum, tx) => sum + tx.amountCents, 0)

  // Cash tips are already included in totalIncome. Only non-cash earnings can await platform settlement.
  const unified = driver?.mode === 'unified'
  if (unified) validateUBState(driver)
  const reports = (driver?.daily || []).filter(r => r.date === date && (!r.isRestDay || getActualTotalIncome(r) > 0))
  const receipts = unified ? driverReceipts(user, driver, own, date, ambiguous) : undefined
  const platforms = WORK_PLATFORMS.flatMap(platform => {
    const rows = reports.filter(r => (r.platform || 'uber') === platform)
    const today = receipts?.paidToday.get(platform) || 0
    const uncertain = receipts?.uncertainToday.has(platform)
    if (!rows.length && !today && !uncertain) return []
    const conflict = rows.some(r => receipts?.review.has(r.id))
    if (conflict || uncertain) needsReview = true
    let recordedCents = 0, cashTipsCents = 0, allocatedCents = 0, outstandingCents = 0
    for (const row of rows) {
      recordedCents += cents(getActualTotalIncome(row))
      cashTipsCents += cents(row.cashTipIncome || 0)
      const allocated = receipts?.allocated.get(row.id) || 0
      const balance = cents(platformIncomeOf(row)) - allocated
      if (balance < 0) needsReview = true
      allocatedCents += allocated
      outstandingCents += Math.max(0, balance)
    }
    return [{ platform, recordedCents, cashTipsCents, minutes: rows.reduce((sum, r) => sum + (r.workMinutes || 0), 0),
      allocatedCents: unified && !conflict ? allocatedCents : null,
      outstandingCents: unified && !conflict ? outstandingCents : null,
      paidOnDateCents: unified && !uncertain ? today : null }]
  })
  const platformRecordedCents = platforms.reduce((sum, p) => sum + p.recordedCents, 0)
  const platformMinutes = platforms.reduce((sum, p) => sum + p.minutes, 0)
  const cashTipsCents = platforms.reduce((sum, p) => sum + p.cashTipsCents, 0)
  const platformOutstandingCents = platforms.every(p => p.outstandingCents !== null)
    ? platforms.reduce((sum, p) => sum + (p.outstandingCents || 0), 0) : null
  return {
    id: date, date, hourlyGrossCents, hourlyMinutes, platformRecordedCents, platformMinutes,
    timeReview: shiftTimeReview(state, date, platformMinutes, driver?.daily),
    businessGrossCents, businessKnownNetCents, businessNetCents, businessJobs, salaryJobs,
    combinedCents: hourlyGrossCents + platformRecordedCents + businessKnownNetCents,
    linkedPayReceivedCents, cashTipsCents, platformOutstandingCents, hourlyJobs, platforms, payReceipts, needsReview,
  }
}
