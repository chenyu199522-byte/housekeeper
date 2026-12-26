import { payrollOrdinal, shiftInterval, type WorkState } from './workIncome'

// Payroll stores local calendar dates and wall-clock times without UTC offsets.
// Use the same minute axis as shiftInterval, without a host timezone conversion.
const localMinute = (minute: number) => new Date(minute * 60000).toISOString().slice(0, 16)

/** Review recorded windows only. Do not infer attendance from schedule templates,
 * assign breaks to a particular time, or modify paid hours when two jobs overlap. */
export function shiftTimeReview(state: WorkState, date: string, platformMinutes = 0) {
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
      start, end, hasBreak: Number(row.values.break || 0) > 0 }]
  }).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))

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
        breakPlacementUnknown: first.hasBreak || second.hasBreak,
      })
    }
  }
  const status: 'overlap' | 'unverified' | 'clear' | 'none' = overlaps.length ? 'overlap'
    : durationOnlyShiftIds.length || platformMinutes > 0 ? 'unverified'
    : windows.some(w => w.date === date) ? 'clear' : 'none'
  return { status, basis: 'clockWindows' as const, overlaps, durationOnlyShiftIds, platformMinutes,
    breakPlacementUnknown: windows.some(w => w.date === date && w.hasBreak) || overlaps.some(pair => pair.breakPlacementUnknown) }
}
