import type { Transaction, User } from "../types";
import type { BankRecord } from "./bankImportState";
import {
  bankRecordIdentityHold,
  bankSourceFingerprint,
} from "./bankImportState";
import type { BankReviewDecision } from "./bankReview";
import { classificationAnchor } from "./bankClassificationRules";
import { legacyIdentityIndex, legacySourceKeys } from "./bankLegacyIdentity";
import { parseFinancesExport } from "./bankSourceAdapter";

export type OwnTransferAction =
  | "correct-own-transfer-in"
  | "link-own-transfer-out"
  | "unlink-own-transfer-out"
  | "undo-own-transfer-in";
export const ownTransferActions: readonly OwnTransferAction[] = [
  "correct-own-transfer-in",
  "link-own-transfer-out",
  "unlink-own-transfer-out",
  "undo-own-transfer-in",
];
export const isOwnTransferAction = (
  value: string,
): value is OwnTransferAction =>
  ownTransferActions.some((action) => action === value);

export interface OwnTransferReceipt {
  fromName: string;
  fromAccountId?: string;
  toAccountId: string;
  fingerprint: string;
  original: Transaction;
  evidence: BankRecord["source"];
  previousReason?: string;
  previousResolution?: BankRecord["resolution"];
  counterpartKey?: string;
}
export interface OwnTransferDebit {
  receiptKey: string;
  accountId: string;
  fingerprint: string;
  evidence: BankRecord["source"];
  previousReason?: string;
  previousResolution?: BankRecord["resolution"];
}

function verifiedSource(
  user: User,
  key: string | undefined,
  accountId: string | undefined,
  fp: string | undefined,
  cents: number | undefined,
  direction: "inflow" | "outflow",
) {
  const state = user.bankImport;
  const records = state?.records.filter((r) => r.key === key) || [];
  if (!state || records.length !== 1)
    throw new Error("需要一笔精确、唯一的银行来源");
  const record = records[0],
    s = record.source;
  const bindings = state.bindings.filter(
    (b) => b.sourceAccountId === s.accountId,
  );
  const accounts = state.accounts.filter((a) => a.id === s.accountId);
  if (
    (user.currency || "USD") !== "USD" ||
    !accountId ||
    bindings.length !== 1 ||
    bindings[0].accountId !== accountId ||
    !user.financeAccounts?.some(
      (a) =>
        a.id === accountId &&
        !a.deleted &&
        a.active !== false &&
        a.accountType === "debit",
    ) ||
    accounts.length !== 1 ||
    !["depository", "debit", "checking", "savings", "cash"].includes(
      accounts[0].type,
    ) ||
    bankRecordIdentityHold(state, record) ||
    state.accountSync?.issues.some(
      (i) => i.blocksTransactions && i.sourceAccountId === s.accountId,
    )
  )
    throw new Error("来源绑定、账户状态或重连身份冲突");
  const original = parseFinancesExport({
    export_schema_version: "1.0",
    fetched_at: record.observedAt,
    source: { name: "Finances", dataset: "transactions" },
    accounts: [accounts[0].raw],
    transactions: [s.raw],
    scope: {
      start_date: s.date,
      end_date: s.date,
      inclusive: true,
      filter_field: "date",
      returned_rows: 1,
    },
  }).transactions[0];
  if (
    s.key !== key ||
    original.key !== key ||
    s.pending ||
    !s.postedDate ||
    s.direction !== direction ||
    s.cents <= 0 ||
    s.cents !== cents ||
    bankSourceFingerprint(original) !== bankSourceFingerprint(s) ||
    classificationAnchor(s).fingerprint !== fp ||
    ["settlement", "interest"].includes(s.kind) ||
    [
      "refund_of_transaction_id",
      "reversal_of_transaction_id",
      "original_transaction_id",
    ].some((k) => s.raw[k])
  )
    throw new Error("原始流水、金额、日期、方向或证据指纹不符");
  if (
    record.transferId ||
    record.appliedTransfer ||
    record.internalPair ||
    record.payoutGroup ||
    record.weeklyCardIncomeLink ||
    record.legacyKey ||
    record.classificationPreservation ||
    record.reopenedFrom ||
    record.ignoredEvidenceConflict ||
    state.records.some(
      (r) =>
        r.key !== key &&
        (r.internalPair?.counterpartKey === key ||
          r.classificationPreservation?.relatedSourceKey === key ||
          r.legacyKey === key ||
          (record.transactionId && r.transactionId === record.transactionId)),
    ) ||
    user.financeAccountTransfers?.some((t) => t.sourceKeys?.includes(key!))
  )
    throw new Error("银行来源已用于其他核对关系");
  return record;
}

function ensureUnclaimed(
  user: User,
  rows: Transaction[],
  record: BankRecord,
  savedId?: string,
) {
  const keys = legacySourceKeys(record.source);
  if (
    legacyIdentityIndex(user, rows)(record.source).length ||
    rows.some(
      (t) =>
        t.userId === user.id &&
        (t.id === savedId ||
          keys.includes(t.sourceId || "") ||
          t.statementLines?.some((l) => keys.includes(l.key))),
    ) ||
    user.bankImport?.records.some(
      (r) => r.key !== record.key && savedId && r.transactionId === savedId,
    )
  )
    throw new Error("来源或原账目编号已被其他账目使用");
}

function checkExistingTransfer(
  user: User,
  from: string | undefined,
  to: string,
  cents: number,
  dates: string[],
  receiptKey: string,
) {
  if (
    user.financeAccountTransfers?.some(
      (t) =>
        !t.distinctBankReceiptKeys?.includes(receiptKey) &&
        (!from || t.fromAccountId === from) &&
        t.toAccountId === to &&
        t.amountCents === cents &&
        [t.date, t.toDate, t.fromDate].some(
          (date) =>
            date &&
            dates.some(
              (d) => Math.abs(Date.parse(d) - Date.parse(date)) <= 3 * 86400000,
            ),
        ),
    )
  )
    throw new Error("附近已有相同方向和金额的转账，请核对以免重复");
}

export function stageOwnTransfer(
  user: User,
  rows: Transaction[],
  d: BankReviewDecision,
) {
  const record = verifiedSource(
    user,
    d.key,
    d.expectedAccountId,
    d.expectedFingerprint,
    d.expectedAmountCents,
    "inflow",
  );
  const s = record.source,
    cents = s.cents,
    to = d.expectedAccountId!;
  if (record.state !== "applied" || record.ownTransferDebit)
    throw new Error("转入来源须已正式入账且没有状态冲突");
  let receipt = record.ownTransferReceipt;
  let next = rows;
  if (d.action === "correct-own-transfer-in") {
    const from = d.confirmedFromAccountId,
      fromName = d.confirmedFromName;
    if (
      typeof fromName !== "string" ||
      !fromName.trim() ||
      fromName.length > 160 ||
      (from !== undefined &&
        (!from ||
          from === to ||
          !user.financeAccounts?.some(
            (a) =>
              a.id === from &&
              !a.deleted &&
              a.active !== false &&
              a.accountType === "debit",
          )))
    )
      throw new Error("请提供用户确认的转出方，如选本地账户须与收款账户不同");
    const linked = rows.filter(
      (t) => t.userId === user.id && t.id === d.transactionId,
    );
    const row = linked[0],
      line = row?.statementLines?.[0];
    if (
      receipt ||
      linked.length !== 1 ||
      !row ||
      row.id !== record.transactionId ||
      row.id !== "bank-feed:" + user.id + ":" + s.key ||
      row.sourceType !== "statement_import" ||
      row.sourceId !== s.key ||
      row.type !== "income" ||
      row.incomeClass !== "extra" ||
      row.incomeType !== "other_extra" ||
      /wages|salary|payroll/i.test(s.category) ||
      row.platform ||
      (row.businessType && row.businessType !== "ordinary") ||
      JSON.stringify(row) !== JSON.stringify(record.applied) ||
      Math.round(row.amount * 100) !== cents ||
      row.assetAccountId !== to ||
      row.statementLines?.length !== 1 ||
      line?.key !== s.key ||
      line.fingerprint !== bankSourceFingerprint(s) ||
      line.amountCents !== cents ||
      line.accountId !== to ||
      line.date !== s.postedDate ||
      row.assetDate !== s.postedDate ||
      ![s.date, s.postedDate].includes(row.date.slice(0, 10)) ||
      (record.resolution && record.resolution.action !== "apply")
    )
      throw new Error("只能更正此流水完整拥有、未经改写的一笔普通额外收入");
    next = rows.filter((t) => t !== row);
    ensureUnclaimed(user, next, record, row.id);
    checkExistingTransfer(
      user,
      from,
      to,
      cents,
      [s.date, s.postedDate!],
      s.key,
    );
    receipt = {
      fromName: fromName.trim(),
      ...(from ? { fromAccountId: from } : {}),
      toAccountId: to,
      fingerprint: d.expectedFingerprint!,
      evidence: structuredClone(s),
      original: structuredClone(row),
      previousReason: record.reason,
      previousResolution: record.resolution,
    };
    record.ownTransferReceipt = receipt;
    delete record.transactionId;
    delete record.applied;
    record.reason = "已确认本人转入，转出端待提供银行流水";
    record.resolution = { action: d.action, reason: d.reason };
  } else {
    if (
      !receipt ||
      receipt.fingerprint !== d.expectedFingerprint ||
      receipt.original.id !== d.transactionId ||
      receipt.toAccountId !== to ||
      record.transactionId ||
      record.applied
    )
      throw new Error("未找到与本次请求相符的原更正");
    ensureUnclaimed(user, rows, record, receipt.original.id);
    if (d.action === "undo-own-transfer-in") {
      if (receipt.counterpartKey) throw new Error("请先解除已核实的转出端关联");
      checkExistingTransfer(
        user,
        receipt.fromAccountId,
        to,
        cents,
        [s.date, s.postedDate!],
        s.key,
      );
      record.applied = structuredClone(receipt.original);
      record.transactionId = receipt.original.id;
      record.reason = receipt.previousReason;
      record.resolution = receipt.previousResolution;
      delete record.ownTransferReceipt;
      next = [...rows, structuredClone(receipt.original)];
    } else {
      const other = verifiedSource(
        user,
        d.counterpartKey,
        d.confirmedFromAccountId,
        d.counterpartFingerprint,
        cents,
        "outflow",
      );
      const out = other.source,
        from = d.confirmedFromAccountId!;
      if (
        from === to ||
        (receipt.fromAccountId && receipt.fromAccountId !== from) ||
        other.transactionId ||
        other.applied ||
        other.ownTransferReceipt ||
        other.classificationOverride ||
        s.accountId === out.accountId
      )
        throw new Error("转出账户或对端的既有归属冲突");
      ensureUnclaimed(user, rows, other);
      if (d.action === "link-own-transfer-out") {
        if (
          receipt.counterpartKey ||
          other.state !== "review" ||
          other.ownTransferDebit ||
          other.resolution
        )
          throw new Error("对端须是尚未处置的正式转出流水");
        const legs = [
          [s, out],
          [out, s],
        ];
        if (
          legs.some(
            ([a, b]) =>
              (a.raw.transfer_transaction_id &&
                a.raw.transfer_transaction_id !== b.id) ||
              (a.raw.transfer_to_account_id &&
                a.raw.transfer_to_account_id !== b.accountId),
          )
        )
          throw new Error("银行提供的对端编号与计划矛盾");
        if (
          !legs.some(([a, b]) => a.raw.transfer_transaction_id === b.id) &&
          d.confirmedPair !== true
        )
          throw new Error("无银行对端编号，须逐笔核实后明确确认这两个来源");
        checkExistingTransfer(
          user,
          from,
          to,
          cents,
          [s.date, s.postedDate!, out.date, out.postedDate!],
          s.key,
        );
        other.ownTransferDebit = {
          receiptKey: s.key,
          accountId: from,
          fingerprint: d.counterpartFingerprint!,
          evidence: structuredClone(out),
          previousReason: other.reason,
          previousResolution: other.resolution,
        };
        receipt.counterpartKey = other.key;
        other.state = "applied";
        other.reason = "已核对本人转出的真实银行流水";
        other.resolution = { action: d.action, reason: d.reason };
        record.reason = "本人转入与真实转出端已逐笔关联";
      } else {
        const debit = other.ownTransferDebit;
        if (
          other.state !== "applied" ||
          receipt.counterpartKey !== other.key ||
          debit?.receiptKey !== s.key ||
          debit.fingerprint !== d.counterpartFingerprint ||
          debit.accountId !== from
        )
          throw new Error("已关联的两端状态不一致");
        other.state = "review";
        other.reason = debit.previousReason;
        other.resolution = debit.previousResolution;
        delete other.ownTransferDebit;
        delete receipt.counterpartKey;
        record.reason = "已确认本人转入，转出端待提供银行流水";
      }
    }
  }
  const undo = d.action === "undo-own-transfer-in";
  return {
    rows: next,
    change: {
      key: s.key,
      action: d.action,
      reason: d.reason,
      transactionId: receipt.original.id,
      fromAccountId: receipt.fromAccountId || d.confirmedFromAccountId,
      fromName: receipt.fromName,
      toAccountId: to,
      date: s.date,
      postedDate: s.postedDate,
      counterpartKey: d.counterpartKey,
      sourceAmountCents: cents,
      incomeDeltaCents: undo
        ? cents
        : d.action === "correct-own-transfer-in"
          ? -cents
          : 0,
      senderBalanceDeltaCents:
        d.action === "link-own-transfer-out"
          ? -cents
          : d.action === "unlink-own-transfer-out"
            ? cents
            : 0,
      receiverBalanceDeltaCents: 0,
      afterDisposition: undo
        ? "income"
        : receipt.counterpartKey
          ? "paired-transfer"
          : "incoming-transfer",
      beforeCents: d.action === "correct-own-transfer-in" ? cents : 0,
      afterCents: undo ? cents : 0,
    },
  };
}
