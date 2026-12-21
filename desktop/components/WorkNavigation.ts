import { type WorkPlatform } from "../services/ub-ledger/types";
import { createContext } from 'react';
import type { FinanceBudget } from '../types';

export interface LedgerView {
  tab: 'overview' | 'planning' | 'bankRewards' | 'cardFlow';
  project: string;
  income: string;
  type: 'all' | 'income' | 'expense';
  category: string;
  tag: string;
  account: string;
  search: string;
  linked: { vehicleId?: number; platform?: WorkPlatform };
  start: string;
  end: string;
  preset: 'thisMonth' | 'custom';
}

// In-memory return address only. Never persist search text or reapply it to a different profile.
export interface FinanceOrigin extends LedgerView {
  userId: string;
  budgetTrace?: { budget: FinanceBudget; month: string; previous: LedgerView };
  top: number;
  ledgerTop: number;
  ledgerLeft: number;
}
export const WorkNavigation = createContext<{
  origin?: FinanceOrigin;
  visit?: (destination: 'finance' | 'ubLedger', origin: FinanceOrigin) => void;
}>({});
