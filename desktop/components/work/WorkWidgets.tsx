import React, { type ReactNode } from 'react'
import {
  ChevronRight,
  Plus,
  Settings2,
  CalendarDays,
  ClipboardList,
  History,
  SlidersHorizontal,
  Banknote,
  ChartNoAxesCombined,
  PackageOpen,
  FolderOpen,
  Clock3,
  ScanLine,
  CircleDollarSign,
  Target,
  Store,
  ReceiptText,
  ListFilter,
  type LucideIcon,
} from 'lucide-react'
import { artFor, isBusinessIncomeJob, type WorkJob, type WorkRow } from '../../services/workIncome'
import Art from './Art'
import WorkScene from './WorkScene'

export type WorkDashboardProps = {
  jobs: WorkJob[]
  job?: WorkJob
  rows: WorkRow[]
  month: string
  onOpen: (jobId: string) => void
  onNew: (date?: string, kind?: string) => void
  onEdit: (id: string) => void
  onSettings: () => void
  onAdd: () => void
}

export type Board = WorkDashboardProps & {
  current: WorkRow[]
  openRow: (row: WorkRow) => void
  showHistory: (filter?: 'due' | 'orders') => void
  showCalendar: (date?: string) => void
}

export const templates = {
  salary: { title: '薪资总览', add: '录入工资单' },
  hourly: { title: '班次总览', add: '登记班次' },
  driver: { title: '接单总览', add: '每日记录' },
  studio: { title: '项目总览', add: '新增项目' },
  business: { title: '买卖与库存', add: '登记买卖' },
  sales: { title: '业绩总览', add: '登记订单' },
  custom: { title: '收入总览', add: '新增记录' },
}

export const workTemplate = (job: WorkJob) =>
  isBusinessIncomeJob(job) ? { title: '经营收支', add: '新增记录' } : templates[job.kind]

const formatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
export const money = (amount: number) => formatter.format(amount || 0)
export const value = (row: WorkRow, key: string) => Number(row.values[key]) || 0
export const monthText = (key: string) => key.slice(0, 4) + ' 年 ' + Number(key.slice(5, 7)) + ' 月'
export const shortDate = (d: string) => Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日'
export const duration = (mins: number) => {
  const hours = Math.floor(mins / 60),
    rest = mins % 60
  return [hours && hours + ' 小时', (rest || !hours) && rest + ' 分钟'].filter(Boolean).join(' ')
}

// Only sum the service's already-rounded amounts. Never recompute pay from form fields.
export function sum(rows: WorkRow[], key: 'net' | 'gross' | 'cost' | 'received' | 'due' | ((r: WorkRow) => number)) {
  return rows.reduce((total, row) => total + Math.round(100 * (typeof key === 'string' ? row[key] : key(row))), 0) / 100
}

const symbols: Record<string, LucideIcon> = {
  本月工作净收入: ChartNoAxesCombined,
  本月收款进度: CircleDollarSign,
  我的工作: ClipboardList,
  本月实发工资: Banknote,
  发薪日历: CalendarDays,
  近期工资记录: ReceiptText,
  薪资设置: SlidersHorizontal,
  本月税前工资: Banknote,
  本月工时: Clock3,
  班次日历: CalendarDays,
  班次明细: ClipboardList,
  计薪设置: SlidersHorizontal,
  本月已交付收入: Banknote,
  项目安排: CalendarDays,
  我的项目: FolderOpen,
  本月薪酬: Banknote,
  月度回款目标: Target,
  已回款订单: ReceiptText,
  待回款订单: Clock3,
  本月净收入: ChartNoAxesCombined,
  单笔结算: ScanLine,
  工作记录: ClipboardList,
  本月已实现利润: ChartNoAxesCombined,
  平台与商品: PackageOpen,
  本月买卖: Store,
  工作日历: CalendarDays,
}
export function Panel({
  title,
  tools,
  children,
  variant = '',
  scene,
  icon,
}: {
  title: ReactNode
  tools?: ReactNode
  children: ReactNode
  variant?: string
  scene?: WorkJob['kind']
  icon?: LucideIcon
}) {
  const Icon = icon ?? (typeof title === 'string' ? symbols[title] : variant === 'wd-history' ? History : ListFilter)
  return (
    <section className={'wd-panel ' + variant}>
      {scene && <WorkScene kind={scene} />}
      <div className="wd-heading">
        <h3>
          {Icon && <Icon size={17} aria-hidden="true" />}
          {title}
        </h3>
        {tools}
      </div>
      {children}
    </section>
  )
}

export function Headline({ amount, children }: { amount: number | null; children?: ReactNode }) {
  return (
    <div className="wd-headline">
      <strong className={amount !== null && amount < 0 ? 'wd-negative' : ''}>{amount === null ? '待核实' : money(amount)}</strong>
      {children}
    </div>
  )
}

export function AddRecord({ board, date }: { board: Board; date?: string }) {
  const { job, onNew } = board
  if (!job || job.archived || job.kind === 'driver') return null
  const base = job.kind === 'sales' && board.current.find((r) => r.values.kind === '底薪')
  if (job.kind === 'business' && !isBusinessIncomeJob(job))
    return (
      <div className="wd-tools">
        <button type="button" className="wd-button" onClick={() => onNew(date, '买入')}>
          登记买入
        </button>
        <button type="button" className="wd-button wd-primary" onClick={() => onNew(date, '卖出')}>
          登记卖出
        </button>
      </div>
    )
  return (
    <div className="wd-tools">
      {job.kind === 'sales' && (
        <button type="button" className="wd-button" onClick={() => (base ? board.openRow(base) : onNew(date, '底薪'))}>
          {base ? '查看底薪' : '登记底薪'}
        </button>
      )}
      <button
        type="button"
        className="wd-button wd-primary"
        onClick={() => onNew(date, job.kind === 'sales' ? '订单' : undefined)}
      >
        <Plus size={16} />
        {workTemplate(job).add}
      </button>
    </div>
  )
}

export function Open({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="wd-open" onClick={onClick}>
      {children}
      <ChevronRight size={15} />
    </button>
  )
}
export function Settings({ board, children = '工作设置' }: { board: Board; children?: ReactNode }) {
  return (
    <button type="button" className="wd-open" onClick={board.onSettings}>
      <Settings2 size={16} />
      {children}
    </button>
  )
}
export function JobArt({ job }: { job: WorkJob }) {
  return (
    <span className="wd-icon" aria-hidden="true">
      <Art type={artFor[job.kind]} size={54} />
    </span>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="wd-empty">{children}</p>
}

export function Ribbon({ parts }: { parts: [number, string][] }) {
  return (
    <div className="wd-ribbon" aria-hidden="true">
      {parts.map(([amount, tone], i) =>
        amount > 0 ? <span key={i} className={'wd-' + tone} style={{ flex: amount }} /> : null,
      )}
    </div>
  )
}

export function Stats({ data }: { data: [string, ReactNode, string?, ReactNode?][] }) {
  return (
    <dl className="wd-stats">
      {data.map(([label, number, tone, note]) => (
        <div key={label}>
          <dt>
            {tone && <i className={'wd-dot wd-' + tone} />}
            {label}
          </dt>
          <dd className={tone ? 'wd-' + tone : undefined}>{number}</dd>
          {note && <dd className="wd-note">{note}</dd>}
        </div>
      ))}
    </dl>
  )
}

function cellTone(label: string, row: WorkRow) {
  if (label === '状态') {
    if (row.linkReview || row.due > 0) return 'pending'
    return row.received > 0 ? 'received' : undefined
  }
  if (['净收入', '净利润', '实发工资', '税前收入', '提成'].includes(label)) {
    const amount = label === '税前收入' || label === '提成' ? row.gross : row.net
    return amount === 0 ? 'zero' : amount < 0 ? 'out' : 'in'
  }
  if (label === '成本' && row.cost === 0) return 'zero'
  if (['成本', '扣款合计', '卖出手续费', '手续费'].includes(label)) return 'cost'
}

export function RecordTable({
  board,
  items,
  cols,
  empty = '当月暂无记录',
  action,
}: {
  board: Board
  items: WorkRow[]
  cols: [string, (r: WorkRow) => ReactNode][]
  empty?: string
  action?: (r: WorkRow) => string
}) {
  if (!items.length) return <Empty>{empty}</Empty>
  return (
    <div className="wd-table-wrap">
      <table className="wd-table">
        <thead>
          <tr>
            {cols.map(([key], i) => (
              <th key={i} scope="col">
                {key}
              </th>
            ))}
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => {
            const job = board.jobs.find((j) => j.id === row.jobId)
            const label =
              job?.kind === 'driver'
                ? '打开工作'
                : job?.archived
                  ? '查看'
                  : action?.(row) || (row.due > 0 ? '登记收款' : '编辑')
            return (
              <tr key={row.id}>
                {cols.map(([key, cell], i) => (
                  <td key={i} data-label={key} data-tone={cellTone(key, row)}>
                    {cell(row)}
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="wd-open"
                    aria-label={label + ' · ' + row.date + ' ' + row.title}
                    onClick={() => board.openRow(row)}
                  >
                    {label}
                    <ChevronRight size={15} />
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function RowList({
  board,
  items,
  display,
}: {
  board: Board
  items: WorkRow[]
  display: (r: WorkRow) => [ReactNode, ReactNode]
}) {
  return (
    <div className="wd-list">
      {items.map((row) => {
        const [note, end] = display(row)
        return (
          <button type="button" key={row.id} onClick={() => board.openRow(row)}>
            <span>
              <b>{row.title}</b>
              <small>{note}</small>
            </span>
            <span>{end}</span>
            <ChevronRight size={16} />
          </button>
        )
      })}
    </div>
  )
}
