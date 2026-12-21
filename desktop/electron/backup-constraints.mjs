// Shared by the desktop backup writer, the restore path and manual ledger writes.
// No renderer, Node or database dependencies.
export function assertLedgerAmount(amount) {
  if (
    !Number.isFinite(amount) ||
    !Number.isSafeInteger(Math.round(amount * 100)) ||
    amount < 0 ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7
  )
    throw new Error('金额必须是非负数且最多两位小数');
}

const perOwner = new Set(['bankRewards', 'ubLedger', 'archiveCatalogs', 'vault']);
export const ownerOf = (name, row) => name === 'users' ? row?.id : row?.userId;

// Legacy tag-only payments remain unlinked. Never infer a balance from a name.
export function assertDebtPaymentLinks(transactions, debts) {
  const byId = new Map(debts.map(debt => [debt.id, debt]));
  for (const tx of transactions) {
    if (tx.repaymentDebtId === undefined) continue;
    const debt = byId.get(tx.repaymentDebtId);
    if (!debt || !tx.repaymentDebtId || tx.userId !== debt.userId ||
        tx.type !== 'expense' || tx.sourceType !== 'manual' || !(tx.amount > 0))
      throw new Error('备份中存在无效的还款关联，请核对债务和交易。');
    assertLedgerAmount(tx.amount);
    assertLedgerAmount(debt.balance);
  }
}

// Older checksummed packages can still be inspected under their original identity rules.
// New writes and restores also require stable editable IDs and valid ledger values.
/**
 * @param {string} name
 * @param {Array<{id?:unknown, userId?:unknown, amount?:unknown, type?:unknown}>} rows
 * @param {{target?:string, owners?:Set<string>, legacy?:boolean}} [options]
 */
export function assertCollection(name, rows, {target, owners, legacy = false} = {}) {
  if (!Array.isArray(rows)) throw new Error(`备份 ${name} 格式无效。`);
  const ids = new Set();
  for (const row of rows) {
    const owner = ownerOf(name, row);
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        typeof owner !== 'string' || !owner.trim() || (owners && !owners.has(owner))) {
      throw new Error(`备份 ${name} 存在无归属记录。`);
    }
    if (target && owner !== target) throw new Error('备份个人资料归属不一致。');
    if (name === 'contacts' && !owners) continue; // opaque legacy pass-through
    const id = legacy || name === 'contacts' ? row.id ?? owner : perOwner.has(name) ? owner : row.id;
    if ((!legacy && name !== 'contacts' && (typeof id !== 'string' || !id.trim())) || ids.has(id)) {
      throw new Error(`备份 ${name} 标识无效或重复。`);
    }
    ids.add(id);
    if (!legacy && name === 'transactions') {
      assertLedgerAmount(row.amount);
      if (row.type !== 'income' && row.type !== 'expense') throw new Error('备份流水类型无效。');
    }
  }
}
