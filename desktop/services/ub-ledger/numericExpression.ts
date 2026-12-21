export interface NumericExpressionResult {
  value: number | null;
  error: string | null;
}

/** Small arithmetic grammar for user-entered amounts. Never executes JavaScript. */
export function parseNumericExpression(input: string): NumericExpressionResult {
  const source = input.normalize('NFKC').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').trim();
  if (!source) return { value: null, error: null };
  if (source.length > 256) return { value: null, error: '算式过长，请分开计算。' };
  let position = 0;
  let depth = 0;
  const fail = (message = '请输入完整算式，例如 10+11。'): never => { throw new Error(message); };
  const skip = () => { while (/\s/.test(source[position] || '\0')) position++; };
  const finite = (value: number) => {
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) fail('计算结果超出可用范围。');
    return value;
  };
  const primary = (): number => {
    skip();
    if (++depth > 24) fail('算式嵌套过多，请简化。');
    let value: number;
    const token = source[position];
    if (token === '+' || token === '-') {
      position++;
      value = (token === '-' ? -1 : 1) * primary();
    } else if (token === '(') {
      position++;
      value = sum();
      skip();
      if (source[position++] !== ')') fail();
    } else {
      const match = source.slice(position).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
      if (!match) fail();
      position += match[0].length;
      value = Number(match[0]);
    }
    depth--;
    return finite(value);
  };
  const product = (): number => {
    let value = primary();
    for (;;) {
      skip();
      const operator = source[position];
      if (operator !== '*' && operator !== '/') return value;
      position++;
      const operand = primary();
      if (operator === '/' && operand === 0) fail('不能除以 0。');
      value = finite(operator === '*' ? value * operand : value / operand);
    }
  };
  const sum = (): number => {
    let value = product();
    for (;;) {
      skip();
      const operator = source[position];
      if (operator !== '+' && operator !== '-') return value;
      position++;
      const operand = product();
      value = finite(operator === '+' ? value + operand : value - operand);
    }
  };
  try {
    const result = sum();
    skip();
    if (position !== source.length) fail();
    // Field validation owns precision and rounding; do not truncate significant digits here.
    return { value: Object.is(result, -0) ? 0 : result, error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : '算式无效。' };
  }
}
