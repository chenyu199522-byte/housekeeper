import type { User } from '../types';
import { COLLECTION_KEYS, db } from './db';
import { CURRENT_USER } from './currentUser';
import { storageGeneration, storageKeyGeneration } from './storage';

function load(owner: string) {
  return Promise.all([
    db.transactions.list(owner), db.financeBudgets.list(owner), db.financeGoals.list(owner),
    db.financeDebts.list(owner), db.financeRecurring.list(owner),
  ]);
}
type View = Awaited<ReturnType<typeof load>>;
type Snapshot = { owner: string; version: string; data: View };
const previous = new WeakMap<User, Snapshot>();

// Only committed changes affecting this page invalidate its read-only view.
// The browser fallback has no versioned storage and always goes through db.
function version() {
  if (storageGeneration() === undefined) return;
  const { transactions, financeBudgets, financeGoals, financeDebts, financeRecurring } = COLLECTION_KEYS;
  return [CURRENT_USER, transactions, financeBudgets, financeGoals, financeDebts, financeRecurring]
    .map(storageKeyGeneration).join('/');
}

export function lastFinanceView(user: User) {
  const last = previous.get(user);
  return last && last.owner === user.id && last.version === version() ? last : undefined;
}

// Lists are independent JSON copies. Editors build new patches rather than mutating these rows.
function freezeRows(data: View) {
  const stack: object[] = [data];
  while (stack.length) {
    const item = stack.pop()!;
    if (Object.isFrozen(item)) continue;
    Object.freeze(item);
    for (const value of Object.values(item)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
}

export async function loadFinanceView(user: User) {
  const owner = user.id;
  const started = version();
  const data = await load(owner);
  if (started !== undefined && started === version() && owner === user.id) {
    freezeRows(data);
    previous.set(user, {owner, version: started, data});
  }
  return data;
}
