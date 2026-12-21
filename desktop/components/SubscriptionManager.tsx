import {accountLabels} from '../services/cardFlowPresentation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronRight, CreditCard, Link2, Pencil, Plus, Repeat, Trash2 } from 'lucide-react';
import type { FinanceRecurring, User } from '../types';
import { db } from '../services/db';
import { getFinanceCategoryLabel, projectLabel } from '../services/financeCategories';
import { sortSubscriptions, subscriptionBrand, subscriptionMoney, subscriptionTiming } from '../services/subscriptionPresentation';
import { subscriptionDraft, subscriptionPatch, type SubscriptionDraft } from '../services/subscriptionEditor';
import { Button, ErrorNote, Field, Modal } from './ub/UI';
import DatePicker from './DatePicker';
import SettingsSelect from './SettingsSelect';
import FinanceProjectFields from './FinanceProjectFields';
import FinanceCatalogPicker from './FinanceCatalogPicker';
import FinanceCardMark, { expenseMark, financeCardStyle } from './FinanceCardMark';
import SubscriptionExpenseReview from './SubscriptionExpenseReview';
import Collapse from './Collapse';
import './subscription-manager.css';

const frequencyLabels = {weekly: '每周', monthly: '每月', yearly: '每年'};

export default function SubscriptionManager({user, recurring, today, focusedId, onChanged, overlay}: {
  user: User; recurring: FinanceRecurring[]; today: string; focusedId?: string;
  onChanged: () => Promise<void>;
  overlay?: {mode:'add'|'manage'; dismiss:()=>void};
}) {
  const [editor, setEditor] = useState<{original?: FinanceRecurring; draft: SubscriptionDraft} | null>(
    () => overlay?.mode === 'add' ? {draft:subscriptionDraft(today)} : null);
  const closeEditor = () => overlay?.mode === 'add' ? overlay.dismiss() : setEditor(null);
  const [deleting, setDeleting] = useState<FinanceRecurring | null>(null);
  const [reviewId, setReviewId] = useState<string>();
  const reviewPlan = recurring.find(plan => plan.id === reviewId);
  const showManager = overlay?.mode === 'manage' && !editor && !reviewPlan && !deleting;
  const focus = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if (showManager && focusedId) focus.current?.scrollIntoView?.({block:'nearest'});
  }, [showManager,focusedId,recurring]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'date' | 'amount'>('date');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focusedId ? [focusedId] : []));
  useEffect(() => {
    if (!focusedId) return;
    setQuery('');
    setExpanded(previous => new Set(previous).add(focusedId));
  }, [focusedId]);
  const toggle = (id: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const accounts = user.financeAccounts || [];
  const names = accountLabels(accounts);
  const cardLabel = (id?: string) => {
    if (!id) return '未指定卡片';
    const account = accounts.find(item => item.id === id);
    return account ? names.get(account.id) + (account.deleted ? '（已删除）' : account.active ? '' : '（已停用）') : '原付款卡片已不存在';
  };
  const rows = useMemo(() => sortSubscriptions(recurring, sort, today).filter(row =>
    `${row.description} ${cardLabel(row.paymentAccountId)}`.toLowerCase().includes(query.trim().toLowerCase()),
  ), [recurring, sort, today, query, user.financeAccounts]);
  const open = (original?: FinanceRecurring) => { setError(''); setEditor({original, draft: subscriptionDraft(today, original)}); };
  const change = (patch: Partial<SubscriptionDraft>) => setEditor(current => current ? {...current, draft: {...current.draft, ...patch}} : null);
  const run = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试；输入内容已保留。'); }
    finally { pending.current = false; setBusy(false); }
  };
  const save = () => run(async () => {
    if (!editor) return;
    const patch = subscriptionPatch(editor.draft, editor.original);
    if (editor.original) await db.financeRecurring.update(editor.original.id, patch);
    else await db.financeRecurring.add({...patch, userId:user.id});
    closeEditor();
    await onChanged();
  });
  const draft = editor?.draft;
  const chosen = accounts.find(account => account.id === draft?.paymentAccountId);

  const manager = (!overlay || showManager) && <section id="finance-subscriptions"
    className={overlay ? 'subscription-manager is-overlay' : 'glass-panel finance-section-panel subscription-manager'} aria-label="长期订阅">
    {!overlay && <header className="finance-section-heading">
      <h3 className="finance-section-title"><Repeat size={17} aria-hidden="true"/>长期订阅 <span className="finance-section-meta">{recurring.length} 项</span></h3>
      <div className="finance-section-tools"><Button primary onClick={() => open()}><Plus size={15}/>新增订阅</Button></div>
    </header>}
    {!editor && !deleting && <ErrorNote message={error}/>}
    {(recurring.length > 0 || query) && <div className="subscription-list-tools">
      <input aria-label="搜索长期订阅" placeholder="搜索名称或付款卡片" value={query} onChange={e => setQuery(e.target.value)} className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white flex-1 min-w-0"/>
      <SettingsSelect aria-label="订阅排序" value={sort} onChange={e => setSort(e.target.value as 'date' | 'amount')} className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white"><option value="date">按下次日期</option><option value="amount">按金额从高到低</option></SettingsSelect>
    </div>}
    <div className="subscription-plan-list">
      {rows.map(item => {
        const timing = subscriptionTiming(item, today);
        const category = getFinanceCategoryLabel(item.category, user.language || 'zh', user);
        const brand = subscriptionBrand(item, category);
        const brandName = {tesla:'Tesla', openai:'OpenAI', apple:'Apple', home:'房租', insurance:'保险', generic:`${item.description} ${category}`}[brand];
        const mark = expenseMark(brandName);
        const detailId = `subscription-detail-${item.id}`;
        return <article key={item.id} id={`finance-recurring-${item.id}`} tabIndex={-1} data-subscription-id={item.id}
          ref={focusedId===item.id?focus:undefined}
          style={financeCardStyle(mark)} data-brand={brand} data-focused={focusedId === item.id || undefined}
          className="subscription-plan-card">
          <button type="button" className="subscription-plan-toggle" data-appearance-content="" aria-label={`订阅 ${item.description}`}
            aria-expanded={expanded.has(item.id)} aria-controls={detailId} onClick={() => toggle(item.id)}>
            <FinanceCardMark mark={brand==='generic'?mark:{...mark,slot:'subscription.'+brand}}/>
            <span className="subscription-plan-name">{item.description}</span>
            <span className="subscription-plan-frequency">{frequencyLabels[item.frequency]}<span className="subscription-next-date" data-plan-new-text="subscription-date" data-due-soon={timing.daysUntil !== null && timing.daysUntil <= 1 || undefined}>
              {timing.daysUntil === null || timing.daysUntil <= 1 ? timing.label : `${timing.date} ${item.type === 'income' ? '预计收入' : '预计扣款'}`}
            </span></span>
            <strong className={`subscription-plan-amount ${item.type === 'income' ? 'positive' : 'negative'}`}>{item.type === 'income' ? '+' : ''}{subscriptionMoney(item.amount, user.currency, user.language)}</strong>
            <ChevronRight className="hk-chevron" size={16} aria-hidden="true"/>
          </button>
          <Collapse open={expanded.has(item.id)} className="subscription-plan-reveal" id={detailId}>
            <div className="subscription-plan-details">
              <div className="subscription-plan-facts">
                <div><span><Calendar size={14}/>{item.type === 'income' ? '下次收入' : '下次扣款'}</span><time dateTime={timing.date}>{timing.date}</time><small>{timing.label}</small></div>
                <div><span><CreditCard size={14}/>{item.type === 'income' ? '收款卡片' : '付款卡片'}</span><strong>{cardLabel(item.paymentAccountId)}</strong></div>
              </div>
              <p className="subscription-plan-category">{category} · {projectLabel(user, item.projectId)}</p>
              <div className="subscription-plan-actions">
                {(item.type === 'expense' || !!item.expenseLinks?.length) && <Button onClick={() => setReviewId(item.id)} aria-label={`核对订阅扣款 ${item.description}`}><Link2 size={14}/>核对扣款</Button>}
                <Button onClick={() => open(item)} aria-label={`编辑订阅 ${item.description}`}><Pencil size={14}/>编辑</Button>
                <Button danger onClick={() => {setError(''); setDeleting(item);}} aria-label={`删除订阅 ${item.description}`}><Trash2 size={14}/>删除</Button>
              </div>
            </div>
          </Collapse>
        </article>;
      })}
      {rows.length === 0 && <p className="plan-empty">{recurring.length ? '没有匹配的订阅。' : '暂无长期订阅'}</p>}
    </div>
  </section>;
  return <>
    {!overlay ? manager : showManager && <Modal title="管理长期订阅" onClose={overlay.dismiss}>{manager}</Modal>}
    {reviewPlan && <SubscriptionExpenseReview key={reviewPlan.id} user={user} plan={reviewPlan} plans={recurring} today={today}
      onClose={() => setReviewId(undefined)} onChanged={onChanged} />}
    {editor && draft && <Modal title={editor.original ? '编辑长期订阅' : '新增长期订阅'} onClose={() => {if(!pending.current)closeEditor();}} wide>
      <form onSubmit={e => {e.preventDefault();void save();}}>
        <ErrorNote message={error}/>
        <fieldset disabled={busy} className="ub-stack border-0 p-0 m-0 min-w-0">
          <Field label="订阅名称"><input aria-label="订阅名称" value={draft.description} onChange={e => change({description:e.target.value})} required/></Field>
          <div className="ub-grid two">
            <Field label="金额"><input aria-label="订阅金额" type="number" min="0" step="0.01" value={draft.amount} onChange={e => change({amount:e.target.value})} required/></Field>
            <Field label="类型"><SettingsSelect aria-label="订阅类型" value={draft.type} onChange={e => change({type:e.target.value as FinanceRecurring['type']})}><option value="expense">支出</option><option value="income">收入</option></SettingsSelect></Field>
          </div>
          <div className="ub-grid two">
            <Field label="类别"><FinanceCatalogPicker user={user} kind="category" label="长期订阅类别" value={draft.category} onChange={category => change({category})}/></Field>
            <Field label="频率"><SettingsSelect aria-label="订阅频率" value={draft.frequency} onChange={e => change({frequency:e.target.value as FinanceRecurring['frequency']})}>{Object.entries(frequencyLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</SettingsSelect></Field>
          </div>
          <Field label={draft.type === 'income' ? '收款卡片' : '付款卡片'} hint="关联资产中的卡片；计划到期只提醒，不会自动入账。">
            <SettingsSelect aria-label="订阅付款卡片" value={draft.paymentAccountId} onChange={e => change({paymentAccountId:e.target.value})}>
              <option value="">未指定卡片</option>
              {draft.paymentAccountId && (!chosen || !chosen.active || chosen.deleted) && <option value={draft.paymentAccountId} disabled={chosen?.deleted}>{cardLabel(draft.paymentAccountId)}</option>}
              {accounts.filter(account => account.active && !account.deleted).map(account => <option key={account.id} value={account.id}>{names.get(account.id)}{account.accountType === 'credit' ? ' · 信用卡' : account.accountType === 'debit' ? ' · 借记卡' : ''}</option>)}
            </SettingsSelect>
          </Field>
          <div className="ub-grid two">
            <Field label="首期日期"><DatePicker value={draft.startDate} onChange={startDate => change({startDate, ...(!editor.original && draft.nextDate === draft.startDate ? {nextDate:startDate} : {})})} lang={user.language || 'zh'} allowClear={false}/></Field>
            <Field label="下次计划日期"><DatePicker value={draft.nextDate} onChange={nextDate => change({nextDate})} lang={user.language || 'zh'} allowClear={false}/></Field>
          </div>
          <p className="text-xs text-slate-400">更改下次计划日期会重新设定周期；未改动时保留原周期。金额与日期是计划值，实际扣款以账单为准。</p>
          <FinanceProjectFields user={user} value={draft.association} onChange={association => change({association})} type={draft.type}/>
          <Field label="标签（逗号分隔）"><input aria-label="订阅标签" value={draft.tags} onChange={e => change({tags:e.target.value})}/></Field>
          <div className="flex justify-end gap-2"><Button onClick={closeEditor}>取消</Button><Button primary type="submit">{busy ? '保存中…' : '保存订阅'}</Button></div>
        </fieldset>
      </form>
    </Modal>}
    {deleting && <Modal title="删除长期订阅" onClose={() => {if(!pending.current)setDeleting(null);}}>
      <div className="ub-stack"><p>删除“{deleting.description}”及其后续提醒？已记录的实际收支会保留。</p><ErrorNote message={error}/><div className="flex justify-end gap-2"><Button disabled={busy} onClick={() => setDeleting(null)}>取消</Button><Button danger disabled={busy} onClick={() => void run(async () => {await db.financeRecurring.delete(deleting.id);setDeleting(null);await onChanged();})}>{busy ? '删除中…' : '确认删除'}</Button></div></div>
    </Modal>}
  </>;
}
