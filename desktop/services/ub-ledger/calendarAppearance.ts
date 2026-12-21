// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
import type { CalendarAppearance } from './types'

export const DEFAULT_CALENDAR_APPEARANCE: CalendarAppearance = {
  targetBackground: '#66BE97',
  targetText: '#124C3C',
  averageBackground: '#69BDEB',
  averageText: '#0F4760',
  poorBackground: '#E38282',
  poorText: '#6A2A2A',
  restText: '#667085',
  dateFontSize: 14,
  amountFontSize: 18,
  platformFontSize: 9,
  restFontSize: 17
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const clamp = (value: unknown, minimum: number, maximum: number, fallback: number) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, Math.round(number))) : fallback
}

export function normalizeCalendarAppearance(value?: Partial<CalendarAppearance> | null): CalendarAppearance {
  const color = (candidate: unknown, fallback: string) => (
    typeof candidate === 'string' && HEX_COLOR.test(candidate) ? candidate.toUpperCase() : fallback
  )
  return {
    targetBackground: color(value?.targetBackground, DEFAULT_CALENDAR_APPEARANCE.targetBackground),
    targetText: color(value?.targetText, DEFAULT_CALENDAR_APPEARANCE.targetText),
    averageBackground: color(value?.averageBackground, DEFAULT_CALENDAR_APPEARANCE.averageBackground),
    averageText: color(value?.averageText, DEFAULT_CALENDAR_APPEARANCE.averageText),
    poorBackground: color(value?.poorBackground, DEFAULT_CALENDAR_APPEARANCE.poorBackground),
    poorText: color(value?.poorText, DEFAULT_CALENDAR_APPEARANCE.poorText),
    restText: color(value?.restText, DEFAULT_CALENDAR_APPEARANCE.restText),
    dateFontSize: clamp(value?.dateFontSize, 11, 20, DEFAULT_CALENDAR_APPEARANCE.dateFontSize),
    amountFontSize: clamp(value?.amountFontSize, 13, 26, DEFAULT_CALENDAR_APPEARANCE.amountFontSize),
    platformFontSize: clamp(value?.platformFontSize, 8, 15, DEFAULT_CALENDAR_APPEARANCE.platformFontSize),
    restFontSize: clamp(value?.restFontSize, 13, 24, DEFAULT_CALENDAR_APPEARANCE.restFontSize)
  }
}
