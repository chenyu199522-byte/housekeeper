import type { Transaction } from '../types';
import type { BankRecord } from './bankImportState';
import type { SourceTransaction } from './bankSourceAdapter';

/** Batch-scoped candidate index. A cent match only narrows the search: direction,
 * date, evidence and identity still have to pass the full reconciliation rules.
 * Unchanged rows are shared. Never mutate an existing row or its nested evidence. */
export function stageBankLedger(
  userId: string,
  existing: readonly Transaction[],
  incoming: readonly SourceTransaction[],
  records: ReadonlyMap<string, BankRecord>,
  linkId?: string,
) {
  const relevantIds = new Set<string>();
  const byAmount = new Map<number, Set<number>>();
  if (linkId) relevantIds.add(linkId);
  for (const source of incoming) {
    const prior = records.get(source.key);
    if (prior?.transactionId) relevantIds.add(prior.transactionId);
    for (const row of prior?.payoutGroup?.appliedRows || []) relevantIds.add(row.id);
    relevantIds.add(bankLedgerId(userId, source.key));
    if (!source.pending && !byAmount.has(source.cents)) byAmount.set(source.cents, new Set());
  }
  const rows = existing.slice();
  const positions = new Map<string, number>();
  function index(row: Transaction, position: number) {
    // Restore requires globally unique transaction IDs, including rows owned
    // by another profile. Only availability may cross the profile boundary.
    if (relevantIds.has(row.id)) {
      if (positions.has(row.id) && positions.get(row.id) !== position)
        throw new Error('存在重复的账目编号，核对前不能覆盖账目');
      positions.set(row.id, position);
    }
    if (row.userId !== userId) return;
    byAmount.get(Math.round(row.amount * 100))?.add(position);
    if (row.statementLines) {
      for (const line of row.statementLines) byAmount.get(line.amountCents)?.add(position);
    }
  }
  for (let position = 0; position < rows.length; position++) index(rows[position], position);

  function find(id: string | undefined) {
    if (!id) return;
    const position = positions.get(id);
    if (position !== undefined && rows[position].userId === userId) return rows[position];
  }
  function store(row: Transaction) {
    const position = positions.get(row.id) ?? rows.length;
    if (row.userId !== userId || (position < rows.length && rows[position].userId !== userId)) {
      throw new Error('账目编号冲突，不能覆盖账目');
    }
    rows[position] = row;
    index(row, position);
  }
  function some(cents: number, matches: (row: Transaction) => boolean) {
    // A prior update may have changed its amount. Always recheck the live row.
    for (const position of byAmount.get(cents) || []) {
      if (matches(rows[position])) return true;
    }
    return false;
  }
  return { rows, find, store, some, occupied: (id: string) => positions.has(id) };
}

export function bankLedgerId(userId: string, sourceKey: string) {
  return 'bank-feed:' + userId + ':' + sourceKey;
}
