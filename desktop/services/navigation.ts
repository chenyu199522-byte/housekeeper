import { type WorkPlatform } from "./ub-ledger/types";
export interface NavigationRequest {
  preview?: import('./demoPreview').PreviewArea;
  page: "finance" | "ubLedger" | "journal" | "todo" | "agenda" | "bookshelf" | "archives" | "habits" | "assistantActivity";
  recordId?: string;
  checklistId?: string;
  countdownId?: string;
  assetAccountId?: string;
  rewardOfferId?: string;
  rewardAccountId?: string;
  recurringId?: string;
  budgetId?: string;
  goalId?: string;
  incomeClass?: 'unclassified';
  action?: 'newTransaction' | 'newTodo' | 'newCountdown';
  dailyId?: number;
  workEntryId?: string;
  reminderId?: string;
  transactionId?: string;
  financeFilter?: { date?: string; projectId?: string; vehicleId?: number; platform?: WorkPlatform };
  expense?: { date: string; vehicleId?: number; platform?: WorkPlatform };
}
let pending: NavigationRequest | null = null;
export function navigateTo(request: NavigationRequest) {
  pending = request;
  window.dispatchEvent(
    new CustomEvent("katanos:navigate", { detail: request }),
  );
}
export function peekNavigation(page: NavigationRequest["page"]) {
  return pending?.page === page ? pending : null;
}
export function takeNavigation(page: NavigationRequest["page"]) {
  if (pending?.page !== page) return null;
  const value = pending;
  pending = null;
  return value;
}
export function openUBSettings() {
  window.dispatchEvent(new CustomEvent("katanos:settings-ub"));
}
export function openAssistantActivity() {
  navigateTo({page:"assistantActivity"});
}
