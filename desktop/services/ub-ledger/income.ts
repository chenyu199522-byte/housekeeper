// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
export type ActualIncomeSource = {
  totalIncome?: unknown
  income?: unknown
  baseIncome?: unknown
  tipIncome?: unknown
  bonusIncome?: unknown
}

const finiteAmount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : null
}

const roundCurrency = (value: number): number => Number(value.toFixed(2))

/**
 * 返回平台实际总收入。
 *
 * 新记录优先使用权威的 totalIncome；旧记录没有该字段时，使用
 * 工作收入 + 小费 + 奖励还原。最早期只有 income 的记录继续兼容读取。
 * 绝不在已有 totalIncome 上再次叠加小费或奖励。
 */
export function getActualTotalIncome(source: ActualIncomeSource): number {
  const explicitTotal = finiteAmount(source.totalIncome)
  if (explicitTotal !== null) return roundCurrency(explicitTotal)

  const baseIncome = finiteAmount(source.baseIncome)
  const tipIncome = finiteAmount(source.tipIncome)
  const bonusIncome = finiteAmount(source.bonusIncome)
  if (baseIncome !== null) {
    return roundCurrency((baseIncome ?? 0) + (tipIncome ?? 0) + (bonusIncome ?? 0))
  }

  const legacyIncome = finiteAmount(source.income)
  if (legacyIncome !== null) return roundCurrency(legacyIncome)

  return roundCurrency((tipIncome ?? 0) + (bonusIncome ?? 0))
}

/** Daily records include cash in their totals; platform readings and payouts exclude it. */
export function platformIncomeOf(record: ActualIncomeSource & {cashTipIncome?: number}): number {
  return roundCurrency(getActualTotalIncome(record) - (record.cashTipIncome ?? 0))
}
