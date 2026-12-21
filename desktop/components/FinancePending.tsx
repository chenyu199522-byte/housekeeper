import WheelInput from './date/WheelInput';
import React, { useLayoutEffect, useMemo, useReducer, useState } from "react";
import { Bell } from "lucide-react";
import ReminderTimeline from "./ReminderTimeline";
import { useOccurrenceClock } from "./useCountdownClock";
import { getCurrentUserSettings } from "../services/currentUser";
import { modulesService } from "../services/modules";
import { readCollection } from "../services/storage";
import { dueReferences, type DueReference } from "../services/reminderTimeline";
import type { CalendarEvent, User } from "../types";
import { FINANCE_EVENT } from "../services/financeCatalog";
import {
  reminderView,
  financeReminders,
  type PendingItem,
} from "../services/financeReminders";
import { useLocalToday } from "../services/useLocalToday";
import {EntryConflict, entryMatches} from "../services/entryDuplicates";
import EntryMatches from "./EntryMatches";
import { Button, Modal, Field, ErrorNote } from "./ub/UI";
import { subscriptionMoney } from "../services/subscriptionPresentation";
import "./reminder-home.css";

export default function FinancePending({
  user,
  reminderId,
  onHandled,
  onOpenSource,
  onBank,
  onPlanning,
  onTransactions,
  onAccount,
}: {
  user: User;
  reminderId?: string;
  onHandled?: () => void;
  onOpenSource: (request: DueReference["request"]) => void;
  onBank: (offerId?: string, accountId?: string) => void;
  onPlanning: (id?: string) => void;
  onTransactions: (group?: string) => void;
  onAccount: (id: string) => void;
}) {
  const [revision, refresh] = useReducer(n => n + 1, 0);
  const [selected, setSelected] = useState<PendingItem | null>(null),
    [editing, setEditing] = useState<{
      id?: string;
      text: string;
      date: string;
    } | null>(null),
    [manager, setManager] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const events = [FINANCE_EVENT, "katanos:profile-changed", "katanos:bank-rewards-changed"];
    events.forEach(event => window.addEventListener(event, refresh));
    return () => events.forEach(event => window.removeEventListener(event, refresh));
  }, []);
  const today = useLocalToday();
  const calendar = modulesService.isRouteAccessible(user, "agenda");
  const finance = modulesService.isRouteAccessible(user, "finance");
  const { items, visible, profile, events, countdowns } = useMemo(() => {
    const view = reminderView(user.id, today);
    const settings = getCurrentUserSettings();
    const board = settings?.id === user.id ? settings.reminderBoard : user.reminderBoard;
    const accessible = (p: PendingItem) => finance || !!p.manual;
    return {
      profile: view.profile, items: view.items.filter(accessible), visible: view.visible.filter(accessible),
      events: calendar ? readCollection<CalendarEvent>("chronos_events").filter(event => event.userId === user.id) : [],
      countdowns: board?.countdowns ?? [],
    };
  }, [user, today, revision, calendar, finance]);
  const now = useOccurrenceClock(countdowns);
  const rows = useMemo(() => [...visible, ...dueReferences(user.id, events, countdowns, new Date(now))],
    [user.id, visible, now, events, countdowns]);
  useLayoutEffect(() => {
    if (!reminderId) return;
    const found = items.find(p => p.manual?.id === reminderId);
    if (found) open(found);
    else window.dispatchEvent(new CustomEvent("katanos:notify", {detail: {
      title: "无法打开提醒", message: "这条提醒已删除，请重新搜索。", type: "info",
    }}));
    onHandled?.();
  }, [reminderId, items, onHandled]);
  const matches = useMemo(() => {
    if (!editing) return [];
    const manual = items.flatMap(p=>p.manual?[p.manual]:[]);
    return entryMatches('reminders',editing,manual,manual.find(row=>row.id===editing.id));
  }, [items,editing]);
  const dismissed = (p: PendingItem) =>
    (profile.financeReminderDismissals || []).includes(p.id);
  async function run(action: () => Promise<unknown>, close = true) {
    setBusy(true);
    setError("");
    try {
      await action();
      if (close) {
        setSelected(null);
        setEditing(null);
      }
    } catch (e) {
      if (e instanceof EntryConflict) refresh();
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function open(p: PendingItem) {
    setError("");
    setSelected(p);
    setManager(false);
  }
  function source(p: PendingItem) {
    setSelected(null);
    if (p.offerId) onBank(p.offerId, p.accountId);
    else if (p.recurringId) onPlanning(p.recurringId);
    else if (p.assetAccountId) onAccount(p.assetAccountId);
    else onTransactions("unclassified");
  }
  const money = (p: PendingItem) => p.amount === undefined ? "待核对" : subscriptionMoney(p.amount, profile.currency || "USD", profile.language || "zh");
  return (
    <section className="reminder-home" aria-label="日期提醒">
      <header className="reminder-home-header">
        <div className="reminder-heading">
        <span className="reminder-heading-icon"><Bell size={25} strokeWidth={1.7}/></span>
        <div>
        <h3>
          日期提醒 <span>{rows.length} 项</span>
        </h3>
        <p>今天起 30 天内及逾期待办</p>
        </div>
        </div>
        <div className="ub-actions">
          <button
            className="ub-button reminder-add"
            onClick={() => {
              setError("");
              setEditing({ text: "", date: today });
            }}
          >
            添加提醒
          </button>
          <button
            className="ub-button"
            onClick={() => {
              setError("");
              setManager(true);
            }}
          >
            管理提醒
          </button>
        </div>
      </header>
      <ReminderTimeline today={today} rows={rows} calendar={calendar} finance={finance} money={money}
        onOpen={p => "request" in p ? onOpenSource(p.request) : open(p)}/>
      <p className="reminder-footnote">
        {calendar ? "日程和倒计时" : "倒计时"}沿用原有通知设置，点击右侧箭头可打开原记录。
        {finance && "还款与订阅提醒不会自动记账。"}
      </p>
      {selected && (
        <Modal title="处理提醒" onClose={() => setSelected(null)}>
          <div className="ub-stack fl-reminder-content">
            <h3>{selected.text}</h3>
            <p className="ub-note">
              {selected.source} · {selected.date}
            </p>
            {selected.amountLabel && <p><strong>{money(selected)}</strong> · {selected.amountLabel} · {selected.paymentCard}</p>}
            <p>{selected.detail}</p>
            <ErrorNote message={error} />
            <div className="ub-actions">
              {selected.manual ? (
                <>
                  <Button
                    primary
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        financeReminders.complete(
                          user.id,
                          selected.manual!.id,
                          !selected.manual!.completedAt,
                        ),
                      )
                    }
                  >
                    {selected.manual.completedAt ? "重新打开" : "标记完成"}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setEditing(selected.manual!);
                      setSelected(null);
                    }}
                  >
                    编辑提醒
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm("删除这条手动提醒？不会删除收支记录。")
                      )
                        void run(() =>
                          financeReminders.delete(user.id, selected.manual!.id),
                        );
                    }}
                  >
                    删除提醒
                  </Button>
                </>
              ) : (
                <>
                  <Button primary onClick={() => source(selected)}>
                    查看对应记录
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        financeReminders.dismiss(
                          user.id,
                          selected.id,
                          !dismissed(selected),
                        ),
                      )
                    }
                  >
                    {dismissed(selected) ? "恢复本次提醒" : "隐藏本次提醒"}
                  </Button>
                </>
              )}
            </div>
            {!selected.manual && (
              <p className="ub-note">
                这是系统根据来源记录生成的提醒；不再提醒只隐藏本次通知，原始记录保留，可在「管理」中恢复。
              </p>
            )}
          </div>
        </Modal>
      )}
      {editing && (
        <Modal
          title={editing.id ? "编辑提醒" : "添加提醒"}
          onClose={() => setEditing(null)}
        >
          <form
            className="ub-stack fl-reminder-content"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              const reviewed = new FormData(e.currentTarget).has('separateEntry');
              void run(() => financeReminders.save(user.id, editing, reviewed?matches:undefined));
            }}
          >
            <Field label="提醒内容">
              <input
                autoFocus
                required
                maxLength={160}
                value={editing.text}
                placeholder="例如：核对本月保险扣款"
                onChange={(e) =>
                  setEditing({ ...editing, text: e.target.value })
                }
              />
            </Field>
            <Field label="提醒日期">
              <WheelInput
                required
                type="date"
                value={editing.date}
                onChange={(e) =>
                  setEditing({ ...editing, date: e.target.value })
                }
              />
            </Field>
            <p className="ub-note">
              主页显示未来 30 天及逾期手动提醒，其他日期可在管理中查看。
            </p>
            <EntryMatches matches={matches} busy={busy} onOpen={id=>{
              const row=items.find(p=>p.manual?.id===id);
              if (row) {setEditing(null);open(row);}
            }} confirmation={editing.id?'保留两条提醒，继续修改当前提醒':'保留原提醒，仍然新建'}/>
            <ErrorNote message={error} />
            <div className="ub-actions">
              <Button primary type="submit" disabled={busy}>
                保存提醒
              </Button>
              <Button onClick={() => setEditing(null)}>取消</Button>
            </div>
          </form>
        </Modal>
      )}
      {manager && (
        <Modal title="管理提醒" onClose={() => setManager(false)}>
          <div className="ub-stack fl-reminder-content">
            <p className="ub-note">
              手动提醒可编辑、完成或删除；自动提醒可查看来源或恢复。不再适用的自动提醒会随来源状态消失。
            </p>
            {items.map((p) => (
              <div key={p.id} className="ub-pair">
                <div>
                  <strong>{p.text}</strong>
                  <p className="ub-note">
                    {p.date} ·{" "}
                    {p.manual?.completedAt
                      ? "已完成"
                      : dismissed(p)
                        ? "已隐藏"
                        : p.source}
                  </p>
                </div>
                <Button onClick={() => open(p)}>管理</Button>
              </div>
            ))}
            {!items.length && <p>暂无提醒</p>}
            <ErrorNote message={error} />
          </div>
        </Modal>
      )}
    </section>
  );
}
