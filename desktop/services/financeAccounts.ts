import type { FinanceAssetAccount, FinanceAccountTransfer, FinanceManualCardPatch, Transaction, User } from "../types";
import { financeWrite } from "./financeWriteQueue";
import { assertCardNamePrivate } from "./cardDisplayName";
import {
  currentFinanceUser,
  financeChanged,
  profileEntries,
  readCollection,
} from "./financeCatalog";
import { storageSetBatch } from "./storage";
import { localDateKey as localToday, validDate } from "./localDate";
import { db } from "./db";
import { cardFlowStateOf, setMerchantPayoutChannel } from "./cardFlowModel";
import {
  applyManualCardPatch, assertAccountSelection, assertManualTransfer, validateAccountLink, validateManualTransfer,
} from "./financeAccountModel";

export {
  accountTotals, accountBankState, accountSyncState, accountCardAmounts, accountBankDueDates, accountCardStates,
  currentCardAmounts, accountReport, accountSubtotal, totalAccountBalance, totalAccountLiabilities,
  creditBillState, assertAccountSelection, validateAccountLink, manualTransferBankCandidates,
  bankTransferOwnership, bankOwnsTransfer, validateManualTransfer, validateAssistantTransfer,
  type AccountSubtotal,
} from "./financeAccountModel";

async function writeAccounts(
  userId: string,
  change: (user: User, rows: Transaction[]) => void,
) {
  return financeWrite(async () => {
    const user = currentFinanceUser(userId);
    change(user, readCollection<Transaction>("chronos_transactions"));
    await storageSetBatch(profileEntries(user));
    financeChanged();
    db.autosave(userId);
  });
}

export const financeAccounts = {
  transfer(userId: string, input: Omit<FinanceAccountTransfer, 'id'> & {id?: string}) {
    return writeAccounts(userId, user => {
      const list = user.financeAccountTransfers || [];
      const previous = input.id ? list.find(t => t.id === input.id) : undefined;
      if (input.id && !previous) throw new Error('转账记录不存在');
      const saved = validateManualTransfer(user,{...input,id:input.id || crypto.randomUUID()},previous);
      user.financeAccountTransfers = input.id ? list.map(t => t.id === input.id ? saved : t) : [...list, saved];
    });
  },
  removeTransfer(userId: string, id: string) {
    return writeAccounts(userId, user => {
      const previous = user.financeAccountTransfers?.find(t => t.id === id);
      if (!previous) throw new Error('转账记录不存在');
      assertManualTransfer(user, previous);
      user.financeAccountTransfers = user.financeAccountTransfers.filter(t => t.id !== id);
    });
  },
  setFolded(userId: string, id: string, folded: boolean) {
    return writeAccounts(userId, user => {
      if (!user.financeAccounts?.some(a => a.id === id && !a.deleted)) throw new Error('账户不存在');
      user.financeAccounts = user.financeAccounts.map(a => a.id === id ? {...a, inFoldedGroup: folded} : a);
    });
  },
  createPayoutCard(userId:string, merchantId:string, name:string) {
    return financeAccounts.save(userId,{name,accountType:'debit',openingDate:localToday(),openingBalanceKnown:false,
      openingBalanceCents:0,inFoldedGroup:true},merchantId);
  },
  save(
    userId: string,
    input: Omit<FinanceAssetAccount, "id" | "active" | "deleted"> & { id?: string; manualCardPatch?: FinanceManualCardPatch },
    newPayoutMerchantId?: string,
  ) {
    return writeAccounts(userId, (user, rows) => {
      const name = input.name.trim(),
        list = user.financeAccounts || [];
      if (!name || name.length > 60)
        throw new Error("账户名称需要 1–60 个字符");
      if (
        !Number.isSafeInteger(input.openingBalanceCents) ||
        !validDate(input.openingDate) ||
        input.openingDate > localToday()
      )
        throw new Error("请填写有效期初余额与起始日期，起始日期不能晚于今天");
      const old = list.find((a) => a.id === input.id);
      if (input.id && (!old || old.deleted)) throw new Error("账户已被删除，请重新打开");
      if (old?.name !== name) assertCardNamePrivate(name);
      // Distinct bank identities may share a product name when masks are omitted.
      if (
        !(old?.bankSynced && old.name === name) &&
        list.some(
          (a) =>
            !a.deleted && a.id !== input.id && a.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new Error("账户名称已存在");
      const accountType = input.accountType;
      if (old?.bankSynced && old.accountType !== accountType)
        throw new Error('银行同步账户的类型由银行来源确定，不能手动修改');
      if (old && user.bankImport?.bindings?.some(binding => binding.accountId === old.id) && old.accountType !== accountType)
        throw new Error('账户已关联银行来源，不能手动修改账户类型');
      if (accountType === 'credit' && input.repaymentDay !== undefined &&
          (!Number.isInteger(input.repaymentDay) || input.repaymentDay < 1 || input.repaymentDay > 31))
        throw new Error('信用卡还款日必须为每月 1–31 日');
      if (
        accountType !== undefined &&
        accountType !== "credit" &&
        accountType !== "debit"
      )
        throw new Error("请选择有效的账户类型");
      const patch = input.manualCardPatch || {};
      const limit = patch.limitCents !== undefined ? patch.limitCents
        : Object.hasOwn(input, 'creditLimitCents') ? input.creditLimitCents : old?.creditLimitCents;
      if (accountType === "credit" && limit != null && (!Number.isSafeInteger(limit) || limit < 0))
        throw new Error("信用额度必须是非负金额，最多两位小数");
      // Only fields edited by the account manager may replace stored values. In particular, a
      // concurrent bank sync owns the latest snapshots, coverage, timestamps and sync status.
      const saved: FinanceAssetAccount = {
        ...old,
        openingBalanceCents: input.openingBalanceCents,
        openingBalanceKnown: input.openingBalanceKnown ?? old?.openingBalanceKnown,
        openingDate: input.openingDate,
        inFoldedGroup: old?.inFoldedGroup ?? input.inFoldedGroup,
        accountType,
        creditLimitCents: accountType === "credit" ? limit ?? undefined : undefined,
        repaymentDay: accountType === 'credit'
          ? (Object.hasOwn(input, 'repaymentDay') ? input.repaymentDay : old?.repaymentDay) : undefined,
        name,
        id: old?.id || crypto.randomUUID(),
        active: old?.active ?? true,
      };
      applyManualCardPatch(saved, patch, user, rows);
      user.financeAccounts = old
        ? list.map((a) => (a.id === old.id ? saved : a))
        : [...list, saved];
      if (newPayoutMerchantId!==undefined) {
        if (old) throw new Error('请选择新建卡片，或直接选择已有账户。');
        const state=cardFlowStateOf(user);
        setMerchantPayoutChannel(state,user,newPayoutMerchantId,'account:'+saved.id,true);
        user.cardFlow=state;
      }
    });
  },
  archive(userId: string, id: string, active: boolean) {
    return writeAccounts(userId, (user) => {
      if (!user.financeAccounts?.some((a) => a.id === id && !a.deleted))
        throw new Error("账户不存在");
      user.financeAccounts = user.financeAccounts.map((a) =>
        a.id === id ? { ...a, active } : a,
      );
    });
  },
  remove(userId: string, id: string) {
    return writeAccounts(userId, (user, rows) => {
      const accounts = user.financeAccounts || [];
      const account = accounts.find(a => a.id === id);
      if (!account || account.deleted) return;
      const usesAccount = (t: Transaction) => t.assetAccountId === id || t.statementLines?.some(line => line.accountId === id);
      const usesTransferAccount = (t: FinanceAccountTransfer) => t.fromAccountId === id || t.toAccountId === id;
      const hasHistory = account.bankSynced || account.bankSnapshots?.length ||
        user.bankImport?.bindings?.some(b => b.accountId === id) ||
        rows.some(t => t.userId === userId && usesAccount(t)) ||
        user.financeAccountTransfers?.some(usesTransferAccount) ||
        readCollection<import('../types').FinanceRecurring>('chronos_finance_recurring').some(r => r.userId === userId && r.paymentAccountId === id) ||
        user.bankImport?.records?.some(r => r.internalPair?.accountId === id || r.payoutGroup?.accountId === id ||
          r.ownTransferReceipt?.fromAccountId===id||r.ownTransferReceipt?.toAccountId===id||r.ownTransferDebit?.accountId===id||
          (r.applied && usesAccount(r.applied)) || (r.appliedTransfer && usesTransferAccount(r.appliedTransfer)) ||
          r.payoutGroup?.appliedRows?.some(usesAccount));
      user.financeAccounts = hasHistory
        ? accounts.map(a => a.id === id ? {...a, active:false, deleted:true} : a)
        : accounts.filter(a => a.id !== id);
    });
  },
  /** Assigning a source-owned transaction changes only cash-account metadata. */
  assign(
    userId: string,
    id: string,
    assetAccountId?: string,
    assetDate?: string,
  ) {
    return financeWrite(async () => {
      const user = currentFinanceUser(userId),
        rows = readCollection<Transaction>("chronos_transactions");
      const previous = rows.find(t => t.id === id && t.userId === userId);
      if (!previous) throw new Error("交易不存在");
      assertAccountSelection(user, assetAccountId, previous.assetAccountId);
      const link = {
        assetAccountId: assetAccountId || undefined,
        assetDate: assetAccountId ? assetDate : undefined,
      };
      validateAccountLink(link, user);
      await storageSetBatch([
        [
          "chronos_transactions",
          JSON.stringify(
            rows.map((t) =>
              t.id === id && t.userId === userId ? { ...t, ...link } : t,
            ),
          ),
        ],
      ]);
      financeChanged();
      db.autosave(userId);
    });
  },
};
