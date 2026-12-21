import WheelInput from '../date/WheelInput';
import {accountLabels} from '../../services/cardFlowPresentation';
import { workPlatformLabel } from "../../services/ub-ledger/types";
import React, { useRef, useState } from 'react';
import { LedgerEngine } from '../../services/ub-ledger/engine';
import { ubRepository } from '../../services/ub-ledger/repository';
import type { WeeklyCardIncomeEntry, WorkPlatform } from '../../services/ub-ledger/types';
import { incomeWeekStart, weeklyCardIncomeTotal } from '../../services/ub-ledger/weeklyIncome';
import { dailyIncomeChanges, incomeRecordsSignature } from '../../services/ub-ledger/weeklyIncomeImpact';
import { dateShift, usd } from '../../services/ub-ledger/view';
import { Button, ErrorNote, Field, Modal } from './UI';
import IncomeChangePreview from './IncomeChangePreview';
import type {User} from '../../types';
import SettingsSelect from '../SettingsSelect';
import {californiaPostedDate} from '../../services/bankClassificationRules';

type EntryInput = { id?: string; date: string; platform: WorkPlatform; amount: string; accountId?:string; bankSourceKey?:string };
type Change = { type: 'save'; entry: EntryInput } | { type: 'delete'; id: string };
type Review = { change: Change; signature: string; changes: ReturnType<typeof dailyIncomeChanges> };

/** Entries only correct weekly readings; the repository owns income/finance reconciliation. */
export default function WeeklyCardIncome({ user, date, platform, onClose, onCommitted }: {
  user: User; date: string; platform: WorkPlatform;
  onClose: () => void; onCommitted: (engine: LedgerEngine) => void;
}) {
  const userId = user.id, weekStart = incomeWeekStart(date), weekEnd = dateShift(weekStart, 6);
  const [engine, setEngine] = useState(() => ubRepository.read(userId));
  const blank = (): EntryInput => ({ date, platform, amount: '' });
  const [input, setInput] = useState<EntryInput>(blank);
  const [busy, setBusy] = useState(false);
  const committing = useRef(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState<Review>();
  const entries = (engine.state.weeklyCardIncome || []).filter(entry =>
    entry.platform === platform && entry.date >= weekStart && entry.date <= weekEnd,
  ).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const names = accountLabels(user.financeAccounts);
  const accounts = (user.financeAccounts || []).filter(card => card.accountType === 'debit' && !card.deleted && card.active !== false);
  const candidates = (platform === 'uber' || platform === 'lyft') && input.accountId ? (user.bankImport?.records || []).filter(r => r.state !== 'replaced' && !r.identityHold && !r.source.pending && r.source.direction === 'inflow'
    && californiaPostedDate(r.source) === input.date && r.source.cents === Math.round(Number(input.amount)*100)
    && user.bankImport?.bindings.some(b => b.sourceAccountId === r.source.accountId && b.accountId === input.accountId)) : [];
  const apply = (candidate: LedgerEngine, change: Change) => {
    if (change.type === 'delete') candidate.deleteWeeklyCardIncome(change.id);
    else {
      if (change.entry.date < weekStart || change.entry.date > weekEnd)
        throw new Error('请选择当前这一周的入卡日期；其他周请切换每日记录的日期后填写。');
      candidate.saveWeeklyCardIncome(change.entry);
    }
  };
  const commit = async (change: Change, approved?: Review) => {
    if (committing.current) return;
    committing.current = true;
    setBusy(true); setError(''); setNote('');
    try {
      const current = ubRepository.read(userId);
      const signature = incomeRecordsSignature(current.listDaily(), current.state.weeklyCardIncome);
      if (incomeRecordsSignature(engine.listDaily(), engine.state.weeklyCardIncome) !== signature) {
        setEngine(current); setReview(undefined);
        throw new Error('收入或入卡记录已变化，已刷新列表。请核对后重新保存。');
      }
      if (approved && approved.signature !== signature) {
        setReview(undefined);
        throw new Error('收入或入卡记录已变化，请重新操作并核对最新预览。');
      }
      const candidate = new LedgerEngine(current.state);
      apply(candidate, change);
      const changes = dailyIncomeChanges(current.listDaily(), candidate.listDaily());
      if (changes.length && !approved) { setReview({ change, signature, changes }); return; }
      await ubRepository.mutate(userId, target => {
        if (incomeRecordsSignature(target.listDaily(), target.state.weeklyCardIncome) !== signature)
          throw new Error('收入或入卡记录已变化，本次尚未保存。请重新核对。');
        apply(target, change);
      });
      const refreshed = ubRepository.read(userId);
      setEngine(refreshed); onCommitted(refreshed);
      setReview(undefined); setInput(blank());
      setNote(change.type === 'delete' ? '入卡记录已删除。' : '入卡记录已保存，本周后续录入会自动带入。');
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { committing.current = false; setBusy(false); }
  };
  const edit = (entry: WeeklyCardIncomeEntry) => {
    setInput({ ...entry, amount: String(entry.amount) }); setError(''); setNote('');
  };
  return <Modal title={review ? '确认入卡收入联动' : '本周入卡收入'} onClose={() => { if (!busy) onClose(); }} wide={!!review}>
    {review ? <div className="ub-stack">
      <p>这次调整会影响以下已保存收入。司机余额读数保持不变，确认后同步更新工作记录和财务。</p>
      <IncomeChangePreview changes={review.changes} />
      <ErrorNote message={error} />
      <div className="ub-actions">
        <Button disabled={busy} onClick={() => { setReview(undefined); setError(''); }}>返回修改</Button>
        <Button disabled={busy} primary onClick={() => commit(review.change, review)}>确认保存</Button>
      </div>
    </div> : <div className="ub-stack">
      <p className="ub-note">{workPlatformLabel(platform)} · {weekStart} — {weekEnd} · 本周已记录 <strong>{usd(weeklyCardIncomeTotal(weekEnd, platform, entries))}</strong></p>
      <p className="ub-note">记录直接进入借记卡、未留在司机 APP 的工作收入，每笔只填一次。充电消费不用填；此处不会另建一笔收入或支出。</p>
      <div className="ub-grid">
        <Field label="入卡日期"><WheelInput type="date" aria-label="入卡日期" disabled={busy} min={weekStart} max={weekEnd} value={input.date} onChange={event => setInput(value => ({ ...value, date: event.target.value, bankSourceKey:'' }))} /></Field>
        <Field label="入卡金额"><input type="number" inputMode="decimal" min="0.01" step="0.01" disabled={busy} value={input.amount} placeholder="例如 300" onChange={event => setInput(value => ({ ...value, amount: event.target.value, bankSourceKey:'' }))} /></Field>
        <Field label="入卡账户"><SettingsSelect aria-label="入卡账户" disabled={busy} value={input.accountId || ''} onChange={e => setInput(v => ({...v,accountId:e.target.value,bankSourceKey:''}))}>
          <option value="">未指定</option>
          {input.accountId && !accounts.some(a => a.id === input.accountId) && <option value={input.accountId} disabled>历史账户 · …{input.accountId.slice(-6)}</option>}
          {accounts.map(a => <option value={a.id} key={a.id}>{names.get(a.id)}</option>)}
        </SettingsSelect></Field>
        {(candidates?.length > 0 || input.bankSourceKey) && <Field label="银行来源"><SettingsSelect aria-label="银行来源" disabled={busy} value={input.bankSourceKey || ''}
          onChange={e => setInput(v => ({...v,bankSourceKey:e.target.value}))}>
          <option value="">未指定</option>
          {input.bankSourceKey && !candidates?.some(r => r.source.key === input.bankSourceKey) && <option value={input.bankSourceKey} disabled>已记录的原始来源</option>}
          {candidates?.map(r => <option key={r.source.key} value={r.source.key}>{r.source.description} · {r.source.accountId} / {r.source.id}</option>)}
        </SettingsSelect></Field>}
      </div>
      <ErrorNote message={error} />
      {note && <p role="status" className="ub-note">{note}</p>}
      <div className="ub-actions">
        {input.id && <Button disabled={busy} onClick={() => { setInput(blank()); setError(''); }}>取消修改</Button>}
        <Button disabled={busy} primary onClick={() => commit({ type: 'save', entry: input })}>{busy ? '保存中…' : '保存入卡记录'}</Button>
      </div>
      <div className="ub-card-income-list" aria-label="本周入卡明细">
        {entries.map(entry => <div className="ub-card-income-row" data-weekly-card-id={entry.id} key={entry.id}>
          <span>{entry.date}{entry.date > date && <small> · 尚未计入当前日期</small>}{entry.accountId && <small> · {names.get(entry.accountId) || '历史账户'}</small>}</span>
          <strong>{usd(entry.amount)}</strong>
          <div className="ub-actions">
            <Button disabled={busy} aria-label={`修改入卡记录 ${entry.date} ${entry.amount}`} onClick={() => edit(entry)}>修改</Button>
            <Button disabled={busy} danger aria-label={`删除入卡记录 ${entry.date} ${entry.amount}`} onClick={() => commit({ type: 'delete', id: entry.id })}>删除</Button>
          </div>
        </div>)}
        {!entries.length && <p className="ub-note">本周还没有入卡记录。</p>}
      </div>
    </div>}
  </Modal>;
}
