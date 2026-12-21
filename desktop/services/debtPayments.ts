import type { FinanceDebt, Transaction } from '../types';
import { assertLedgerAmount } from '../electron/backup-constraints.mjs';

/** 'debito' was the only repayment marker in older ledgers. It cannot identify a debt. */
export function legacyRepayment(tx?: Pick<Transaction, 'repaymentDebtId'|'tags'>): boolean {
  return !!tx && tx.repaymentDebtId === undefined && !!tx.tags?.includes('debito');
}

export function paymentCents(amount: number) {
  assertLedgerAmount(amount);
  if (amount <= 0) throw new Error('还款金额必须大于零。');
  return Math.round(amount * 100);
}

export function findDebt(rows: FinanceDebt[], id: string, owner?: string) {
  const matches = rows.filter(row => row.id === id);
  if (!id || matches.length !== 1 || !owner || matches[0].userId !== owner)
    throw new Error('找不到当前资料下唯一的债务记录，请核对后再操作。');
  return matches[0];
}

/** Apply only the changed amount to the current balance, preserving any manual adjustments. */
export function adjustDebt(rows: FinanceDebt[], debt: FinanceDebt, deltaCents: number) {
  assertLedgerAmount(debt.balance);
  const balance = Math.round(debt.balance * 100) - deltaCents;
  if (balance < 0) throw new Error('还款金额不能超过待还余额。');
  if (!Number.isSafeInteger(balance)) throw new Error('调整后的债务余额超出可记录范围。');
  return rows.map(row => row === debt ? { ...row, balance: balance / 100 } : row);
}
