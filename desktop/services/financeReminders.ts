import {accountLabels} from './cardFlowPresentation';
import { recurringSchedule } from "./recurringSchedule";
import type {
  FinanceRecurring,
  FinanceReminder,
  Transaction,
  User,
} from "../types";
import type { RewardState } from "./bank-rewards/types";
import { financeWrite } from "./financeWriteQueue";
import {checkMatches, entryMatches, type EntryMatch} from './entryDuplicates';
import {
  currentFinanceUser,
  financeChanged,
  profileEntries,
} from "./financeCatalog";
import { readCollection, storageKeyGeneration, storageSetBatch } from "./storage";
import { db } from "./db";
import { validDate } from "./ub-ledger/state";
import { dateShift } from "./ub-ledger/view";
import { classifyIncome } from "./financeIncome";
import { accountCardStates } from "./financeAccountModel";

export interface PendingItem {
  id: string;
  text: string;
  date: string;
  source: string;
  detail: string;
  manual?: FinanceReminder;
  offerId?: string;
  accountId?: string;
  recurringId?: string;
  assetAccountId?: string;
  amount?: number;
  amountLabel?: string;
  paymentCard?: string;
  classify?: boolean;
}

/** A monthly date is anchored to the requested day, including short months. */
export function nextRepaymentDate(today: string, day: number): string {
  if (!validDate(today) || !Number.isInteger(day) || day < 1 || day > 31) return "";
  const [year, month] = today.split("-").map(Number);
  const occurrence = (monthIndex: number) => {
    const last = new Date(Date.UTC(year, monthIndex + 1, 0));
    return `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, last.getUTCDate())).padStart(2, "0")}`;
  };
  const current = occurrence(month - 1);
  return current >= today ? current : occurrence(month);
}
export function financePending(
  user: User,
  rows: Transaction[],
  states: RewardState[],
  recurring: FinanceRecurring[],
  today: string,
): PendingItem[] {
  const items: PendingItem[] = [];
  const until = dateShift(today, 30);
  for (const r of user.financeReminders || [])
    items.push({
      id: `manual:${r.id}`,
      text: r.text,
      date: r.date,
      source: "手动提醒",
      detail: "完成只会标记这条提醒，不会创建或删除收支记录。",
      manual: r,
    });
  const unknown = rows.filter(
    (t) =>
      t.userId === user.id &&
      t.type === "income" &&
      classifyIncome(t).incomeClass === "unclassified",
  );
  if (unknown.length)
    items.push({
      id: `classify:${unknown
        .map((t) => t.id)
        .sort()
        .join(",")}`,
      text: `${unknown.length} 笔收入待分类`,
      date: "待确认",
      source: "收入分类",
      detail:
        "这些收入还没有确定收入类型。打开交易明细，为它们选择劳动收入或额外收益。",
      classify: true,
    });
  for (const state of states.filter((s) => s.userId === user.id))
    for (const offer of state.offers.filter((o) => !o.archived && o.activityType !== "long_term")) {
      const accounts = state.accounts.filter((a) => a.offerId === offer.id);
      for (const a of accounts.filter(
        (a) => !a.closedOn && !a.historyOnly && !a.bonusReceivedOn,
      )) {
        if (offer.deadlineDays === null || !a.openedOn) continue;
        const date = dateShift(a.openedOn, offer.deadlineDays);
        if (date > until) continue;
        items.push({
          id: `bank:${a.id}:${date}`,
          text: `${offer.bankName}${a.name ? ` · ${a.name}` : ""} · 要求截止待核对`,
          date,
          source: "银行奖励",
          offerId: offer.id,
          accountId: a.id,
          detail: `开户日期：${a.openedOn}；要求截止：${date}。请核对该账户的活动要求及 DD 记录。${offer.requirements ? `活动要求：${offer.requirements}` : ""} 已满足要求可选择不再提醒；奖励到账后在账户中记录到账。此提醒不表示你一定未完成要求。`,
        });
      }
      if (!accounts.length && offer.expiresOn && offer.expiresOn <= until)
        items.push({
          id: `offer:${offer.id}:${offer.expiresOn}`,
          text: `${offer.bankName} · 活动到期`,
          date: offer.expiresOn,
          source: "银行奖励",
          offerId: offer.id,
          detail:
            "此活动尚无开户记录。查看活动详情后决定是否参加；无需参加可选择不再提醒。",
        });
    }
  const cardNames=accountLabels(user.financeAccounts);
  const creditCards = (user.financeAccounts || []).filter(
    a => a.active !== false && !a.deleted && a.accountType === 'credit' && a.repaymentDay,
  );
  for (const { account, amounts } of accountCardStates(user, rows, today, creditCards)) {
    const date = nextRepaymentDate(today, account.repaymentDay);
    if (!date) continue;
    const {debtCents} = amounts;
    const amount = debtCents === null ? undefined : debtCents / 100;
    items.push({
      id: `credit:${account.id}:${date}`,
      text: `${cardNames.get(account.id)} · 信用卡还款`,
      date,
      source: "信用卡还款",
      assetAccountId: account.id,
      paymentCard: cardNames.get(account.id),
      amount,
      amountLabel: "当前欠款",
      detail: `每月 ${account.repaymentDay} 日还款，短月取月底。${amount === undefined ? "当前欠款待补充。" : "当前欠款与资产卡面一致。"}本期应还金额请以银行账单为准。隐藏本次提醒后，下个月仍会显示新的提醒。`,
    });
  }
  for (const r of recurring.map(r => ({ ...r, nextDate: recurringSchedule(r, today).date })).filter(
    (r) => r.userId === user.id && r.nextDate.slice(0, 10) <= until,
  ))
    items.push({
      id: `recurring:${r.id}:${r.nextDate.slice(0, 10)}`,
      text: r.description,
      date: r.nextDate.slice(0, 10),
      source: "长期订阅",
      recurringId: r.id,
      amount: r.amount,
      amountLabel: r.type === "income" ? "预计收入" : "预计扣款",
      paymentCard: r.paymentAccountId ? cardNames.get(r.paymentAccountId) || "原付款卡已移除" : "未指定付款卡",
      detail: `下一次计划日期：${r.nextDate.slice(0, 10)}。请核对计划和金额。长期订阅仅作提醒，不自动入账。核对银行流水和本地记录后再导入实际收支，避免重复记账；不再需要可到对应计划删除。`,
    });
  return items.sort((a, b) => a.date.localeCompare(b.date));
}
export function visiblePending(
  items: PendingItem[],
  user: User,
  today: string,
) {
  return items.filter(
    (p) =>
      !p.manual?.completedAt &&
      !(user.financeReminderDismissals || []).includes(p.id) &&
      (!p.manual || p.date <= dateShift(today, 30)),
  );
}
// Keep only the displayed reminder fields for one owner. Each relevant committed
// key invalidates the view, while unrelated note and journal saves do not.
const reminderKeys = [
  "chronos_current_user", "chronos_users", "chronos_transactions", "chronos_finance_recurring",
  "chronos_finance_budgets", "chronos_bank_rewards",
];
function buildReminderView(userId: string, today: string) {
  const profile = currentFinanceUser(userId);
  const items = financePending(profile, readCollection<Transaction>("chronos_transactions"),
    readCollection<RewardState>("chronos_bank_rewards"),
    readCollection<FinanceRecurring>("chronos_finance_recurring").filter(row => row.userId === userId), today);
  for (const item of items) {
    if (item.manual) Object.freeze(item.manual);
    Object.freeze(item);
  }
  return Object.freeze({
    items: Object.freeze(items),
    visible: Object.freeze(visiblePending(items, profile, today)),
    profile: Object.freeze({
      currency: profile.currency, language: profile.language,
      financeReminderDismissals: Object.freeze(profile.financeReminderDismissals ?? []),
    }),
  });
}
let previousView: { scope: string; view: ReturnType<typeof buildReminderView> } | undefined;
export function reminderView(userId: string, today: string) {
  const versions = reminderKeys.map(storageKeyGeneration);
  const scope = versions.includes(undefined) ? undefined : JSON.stringify([userId, today, ...versions]);
  if (scope && previousView?.scope === scope) return previousView.view;
  previousView = undefined;
  const view = buildReminderView(userId, today);
  if (scope) previousView = { scope, view };
  return view;
}

async function write(userId: string, change: (user: User) => void) {
  return financeWrite(async () => {
    const user = currentFinanceUser(userId);
    change(user);
    await storageSetBatch(profileEntries(user));
    financeChanged();
    db.autosave(userId);
  });
}
export const financeReminders = {
  save(
    userId: string,
    item: Pick<FinanceReminder, "text" | "date"> & { id?: string },
    reviewed?:EntryMatch[],
  ) {
    return write(userId, (user) => {
      const text = item.text.trim();
      if (!text || text.length > 160 || !validDate(item.date))
        throw new Error("请填写 1–160 字的提醒内容和有效日期");
      const list = user.financeReminders || [];
      const previous = item.id ? list.find((r) => r.id === item.id) : undefined;
      if (item.id && !previous) throw new Error("提醒已被删除，请重新打开");
      checkMatches(entryMatches('reminders',item,list,previous),reviewed);
      const saved = {
        ...previous,
        id: previous?.id || crypto.randomUUID(),
        text,
        date: item.date,
      };
      user.financeReminders = [...list.filter((r) => r.id !== saved.id), saved];
    });
  },
  complete(userId: string, id: string, completed: boolean) {
    return write(userId, (user) => {
      user.financeReminders = (user.financeReminders || []).map((r) =>
        r.id === id
          ? {
              ...r,
              completedAt: completed ? new Date().toISOString() : undefined,
            }
          : r,
      );
    });
  },
  delete(userId: string, id: string) {
    return write(userId, (user) => {
      user.financeReminders = (user.financeReminders || []).filter(
        (r) => r.id !== id,
      );
    });
  },
  dismiss(userId: string, id: string, dismissed: boolean) {
    return write(userId, (user) => {
      user.financeReminderDismissals = [
        ...new Set([
          ...(user.financeReminderDismissals || []).filter((key) => key !== id),
          ...(dismissed ? [id] : []),
        ]),
      ];
    });
  },
};
