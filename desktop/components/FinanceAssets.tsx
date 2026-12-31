import WheelInput from './date/WheelInput';
import {accountCardDisplayName} from '../services/cardDisplayName';
import {cardFlowStateOf,flowNodes} from '../services/cardFlowModel';
import {accountLabels} from '../services/cardFlowPresentation';
import SettingsSelect from "./SettingsSelect";
import { subscriptionMoney } from "../services/subscriptionPresentation";
import FinanceCardMark, { bankMark, financeCardStyle } from "./FinanceCardMark";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CalendarDays, ChevronRight, CreditCard, FolderInput, FolderOutput, Landmark, Pencil, Pause, Play, Plus, Trash2, Wallet } from "lucide-react";
import type {
  FinanceAssetAccount,
  FinanceManualCardPatch,
  FinanceDebt,
  Transaction,
  User,
} from "../types";
import { creditStatementSummary } from '../services/financeAccountModel';
import { accountBankDueDates, accountBankState, accountReport, financeAccounts } from "../services/financeAccounts";
import { localToday, validDate } from "../services/ub-ledger/state";
import { nextRepaymentDate } from "../services/financeReminders";
import { Button, ErrorNote, Field, Modal } from "./ub/UI";
import FinanceAccountTransfers from "./FinanceAccountTransfers";
import { AccountSyncStatus } from "./FinanceAccountBalances";
import Collapse from "./Collapse";
import FinanceWalletPicture, {walletFaceCaption, walletPictureFor} from './FinanceWalletPicture';
import './finance-assets-columns.css';
import './finance-wallet-disclosure.css';
import './finance-account-manager.css';

type CardField = keyof FinanceManualCardPatch;
type CardInput = { key: CardField; label: string; automatic?: number | string | null; saved?: number | string; hint?: string };
const centsText = (cents?: number) => cents === undefined ? '' : String(cents / 100);

function cardCents(value: string, label: string, nonnegative = false) {
  const amount = Number(value);
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount * 100 - cents) > 1e-7 || (nonnegative && amount < 0))
    throw new Error(label + (nonnegative ? '须为非负金额，最多两位小数' : '最多两位小数'));
  return cents;
}

export function FinanceAccountManager({
  user,
  onClose,
  initialAccountId,
  direct = false,
}: {
  user: User;
  onClose: () => void;
  initialAccountId?: string;
  direct?: boolean;
}) {
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState("");
  const [opening, setOpening] = useState("");
  const [date, setDate] = useState(localToday());
  const [accountType, setAccountType] = useState<"" | "credit" | "debit">("");
  const [draft, setDraft] = useState<Partial<Record<CardField, string>>>({});
  const [repaymentDay, setRepaymentDay] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<FinanceAssetAccount | null>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const deleteTitle = useId(), deleteHint = useId();
  const writing = useRef(false);
  const accounts = (user.financeAccounts || []).filter(account => !account.deleted);
  const names = accountLabels(user.financeAccounts);
  const previewMark = bankMark(name);
  const previewPicture = walletPictureFor(previewMark.key, accountType,name);
  const previewCaption = walletFaceCaption(previewPicture,name.trim() || '新账户');
  const editingAccount = accounts.find(account => account.id === editing);
  const bank = editingAccount ? accountBankState(editingAccount) : null;
  const failed = editingAccount?.bankSyncStatus === 'failed' || editingAccount?.bankSyncStatus === 'partial';
  const manual = editingAccount?.manualCardValues;
  const fields: CardInput[] = [];
  if (accountType === 'credit') {
    const hasLimit = (draft.limitCents ?? centsText(editingAccount?.creditLimitCents)).trim() !== '';
    if (bank || !hasLimit || !opening.trim())
      fields.push({key:'debtCents', label:'消费欠款', automatic:bank?.currentCents, saved:manual?.debtCents});
    if (bank)
      fields.push({key:'availableCents', label:'剩余额度', automatic:bank.availableCents, saved:manual?.availableCents});
    fields.push({key:'limitCents', label:'总额度', automatic:bank?.limitCents, saved:editingAccount?.creditLimitCents});
    const due = editingAccount && bank ? accountBankDueDates(editingAccount, bank) : null;
    fields.push({key:'dueDate', label:'还款日期', saved:manual?.dueDate,
      automatic:due && !due.missing ? due.dates.join('、') : null,
      hint:due?.missing && due.dates.length ? '已同步 ' + due.dates.join('、') + '，可补其余来源的日期。' : undefined});
    const statement = editingAccount && creditStatementSummary(editingAccount, bank, localToday());
    const hasBankBill = bank?.snapshots.some(s => s.statement?.remainingDueCents != null || s.statement?.status === 'paid');
    if (!hasBankBill && (!bank || (editingAccount?.bankExpectedSourceIds?.length ?? bank.snapshots.length) <= 1))
      fields.push({key:'remainingDueCents', label:'账单剩余应还',
        saved:statement?.billSource === 'manual' ? statement.due ?? undefined : undefined,
        hint:'仅本期有效，需填写还款日期。'});
  } else if (bank) {
    fields.push({key:'balanceCents', label:'余额', automatic:bank.currentCents, saved:manual?.balanceCents});
  }
  const reset = () => {
    setEditing(undefined);
    setName("");
    setOpening("");
    setDate(localToday());
    setAccountType("");
    setDraft({});
    setRepaymentDay("");
  };
  const run = async (action: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const edit = (a: FinanceAssetAccount) => {
    setEditing(a.id);
    setName(accountCardDisplayName(a));
    setOpening(a.openingBalanceKnown === false ? '' : String(a.openingBalanceCents / 100));
    setDate(a.openingDate);
    setAccountType(a.accountType || "");
    setRepaymentDay(a.repaymentDay === undefined ? '' : String(a.repaymentDay));
    setDraft({});
    setError("");
  };
  useEffect(() => {
    if (!initialAccountId) return;
    const account = accounts.find(row => row.id === initialAccountId);
    if (account) edit(account);
    else setError('该资产账户已不存在。');
  }, [initialAccountId]);
  useLayoutEffect(() => {
    if (!deleting) return;
    const dialog = deleteDialog.current!;
    dialog.showModal();
    cancelDelete.current?.focus();
    return () => dialog.close();
  }, [deleting]);
  const dismissDeletion = () => {
    if (writing.current) return;
    deleteDialog.current?.close();
    setDeleting(null);
    setError("");
  };
  const closeManager = () => {
    if (!writing.current && !deleting) onClose();
  };
  return (
    <Modal title={direct?'账户设置':'管理资产账户'} onClose={closeManager} wide={!direct}>
      <div className={'asset-manager'+(direct?' hk-direct-edit':'')} onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          closeManager();
        }
      }}>
        {!direct&&<section className="asset-library" aria-label="账户卡夹">
          <div className="asset-library-heading">
            <h3><Wallet size={17} aria-hidden="true" />账户卡夹 <span>{accounts.length}</span></h3>
            <button type="button" className="asset-new-action" disabled={busy} onClick={() => {
              if (editing) reset();
              setError("");
              nameField.current?.focus();
            }}><Plus size={15} aria-hidden="true"/>新增</button>
          </div>
          <div className="asset-library-list">
            {accounts.length === 0 && <p className="asset-library-empty">还没有资产账户</p>}
            {accounts.map(a => {
              const label = names.get(a.id)!;
              const mark = bankMark(label);
              const picture = walletPictureFor(mark.key, a.accountType,a.name);
              const caption = walletFaceCaption(picture,label);
              const foldLabel = a.inFoldedGroup ? '移出折叠' : '移入折叠';
              return <div className="ub-catalog-row asset-library-row" key={a.id} data-editing={editing === a.id} style={financeCardStyle(mark)}>
                <div className="asset-mini-card" role="img" aria-label={label} title={label}>
                  {picture ? <FinanceWalletPicture artwork={picture}/> : <FinanceCardMark mark={mark}/>}
                </div>
                <div className="asset-row-copy">
                  {caption && <strong>{caption}</strong>}
                  <div className="asset-row-meta">
                    <span>{accountTypeLabel(a)}</span>
                    <span>起始 <time dateTime={a.openingDate}>{a.openingDate}</time></span>
                    {a.accountType === 'credit' && a.repaymentDay && <span>每月 {a.repaymentDay} 日还款</span>}
                    {!a.active && <span className="asset-inactive">已停用</span>}
                  </div>
                </div>
                <div className="asset-row-actions" role="group" aria-label={label + '操作'}>
                  <button type="button" disabled={busy} aria-label="编辑" title="编辑" onClick={() => { edit(a); nameField.current?.focus(); }}><Pencil size={15}/></button>
                  <button type="button" disabled={busy} aria-label={foldLabel} title={foldLabel}
                    onClick={() => void run(() => financeAccounts.setFolded(user.id, a.id, !a.inFoldedGroup))}>
                    {a.inFoldedGroup ? <FolderOutput size={15}/> : <FolderInput size={15}/>}
                  </button>
                  <button type="button" disabled={busy} aria-label={a.active ? '停用' : '启用'} title={a.active ? '停用' : '启用'}
                    onClick={() => void run(() => financeAccounts.archive(user.id, a.id, !a.active))}>
                    {a.active ? <Pause size={15}/> : <Play size={15}/>}
                  </button>
                  <button type="button" className="asset-delete-action" aria-label="删除" title="删除" disabled={busy}
                    onClick={() => { setError(""); setDeleting(a); }}><Trash2 size={15}/></button>
                </div>
              </div>;
            })}
          </div>
        </section>}
        <form
          className="asset-account-form"
          aria-label={editing ? "编辑账户" : "新增账户"}
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void run(async () => {
              if(direct&&(!editingAccount||editing!==initialAccountId))throw new Error('该账户已变更，请重新打开卡片。');
              const unknownOpening = !opening.trim();
              const manualCardPatch: FinanceManualCardPatch = {};
              for (const field of fields) {
                const text = draft[field.key]?.trim();
                if (text === undefined) continue;
                if (field.key === 'dueDate') {
                  if (text && !validDate(text)) throw new Error('请填写有效的还款日期');
                  if (text !== (field.saved ?? '')) manualCardPatch.dueDate = text || null;
                } else {
                  const cents = text ? cardCents(text, field.label, field.key === 'limitCents' || field.key === 'debtCents' || field.key === 'remainingDueCents') : null;
                  if (cents !== (field.saved ?? null) || field.key === 'remainingDueCents') manualCardPatch[field.key] = cents;
                }
              }
              await financeAccounts.save(user.id, {
                id: editing,
                name: editingAccount && name===accountCardDisplayName(editingAccount) ? editingAccount.name : name,
                openingBalanceCents: unknownOpening ? editingAccount?.openingBalanceCents ?? 0 : cardCents(opening, '期初余额'),
                openingBalanceKnown: !unknownOpening,
                openingDate: date,
                accountType: accountType || undefined,
                repaymentDay: accountType === 'credit' && repaymentDay.trim() ? Number(repaymentDay) : undefined,
                ...(Object.keys(manualCardPatch).length ? {manualCardPatch} : {}),
              });
              if(direct)onClose();else reset();
            });
          }}
        >
          <div className="asset-editor-card" style={financeCardStyle(previewMark)}>
            {!previewPicture && <FinanceCardMark mark={previewMark}/>}
            <div><span>{editing ? "编辑账户" : "新增账户"}</span>{previewCaption && <strong>{previewCaption}</strong>}</div>
            {previewPicture && <FinanceWalletPicture artwork={previewPicture}/>}
          </div>
          {!deleting && <ErrorNote message={error} />}
          {editingAccount && <AccountSyncStatus account={editingAccount} bank={bank}/>}
          <div className="asset-form-fields">
            <Field label="账户名称">
              <input
                ref={nameField}
                aria-label="账户名称"
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label={`${accountType === 'credit' ? '期初可用额度' : '期初余额'}（${user.currency || "USD"}）`}>
              <input
                aria-label="期初余额"
                type="number"
                step="0.01"
                placeholder="待核对可留空"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
              />
            </Field>
            <Field label="起始日期">
              <WheelInput
                aria-label="账户起始日期"
                type="date"
                max={localToday()}
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="账户类型">
              <SettingsSelect
                aria-label="账户类型"
                value={accountType}
                disabled={editingAccount?.bankSynced}
                onChange={(e) => {
                  setAccountType(e.target.value as typeof accountType);
                  setDraft({});
                  setRepaymentDay("");
                }}
              >
                <option value="">类型待设置</option>
                <option value="credit">信用卡</option>
                <option value="debit">借记卡</option>
              </SettingsSelect>
            </Field>
          {accountType === 'credit' && <Field label="每月还款日（可选）">
            <input aria-label="每月还款日" type="number" min="1" max="31" step="1"
              placeholder="例如 15，留空不提醒" value={repaymentDay}
              onChange={e => setRepaymentDay(e.target.value)} />
            <small className="ub-note">设置后会在提醒事项显示；当月不足该日时使用月末。</small>
          </Field>}
          </div>
          {fields.length > 0 && <fieldset className="asset-card-fields">
            <legend>卡片信息 <span>{user.currency || 'USD'}</span></legend>
            {fields.map(field => {
              const isDate = field.key === 'dueDate';
              const synced = field.automatic != null;
              const storedText = typeof field.saved === 'number' ? centsText(field.saved) : field.saved || '';
              const manualText = draft[field.key] ?? storedText;
              const automatic = typeof field.automatic === 'number' ? centsText(field.automatic) : field.automatic;
              return <div className="asset-card-input" key={field.key}>
                <label className="ub-field">
                  <span className="asset-field-label">{field.label}
                    {bank && <small>{!synced ? '可手填' : failed || (bank.previousCurrent && (field.key === 'balanceCents' || field.key === 'debtCents')) ? '上次记录' : '已同步'}</small>}
                  </span>
                  <WheelInput aria-label={field.label} readOnly={synced}
                    type={isDate ? (synced && automatic?.includes('、') ? 'text' : 'date') : 'number'}
                    step={isDate ? undefined : '0.01'}
                    min={field.key === 'debtCents' || field.key === 'limitCents' || field.key === 'remainingDueCents' ? 0 : undefined}
                    placeholder={synced ? undefined : '未填写'}
                    value={synced ? automatic : manualText}
                    onChange={event => setDraft({...draft, [field.key]:event.target.value})}/>
                  {field.hint && <small className="ub-note">{field.hint}</small>}
                </label>
                {synced && manualText && <button type="button" className="asset-clear-manual"
                  aria-label={`清除${field.label}的手填值`} onClick={() => setDraft({...draft,[field.key]:''})}>
                  清除手填值
                </button>}
              </div>;
            })}
          </fieldset>}
          <p className="ub-note">
            {failed ? '本次同步失败。历史金额仅供核对，不计入当前合计。'
              : bank ? '同步数据优先。缺失的卡片信息可手填，期初金额用于账本核对。'
              : <>{accountType === "credit" ? "期初可用额度填写起始日期记账前的剩余额度；填写总额度后，消费欠款随账本计算。" : "期初余额填写起始日期记账前的余额。"}已关联的收支和转账按日期计入。</>}
          </p>
          <div className="ub-actions">
            <button
              className="ub-button ub-primary"
              disabled={busy}
              type="submit"
            >
              {editing ? "保存账户" : "添加账户"}
            </button>
            {editing && (
              <Button disabled={busy} onClick={direct?closeManager:reset}>
                取消编辑
              </Button>
            )}
          </div>
        </form>
        {deleting && <dialog ref={deleteDialog} className="asset-delete-dialog" role="alertdialog"
          aria-labelledby={deleteTitle} aria-describedby={deleteHint} aria-modal="true"
          onKeyDown={event => event.stopPropagation()}
          onCancel={event => {event.preventDefault(); dismissDeletion();}}>
          <div className="asset-delete-symbol"><Trash2 size={21} aria-hidden="true"/></div>
          <h3 id={deleteTitle}>删除资产账户</h3>
          <p id={deleteHint}>确认删除「{names.get(deleting.id)}」？它将移出资产概览和新记录的账户列表。已有收支、转账和订阅保留原账户名与金额。</p>
          <ErrorNote message={error}/>
          <div className="asset-delete-actions">
            <button type="button" className="ub-button" disabled={busy} ref={cancelDelete} onClick={dismissDeletion}>取消</button>
            <button type="button" className="ub-button asset-confirm-delete" disabled={busy} onClick={() => void run(async () => {
              await financeAccounts.remove(user.id, deleting.id);
              if (editing === deleting.id) reset();
              deleteDialog.current?.close();
              setDeleting(null);
              nameField.current?.focus();
            })}>确认删除</button>
          </div>
        </dialog>}
      </div>
    </Modal>
  );
}

export function FinanceAccountSelect({
  user,
  allowWalletCards,
  walletCardId,
  type,
  value,
  originalAccountId,
  onChange,
}: {
  user: User;
  type: "income" | "expense";
  value?: string;
  originalAccountId?: string;
  allowWalletCards?: boolean;
  walletCardId?:string;
  onChange: (id?: string, walletCardId?: string) => void;
}) {
  const [manage, setManage] = useState(false);
  const label = type === "income" ? "收款账户" : "扣款账户";
  const names = accountLabels(user.financeAccounts);
  const selected = user.financeAccounts?.find(account => account.id === value);
  const walletChoices=React.useMemo(()=>{
    if(!allowWalletCards||type!=='expense')return [];
    const state=cardFlowStateOf(user);
    return flowNodes(user,state).filter(n=>!n.accountId && n.active && n.inLibrary!==false &&
      (n.cardType==='信用卡'||n.cardType==='借记卡') && n.stage!=='merchant' && n.stage!=='channel' &&
      !state.libraryArchivedIds?.includes(n.id) && !state.libraryDeletedIds?.includes(n.id))
  },[user,allowWalletCards,type]);
  // Account IDs are opaque. An option value for a wallet-only card cannot be an account ID.
  const keyFor=(id:string)=>'wallet-card/'+encodeURIComponent(id);
  const available=walletChoices.filter(n=>!names.has(keyFor(n.id)));
  const chosen=walletCardId&&available.find(n=>n.id===walletCardId);
  useEffect(() => {
    if (value && value !== originalAccountId && (!selected || selected.deleted)) onChange(undefined);
  }, [value, originalAccountId, selected, onChange]);
  return (
    <div className="ub ub-stack" style={{ gap: 5 }}>
      <Field label={label}>
        <SettingsSelect
          aria-label={label}
          value={walletCardId?keyFor(walletCardId):value||""}
          onChange={e=>{
            const key=e.target.value;
            const card=available.find(n=>keyFor(n.id)===key)
            if(card)onChange(undefined,card.id)
            else onChange(key||undefined)
          }}
        >
          <option value="">暂未指定</option>
          {(user.financeAccounts || [])
            .filter((a) => a.deleted ? a.id === value && a.id === originalAccountId : a.active || a.id === value)
            .map((a) => (
              <option key={a.id} value={a.id} disabled={a.deleted}>
                {names.get(a.id)}
                {a.deleted ? "（已删除）" : a.active ? "" : "（已停用）"}
              </option>
            ))}
          {available.length>0&&<optgroup label="卡夹 · 尚未记账">
            {available.map(n=><option key={n.id} value={keyFor(n.id)}>{n.name} · {n.cardType}</option>)}
          </optgroup>}
          {walletCardId&&!chosen&&<option value={keyFor(walletCardId)} disabled>卡片已变化，请重新选择</option>}
        </SettingsSelect>
      </Field>
      {walletCardId&&<small role="status">{chosen?'保存后将用原卡开始记账，期初金额待补。':'卡片已变化，请重新选择扣款账户。'}</small>}
      <button type="button" className="fo-link" onClick={() => setManage(true)}>
        管理资产账户
      </button>
      {manage && (
        <FinanceAccountManager user={user} onClose={() => setManage(false)} />
      )}
    </div>
  );
}

export function LinkedAccountAssignment({
  user,
  transaction,
  onSaved,
}: {
  key?: string;
  user: User;
  transaction: Transaction;
  onSaved: () => void;
}) {
  const [account, setAccount] = useState(transaction.assetAccountId);
  const [date, setDate] = useState(
    transaction.assetDate || transaction.date.slice(0, 10),
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <div className="ub-stack">
      <FinanceAccountSelect
        user={user}
        type={transaction.type}
        value={account}
        originalAccountId={transaction.assetAccountId}
        onChange={setAccount}
      />
      {account && (
        <Field
          label={
            transaction.type === "income" ? "实际到账日期" : "实际扣款日期"
          }
        >
          <WheelInput
            type="date"
            aria-label="账户记账日期"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
      )}
      <p className="ub-note">
        仅关联账户和实际到账日期，不重复创建收入。未到账可保留“暂未指定”。
      </p>
      <ErrorNote message={error} />
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await financeAccounts.assign(
              user.id,
              transaction.id,
              account,
              date,
            );
            onSaved();
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        保存账户关联
      </Button>
    </div>
  );
}

export default function FinanceAssets({
  user,
  rows,
  debts,
}: {
  user: User;
  rows: Transaction[];
  start: string;
  end: string;
  debts?: FinanceDebt[];
}) {
  const [manage, setManage] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [foldedOpen, setFoldedOpen] = useState({credit:false,debit:false,unknown:false});
  const today = localToday();
  const {cards, assets, liabilities} = React.useMemo(
    () => accountReport(user, rows, debts || [], today), [user, rows, debts, today],
  );
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const money = (v: number) => subscriptionMoney(v,user.currency || "USD",user.language || "zh");
  const values = cards.map(({account, bank, amounts}) => {
    const sortBalance = account.accountType !== 'credit' ? amounts.balanceCents
      : bank ? amounts.debtCents : amounts.availableCents;
    return {account, bank, ...amounts, sortBalance};
  }).sort((a,b) => {
    const first = a.sortBalance, second = b.sortBalance;
    return (first === null ? (second === null ? 0 : 1) : second === null ? -1 : second - first) || a.account.name.localeCompare(b.account.name) || a.account.id.localeCompare(b.account.id);
  });
  const centsMoney = (cents?: number | null) => cents == null ? "待获取" : money(cents / 100);
  const summaryRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const summary = summaryRef.current;
    if (!summary) return;
    const fit = () => {
      const previous = Number(summary.style.getPropertyValue('--fo-total-fit')) || 1;
      let scale = 1;
      summary.querySelectorAll<HTMLElement>('strong').forEach(value => {
        const range = document.createRange();
        range.selectNodeContents(value);
        const naturalWidth = range.getBoundingClientRect().width / previous;
        if (naturalWidth) scale = Math.min(scale, (value.parentElement!.clientWidth - 1) / naturalWidth);
      });
      if (Math.abs(scale - previous) > .002) summary.style.setProperty('--fo-total-fit', String(scale));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(summary);
    summary.querySelectorAll('strong').forEach(value => observer.observe(value));
    return () => observer.disconnect();
  }, [assets.amount, liabilities.amount, user.language, user.currency]);
  const renderAccount = ({account, bank, balanceCents, availableCents, limitCents, debtCents}: typeof values[number]) => {
    const label = accountCardDisplayName(account);
    const mark = bankMark(label);
    const isCredit = account.accountType === 'credit';
    const artwork = walletPictureFor(mark.key, account.accountType,account.name);
    const cardImage = artwork && <FinanceWalletPicture artwork={artwork}/>;
    const isOpen = isCredit && expanded.has(account.id);
    const imported = isCredit && /^(chase)\s*[-·]\s*credit card$/i.exec(label);
    const faceName = imported ? imported[1] : walletFaceCaption(artwork,label);
    const owedText = centsMoney(debtCents);
    const availableText = centsMoney(availableCents);
    const balanceText = centsMoney(balanceCents);
    const faceProps = {
      'data-wallet-art': artwork,
      'data-wordmark': !imported && faceName !== label || undefined,
      'data-appearance-content': '',
      'aria-label': label + '，' + accountTypeLabel(account),
      'aria-description': isCredit ? '消费欠款 ' + owedText + '，剩余额度 ' + availableText : '余额 ' + balanceText,
    };
    const name = <span className="fo-face-label">
      <span className="fo-account-name" title={label}>{faceName}</span>
    </span>;
    return <div
      className="fo-project fo-account-row fo-bank-card fo-wallet-card"
      style={financeCardStyle(mark)} id={`finance-bank-card-${account.id}`}
      data-bank-synced={account.bankSynced ? 'true' : undefined}
      data-expanded={isOpen} data-bank-mark={mark.key} data-layout-id={account.id} key={account.id}
    >
      {isCredit ? <>
        <button type="button" className="fo-account-toggle fo-wallet-face" {...faceProps}
          aria-expanded={isOpen} aria-controls={`account-detail-${account.id}`}
          onClick={() => setExpanded(previous => {
            const next = new Set(previous);
            if (isOpen) next.delete(account.id);
            else next.add(account.id);
            return next;
          })}>
          {name}
          <span className="fo-account-limit fo-credit-face-values">
            <span data-credit-amount="debt"><strong className={debtCents === null ? '' : 'negative'} title={owedText}>{owedText}</strong></span>
            <span data-credit-amount="available"><strong className={availableCents === null ? '' : 'positive'} title={availableText}>{availableText}</strong></span>
          </span>
          {cardImage}
        </button>
        <Collapse open={isOpen} className="fo-account-reveal" id={`account-detail-${account.id}`}>
          <dl className="fo-wallet-credit-details">
            <div><dt>总额度</dt><dd>{limitCents === null && !bank ? '未设置' : centsMoney(limitCents)}</dd></div>
            <div className="fo-wallet-due"><dt><CalendarDays size={13} aria-hidden="true"/>还款日期</dt>
              <dd><CreditDueDates account={account} bank={bank} today={today}/></dd>
            </div>
          </dl>
        </Collapse>
      </> : <div role="group" className="fo-wallet-face" {...faceProps}>
        {name}
        <span className="fo-account-limit" title={(bank ? '银行余额 ' : '当前余额 ') + balanceText}>
          <strong className={balanceCents === null ? '' : balanceCents < 0 ? 'negative' : 'positive'}>{balanceText}</strong>
        </span>
        {cardImage}
      </div>}
    </div>;
  };
  const renderColumn = (kind:'credit'|'debit'|'unknown', title:string) => {
    const group=values.filter(value=>kind==='unknown'?!['credit','debit'].includes(value.account.accountType || ''):value.account.accountType===kind);
    const folded=group.filter(value=>value.account.inFoldedGroup);
    const folderId=`finance-folded-${kind}`;
    return <section className={`fo-asset-column${kind==='unknown'?' fo-asset-unknown':''}`} data-account-type={kind} aria-label={`${title}账户`}>
      <header className="fo-asset-column-heading"><h4>{kind==='credit'?<CreditCard size={16}/>:kind==='debit'?<Landmark size={16}/>:<Wallet size={16}/>} {title}</h4><span>{group.length} 张卡</span></header>
      <div className="fo-projects fo-asset-column-list" data-layout-sort="balance">
        {group.filter(value=>!value.account.inFoldedGroup).map(renderAccount)}
        {!group.length&&<p className="fo-asset-column-empty">暂无{title}</p>}
        {group.length>0&&<div className="fo-project fo-account-folder" data-layout-id={`folded-accounts-${kind}`}>
          <button className="fo-folder-toggle" type="button" aria-label={`${title}折叠账户`} aria-expanded={foldedOpen[kind]} aria-controls={folderId} onClick={()=>setFoldedOpen(previous=>({...previous,[kind]:!previous[kind]}))}>
            <strong>折叠</strong><small>{folded.length} 张卡</small><ChevronRight className="hk-chevron" size={14}/>
          </button>
          <Collapse open={foldedOpen[kind]} className="fo-folder-reveal" id={folderId}><div className="fo-folded-list">{folded.map(renderAccount)}{!folded.length&&<small>可在“添加 / 管理”中将账户移入折叠。</small>}</div></Collapse>
        </div>}
      </div>
    </section>;
  };
  return (
    <>
      <section className="ub-panel fo-assets-panel" data-layout-box="asset-0">
        <header>
          <h3>
            <Wallet size={16} />
            资产
          </h3>
          <div className="ub-actions"><button className="fo-link" onClick={() => setShowTransfer(true)}>转账</button>
          <button className="fo-link" onClick={() => setManage(true)}>添加 / 管理</button></div>
        </header>
        <div className="fo-panel-caption">{values.length} 张卡</div>
        {values.length>0&&<div className="fo-assets-body">
          <div className="fo-assets-columns">{renderColumn('debit','借记卡')}{renderColumn('credit','信用卡')}</div>
          {values.some(value=>!['credit','debit'].includes(value.account.accountType || ''))&&renderColumn('unknown','类型待设置')}
        </div>}
        {!values.length && (
          <div className="ub-empty">
            <p>暂无资产账户</p>
            <Button onClick={() => setManage(true)}>添加银行卡</Button>
          </div>
        )}
        <div className="fo-asset-summary" ref={summaryRef}>
          <div className="fo-asset-total">
            <span>{assets.missingCount > 0 && assets.amount !== null ? '已知资产' : '资产'}</span>
            <strong className="positive">{assets.amount === null ? "余额待获取" : money(assets.amount)}</strong>
            {assets.missingCount > 0 && <small>{assets.missingCount} 个账户待获取</small>}
          </div>
          <div className="fo-asset-total">
            <span>{liabilities.missingCount > 0 && liabilities.amount !== null ? '已知负债' : '负债'}</span>
            <strong className="negative">{liabilities.amount === null ? "欠款待获取" : money(liabilities.amount)}</strong>
            {liabilities.missingCount > 0 && <small>{liabilities.missingCount} 个账户待获取</small>}
          </div>
        </div>
      </section>
      {showTransfer && <FinanceAccountTransfers user={user} onClose={()=>setShowTransfer(false)}/>}
      {manage && (
        <FinanceAccountManager user={user} onClose={() => setManage(false)} />
      )}
    </>
  );
}

function CreditDueDates({account, bank, today}: {
  account: FinanceAssetAccount;
  bank: ReturnType<typeof accountBankState>;
  today: string;
}) {
  const {dates, missing} = accountBankDueDates(account, bank);
  const sourceCount = account.bankExpectedSourceIds?.length ?? bank?.snapshots.length ?? 0;
  const manualDate = account.manualCardValues?.dueDate;
  const monthlyDate = (!bank || sourceCount === 1) && account.repaymentDay && nextRepaymentDate(today, account.repaymentDay);
  const supplement = missing && (validDate(manualDate) ? manualDate : monthlyDate);
  const knownDates = supplement ? [...new Set([...dates, supplement])].sort() : dates;
  return <>
    {knownDates.map(date => {
      // Both ISO date-only strings are UTC midnights; DST cannot change the day count.
      const days = (Date.parse(date) - Date.parse(today)) / 86400000;
      return <span className="fo-wallet-date" key={date}>
        <time dateTime={date}>{date.replaceAll('-', '/')}</time>
        <small>{date === supplement && !dates.includes(date) && (date === manualDate ? '手填 · ' : bank ? '自设 · ' : '')}{days === 0 ? '今天' : days > 0 ? `还剩 ${days} 天` : `${-days} 天前`}</small>
      </span>;
    })}
    {missing && !supplement && <span>{bank ? '待获取' : '未设置'}</span>}
  </>;
}

function accountTypeLabel(account: FinanceAssetAccount) {
  return account.accountType === "credit"
    ? "信用卡"
    : account.accountType === "debit"
      ? "借记卡"
      : "类型待设置";
}
