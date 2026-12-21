// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
export type CalendarDayTone = 'none' | 'target' | 'average' | 'poor'

/** Actual gross income, before display rounding: [50, 100) is band 1. */
export function getCalendarIncomeBand(actualTotalIncome?: number): number | undefined {
  if (actualTotalIncome === undefined || !Number.isFinite(actualTotalIncome) || actualTotalIncome <= 0) return undefined
  return Math.floor(actualTotalIncome / 50)
}

export function getCalendarDayTone(netIncome?: number): CalendarDayTone {
  if (netIncome === undefined || !Number.isFinite(netIncome)) return 'none'
  if (netIncome >= 200) return 'target'
  if (netIncome > 100) return 'average'
  return 'poor'
}

export function isHighYieldDay(netIncome?: number, netHourly?: number): boolean {
  return netIncome !== undefined
    && netHourly !== undefined
    && Number.isFinite(netIncome)
    && Number.isFinite(netHourly)
    && netIncome >= 300
    && netHourly >= 30
}

export function formatCalendarIncome(actualTotalIncome: number): string {
  if (!Number.isFinite(actualTotalIncome)) return '—'
  const roundedIncome = Math.round(actualTotalIncome)
  return roundedIncome < 0
    ? `-$${Math.abs(roundedIncome)}`
    : `$${roundedIncome}`
}
