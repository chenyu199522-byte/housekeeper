import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Link2 } from 'lucide-react';
import type { FinanceRecurring, Transaction, User } from '../types';
import { db } from '../services/db';
import { FINANCE_EVENT } from '../services/financeCatalog';
import { isSubscriptionDueDate, legacySubscriptionOrigin, requiredSubscriptions, subscriptionReviewDueDate } from '../services/requiredSubscriptions';
import { expenseAlreadyLinked, linkSubscriptionExpense, unlinkSubscriptionExpense } from '../services/subscriptionExpenseLinks';
import { subscriptionMoney } from '../services/subscriptionPresentation';
import { DateWheel, type DateWheelHandle } from './date/WheelDatePicker';
import SettingsSelect from './SettingsSelect';
import { Button, ErrorNote, Field, Modal } from './ub/UI';

export default function SubscriptionExpenseReview({ user, plan, plans, today, onClose, onChanged }: {
  key?: string; user: User; plan: FinanceRecurring; plans: FinanceRecurring[]; today: string;
  onClose: () => void; onChanged: () => Promise<void>;
}) {
  const [dueDate, setDueDate] = useState(() => subscriptionReviewDueDate(plan, today) ?? today);
  const [wheelOpen, setWheelOpen] = useState(false);
  const wheel = useRef<DateWheelHandle>(null);
  const [expenses, setExpenses] = useState<Transaction[]>([]);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const rows = await db.transactions.list(user.id);
        if (active) setExpenses(rows.filter(row => row.type === 'expense').sort((a,b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)));
      } catch (e) { if (active) setError(e instanceof Error ? e.message : '读取支出失败'); }
    };
    void refresh();
    window.addEventListener(FINANCE_EVENT, refresh);
    return () => { active = false; window.removeEventListener(FINANCE_EVENT, refresh); };
  }, [user.id]);

  const money = (amount: number) => subscriptionMoney(amount, user.currency || 'USD', user.language || 'zh');
  const expenseLabel = (tx: Transaction) => `${tx.date.slice(0,10)} · ${tx.description || '未命名支出'} · ${money(tx.amount)}`;
  const choices = useMemo(() => {
    const due = Date.parse(`${dueDate}T00:00:00Z`);
    return expenses.filter(tx => tx.amount > 0 && !expenseAlreadyLinked(tx, plans)).map(tx => {
      const date = tx.date.slice(0,10);
      return { tx, exact: date === dueDate && Math.round(tx.amount * 100) === Math.round(plan.amount * 100),
        distance: Math.abs(Date.parse(`${date}T00:00:00Z`) - due) };
    }).sort((a,b) => Number(b.exact) - Number(a.exact) || a.distance - b.distance || b.tx.date.localeCompare(a.tx.date) || a.tx.id.localeCompare(b.tx.id));
  }, [expenses, plans, dueDate, plan.amount]);
  const search = query.trim().toLowerCase();
  const visible = choices.filter(({tx}) => `${tx.date} ${tx.description} ${tx.amount} ${tx.id}`.toLowerCase().includes(search));
  const selected = visible.find(({tx}) => tx.id === selectedId)?.tx;
  const byId = new Map<string, Transaction>(expenses.map(tx => [tx.id,tx]));
  const period = useMemo(() => requiredSubscriptions(plans, expenses, {
    userId:user.id, start:dueDate, end:dueDate, includePlan:item => item.id === plan.id,
  }), [plans, expenses, dueDate, plan.id, user.id]);
  const manual = plan.expenseLinks || [];
  const linked = [
    ...manual.map(link => ({...link, manual:true})),
    ...expenses.flatMap(tx => {
      const origin = legacySubscriptionOrigin(tx);
      return origin?.planId === plan.id && !manual.some(link => link.transactionId === tx.id && link.dueDate === origin.dueDate)
        ? [{dueDate:origin.dueDate,transactionId:tx.id,manual:false}] : [];
    }),
  ].sort((a,b) => b.dueDate.localeCompare(a.dueDate) || a.transactionId.localeCompare(b.transactionId));

  async function save(operation: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError('');
    try {
      await operation();
      setSelectedId('');
      try { await onChanged(); }
      catch { setError('关联已保存，但列表未刷新成功。请重新打开规划页核对。'); }
    } catch (e) { setError(e instanceof Error ? e.message : '保存关联失败，请重试'); }
    finally { saving.current = false; setBusy(false); }
  }

  return <Modal title="核对订阅扣款" onClose={() => { if (!saving.current) onClose(); }}>
    <div className="ub-stack subscription-expense-review">
      <div><strong>{plan.description}</strong><p className="ub-note">{plan.type === 'expense'
        ? `每期应付 ${money(plan.amount)}。选择已经记账的支出后，其实际金额会抵扣该期应付；同一期可分次核对。`
        : '这项计划现为收入。可以在下方查看或解除以前的支出关联。'}</p></div>
      {plan.type === 'expense' && <fieldset className="ub-stack" disabled={busy}>
        <Field label="应付日期"><Button aria-label="应付日期" aria-expanded={wheelOpen} onClick={() => {
          if (wheel.current) setDueDate(wheel.current.readValue());
          setWheelOpen(!wheelOpen);
        }}><Calendar size={15}/><time dateTime={dueDate}>{dueDate}</time></Button></Field>
        {wheelOpen && <DateWheel ref={wheel} value={dueDate} label="应付日期" onChange={setDueDate} />}
        {isSubscriptionDueDate(plan,dueDate)
          ? <p className="ub-note">本期已抵扣 {money(period.coveredCents/100)}，剩余应付 {money(period.remainingCents/100)}。</p>
          : <ErrorNote message="请选择该订阅实际应付的日期" />}
        <Field label="查找支出"><input aria-label="搜索已入账支出" placeholder="按说明、日期或金额查找" value={query}
          onChange={e => { setQuery(e.target.value); setSelectedId(''); }} /></Field>
        <Field label="已入账支出" hint="同日同额优先，其余按距离应付日由近到远排列。"><SettingsSelect aria-label="选择已入账支出" value={selected?.id || ''} onChange={e => setSelectedId(e.target.value)}>
          <option value="">{visible.length ? '选择确切的一笔支出' : '没有符合条件的可选支出'}</option>
          {visible.map(({tx,exact}) => <option key={tx.id} value={tx.id}>{exact ? '同日同额 · ' : ''}{expenseLabel(tx)}</option>)}
        </SettingsSelect></Field>
        {selected && <div className="ub-note"><p>{expenseLabel(selected)}</p><small>交易编号 {selected.id}</small></div>}
        <div className="ub-actions"><Button primary disabled={busy || !selected || !isSubscriptionDueDate(plan,dueDate)} onClick={() => {
          if (selected) void save(() => linkSubscriptionExpense(user.id,plan.id,wheel.current?.readValue() ?? dueDate,selected));
        }}><Link2 size={14}/>关联这笔支出</Button></div>
      </fieldset>}
      <ErrorNote message={error} />
      <div className="subscription-reviewed-links" aria-label="已核对扣款">
        <h3>已核对扣款</h3>
        {linked.length === 0 && <p className="ub-note">暂无已核对的扣款。</p>}
        {linked.map(link => {
          const tx = byId.get(link.transactionId);
          return <div key={JSON.stringify([link.dueDate,link.transactionId])} className="subscription-reviewed-link">
            <div><strong>应付 {link.dueDate}</strong><small>{tx ? expenseLabel(tx) : '原支出已删除或已改为收入，不再抵扣'}</small>
              {period.conflictingTransactionIds.includes(link.transactionId) && <small>关联冲突，暂未抵扣。请核对重复关联。</small>}
              {!isSubscriptionDueDate(plan,link.dueDate) && <small>该日期已不在当前订阅周期内，暂未抵扣。</small>}
            </div>
            {link.manual ? <Button disabled={busy} aria-label={`解除关联 ${link.dueDate} ${link.transactionId}`}
              onClick={() => void save(() => unlinkSubscriptionExpense(user.id,plan.id,link.dueDate,link.transactionId))}>解除关联</Button>
              : <small>历史来源关联</small>}
          </div>;
        })}
      </div>
    </div>
  </Modal>;
}
