import WheelInput from './date/WheelInput';
import {accountLabels} from '../services/cardFlowPresentation';
import SettingsSelect from "./SettingsSelect";
import React, {useMemo, useState} from 'react';
import type {FinanceAccountTransfer, User} from '../types';
import {bankTransferOwnership, financeAccounts, manualTransferBankCandidates} from '../services/financeAccounts';
import {localToday} from '../services/ub-ledger/state';
import {Button, ErrorNote, Field, Modal} from './ub/UI';

export default function FinanceAccountTransfers({user, onClose, fromId}: {user: User; onClose: () => void; fromId?: string}) {
  const accounts = user.financeAccounts || [];
  const names = accountLabels(accounts);
  const available = accounts.filter(account => !account.deleted);
  const defaultFrom = available.find(account => account.id === fromId)?.id || available[0]?.id || '';
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(localToday());
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [separate,setSeparate]=useState<string[]>([]);
  const candidates=manualTransferBankCandidates(user,{fromAccountId:from,toAccountId:to,date,amountCents:Math.round(Number(amount)*100)});
  const money = (cents: number) => new Intl.NumberFormat(user.language || 'zh', {style:'currency',currency:user.currency || 'USD'}).format(cents / 100);
  const original = editing ? user.financeAccountTransfers?.find(row => row.id === editing) : undefined;
  const records = user.bankImport?.records;
  const bankOwns = useMemo(() => bankTransferOwnership(records), [records]);
  const reviewNote = '请在银行核对中处理这笔转账';
  const locked = !!original && bankOwns(original);
  const options = (originalId?: string, exclude?: string) => accounts
    .filter(account => account.id !== exclude && (!account.deleted || account.id === originalId))
    .map(account => <option key={account.id} value={account.id} disabled={account.deleted}>{names.get(account.id)}{account.deleted ? '（已删除）' : ''}</option>);
  const reset = () => {
    setEditing(undefined);setAmount('');setNote('');setSeparate([]);
    const nextFrom = available.some(account => account.id === from) ? from : defaultFrom;
    setFrom(nextFrom);
    if (to === nextFrom || !available.some(account => account.id === to)) setTo('');
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);setError('');
    try {await action();reset();} catch(e) {setError(e.message);} finally {setBusy(false);}
  };
  const edit = (t: FinanceAccountTransfer) => {
    setEditing(t.id);setFrom(t.fromAccountId);setTo(t.toAccountId);setAmount(String(t.amountCents/100));setDate(t.date);setNote(t.note || '');setError('');
    setSeparate(t.distinctBankReceiptKeys||[]);
  };
  return <Modal title="账户转账" onClose={onClose} wide>
    <div className="ub-stack">
      <ErrorNote message={error}/>
      <form className="ub-stack" onSubmit={e => {
        e.preventDefault();e.stopPropagation();
        void run(async () => {
          const value=Number(amount);
          if(!amount.trim() || !Number.isFinite(value) || Math.abs(value*100-Math.round(value*100))>1e-7) throw new Error('转账金额最多两位小数');
          await financeAccounts.transfer(user.id,{id:editing,fromAccountId:from,toAccountId:to,amountCents:Math.round(value*100),date,note,
            distinctBankReceiptKeys:candidates.filter(r=>separate.includes(r.key)).map(r=>r.key)});
        });
      }}>
        <div className="ub-grid">
          <Field label="转出账户"><SettingsSelect aria-label="转出账户" value={from} onChange={e=>{setFrom(e.target.value);setSeparate([]);}} required><option value="">选择账户</option>{options(original?.fromAccountId)}</SettingsSelect></Field>
          <Field label="转入账户"><SettingsSelect aria-label="转入账户" value={to} onChange={e=>{setTo(e.target.value);setSeparate([]);}} required><option value="">选择账户</option>{options(original?.toAccountId,from)}</SettingsSelect></Field>
          <Field label="转账金额"><input aria-label="转账金额" required type="number" step="0.01" min="0.01" value={amount} onChange={e=>{setAmount(e.target.value);setSeparate([]);}}/></Field>
          <Field label="转账日期"><WheelInput aria-label="转账日期" required type="date" max={localToday()} value={date} onChange={e=>{setDate(e.target.value);setSeparate([]);}}/></Field>
        </div>
        <Field label="备注"><input aria-label="转账备注" maxLength={200} value={note} onChange={e=>setNote(e.target.value)}/></Field>
        {candidates.length>0&&<fieldset className="ub-stack">
          <legend>附近已有同额银行转入</legend>
          <small>若是同一笔，关闭即可。若确实另有一笔，请逐项核对。</small>
          {candidates.map(r=><label key={r.key}>
            <input type="checkbox" checked={separate.includes(r.key)} onChange={e=>setSeparate(keys=>keys.includes(r.key)?keys.filter(k=>k!==r.key):[...keys,r.key])}/>
            这是另一笔转账，已核对 {r.fromName} · 银行流水 {r.sourceId} · {r.postedDate||r.date} 到账 · {money(Math.round(Number(amount)*100))}
          </label>)}
        </fieldset>}
        <small className="ub-note">记录已经完成的账户转账，双方余额同步调整，不计入收入或支出；转入信用卡计为还款。</small>
        <div className="ub-actions"><Button type="submit" primary title={locked ? reviewNote : undefined} disabled={busy||locked||candidates.some(r=>!separate.includes(r.key))}>{editing?'保存转账修改':'记录转账'}</Button>{editing&&<Button disabled={busy} onClick={reset}>取消编辑</Button>}</div>
      </form>
      <div className="ub-stack" aria-label="转账记录">
        {[...(user.financeAccountTransfers || [])].sort((a,b)=>b.date.localeCompare(a.date)).map(t => {
          const review = bankOwns(t);
          const title = review ? reviewNote : undefined;
          return <div className="ub-catalog-row" key={t.id}>
            <div>
              <strong>{names.get(t.fromAccountId)} → {names.get(t.toAccountId)}</strong>
              <small>{t.date} · {money(t.amountCents)} {t.note}</small>
            </div>
            <div className="ub-actions">
              <Button disabled={busy || review} title={title} onClick={() => edit(t)}>编辑</Button>
              <Button disabled={busy || review} title={title} onClick={() => void run(() => financeAccounts.removeTransfer(user.id, t.id))}>撤销转账</Button>
            </div>
          </div>;
        })}
      </div>
    </div>
  </Modal>;
}
