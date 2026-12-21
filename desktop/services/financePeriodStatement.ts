import { type WorkPlatform } from "./ub-ledger/types";
import type { FinanceRecurring, Transaction } from '../types';
import { PERSONAL_PROJECT } from './financeCategories';
import { classifyIncome, incomeLabel, incomeSummary, ledgerDescription } from './financeIncome';
import type { BankSpendingRow } from './financeBankSpending';
import { requiredSubscriptions } from './requiredSubscriptions';

interface FinanceFilters {
  project: string;
  type: 'all' | Transaction['type'];
  income: string;
  category: string;
  tag: string;
  search: string;
  account?:string;
  categoryNames?:ReadonlyMap<string,string>;
  vehicleId?: number;
  platform?: WorkPlatform;
}

function matchesFilters(row: Transaction | FinanceRecurring, filter: FinanceFilters, term: string) {
  if (filter.account) {
    const linked = 'frequency' in row
      ? row.paymentAccountId === filter.account
      : row.assetAccountId === filter.account || row.statementLines?.some(line => line.accountId === filter.account);
    if (!linked) return false;
  }
  if (filter.type !== 'all' && row.type !== filter.type) return false;
  if (filter.project !== 'all' && (row.projectId || PERSONAL_PROJECT) !== filter.project) return false;
  if (filter.income !== 'all') {
    if (row.type !== 'income') return false;
    const income = classifyIncome(row);
    if (income.incomeClass !== filter.income && income.incomeType !== filter.income) return false;
  }
  if (filter.vehicleId && row.vehicleId !== filter.vehicleId) return false;
  if (filter.platform && row.platform !== filter.platform) return false;
  if (filter.category !== 'all' && row.category !== filter.category) return false;
  if (filter.tag !== 'all' && !row.tags?.includes(filter.tag)) return false;
  if (!term) return true;
  const terms = [row.description, row.category, filter.categoryNames?.get(row.category), ...(row.tags || [])];
  if (!('frequency' in row)) {
    terms.push(ledgerDescription(row));
    if (row.type === 'income') terms.push(incomeLabel(row));
  }
  return terms.join(' ').toLowerCase().includes(term);
}

export function financePeriodStatement(
  allRows: Transaction[], plans: FinanceRecurring[],
  period: {userId: string; start: string; end: string; today: string}, filter: FinanceFilters,
  bankSpending: readonly BankSpendingRow[] = [],
) {
  const term = filter.search.toLowerCase();
  const inPeriod = (row: Transaction) => {
    const date = row.date.slice(0, 10);
    return row.userId === period.userId && date >= period.start && date <= period.end && matchesFilters(row, filter, term);
  };
  const rows = allRows.filter(inPeriod);
  const bankRows = bankSpending.filter(inPeriod);
  const categories = new Map<string, number>();
  function addExpense(category: string, cents: number) {
    categories.set(category, (categories.get(category) ?? 0) + cents);
  }
  const recorded = incomeSummary(rows, addExpense);

  // A payment can post outside the selected period or under a different category.
  // Resolve confirmed payments against the complete ledger before filtering the plans.
  const required = requiredSubscriptions(plans, allRows, {
    ...period, includePlan: plan => matchesFilters(plan, filter, term),
  });
  const planCategories = new Map(plans.filter(plan => plan.userId === period.userId).map(plan => [plan.id, plan.category]));
  const items = required.items.filter(item => item.occurrenceCount > 0);
  for (const item of items) {
    if (item.remainingCents > 0) addExpense(planCategories.get(item.planId)!, item.remainingCents);
  }
  const bankTotals = {pending:0, postedReview:0, refunds:0};
  for (const row of bankRows) {
    const cents = Math.round(row.amount * 100);
    addExpense(row.category, cents);
    if (row.bankSpendingStatus === 'pending') bankTotals.pending += cents;
    else if (row.bankSpendingStatus === 'posted-review') bankTotals.postedReview += cents;
    else bankTotals.refunds -= cents;
  }
  const expenseCents = Math.round(recorded.expense * 100) + required.remainingCents + bankTotals.pending + bankTotals.postedReview - bankTotals.refunds;
  return {
    rows, bankRows, bankTotals, recorded, expense: expenseCents / 100, balance: (Math.round(recorded.total * 100) - expenseCents) / 100,
    expenseCategories: Array.from(categories, ([id, cents]) => ({id, amount: cents / 100}))
      .sort((a, b) => b.amount - a.amount),
    subscriptions: {...required, items},
  };
}

export type FinancePeriodStatement = ReturnType<typeof financePeriodStatement>;
