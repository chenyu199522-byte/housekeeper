// Adapted from 跑单账本 (paodan-ledger 1.0.1) @ 91875f48 (MIT).
export interface UnsignedDecimalInputOptions {
  maxDecimalPlaces?: number
  maxIntegerDigits?: number
}

/**
 * 保留数字输入框的编辑文本，允许暂时为空，同时拒绝负数和科学计数法。
 * 返回 null 表示本次输入不合法，调用方应保留原值。
 */
export function normalizeUnsignedDecimalInput(
  rawValue: string,
  options: UnsignedDecimalInputOptions = {}
): string | null {
  if (rawValue === '') return ''
  const match = /^(\d*)(?:\.(\d*))?$/.exec(rawValue)
  if (!match) return null

  const decimal = match[2]
  if (
    options.maxDecimalPlaces !== undefined &&
    decimal !== undefined &&
    decimal.length > options.maxDecimalPlaces
  ) {
    return null
  }

  const whole = (match[1] || '0').replace(/^0+(?=\d)/, '')
  if (
    options.maxIntegerDigits !== undefined &&
    whole.length > options.maxIntegerDigits
  ) {
    return null
  }

  return decimal === undefined ? whole : `${whole}.${decimal}`
}

export function commitNumericInput(value: string | number | undefined): string {
  return String(value ?? '').trim() === '' ? '0' : String(value)
}

export function isZeroNumericInput(value: string | number | undefined): boolean {
  const text = String(value ?? '').trim()
  return /^0(?:\.0+)?$/.test(text)
}

export function numericInputValue(value: string | number | undefined): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}
