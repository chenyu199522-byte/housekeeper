import { expenseMark, financeCardStyle, FinanceGlyph } from "./FinanceCardMark";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Gift,
  Plus,
  Repeat,
} from "lucide-react";
import type {
  User,
  FinanceRecurring,
} from "../types";
import { getFinanceCategoryLabel } from "../services/financeCategories";
import "./finance-overview.css";
import "./finance-income-plans.css";
import SubscriptionCard from "./SubscriptionCard";
import SubscriptionManager from "./SubscriptionManager";
import {subscriptionAgenda, subscriptionAgendaMonths, subscriptionMoney, type SubscriptionSort} from "../services/subscriptionPresentation";
import {useLocalToday} from "../services/useLocalToday";
import {monthRange} from "../services/ub-ledger/view";
import { useFinanceCardAlignment } from "./useFinanceCardAlignment";
import type { FinancePeriodStatement } from '../services/financePeriodStatement';
import { Modal } from './ub/UI';

export default function FinanceOverview({
  user,
  statement,
  recurring,
  children,
  range,
  onSubscriptionsChanged,
  subscriptionFocus,
  onSubscriptionFocusHandled,
}: {
  user: User;
  statement: FinancePeriodStatement;
  children: React.ReactNode;
  recurring: FinanceRecurring[];
  range: { start: string; end: string };
  onSubscriptionsChanged: () => Promise<void>;
  subscriptionFocus?: {id: string; nonce: number};
  onSubscriptionFocusHandled?: () => void;
}) {
  const today=useLocalToday();
  const [subscriptionSort, setSubscriptionSort] = useState<SubscriptionSort>("date");
  const agenda = useMemo(() => subscriptionAgenda(recurring, subscriptionSort, today,
    id => getFinanceCategoryLabel(id, user.language || "zh", user)), [recurring, subscriptionSort, today, user]);
  const agendaMonths = subscriptionAgendaMonths(agenda);
  const [showDue, setShowDue] = useState(false);
  const [subscriptionDialog, setSubscriptionDialog] = useState<{mode:'add'|'manage'; id?:string}>();
  const handled = useRef<typeof subscriptionFocus>(undefined);
  useLayoutEffect(() => {
    if (!subscriptionFocus || subscriptionDialog || handled.current === subscriptionFocus) return;
    handled.current = subscriptionFocus;
    setShowDue(false);
    setSubscriptionDialog({mode:'manage',id:subscriptionFocus.id});
    onSubscriptionFocusHandled?.();
  }, [subscriptionFocus, subscriptionDialog, onSubscriptionFocusHandled]);
  const dashboardRef = useRef<HTMLDivElement>(null);
  useFinanceCardAlignment(dashboardRef);
  useLayoutEffect(() => {
    const grid = dashboardRef.current;
    if (!grid) return;
    const measure = () => {
      if (!grid.getClientRects().length) return;
      const viewport = grid.closest('[data-testid="module-scroll"]');
      const bottom =
        viewport?.getBoundingClientRect().bottom ?? window.innerHeight;
      grid.style.setProperty(
        "--fo-available-height",
        Math.max(660, bottom - grid.getBoundingClientRect().top - 18) + "px",
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    const shell = grid.closest(".finance-shell");
    if (shell)
      for (const el of shell.children)
        if (!el.contains(grid)) observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  const {recorded: s, expenseCategories, subscriptions} = statement;
  const month = monthRange(range.start);
  const expenseLabel = range.start === month.start && range.end === month.end ? "本月总支出" : "本期总支出";

  const money = (v: number) => subscriptionMoney(v,user.currency || "USD",user.language || "zh");
  return (
    <div className="ub finance-overview" data-testid="finance-overview">
      <div className="fo-dashboard" ref={dashboardRef}>
        <section
          className="ub-panel fo-planning-panel"
          data-layout-box="bottom-3"
        >
          <header>
            <h3>
              <button type="button" className="fo-manage-subscriptions" aria-label="管理长期订阅"
                title="管理长期订阅" aria-haspopup="dialog" onClick={() => setSubscriptionDialog({mode:'manage'})}>
                <Repeat size={16} aria-hidden="true"/> 长期订阅 <ChevronRight size={14} aria-hidden="true"/>
              </button>
            </h3>
            <button type="button" className="fo-add-subscription" aria-haspopup="dialog" onClick={() => setSubscriptionDialog({mode:'add'})}>
              <Plus size={15} aria-hidden="true"/>添加订阅
            </button>
          </header>
          <div className="fo-panel-caption fo-subscription-caption">
            <span className="subscription-month-caption">{agendaMonths.label}</span>
            <div className="fo-subscription-sort" role="group" aria-label="订阅排序">
              {([["date", "日期", "下次日期从近到远"], ["amount", "金额", "金额从高到低"], ["type", "同类型", "同类型归组"]] as const).map(([value, label, title]) => (
                <button key={value} type="button" aria-pressed={subscriptionSort === value} title={title} onClick={() => setSubscriptionSort(value)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="fo-planning-summary">
            <div className="fo-plan-section fo-cycle-section">
              <div className="fo-recurring" aria-label="长期订阅列表">
                {agenda.map(({plan, timing}) => (
                  <SubscriptionCard key={plan.id} plan={plan} timing={timing} showYear={agendaMonths.spansYears}
                    currency={user.currency || "USD"} language={user.language || "zh"}
                    categoryLabel={getFinanceCategoryLabel(plan.category, user.language || "zh", user)}
                    onOpen={() => setSubscriptionDialog({mode:'manage',id:plan.id})}/>
                ))}
              </div>
              {!recurring.length && <p className="ub-empty">暂无长期订阅</p>}
            </div>

          </div>
          <footer className="fo-structure-total fo-subscription-total">
            <button type="button" className="fo-due-detail" aria-haspopup="dialog" onClick={() => setShowDue(true)}>
              本期必需订阅 <ChevronRight size={14} aria-hidden="true" />
            </button>
            <strong className="negative">{money(subscriptions.plannedCents / 100)}</strong>
          </footer>
        </section>
        <section
          className="ub-panel fo-expense-panel"
          data-layout-box="bottom-0"
        >
          <header>
            <h3>
              <Gift size={16} /> 支出结构
            </h3>
          </header>
          <div className="fo-panel-caption">{expenseCategories.length} 项支出{statement.bankTotals.pending > 0 && " · 待入账暂计 "+money(statement.bankTotals.pending/100)}{statement.bankTotals.postedReview > 0 && " · 银行已入账待核对 "+money(statement.bankTotals.postedReview/100)}{statement.bankTotals.refunds > 0 && " · 已确认退款 "+money(statement.bankTotals.refunds/100)}</div>
          <div className="fo-structure-list">
            {expenseCategories.length > 0 && <div className="fo-expense-columns" aria-hidden="true">
              <i>类别</i><i>金额</i><i>本期占比</i>
            </div>}
            {expenseCategories.map((c) => (
              <ExpenseStructureRow
                key={c.id}
                name={getFinanceCategoryLabel(
                  c.id,
                  user.language || "zh",
                  user,
                )}
                amount={c.amount}
                total={statement.expense}
                money={(v) => subscriptionMoney(v,user.currency || "USD",user.language || "zh")}
              />
            ))}
            {!expenseCategories.length && (
              <p className="ub-empty">当前范围暂无支出</p>
            )}
          </div>
          <footer className="fo-structure-total">
            <span>{expenseLabel}</span>
            <strong className={statement.expense < 0 ? "positive" : "negative"}>{money(statement.expense)}</strong>
          </footer>
        </section>
        {children}
      </div>
      {subscriptionDialog && <SubscriptionManager user={user} recurring={recurring} today={today}
        focusedId={subscriptionDialog.id} onChanged={onSubscriptionsChanged}
        overlay={{mode:subscriptionDialog.mode, dismiss:()=>setSubscriptionDialog(undefined)}}/>}
      {showDue && <Modal title="本期必需订阅" onClose={() => setShowDue(false)}>
        <div className="ub-stack fo-due-explanation">
          <p>{range.start === '1900-01-01' && range.end === '9999-12-31'
            ? '全部期间 · 订阅从各自的开始日算到本月底。'
            : `${range.start} 至 ${range.end} · 按每项订阅的扣费日期统计。`}</p>
          <ul>
            {subscriptions.items.map(item => <li key={item.planId}>
              <div><b>{item.description}</b><span>{item.occurrenceCount} 次 · 应付 {money(item.plannedCents / 100)}</span></div>
              <small>{item.firstDueDate}{item.lastDueDate !== item.firstDueDate ? ` 至 ${item.lastDueDate}` : ''}</small><br />
              <small>已抵扣 {money(item.coveredCents / 100)} · 另计入支出 {money(item.remainingCents / 100)}</small>
            </li>)}
          </ul>
          {!subscriptions.items.length && <p>所选期间没有应付订阅。</p>}
          <p><b>总支出 {money(statement.expense)}</b> = 已记账支出 {money(s.expense)} + 本期订阅尚未抵扣 {money(subscriptions.remainingCents / 100)} + 待入账暂计 {money(statement.bankTotals.pending/100)} + 银行已入账待核对 {money(statement.bankTotals.postedReview/100)} − 已确认退款 {money(statement.bankTotals.refunds/100)}。</p>
          <p>如果已经记过这笔扣款，点开对应的订阅，选择「核对扣款」关联已有流水。</p>
        </div>
      </Modal>}
    </div>
  );
}

function ExpenseStructureRow({
  name,
  amount,
  total,
  money,
}: {
  key?: string;
  name: string;
  amount: number;
  total: number;
  money: (value: number) => string;
}) {
  const percent = total > 0 ? (amount / total) * 100 : 0;
  const share = Math.max(0, Math.min(100, percent));
  const mark = expenseMark(name);
  return (
    <div className="fo-structure-row fo-expense-card"
      style={financeCardStyle(mark)} data-expense-mark={mark.key}>
      <span className="fo-expense-symbol" aria-hidden="true"><FinanceGlyph slot={mark.slot} icon={mark.icon}/></span>
      <span className="fo-structure-name" title={name}>
        <i className="fo-category-fill" role="meter" aria-label={name + "占比"}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} style={{width:share + "%"}}/>
        {name}
      </span>
      <strong className="negative" title={money(amount)}>
        {money(amount)}
      </strong>
      <div className="fo-structure-share">
        <small>{percent.toFixed(1).replace(/\.0$/, "")}%</small>
      </div>
    </div>
  );
}
