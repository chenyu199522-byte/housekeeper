// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
import type { ArchiveAppearance } from './types'

export const DEFAULT_ARCHIVE_APPEARANCE: ArchiveAppearance = {
  positiveColor: '#0D9656',
  mileageColor: '#237EDB',
  costColor: '#DF3F46',
  workloadColor: '#E77719',
  neutralColor: '#1C2430',
  repaymentColor: '#7B52CC',
  columnTitleFontSize: 21,
  cardTitleFontSize: 14,
  primaryValueFontSize: 24,
  auxiliaryValueFontSize: 20,
  auxiliaryTitleFontSize: 11,
  unitFontSize: 15,
  percentageFontSize: 15,
  summaryTitleFontSize: 16,
  summaryValueFontSize: 28,
  bottomTitleFontSize: 17,
  bottomValueFontSize: 17,
  bottomLabelFontSize: 10,
  distributionTitleFontSize: 17,
  distributionLegendFontSize: 11,
  distributionValueFontSize: 13,
  distributionCenterFontSize: 16
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback
}

export function normalizeArchiveAppearance(value?: Partial<ArchiveAppearance> | null): ArchiveAppearance {
  const color = (candidate: unknown, fallback: string) => typeof candidate === 'string' && HEX_COLOR.test(candidate)
    ? candidate.toUpperCase()
    : fallback
  return {
    positiveColor: color(value?.positiveColor, DEFAULT_ARCHIVE_APPEARANCE.positiveColor),
    mileageColor: color(value?.mileageColor, DEFAULT_ARCHIVE_APPEARANCE.mileageColor),
    costColor: color(value?.costColor, DEFAULT_ARCHIVE_APPEARANCE.costColor),
    workloadColor: color(value?.workloadColor, DEFAULT_ARCHIVE_APPEARANCE.workloadColor),
    neutralColor: color(value?.neutralColor, DEFAULT_ARCHIVE_APPEARANCE.neutralColor),
    repaymentColor: color(value?.repaymentColor, DEFAULT_ARCHIVE_APPEARANCE.repaymentColor),
    columnTitleFontSize: clamp(value?.columnTitleFontSize, 14, 28, DEFAULT_ARCHIVE_APPEARANCE.columnTitleFontSize),
    cardTitleFontSize: clamp(value?.cardTitleFontSize, 10, 20, DEFAULT_ARCHIVE_APPEARANCE.cardTitleFontSize),
    primaryValueFontSize: clamp(value?.primaryValueFontSize, 16, 34, DEFAULT_ARCHIVE_APPEARANCE.primaryValueFontSize),
    auxiliaryValueFontSize: clamp(value?.auxiliaryValueFontSize, 13, 28, DEFAULT_ARCHIVE_APPEARANCE.auxiliaryValueFontSize),
    auxiliaryTitleFontSize: clamp(value?.auxiliaryTitleFontSize, 9, 18, DEFAULT_ARCHIVE_APPEARANCE.auxiliaryTitleFontSize),
    unitFontSize: clamp(value?.unitFontSize, 10, 22, DEFAULT_ARCHIVE_APPEARANCE.unitFontSize),
    percentageFontSize: clamp(value?.percentageFontSize, 10, 22, DEFAULT_ARCHIVE_APPEARANCE.percentageFontSize),
    summaryTitleFontSize: clamp(value?.summaryTitleFontSize, 11, 22, DEFAULT_ARCHIVE_APPEARANCE.summaryTitleFontSize),
    summaryValueFontSize: clamp(value?.summaryValueFontSize, 18, 38, DEFAULT_ARCHIVE_APPEARANCE.summaryValueFontSize),
    bottomTitleFontSize: clamp(value?.bottomTitleFontSize, 12, 24, DEFAULT_ARCHIVE_APPEARANCE.bottomTitleFontSize),
    bottomValueFontSize: clamp(value?.bottomValueFontSize, 13, 28, DEFAULT_ARCHIVE_APPEARANCE.bottomValueFontSize),
    bottomLabelFontSize: clamp(value?.bottomLabelFontSize, 8, 18, DEFAULT_ARCHIVE_APPEARANCE.bottomLabelFontSize),
    distributionTitleFontSize: clamp(value?.distributionTitleFontSize, 12, 24, DEFAULT_ARCHIVE_APPEARANCE.distributionTitleFontSize),
    distributionLegendFontSize: clamp(value?.distributionLegendFontSize, 9, 18, DEFAULT_ARCHIVE_APPEARANCE.distributionLegendFontSize),
    distributionValueFontSize: clamp(value?.distributionValueFontSize, 10, 22, DEFAULT_ARCHIVE_APPEARANCE.distributionValueFontSize),
    distributionCenterFontSize: clamp(value?.distributionCenterFontSize, 12, 26, DEFAULT_ARCHIVE_APPEARANCE.distributionCenterFontSize)
  }
}
