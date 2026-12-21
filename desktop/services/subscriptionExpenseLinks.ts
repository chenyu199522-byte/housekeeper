import type { FinanceRecurring, Transaction } from '../types';
import { financeChanged, readCollection } from './financeCatalog';
import { financeWrite } from './financeWriteQueue';
import { isSubscriptionDueDate, legacySubscriptionOrigin } from './requiredSubscriptions';
import { storageGetRaw, storageSetBatch } from './storage';

const planKey = 'chronos_finance_recurring';
type Charge = Pick<Transaction, 'id' | 'amount' | 'date' | 'description'>;

function requireActiveProfile(userId: string) {
  if (!userId || JSON.parse(storageGetRaw('chronos_current_user') || 'null')?.id !== userId)
    throw new Error('当前个人资料已变化，请重新打开订阅');
}

function findExpensePlan(plans: FinanceRecurring[], userId: string, planId: string) {
  const plan = plans.find(row => row.userId === userId && row.id === planId);
  if (!plan || plan.type !== 'expense') throw new Error('支出订阅不存在或已变更，请重新选择');
  return plan;
}

export function expenseAlreadyLinked(tx: Transaction, plans: FinanceRecurring[]): boolean {
  if (legacySubscriptionOrigin(tx)) return true;
  return plans.some(plan => plan.userId === tx.userId && plan.expenseLinks?.some(link => link.transactionId === tx.id));
}

async function saveLinks(plans: FinanceRecurring[], plan: FinanceRecurring, links: NonNullable<FinanceRecurring['expenseLinks']>) {
  await storageSetBatch([[planKey, JSON.stringify(plans.map(row => row === plan ? {...row, expenseLinks: links} : row))]]);
  financeChanged();
}

export function confirmedExpenseLink(plan: FinanceRecurring, plans: FinanceRecurring[], transactions: Transaction[], dueDate: string, selected: Charge) {
  if (!isSubscriptionDueDate(plan, dueDate)) throw new Error('所选日期不是这项订阅的应付日，请核对日期');
  const tx = transactions.find(row => row.userId === plan.userId && row.id === selected.id);
  const cents = tx ? Math.round(tx.amount * 100) : 0;
  if (!tx || tx.type !== 'expense' || !Number.isSafeInteger(cents) || cents <= 0 || Math.abs(tx.amount * 100 - cents) >= 1e-7)
    throw new Error('所选实际支出已不存在或金额无效，请重新选择');
  if (tx.date !== selected.date || tx.description !== selected.description || tx.amount !== selected.amount)
    throw new Error('支出的金额、日期或说明已变更，请重新核对');
  if (expenseAlreadyLinked(tx, plans)) throw new Error('这笔支出已关联订阅，不能重复使用');
  return { dueDate, transactionId: tx.id };
}

export function linkSubscriptionExpense(userId: string, planId: string, dueDate: string, selected: Charge): Promise<void> {
  return financeWrite(async () => {
    requireActiveProfile(userId);
    const plans = readCollection<FinanceRecurring>(planKey);
    const plan = findExpensePlan(plans, userId, planId);
    const link = confirmedExpenseLink(plan, plans, readCollection<Transaction>('chronos_transactions'), dueDate, selected);
    await saveLinks(plans, plan, [...(plan.expenseLinks || []), link]);
  });
}

export function unlinkSubscriptionExpense(userId: string, planId: string, dueDate: string, transactionId: string): Promise<void> {
  return financeWrite(async () => {
    requireActiveProfile(userId);
    const plans = readCollection<FinanceRecurring>(planKey);
    const plan = plans.find(row => row.userId === userId && row.id === planId);
    if (!plan) throw new Error('订阅不存在，请重新选择');
    await saveLinks(plans, plan, remainingExpenseLinks(plan,dueDate,transactionId));
  });
}

export function remainingExpenseLinks(plan:FinanceRecurring,dueDate:string,transactionId:string) {
  const links=plan.expenseLinks||[];
  const remaining=links.filter(link=>link.transactionId!==transactionId || link.dueDate!==dueDate);
  if(remaining.length===links.length) throw new Error('这条手动关联已不存在，请刷新核对结果');
  return remaining;
}
