import type { FinanceBudget, Transaction } from '../types';
import { PERSONAL_PROJECT } from './financeCategories';
import { monthRange } from './ub-ledger/view';

/** 预算和明细共用月份、类别与项目口径；到账日期及银行分笔不重复计支出。 */
export function budgetExpenseScope(budget: FinanceBudget, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('预算月份无效');
  return {
    ...monthRange(`${month}-01`),
    category: budget.category,
    projectId: budget.projectId || 'all',
  };
}

export function budgetExpenseRows(rows: Transaction[], budget: FinanceBudget, month: string) {
  const scope = budgetExpenseScope(budget, month);
  return rows.filter(row => row.userId === budget.userId && row.type === 'expense' &&
    row.category === scope.category &&
    (scope.projectId === 'all' || (row.projectId || PERSONAL_PROJECT) === scope.projectId) &&
    row.date.slice(0, 10) >= scope.start && row.date.slice(0, 10) <= scope.end);
}

export function budgetSpent(rows: Transaction[], budget: FinanceBudget, month: string) {
  return budgetExpenseRows(rows, budget, month).reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
}

/** Use the uncapped cent amounts for thresholds, including a zero spending limit. */
export function budgetStatus(spent: number, amount: number): 'normal' | 'warning' | 'full' | 'over' {
  const used = Math.round(spent * 100);
  const limit = Math.round(amount * 100);
  if (used > limit) return 'over';
  if (limit > 0 && used === limit) return 'full';
  if (limit > 0 && used * 10 >= limit * 9) return 'warning';
  return 'normal';
}
