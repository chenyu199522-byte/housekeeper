import { payrollOrdinal, shiftInterval, type WorkState } from './workIncome'
import { workPlatformLabel, type DailyRecord } from './ub-ledger/types'

// Payroll stores local calendar dates and wall-clock times without UTC offsets.
// Use the same minute axis as shiftInterval, without a host timezone conversion.
const localMinute = (minute: number) => new Date(minute * 60000).toISOString().slice(0, 16)

/** Review recorded windows only. Do not infer attendance from schedule templates,
 * assign breaks to a particular time, or modify paid hours when two jobs overlap. */
export function shiftTimeReview(state: WorkState, date: string, platformMinutes = 0,
  reports: readonly DailyRecord[] = []) {
  const jobs = new Map(state.jobs.filter(j => j.kind === 'hourly').map(j => [j.id, j]))
  const day = payrollOrdinal(date)
  const unplaced: { id: string; date: string }[] = []
  const windows = state.entries.flatMap(row => {
    const job = jobs.get(row.jobId)
    if (!job || Math.abs(payrollOrdinal(row.date) - day) > 1) return []
    if (row.values.netMinutes !== undefined) {
      unplaced.push({ id: row.id, date: row.date })
      return []
    }
    const [start, end] = shiftInterval(row.date, row.values.start, row.values.end)
    return [{ id: row.id, date: row.date, jobId: job.id, name: job.config.payrollName || job.name,
      start, end, hasBreak: Number(row.values.break || 0) > 0, isPlatform: false }]
  })

  // A platform's departure and return bound a possible online window. Its
  // duration can differ from reported work minutes. Never invent a missing end.
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  for (const report of reports) {
    if (report.isRestDay || Math.abs(payrollOrdinal(report.date) - day) > 1) continue
    const id = 'workIncome:' + report.id
    if (report.rideSegments?.length) {
      for (const segment of report.rideSegments) {
        const [start,end]=shiftInterval(report.date,segment.start,segment.end)
        windows.push({id:id+':'+segment.id,date:report.date,jobId:'platform:'+report.platform,
          name:workPlatformLabel(report.platform),start,end,hasBreak:end-start!==segment.minutes,isPlatform:true})
      }
      continue
    }
    const { departureTime, arrivalTime } = report
    if (!clock.test(departureTime) || !clock.test(arrivalTime) || departureTime === arrivalTime) {
      unplaced.push({ id, date: report.date })
      continue
    }
    const [start, end] = shiftInterval(report.date, departureTime, arrivalTime)
    const platform = report.platform || 'uber'
    windows.push({ id, date: report.date, jobId: 'platform:' + platform, name: workPlatformLabel(platform),
      start, end, hasBreak: false, isPlatform: true })
  }
  windows.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))

  const overnight = windows.some(w => w.date === date && w.end > (day + 1) * 1440)
  const durationOnlyShiftIds = unplaced.filter(u => u.date === date || (overnight && u.date > date)).map(u => u.id)
  const overlaps = []
  // Shifts last under 24 hours. Compare both neighbouring start days, but only
  // surface pairs involving a shift on this work day. Touching boundaries are OK.
  for (let i = 0; i < windows.length; i++) {
    const first = windows[i]
    for (let j = i + 1; j < windows.length; j++) {
      const second = windows[j]
      if (second.start >= first.end) break
      if (first.jobId === second.jobId || (first.date !== date && second.date !== date)) continue
      const end = Math.min(first.end, second.end)
      overlaps.push({
        firstShiftId: first.id, secondShiftId: second.id, firstJobId: first.jobId, secondJobId: second.jobId,
        firstJob: first.name, secondJob: second.name, firstDate: first.date, secondDate: second.date,
        overlapStart: localMinute(second.start), overlapEnd: localMinute(end), overlapMinutes: end - second.start,
        includesPlatformWindow: first.isPlatform || second.isPlatform,
        breakPlacementUnknown: first.hasBreak || second.hasBreak,
      })
    }
  }
  const platformWindow = windows.some(w => w.isPlatform && w.date === date)
  const status: 'overlap' | 'unverified' | 'clear' | 'none' = overlaps.length ? 'overlap'
    : durationOnlyShiftIds.length || (platformMinutes > 0 && !platformWindow) ? 'unverified'
    : windows.some(w => w.date === date) ? 'clear' : 'none'
  return { status, basis: 'clockWindows' as const, windowOnly: true, overlaps, durationOnlyShiftIds, platformMinutes,
    breakPlacementUnknown: windows.some(w => w.date === date && w.hasBreak) || overlaps.some(pair => pair.breakPlacementUnknown) }
}
