import type { Transaction, User } from '../types';
import { workExpenseHasBankLink } from './assistantWorkExpenses';
import { expenseSlots } from './ub-ledger/dailyExpenses';
import type { UBState } from './ub-ledger/state';

const migratedExpenseTables = new Set([
  'daily-energy', 'daily-toll', 'maintenance_records', 'insurance_records', 'registration_records', 'tire_records',
]);

function hasMigrationOrigin(row: Transaction): boolean {
  const source = row.sourceDetails;
  const original = source?.record as { id?: unknown } | undefined;
  return typeof source?.origin === 'string' && source.origin.length > 0 &&
    typeof source.table === 'string' && migratedExpenseTables.has(source.table) &&
    Number.isSafeInteger(original?.id) && row.sourceId === `${source.origin}:${source.table}:${original.id}`;
}

export function paymentTarget(rows: Transaction[], user: User, id: string, work?: UBState) {
  const matches = rows.filter(r => r.id === id);
  if (matches.length !== 1 || matches[0].userId !== user.id || matches[0].type !== 'expense')
    throw new Error('请选择当前资料中唯一的原支出交易 ID。');
  const row = matches[0];
  if (workExpenseHasBankLink(row,user))
    throw new Error('该费用已关联银行记录，请通过银行逐笔核对。');
  if (row.sourceType === 'uber_import') {
    if (!hasMigrationOrigin(row) || rows.some(r => r !== row && r.userId === user.id && r.sourceId === row.sourceId))
      throw new Error('原运营费用的迁移来源缺失、重复或不一致。');
  } else {
    const binding = row.ubDailyExpense;
    if ((row.sourceType && row.sourceType !== 'manual') || row.sourceId || !binding || !expenseSlots.includes(binding.slot) ||
      !Number.isSafeInteger(binding.dailyId) || work?.mode !== 'unified' || work.userId !== user.id ||
      work.daily.filter(day => day.id === binding.dailyId && day.date === row.date.slice(0,10)).length !== 1)
      throw new Error('仅允许原迁移运营费用或明确属于现有日报的费用。');
  }
  return row;
}

export function paymentView(row: Transaction) {
  return {id:row.id, date:row.date, amountCents:Math.round(row.amount * 100), category:row.category,
    assetAccountId:row.assetAccountId || null, sourceId:row.sourceId ?? null, sourceType:row.sourceType ?? null,
    ubDailyExpense:row.ubDailyExpense ?? null};
}

export function assignPaymentAccount(row: Transaction, user: User, data: Record<string, unknown>): Transaction {
  if (data.ownerConfirmed !== true || data.expectedAccountId !== null ||
      (row.assetAccountId != null && row.assetAccountId !== ''))
    throw new Error('补注需要本人确认，且原费用必须尚未指定付款账户。');
  if (data.expectedAmountCents !== Math.round(row.amount * 100) || data.expectedDate !== row.date.slice(0,10))
    throw new Error('支出日期或账本金额与预期不一致，请重新查询原记录。');
  const accounts = (user.financeAccounts || []).filter(a => a.id === data.accountId);
  if (accounts.length !== 1 || accounts[0].deleted || accounts[0].active === false)
    throw new Error('请选择当前资料中唯一且启用的付款账户。');
  return {...row, assetAccountId:accounts[0].id};
}
