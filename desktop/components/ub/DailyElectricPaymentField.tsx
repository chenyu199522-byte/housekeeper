import {accountLabels} from '../../services/cardFlowPresentation';
import React from "react";
import type { Transaction, User } from "../../types";
import {
  dailyEnergyBankAllocation,
  defaultDailyElectricAccountId,
  type DailyExpenseInput,
} from "../../services/ub-ledger/dailyExpenses";
import { entryNumber } from "../../services/ub-ledger/mileageEntry";
import SettingsSelect from "../SettingsSelect";
import { Field } from "./UI";

export default function DailyElectricPaymentField({ user, baseline, input, disabled, onChange }: {
  user: User;
  baseline: Transaction[];
  input: DailyExpenseInput;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const rows = baseline.filter(tx => tx.ubDailyExpense?.slot === "energy");
  const accounts = user.financeAccounts || [];
  const names = accountLabels(accounts);
  let amountUsd = 0;
  try {
    amountUsd = Number(entryNumber(input.energy, "能源费用"));
  } catch {
    // The amount field handles incomplete expressions while the user types.
  }
  const allocation = dailyEnergyBankAllocation(rows, amountUsd, user);
  const label = "电费付款卡";
  if (rows.length > 1 || allocation.fullyAllocated) {
    const text = rows.length > 1 ? "多条记录，按原付款账户" : allocation.accountIds
      .map(id => names.get(id) || "原付款账户").join("、");
    return <Field label={rows.length > 1 ? label : label + " · 银行已关联"}>
      <input aria-label={label} value={text} title={text} readOnly />
    </Field>;
  }
  const defaultId = defaultDailyElectricAccountId(user);
  const selected = input.energyPaymentAccountId ?? defaultId ?? "";
  const options = accounts.filter(account => (!account.deleted && account.active !== false) || account.id === selected);
  return <Field label={allocation.allocatedCents > 0 ? "剩余电费付款卡" : label}>
    <SettingsSelect aria-label={label} disabled={disabled || !options.length} value={selected}
      onChange={event => onChange(event.target.value)}>
      {(!selected || !defaultId) && <option value="">未指定</option>}
      {selected && !options.some(account => account.id === selected) && <option value={selected} disabled>原付款账户（已移除）</option>}
      {options.map(account => <option key={account.id} value={account.id} disabled={account.deleted || account.active === false}>
        {names.get(account.id)}
      </option>)}
    </SettingsSelect>
  </Field>;
}
