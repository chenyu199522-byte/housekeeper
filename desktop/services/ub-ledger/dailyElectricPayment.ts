import type { Transaction, User } from "../../types";

export function defaultDailyElectricAccountId(user: User): string | undefined {
  const matches = (user.financeAccounts || []).filter(account =>
    account.active !== false && !account.deleted && account.accountType === "debit" &&
    /^uber[\s-]*pro[\s-]*card(?:\s*(?:[·#-]\s*)?(?:[*x•]{2,4}\s*)?\d{4})?$/i.test(account.name.normalize("NFKC").trim()),
  );
  return matches.length === 1 ? matches[0].id : undefined;
}

export function isDailyElectricExpense(row: Transaction): boolean {
  return row.type === "expense" && row.category === "energy-electric" &&
    (row.ubDailyExpense?.slot === "energy" ||
      (row.sourceType === "uber_import" && row.sourceDetails?.table === "daily-energy"));
}
