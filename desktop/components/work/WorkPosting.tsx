import type { Transaction } from '../../types'
import { accountLabels } from '../../services/cardFlowPresentation'
import { linkedAmount, money, type WorkEntry } from '../../services/workIncome'
import { workPostingOptions, workPostingReview, workReceiptSnapshot } from '../../services/workIncomeIntegrity'
import type { getWork, Posting } from '../../services/workIncomeStore'
import { Input } from './WorkSetup'

export type PostingChoice = {
  mode?: string
  selected?: Posting[]
  query?: string
  limit?: number
  supplement?: boolean
  date?: string
  account?: string
  confirmation?: string
}

// Build the rows to commit from the same selection used to show the totals.
// The write queue independently rechecks all amounts, links and confirmations.
export function workPostingForm(
  { txs, state, profile }: ReturnType<typeof getWork>,
  entry: WorkEntry,
  type: Posting['type'],
  total: number,
  choice: PostingChoice,
  change: (choice: PostingChoice) => void,
) {
  const remaining = total - linkedAmount(state, entry.id, type)
  if (remaining <= 0) return null
  const { matches, reconnect } = workPostingOptions(txs, state, entry.id, type, remaining, profile.uberProjectId)
  const name = type === 'income' ? '收入' : '支出'
  const names = accountLabels(profile.financeAccounts)
  const select = choice.mode === 'link'
  const selected = select ? (choice.selected ?? []) : []
  const ids = new Set(selected.map((p) => p.existing))
  const sum = selected.reduce((n, p) => n + p.amount, 0)
  const difference = remaining - sum
  const available = new Map(matches.map((tx) => [tx.id, tx]))
  const stale = selected.some((p) => {
    const t = available.get(p.existing)
    return !t || workReceiptSnapshot(t) !== p.snapshot
  })
  const canSupplement = select && selected.length > 0 && difference > 0 && !reconnect
  const add = choice.mode === 'new' || (canSupplement && choice.supplement)
  const pending: Posting[] = [...selected]
  const post: Posting = {
    type,
    date: choice.date ?? entry.date,
    amount: difference,
    account: choice.account,
    confirmation: choice.confirmation,
  }
  const links = selected.map((p) => ({ id: p.existing!, entryId: entry.id, type, cents: p.amount }))
  const review = add
    ? workPostingReview(txs, [...state.links, ...links], entry, post, profile.uberProjectId)
    : undefined
  if (!review?.confirmation) post.confirmation = undefined
  if (add) pending.push(post)
  const confirmed = review?.confirmation === post.confirmation
  const blocked = stale || (select && !selected.length) || (add && (reconnect || !confirmed || !post.date))
  const update = (patch: PostingChoice) => change({ ...choice, confirmation: undefined, ...patch })
  const toggle = (t: Transaction) => {
    const receipt: Posting = {
      type,
      amount: Math.round(t.amount * 100),
      existing: t.id,
      date: t.date.slice(0, 10),
      account: t.assetAccountId ?? '',
      snapshot: workReceiptSnapshot(t),
    }
    update({
      selected: ids.has(t.id) ? selected.filter((p) => p.existing !== t.id) : [...selected, receipt],
      supplement: false,
    })
  }
  const label = (t: Transaction) =>
    [
      t.date.slice(0, 10),
      t.description || t.category,
      names.get(t.assetAccountId || '') || '未指定账户',
      t.id.slice(-5),
    ].join(' · ')
  const query = (choice.query ?? '').trim().toLowerCase()
  const limit = choice.limit ?? 30
  const priority = (t: Transaction) => Math.abs(Date.parse(t.date.slice(0, 10)) - Date.parse(entry.date))
  const visible = select
    ? matches
        .filter(
          (t) =>
            !query ||
            ids.has(t.id) ||
            (label(t) + ' ' + t.amount + ' $' + money(Math.round(t.amount * 100))).toLowerCase().includes(query),
        )
        .sort((a, b) => priority(a) - priority(b))
    : []
  const fields = (
    <div key={type} className="wi-post">
      <label>
        {name} · 待关联 ${money(remaining)}
        <select
          aria-label={name + '入账方式'}
          value={choice.mode ?? ''}
          onChange={(e) => change({ mode: e.target.value })}
        >
          <option value="">仅保存工作记录</option>
          {matches.length > 0 && <option value="link">关联已有流水（可多选）</option>}
          {!reconnect && <option value="new">{remaining === total ? '新增到个人财务' : '补记差额'}</option>}
        </select>
      </label>
      {reconnect && (
        <p className="wi-warn" role="status">
          {matches.length
            ? '请先重新关联原流水，保存后再核对差额。'
            : '原流水与本次收支不符，请先核对金额、方向和归属。'}
        </p>
      )}
      {stale && (
        <p role="alert" className="wi-warn">
          所选流水有变化。
          <button type="button" onClick={() => change({})}>
            清空选择
          </button>
        </p>
      )}
      {select && !stale && (
        <div className="wi-receipts">
          {matches.length > 5 && (
            <input
              type="search"
              aria-label={'搜索' + name + '流水'}
              placeholder="搜索日期、名称、账户或金额"
              value={choice.query ?? ''}
              onChange={(e) => change({ ...choice, query: e.target.value, limit: 30 })}
            />
          )}
          <div className="wi-receipt-list">
            {visible.slice(0, limit).map((t) => {
              const amount = Math.round(t.amount * 100)
              const checked = ids.has(t.id)
              return (
                <label key={t.id} className="wi-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && amount > difference}
                    onChange={() => toggle(t)}
                  />
                  <span>{label(t)}</span>
                  <b>${money(amount)}</b>
                </label>
              )
            })}
            {!visible.length && <p>没有符合条件的流水。</p>}
            {visible.length > limit && (
              <button type="button" onClick={() => change({ ...choice, limit: limit + 30 })}>
                显示更多
              </button>
            )}
          </div>
          <div className="wi-receipt-total" role="status">
            <span>
              已选 {selected.length} 笔 · ${money(sum)}
            </span>
            <strong>{difference ? '差额 $' + money(difference) : '已足额'}</strong>
          </div>
          {canSupplement && (
            <label className="wi-check">
              <input
                type="checkbox"
                checked={!!choice.supplement}
                onChange={(e) => update({ supplement: e.target.checked })}
              />
              同时补记差额
            </label>
          )}
        </div>
      )}
      {add && !reconnect && !stale && (
        <>
          <Input label={name + '日期'} type="date" value={post.date} onChange={(date) => update({ date })} required />
          <label>
            {name}账户
            <select
              aria-label={name + '账户'}
              value={post.account ?? ''}
              onChange={(e) => update({ account: e.target.value })}
            >
              <option value="">未指定账户</option>
              {profile.financeAccounts
                ?.filter((a) => a.active && !a.deleted)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {names.get(a.id)}
                  </option>
                ))}
            </select>
          </label>
          {review.similar.length > 0 && (
            <div className="wi-receipts">
              <p className="wi-warn">
                发现 {review.similar.length} 笔同日{name}，请核对是否已入账或分笔到账。
              </p>
              <div className="wi-receipt-list">
                {review.similar.map((t, i) => (
                  <div key={i}>
                    <span>{label(t)}</span>
                    <b>${money(Math.round(t.amount * 100))}</b>
                  </div>
                ))}
              </div>
              {!select && !!matches.length && (
                <button type="button" onClick={() => change({ mode: 'link' })}>
                  改为关联已有流水
                </button>
              )}
            </div>
          )}
          {review.confirmation && (
            <label className="wi-check wi-receipt-confirm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => update({ confirmation: e.target.checked ? review.confirmation : undefined })}
              />
              已核对，确认{difference < total ? '补记差额' : '另记' + name} ${money(difference)}
            </label>
          )}
        </>
      )}
    </div>
  )
  return { fields, pending, blocked }
}
