import type { FinanceRecurring, Transaction } from '../types';
import { recurringSchedule } from './recurringSchedule';
import { validDate } from './ub-ledger/state';
import { PERSONAL_PROJECT } from './financeCategories';

export interface SubscriptionDraft {
  description: string;
  amount: string;
  type: FinanceRecurring['type'];
  category: string;
  frequency: FinanceRecurring['frequency'];
  startDate: string;
  nextDate: string;
  initialNextDate: string;
  paymentAccountId: string;
  tags: string;
  association: Partial<Transaction>;
}

export function subscriptionDraft(today: string, plan?: FinanceRecurring): SubscriptionDraft {
  const nextDate = plan ? recurringSchedule(plan, today).date : today;
  return {
    description: plan?.description || '', amount: plan ? String(plan.amount) : '',
    type: plan?.type || 'expense', category: plan?.category || 'food',
    frequency: plan?.frequency || 'monthly', startDate: plan?.startDate.slice(0, 10) || today,
    nextDate, initialNextDate: nextDate, paymentAccountId: plan?.paymentAccountId || '',
    tags: plan?.tags?.join(', ') || '',
    association: plan ? {
      projectId: plan.projectId, vehicleId: plan.vehicleId, platform: plan.platform,
      businessType: plan.businessType, incomeClass: plan.incomeClass, incomeType: plan.incomeType,
    } : {projectId: PERSONAL_PROJECT},
  };
}

/** Editing a name or amount must not move a stored month-end cycle anchor. */
export function subscriptionPatch(draft: SubscriptionDraft, original?: FinanceRecurring): Omit<FinanceRecurring, 'id' | 'userId'> {
  const amount = Number(draft.amount);
  if (!draft.description.trim()) throw new Error('请输入订阅名称');
  if (!draft.amount.trim() || !Number.isFinite(amount) || amount < 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7)
    throw new Error('金额必须是非负数，最多两位小数');
  if (!validDate(draft.startDate) || !validDate(draft.nextDate)) throw new Error('请选择有效日期');
  return {
    ...draft.association, description: draft.description.trim(), amount,
    type: draft.type, category: draft.category, frequency: draft.frequency,
    startDate: original && draft.startDate === original.startDate.slice(0, 10) ? original.startDate : draft.startDate,
    nextDate: original && draft.nextDate === draft.initialNextDate ? original.nextDate : draft.nextDate,
    paymentAccountId: draft.paymentAccountId || undefined,
    tags: draft.tags.split(',').map(value => value.trim()).filter(Boolean),
  };
}
