import type { budgetStatus } from './financeBudgetTrace';
import type { FinancePeriodStatement } from './financePeriodStatement';

/** The editable preview and the outgoing context share this aggregate-only snapshot. */
export function financeAIContext(
  statement: FinancePeriodStatement,
  period: { start: string; end: string; currencyCode: string },
  budgets: readonly { status: ReturnType<typeof budgetStatus> }[],
) {
  const { rows, bankRows, bankTotals, recorded, subscriptions } = statement;
  const empty = !rows.length && !bankRows.length && !subscriptions.remainingCents;
  if (empty && !budgets.length) return '';

  const counts = { normal: 0, warning: 0, full: 0, over: 0 };
  for (const budget of budgets) counts[budget.status]++;
  const cents = (amount: number) => (amount / 100).toFixed(2);
  const summary = [`期间 ${period.start} 至 ${period.end} · ${period.currencyCode}`];
  if (empty) summary.push('当前筛选没有匹配的收支，仅提供整月预算状态。');
  else summary.push(
    '已记账收入 ' + recorded.total.toFixed(2),
    '已记账支出 ' + recorded.expense.toFixed(2),
    '应付订阅未抵扣 ' + cents(subscriptions.remainingCents),
    '待入账暂计 ' + cents(bankTotals.pending),
    '银行已入账待核对 ' + cents(bankTotals.postedReview),
    '已确认退款 ' + cents(bankTotals.refunds),
    '本期总支出 ' + statement.expense.toFixed(2) + '（已记账支出 + 应付订阅未抵扣 + 待入账暂计 + 银行已入账待核对 − 已确认退款）',
    '期间结余 ' + statement.balance.toFixed(2) + '（已记账收入 − 本期总支出，以上各项已计入）',
  );
  if (budgets.length) {
    summary.push(
      `预算统计 ${period.end.slice(0, 7)} 整月 · 全部 ${budgets.length} 项预算，仅按已记账支出计算，以下分组互斥`,
      '预算提醒项目数 ' + counts.warning + '（已用至少 90%，未满 100%）',
      '恰好用完预算项目数 ' + counts.full + '（已用 100%）',
      '超预算项目数 ' + counts.over + '（已用金额大于预算）',
    );
  }
  return summary.join('\n');
}
