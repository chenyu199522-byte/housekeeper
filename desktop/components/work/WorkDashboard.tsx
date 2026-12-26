import React, { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from '../../services/useTranslation'
import { weekLabels } from '../../services/langlib/navigation'
import {
  CheckCircle2,
  ClipboardList,
  ChevronRight,
  Plus,
  Search,
  X,
  CalendarDays,
  LayoutDashboard,
  History as HistoryIcon,
  CalendarCheck,
} from 'lucide-react'
import { calendarDate, localDateKey } from '../../services/localDate'
import { searchQuery, workSearchText } from '../../services/searchText'
import { jobLabels, platformId } from '../../services/workIncome'
import {
  AddRecord,
  Board,
  Empty,
  Headline,
  JobArt,
  Open,
  Panel,
  RecordTable,
  Ribbon,
  RowList,
  WorkDashboardProps,
  money,
  monthText,
  shortDate,
  sum,
  workTemplate,
} from './WorkWidgets'
import WorkHighlights from './WorkHighlights'
import type { WorkLayoutView } from '../../services/pageAppearance'
import './work-dashboard.css'

type DashboardProps = WorkDashboardProps & {
  shiftControl?: React.ReactNode
  onViewChange?: (view: WorkLayoutView) => void
}

function Trend({ board }: { board: Board }) {
  const fill = useId()
  const [year, month] = board.month.split('-').map(Number)
  const series = Array.from({ length: 6 }, (_, index) => {
    const key = localDateKey(new Date(year, month - 6 + index, 1)).slice(0, 7)
    const items = board.rows.filter((r) => r.date.startsWith(key))
    return { key, value: items.length && !items.some(r => r.costPending) ? sum(items, 'net') : null }
  })
  const values = series.flatMap((x) => (x.value === null ? [] : [x.value]))
  if (!values.length) return <Empty>最近 6 个月还没有工作记录</Empty>
  const low = Math.min(...values),
    high = Math.max(...values)
  const y = (v: number) => (low === high ? 50 : 77 - (49 * (v - low)) / (high - low))
  const points = series.map(({ key, value }, i) => ({
    key,
    value,
    x: ((i + 0.5) * 100) / 6,
    y: value === null ? 50 : y(value),
  }))
  return (
    <div className="wd-trend">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[25, 50, 75].map((n) => (
          <line
            key={n}
            x1={0}
            y1={n}
            x2="100"
            y2={n}
            stroke="var(--hk-line)"
            strokeDasharray="4 6"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {points.slice(1).map((p, i) => {
          const prev = points[i]
          if (prev.value === null || p.value === null) return null
          const mid = (p.x + prev.x) / 2
          const d =
            'M ' + prev.x + ' ' + prev.y + ' C ' + mid + ' ' + prev.y + ' ' + mid + ' ' + p.y + ' ' + p.x + ' ' + p.y
          return (
            <g key={p.key}>
              <path d={d + ' V 90 H ' + prev.x + ' Z'} fill={'url(#' + fill + ')'} />
              <path d={d} stroke="currentColor" strokeWidth={2.5} vectorEffect="non-scaling-stroke" fill="none" />
            </g>
          )
        })}
      </svg>
      {points.map(({ key, x, y, value }) => (
        <div
          key={key}
          style={{ left: x + '%' }}
          title={monthText(key) + ' · ' + (value === null ? '无记录' : money(value))}
        >
          {value !== null && <span style={{ top: y + '%' }}>{money(value)}</span>}
          <small>{Number(key.slice(5))} 月</small>
        </div>
      ))}
    </div>
  )
}

function Overview({ board }: { board: Board }) {
  const { jobs, current, onOpen, onAdd } = board
  const grouped = jobs
    .map((job) => {
      const records = current.filter((r) => r.jobId === job.id)
      return {
        job,
        count: records.length,
        costPending: records.some(r => r.costPending),
        gross: sum(records, 'gross'),
        cost: sum(records, 'cost'),
        net: sum(records, 'net'),
      }
    })
    .filter((g) => !g.job.archived || g.count)
  const net = sum(current, 'net'),
    paid = sum(current, 'received'),
    due = sum(current, 'due')
  const costPending = current.some(r => r.costPending)
  const showShare = !costPending && net > 0 && grouped.every((g) => g.net >= 0)
  const owe = current.filter((r) => r.due > 0)
  const pendingPlatform = sum(
    owe.filter((r) => r.jobId === platformId),
    'due',
  )
  if (!grouped.length)
    return (
      <Panel title="我的工作">
        <Empty>添加一份工作后就能在这里查看各项收入和收款情况。</Empty>
        <button className="wd-button wd-primary" type="button" onClick={onAdd}>
          <Plus size={16} />
          添加工作
        </button>
      </Panel>
    )
  return (
    <>
      <div className="wd-pair">
        <Panel title="本月工作净收入" tools={<small>{monthText(board.month)}</small>} variant="wd-hero">
          <Headline amount={costPending ? null : net}>
            <small>{costPending ? '经营成本待核实' : <>已扣工作成本 {money(sum(current, 'cost'))}</>}</small>
          </Headline>
          <div className="wd-subtitle">
            近 6 个月 <small>按记录日期统计</small>
          </div>
          <Trend board={board} />
        </Panel>
        <Panel title="本月收款进度" tools={<Open onClick={() => board.showHistory()}>收款明细</Open>}>
          <div className="wd-comparison">
            <span>
              <small>
                <i className="wd-dot wd-green" />
                已收款
              </small>
              <strong>{money(paid)}</strong>
            </span>
            <span>
              <small>
                <i className="wd-dot wd-gold" />
                {pendingPlatform ? '待收或待确认' : '待收款'}
              </small>
              <strong className="wd-gold">{money(due)}</strong>
            </span>
          </div>
          <Ribbon
            parts={[
              [paid, 'green'],
              [due, 'gold'],
            ]}
          />
          {pendingPlatform > 0 && <small>含平台入账待确认 {money(pendingPlatform)}，请在运营档案核对。</small>}
          {current.some((r) => r.received > r.gross) && <small>已收款含预收金额，未交付部分不计入收入。</small>}
          {owe.length ? (
            <>
              <RowList
                board={board}
                items={owe.slice(0, 2)}
                display={(r) => [jobs.find((j) => j.id === r.jobId)?.name, <b className="wd-gold">{money(r.due)}</b>]}
              />
              <Open onClick={() => board.showHistory('due')}>
                查看 {owe.length} 项{pendingPlatform ? '待收或待确认' : '待收款'}
              </Open>
            </>
          ) : (
            <Empty>
              {current.length ? (
                <>
                  <CheckCircle2 size={18} />
                  当月记录暂无待收款
                </>
              ) : (
                '当月暂无记录'
              )}
            </Empty>
          )}
        </Panel>
      </div>
      <Panel
        icon={ClipboardList}
        title={
          <>
            我的工作 <small>{grouped.length}</small>
          </>
        }
      >
        <div className="wd-table-wrap">
          <table className="wd-table wd-jobs">
            <thead>
              <tr>
                <th>工作名称</th>
                <th>本期收入</th>
                <th>工作成本</th>
                <th>净收入</th>
                <th>净收入占比</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map(({ job, count, gross, cost, costPending, net: amount }) => {
                const share = showShare ? (amount / net) * 100 : 0
                return (
                  <tr key={job.id} data-job={job.kind}>
                    <td>
                      <button type="button" className="wd-job" onClick={() => onOpen(job.id)}>
                        <JobArt job={job} />
                        <span>
                          <b>{job.name}</b>
                          <small>
                            {job.name !== jobLabels[job.kind] && jobLabels[job.kind] + ' · '}
                            {job.archived ? '已归档' : job.kind === 'driver' ? '运营档案月汇总' : count + ' 条记录'}
                          </small>
                        </span>
                        <ChevronRight size={16} />
                      </button>
                    </td>
                    <td data-label="本期收入">{money(gross)}</td>
                    <td data-label="工作成本">{costPending ? "待核实" : money(cost)}</td>
                    <td data-label="净收入">
                      <b className={amount < 0 ? 'wd-negative' : ''}>{costPending ? '待核实' : money(amount)}</b>
                    </td>
                    <td data-label="净收入占比">
                      {showShare ? (
                        <div className="wd-share">
                          <span>
                            <i style={{ width: share + '%' }} />
                          </span>
                          {share.toFixed(1)}%
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>合计</td>
                <td data-label="本期收入">{money(sum(current, 'gross'))}</td>
                <td data-label="工作成本">{money(sum(current, 'cost'))}</td>
                <td data-label="净收入" className={net < 0 ? 'wd-negative' : 'wd-green'}>
                  {money(net)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </>
  )
}

function Calendar({ board, initial }: { board: Board; initial?: string }) {
  const weekdays = weekLabels(useTranslation().lang)
  const { month, job } = board
  const current = board.current.filter((r) => r.jobId !== platformId)
  const [day, setDay] = useState(() =>
    initial?.startsWith(month)
      ? initial
      : localDateKey().startsWith(month)
        ? localDateKey()
        : current[0]?.date || month + '-01',
  )
  const [visible, setVisible] = useState(8)
  const grid = useRef<HTMLDivElement>(null)
  const first = calendarDate(month + '-01')
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const offset = (first.getDay() + 6) % 7
  const items = current.filter((r) => r.date === day)
  const days = Array.from({ length: count }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'))
  function move(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const action: { [key: string]: number } = {
      ArrowUp: index - 7,
      ArrowDown: index + 7,
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: count - 1,
    }
    if (e.altKey || e.ctrlKey || e.metaKey || !(e.key in action)) return
    e.preventDefault()
    const target = Math.min(Math.max(0, action[e.key]), count - 1)
    setDay(days[target])
    setVisible(8)
    grid.current?.querySelectorAll('button')[target]?.focus()
  }
  return (
    <div className="wd-pair wd-calendar">
      <Panel
        title={job?.kind === 'salary' ? '发薪日历' : job?.kind === 'hourly' ? '班次日历' : '工作日历'}
        tools={<small>{monthText(month)}</small>}
      >
        <div className="wd-grid" ref={grid}>
          {weekdays.map(d => (
            <small key={d}>{d}</small>
          ))}
          {days.map((date, i) => {
            const records = current.filter((r) => r.date === date)
            const total = sum(records, 'net')
            const value = records.some(r => r.costPending) ? '待核实' : records.length ? money(total) : ''
            return (
              <button
                type="button"
                key={date}
                aria-pressed={day === date}
                aria-current={date === localDateKey() ? 'date' : undefined}
                tabIndex={day === date ? 0 : -1}
                title={value || undefined}
                aria-label={shortDate(date) + ' · ' + records.length + ' 条记录 ' + value}
                style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
                onClick={() => {
                  setDay(date)
                  setVisible(8)
                }}
                onKeyDown={(e) => move(e, i)}
              >
                <span>{i + 1}</span>
                {records.length > 0 && (
                  <small className={total < 0 ? 'wd-negative' : ''} title={value}>
                    {value}
                  </small>
                )}
              </button>
            )
          })}
        </div>
        <small>按记录日期显示每日净收入</small>
        {board.current.some((r) => r.jobId === platformId) && (
          <Open onClick={() => board.onOpen(platformId)}>平台接单按月汇总，前往查看每日记录</Open>
        )}
      </Panel>
      <Panel title={shortDate(day)} icon={CalendarCheck} tools={<AddRecord board={board} date={day} />}>
        {items.length ? (
          <>
            <Headline amount={items.some(r => r.costPending) ? null : sum(items, 'net')}>
              <small>{items.length} 条记录</small>
            </Headline>
            <RowList
              board={board}
              items={items.slice(0, visible)}
              display={(r) => [
                [board.jobs.find((j) => j.id === r.jobId)?.name, r.status].filter(Boolean).join(' · '),
                <b>{r.costPending ? '待核实' : money(r.net)}</b>,
              ]}
            />
            {items.length > visible && (
              <button type="button" className="wd-button" onClick={() => setVisible(visible + 12)}>
                显示更多 · 还剩 {items.length - visible} 条
              </button>
            )}
          </>
        ) : (
          <Empty>这一天还没有记录</Empty>
        )}
      </Panel>
    </div>
  )
}

type Filter = 'all' | 'due' | 'orders'
function History({ board, start }: { board: Board; start: Filter }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(start)
  const [across, setAcross] = useState(false)
  const [limit, setLimit] = useState(30)
  const { jobs, job } = board
  const matches = useMemo(() => {
    const {words} = searchQuery(query)
    const names = new Map(jobs.map(j=>[j.id,j.name]))
    return (across ? board.rows : board.current).filter((r) => {
      if (filter === 'due' && !(r.due > 0)) return false
      if (filter === 'orders' && r.values.stage !== '待回款') return false
      if (!words.length) return true
      const text = workSearchText(r, names.get(r.jobId))
      return words.every(word=>text.includes(word))
    })
  }, [query, filter, across, board.rows, board.current, jobs])

  return (
    <Panel
      title={
        <>
          历史记录 <small>{matches.length}</small>
        </>
      }
      tools={<AddRecord board={board} />}
      variant="wd-history"
    >
      <div className="wd-tools">
        <div className="wd-search">
          <Search size={16} />
          <input
            aria-label="搜索工作记录"
            type="search"
            value={query}
            placeholder="搜索名称、日期或明细"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                e.stopPropagation()
                setQuery('')
              }
            }}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(30)
            }}
          />
          {query && (
            <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}>
              <X size={15} />
            </button>
          )}
        </div>
        <div className="wd-switch">
          <button type="button" aria-pressed={!across} onClick={() => setAcross(false)}>
            {monthText(board.month)}
          </button>
          <button type="button" aria-pressed={across} onClick={() => setAcross(true)}>
            全部月份
          </button>
        </div>
        <div className="wd-switch">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            全部
          </button>
          <button type="button" aria-pressed={filter === 'due'} onClick={() => setFilter('due')}>
            {job ? '待收款' : '待收或待确认'}
          </button>
          {job?.kind === 'sales' && (
            <button type="button" aria-pressed={filter === 'orders'} onClick={() => setFilter('orders')}>
              待回款订单
            </button>
          )}
        </div>
      </div>
      {across && board.rows.some((r) => r.jobId === platformId) && (
        <small>平台接单显示所选月及前 5 个月的月汇总，其他工作显示全部记录。</small>
      )}
      <RecordTable
        board={board}
        items={matches.slice(0, limit)}
        empty="没有符合条件的工作记录"
        action={(r) => (r.values.stage === '待回款' ? '登记回款' : r.due > 0 ? '登记收款' : '编辑')}
        cols={[
          [
            '日期 / 工作',
            (r) => (
              <>
                {r.jobId === platformId ? r.date.slice(0, 7) : r.date}
                <small>{jobs.find((j) => j.id === r.jobId)?.name}</small>
              </>
            ),
          ],
          [
            '记录明细',
            (r) => (
              <>
                <b>{r.title}</b>
                <small>
                  {[
                    r.values.client,
                    r.values.deadline,
                    r.values.start && r.values.end && r.values.start + ' – ' + r.values.end,
                    ...r.details.map(([k, v]) => k + ' ' + v),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </>
            ),
          ],
          ['收入', (r) => money(r.gross)],
          ['成本', (r) => r.costPending ? '待核实' : money(r.cost)],
          ['净收入', (r) => <b>{r.costPending ? '待核实' : money(r.net)}</b>],
          ['已收款', (r) => money(r.received)],
          [
            job ? '待收款' : '待收或待确认',
            (r) => (
              <span className={r.due > 0 ? 'wd-gold' : ''}>
                {money(r.due)}
                {r.jobId === platformId && r.due > 0 && <small>入账待确认</small>}
              </span>
            ),
          ],
          [
            '状态',
            (r) => (
              <>
                {r.status}
                {r.linkReview ? <small>财务关联待核对</small> : r.linked && <small>已关联</small>}
              </>
            ),
          ],
        ]}
      />
      {limit < matches.length && (
        <button type="button" className="wd-button" onClick={() => setLimit(limit + 30)}>
          显示更多 · 还剩 {matches.length - limit} 条
        </button>
      )}
    </Panel>
  )
}

function Workspace(props: DashboardProps) {
  const [view, setView] = useState<WorkLayoutView>('main')
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<string>()
  const { jobs, job, rows, month } = props
  const scoped = useMemo(() => {
    const ids = new Set(job ? [job.id] : jobs.map((j) => j.id))
    return rows.filter((r) => ids.has(r.jobId)).sort((a, b) => b.date.localeCompare(a.date))
  }, [jobs, job, rows])
  const current = useMemo(() => scoped.filter((r) => r.date.startsWith(month + '-')), [scoped, month])
  const ref = useRef<HTMLDivElement>(null)
  function navigate(target: typeof view, start: Filter = 'all') {
    setFilter(start)
    setView(target)
    props.onViewChange?.(target)
    const fromNavigation = ref.current?.contains(document.activeElement)
    ref.current?.querySelector<HTMLButtonElement>('[data-view="' + target + '"]')?.focus({ preventScroll: true })
    if (!fromNavigation) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }
  const board: Board = {
    ...props,
    rows: scoped,
    current,
    openRow: (r) =>
      jobs.find((j) => j.id === r.jobId)?.kind === 'driver' ? props.onOpen(r.jobId) : props.onEdit(r.id),
    showHistory: (filter) => navigate('history', filter),
    showCalendar: (date) => {
      setSelected(date)
      navigate('calendar')
    },
  }
  return (
    <div className="wd-dashboard" data-work-view={view}>
      <div className="wd-navigation" ref={ref}>
        <div className="wd-switch" role="group" aria-label="工作视图">
          <button type="button" data-view="main" aria-pressed={view === 'main'} onClick={() => navigate('main')}>
            <LayoutDashboard aria-hidden="true" size={15} />
            {job ? workTemplate(job).title : '收入总览'}
          </button>
          <button
            type="button"
            data-view="calendar"
            aria-pressed={view === 'calendar'}
            onClick={() => board.showCalendar()}
          >
            <CalendarDays aria-hidden="true" size={15} />
            日历
          </button>
          <button
            type="button"
            data-view="history"
            aria-pressed={view === 'history'}
            onClick={() => board.showHistory()}
          >
            <HistoryIcon aria-hidden="true" size={15} />
            历史记录
          </button>
        </div>
        {props.shiftControl}
        {job?.archived ? <small>已归档</small> : job && view === 'main' && <AddRecord board={board} />}
      </div>
      {view === 'history' ? (
        <History board={board} start={filter} />
      ) : view === 'calendar' ? (
        <React.Fragment key={month}>
          <Calendar board={board} initial={selected} />
        </React.Fragment>
      ) : job ? (
        <WorkHighlights board={{ ...board, job }} />
      ) : (
        <Overview board={board} />
      )}
    </div>
  )
}

export default function WorkDashboard(props: DashboardProps) {
  return (
    <React.Fragment key={props.job?.id ?? 'overview'}>
      <Workspace {...props} />
    </React.Fragment>
  )
}
