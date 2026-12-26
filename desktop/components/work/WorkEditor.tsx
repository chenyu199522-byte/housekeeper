import React, { useState } from 'react'
import { useWorkPrompt } from './WorkActions'
import { Modal } from '../ub/UI'
import { Input, payCents } from './WorkSetup'
import {
  cashFor,
  isBusinessIncomeJob,
  minor,
  money,
  reviseWork,
  workRows,
  type WorkEntry,
  type WorkJob,
  type WorkRow,
  type Values,
} from '../../services/workIncome'
import { customFields } from '../../services/workFormula'
import { getWork, saveWork, type Posting } from '../../services/workIncomeStore'
import { ambiguousWorkTransactions, workLinkIssue } from '../../services/workIncomeIntegrity'
import { workPostingForm, type PostingChoice } from './WorkPosting'

export function newEntry(job: WorkJob, date: string, kind?: string): WorkEntry {
  const c = job.config
  let values: Values = {},
    title = job.name
  switch (job.kind) {
    case 'salary':
      values = { gross: (payCents(c) / 100).toFixed(2), paid: '待收款' }
      break
    case 'hourly':
      values = { start: '09:00', end: '17:00', rate: c.rate, factor: c.factor, paid: '待收款' }
      break
    case 'sales':
      title = kind === '底薪' ? '月度底薪' : ''
      values = {
        kind: kind || '订单',
        stage: '待回款',
        percent: c.percent,
        amount: kind === '底薪' ? c.base || '' : '',
        paid: '待收款',
      }
      break
    case 'studio':
      title = ''
      values = { client: c.client || '', stage: '报价', mode: c.mode, rate: c.rate || '' }
      break
    case 'business':
      values = isBusinessIncomeJob(job)
        ? { businessGross: '', businessCost: '', paid: '待收款' }
        : { kind: kind || '买入', product: c.product || '', store: c.store || '', quantity: '1' }
      break
    case 'custom':
      values = { fields: c.fields, formula: c.formula, paid: '已到账' }
      break
  }
  return { id: crypto.randomUUID(), jobId: job.id, date, title, values }
}
type Book = ReturnType<typeof getWork>
export default function WorkEditor({
  data,
  initial,
  job,
  busy,
  error,
  save,
  close,
}: {
  data: Book
  initial: WorkEntry
  job: WorkJob
  busy: boolean
  error: string
  close: () => void
  save: (a: Parameters<typeof saveWork>[2], p?: Posting[]) => Promise<void>
}) {
  const ask=useWorkPrompt()
  const [draft, set] = useState(initial),
    v = draft.values,
    k = job.kind
  const [choices, select] = useState<Partial<Record<Posting['type'], PostingChoice>>>({})
  const [showError, warn] = useState(false)
  const { state, txs, profile, rows } = data
  const exists = state.entries.some((r) => r.id === draft.id)
  const links = state.links.filter((l) => l.entryId === draft.id || l.allocations?.some((p) => p.entryId === draft.id))
  const review = rows.find((r) => r.id === draft.id)?.linkReview
  const businessIncome = isBusinessIncomeJob(job)
  const inventory = k === 'business' && !businessIncome
  const selling = inventory && v.kind === '卖出'
  const titleLabel = k === 'studio' ? '项目名称' : k === 'sales' ? '名称' : '记录名称'
  const lots = rows.filter(
    (r) =>
      r.jobId === job.id &&
      r.values.kind === '买入' &&
      (r.id === v.lot || Number(r.values.remainingQty) > 0) &&
      r.date <= draft.date,
  )
  const chosen = lots.find((r) => r.id === v.lot)
  const change = (patch: Partial<WorkEntry>) => {
    set((e) => ({ ...e, ...patch }))
    select({})
  }
  function put(key: string, value: string) {
    const fields = { ...v, [key]: value }
    if (key === 'lot') {
      const lot = lots.find((r) => r.id === value)
      fields.product = lot?.values.product || ''
      fields.store = lot?.values.store || ''
    }
    if (k === 'hourly' && (key === 'extraMinutes' || key === 'extra')) fields.overtimeBasis = 'explicit'
    if (k === 'hourly' && key === 'netMinutes') fields.hoursBasis = 'net'
    const autoTitle = key === 'netMinutes' && draft.title === '净工时 ' + v.netMinutes + ' 分钟'
    change({ values: fields, ...(autoTitle && { title: '净工时 ' + value + ' 分钟' }) })
  }
  const text = (key: string, label: string, unit?: string, type = 'text', items?: string[], placeholder = '') => (
    <Input
      label={label}
      type={type}
      choices={items}
      value={v[key]}
      onChange={(s) => put(key, s)}
      unit={unit}
      placeholder={placeholder}
    />
  )
  const amount = (key: string, label: string) => text(key, label, '美元')
  const options = (key: string, label: string, items: string[]) => text(key, label, undefined, 'text', items)
  let row: WorkRow | undefined,
    issue = ''
  let entry = draft
  try {
    if (!draft.date) throw Error('请选择日期')
    if (selling && !chosen)
      throw Error(lots.length ? '请选择采购批次' : '当日没有可售库存，请核对日期或先登记买入')
    if (!inventory && !draft.title.trim()) throw Error('请填写' + titleLabel)
    if (inventory) entry = { ...entry, title: [v.store, v.product, v.kind].filter(Boolean).join(' · ') }
    if (k === 'studio' && v.mode === '按小时') {
      const cents = Math.round((minor(v.rate, '时薪') * minor(v.hours, '工时')) / 100)
      entry = { ...entry, values: { ...v, price: (cents / 100).toFixed(2) } }
    }
    row = (job.archived ? rows : workRows(reviseWork(state, entry))).find((r) => r.id === entry.id)
  } catch (err) {
    issue = err.message
  }
  const finance =
    row && !review
      ? (['income', 'expense'] as const)
          .map((type) =>
            workPostingForm(data, entry, type, cashFor(job, row)[type], choices[type] ?? {}, (choice) =>
              select((p) => ({ ...p, [type]: choice })),
            ),
          )
          .filter((f) => f !== null)
      : []
  const pending = finance.flatMap((f) => f.pending)
  const blocked = finance.some((f) => f.blocked)
  const ambiguous = review ? ambiguousWorkTransactions(txs) : undefined
  const fields = k === 'custom' ? customFields(v.fields || job.config.fields) : []
  const cancel = () => {
    if (!busy) close()
  }
  return (
    <Modal title={(exists ? '编辑' : '新增') + ' · ' + job.name} wide onClose={cancel}>
      <form
        className="wi wi-editor"
        data-job={k}
        onSubmit={(e) => {
          e.preventDefault()
          if (!row || issue || busy || review || blocked || job.archived) {
            warn(true)
            return
          }
          void save(entry, pending)
        }}
      >
        <fieldset disabled={busy || !!job.archived}>
          <div className="wi-fields">
            <Input label="日期" type="date" value={draft.date} onChange={(date) => change({ date })} required />
            {!inventory && (
              <Input
                label={titleLabel}
                value={draft.title}
                onChange={(title) => change({ title })}
                required
              />
            )}
            {k === 'salary' && (
              <>
                {amount('gross', '税前工资')}
                {amount('bonus', '奖金')}
                {amount('tax', '预扣税')}
                {amount('deduction', '其他扣款')}
              </>
            )}
            {k === 'hourly' && (
              <>
                {v.netMinutes !== undefined ? text('netMinutes', '净工时', '分钟') : (
                  <>
                    {text('start', '上班时间', undefined, 'time')}
                    {text('end', '下班时间', undefined, 'time')}
                    {text('break', '休息时长', '分钟')}
                  </>
                )}
                {v.extraMinutes !== undefined ? text('extraMinutes', '其中加班', '分钟') : text('extra', '其中加班', '小时')}
                {amount('rate', '时薪')}
                {text('factor', '加班倍率', '倍')}
                {amount('tips', '额外小费')}
                {v.netMinutes === undefined && <p>下班时间早于上班时间时按次日计算，计入上班日。</p>}
              </>
            )}
            {k === 'studio' && (
              <>
                {text('client', '客户')}
                {options('stage', '进度', ['报价', '制作中', '已交付'])}
                {v.mode === '按小时' ? (
                  <>
                    {text('hours', '计费工时', '小时')}
                    {amount('rate', '时薪')}
                  </>
                ) : (
                  amount('price', '项目金额')
                )}
                {amount('deposit', '已收定金')}
                {amount('received', '已收款（不含定金）')}
                {amount('cost', '项目成本')}
                {text('deadline', '约定日期', undefined, 'date')}
              </>
            )}
            {businessIncome && (
              <>
                {amount('businessGross', '经营收入')}
                {amount('businessCost', '成本')}
              </>
            )}
            {inventory && (
              <>
                {selling ? (
                  <label className="wi-field">
                    <span>采购批次</span>
                    <div>
                      <select
                        aria-label="采购批次"
                        value={v.lot || ''}
                        required
                        onChange={(e) => put('lot', e.target.value)}
                      >
                        <option value="">{lots.length ? '选择批次' : '当日没有可售库存'}</option>
                        {lots.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.date} · {l.values.store} · {l.values.product} · 余 {l.values.remainingQty} · $
                            {l.values.unitCost} · {l.id.slice(-4)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </label>
                ) : (
                  <>
                    {text('store', '采购平台')}
                    {text('product', '商品名称')}
                  </>
                )}
                {text('quantity', v.kind + '数量', '份')}
                {amount('price', v.kind + '单价')}
                {amount('fee', '本笔总手续费')}
                {selling && chosen && (
                  <p>
                    {chosen.values.store} · {chosen.values.product}，当前库存 {chosen.values.remainingQty}
                    {initial.values.lot === chosen.id ? '，本笔原售 ' + initial.values.quantity : ''}
                  </p>
                )}
              </>
            )}
            {k === 'sales' && (
              <>
                {amount('amount', v.kind === '底薪' ? '底薪' : '订单金额')}
                {v.kind === '订单' && (
                  <>
                    {text('percent', '提成比例', '%')}
                    {options('stage', '客户回款', ['待回款', '已回款'])}
                  </>
                )}
              </>
            )}
            {k === 'custom' && (
              <>
                {fields.map((f, i) => (
                  <React.Fragment key={f}>{text('v' + i, f)}</React.Fragment>
                ))}
                <p>计算公式　{v.formula || job.config.formula}</p>
              </>
            )}
            {!inventory && k !== 'studio' &&
              !(k === 'sales' && v.kind === '订单' && v.stage !== '已回款') &&
              options('paid', '收款状态', ['待收款', '已到账'])}
            {text('note', '备注')}
          </div>
          {row && (
            <div className="wi-result" data-loss={row.net < 0 || undefined}>
              <div>
                <span>
                  {inventory && !selling
                    ? '库存成本'
                    : k === 'salary'
                      ? '实发工资'
                      : k === 'hourly'
                        ? '税前工资'
                        : '本笔净收入'}
                </span>
                <strong>
                  {row.costPending ? '待核实' : '$' + money(inventory && !selling ? cashFor(job, row).expense : Math.round(row.net * 100))}
                </strong>
              </div>
              <div>
                {row.details.map(([key, item], i) => (
                  <span key={i}>
                    {key} <b>{item}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
          {links.map((l) => {
            const t = txs.find((tx) => tx.id === l.id)
            const part = l.allocations?.find((p) => p.entryId === draft.id)
            const split = (l.allocations?.length ?? 0) > 1
            const problem = workLinkIssue(l, t, profile.uberProjectId, ambiguous)
            return (
              <div key={l.id} className="wi-linked">
                <span>
                  {problem ? '待核对 · ' + problem + ' · 原关联' : '已关联'} ${money(part?.cents ?? l.cents)}
                  {split && <> · {'整笔到账'} ${money(l.cents)}</>}
                  {t && (
                    <>
                      　{t.date?.slice(0, 10)} {t.description}{' '}
                      {problem &&
                        '现为' + (t.type === 'income' ? '收入' : '支出') + ' $' + money(Math.round(t.amount * 100))}
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    ask({kind:'unlink',title:'解除这笔财务关联？',detail:job.name+' · $'+money(l.cents)+'。'+(split?'这笔到账关联了多个班次，将一起解除。':'')+'财务中的原流水会保留。',
                      accept:'确认解除',proceed:()=>{select({});void save({unlink:l.id})}})
                  }}
                >
                  解除关联
                </button>
              </div>
            )
          })}
          {finance.length > 0 && (
            <section className="wi-finance">
              <h3>个人财务</h3>
              <p>已入账的收支可关联一笔或多笔流水。未选的差额不会自动补记。</p>
              {finance.map((f) => f.fields)}
            </section>
          )}
        </fieldset>
        {review && (
          <p role="alert" className="wi-warn">
            财务关联待核对。请先核实原流水或解除有问题的关联，再保存工作记录。
          </p>
        )}
        {(error || issue) && (
          <p role={showError || error ? 'alert' : 'status'} className={showError || error ? 'wi-error' : 'wi-warn'}>
            {error || issue}
          </p>
        )}
        <div className="wi-bottom">
          {exists && !job.archived && !links.length && (
            <button
              type="button"
              className="wi-remove"
              disabled={busy}
              onClick={() => {
                ask({kind:'remove',title:'删除这笔工作记录？',detail:job.name+' · '+initial.date+'。财务中的原流水会保留。',
                  cancel:'保留记录',accept:'确认删除',proceed:()=>void save({remove:entry.id})})
              }}
            >
              删除记录
            </button>
          )}
          <button type="button" onClick={cancel} disabled={busy}>
            取消
          </button>
          {!job.archived && (
            <button className="wi-primary" disabled={busy || review || blocked}>
              {busy
                ? '保存中…'
                : pending.some((p) => !p.existing)
                  ? '保存并记入财务'
                  : pending.length
                    ? '保存并关联流水'
                    : '保存记录'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  )
}
