// Decimal quantities and rates are exact up to the final rounding to cents.
type Fraction = { n: bigint; d: bigint }
const abs = (n: bigint) => (n < 0n ? -n : n)
function simplify(n: bigint, d: bigint): Fraction {
  if (!d) throw Error('除数不能为零')
  if (d < 0n) {
    d = -d
    n = -n
  }
  let a = abs(n),
    b = d
  while (b) {
    ;[a, b] = [b, a % b]
  }
  return { n: n / a, d: d / a }
}
function parseDecimal(raw: string) {
  if (!/^-?\d{1,10}(?:\.\d{1,4})?$/.test(raw)) throw Error('请输入有效数字，最多 4 位小数')
  return simplify(BigInt(raw.replace('.', '')), 10n ** BigInt(raw.split('.')[1]?.length || 0))
}
function compute(a: Fraction, b: Fraction, op: string) {
  if (op === '*') return simplify(a.n * b.n, a.d * b.d)
  if (op === '/') return simplify(a.n * b.d, a.d * b.n)
  return simplify(a.n * b.d + (op === '-' ? -1n : 1n) * b.n * a.d, a.d * b.d)
}
export function customFields(input: string) {
  const fields = input.split(/[,，\n]/).map((k) => k.trim())
  if (
    fields.length > 12 ||
    new Set(fields).size !== fields.length ||
    fields.some((k) => !/^[_\p{L}][\p{L}0-9_]{0,19}$/u.test(k))
  )
    throw Error('请填写 1 至 12 个不重名的字段，用逗号分隔，字段名以文字开头')
  return fields
}
// No dynamic code or property access. Only literals, registered identifiers and arithmetic.
export function workFormula(fields: string[], expression: string, values?: Record<string, string>) {
  const src = expression.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').trim()
  if (!src || src.length > 256) throw Error('请填写 256 字以内的计算公式')
  const tokens = src.match(/[\p{L}_][\p{L}0-9_]*|\d+(?:\.\d+)?|[()+*/-]/gu) || []
  if (tokens.join('') !== src.replace(/\s/g, '') || tokens.length > 100)
    throw Error('公式只支持字段、数字、括号和加减乘除')
  let pos = 0
  function term(): Fraction {
    const t = tokens[pos++]
    if (!t) throw Error('计算公式不完整')
    if (t === '(') {
      const num = sum()
      if (tokens[pos++] !== ')') throw Error('公式缺少右括号')
      return num
    }
    if (t === '-') {
      const x = term()
      return { ...x, n: -x.n }
    }
    if (/^\d/.test(t)) return parseDecimal(t)
    const i = fields.indexOf(t)
    if (i < 0) throw Error('公式中有无效字段或符号「' + t + '」')
    if (!values) return { n: 1n, d: 1n }
    const raw = values['v' + i]
    if (!raw?.trim()) throw Error('请填写「' + t + '」')
    return parseDecimal(raw.trim())
  }
  function product() {
    let a = term()
    while (['*', '/'].includes(tokens[pos])) {
      const op = tokens[pos++],
        b = term()
      if (values) a = compute(a, b, op)
    }
    return a
  }
  function sum() {
    let a = product()
    while (['+', '-'].includes(tokens[pos])) {
      const op = tokens[pos++],
        b = product()
      if (values) a = compute(a, b, op)
    }
    return a
  }
  const { n, d } = sum()
  if (pos !== tokens.length) throw Error('请检查运算符和括号')
  return Number((abs(n) * 200n + d) / (2n * d)) * (n < 0n ? -1 : 1)
}
