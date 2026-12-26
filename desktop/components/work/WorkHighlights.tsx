import React from 'react'
import { calendarDate } from '../../services/localDate'
import { useTranslation } from '../../services/useTranslation'
import { weekLabels } from '../../services/langlib/navigation'
import { isBusinessIncomeJob, type WorkJob, type WorkRow } from '../../services/workIncome'
import {
  Board,
  Empty,
  Headline,
  JobArt,
  Open,
  Panel,
  RecordTable,
  Ribbon,
  RowList,
  Settings,
  Stats,
  duration,
  money,
  monthText,
  shortDate,
  sum,
  value,
} from './WorkWidgets'
import WorkStock from './WorkStock'

type Page = Board & { job: WorkJob }
const amount = (r: WorkRow, k: string) => money(value(r, k))
const countMinutes = (rows: WorkRow[]) => rows.reduce((n, r) => n + r.minutes, 0)
const dayCount = (rows: WorkRow[]) => new Set(rows.map((r) => r.date)).size
function More({ board }: { board: Board }) {
  return <Open onClick={() => board.showHistory()}>全部记录</Open>
}
function Settlements({ board }: { board: Board }) {
  const pending = board.current.filter((r) => r.due > 0)
  return (
    <div className="wd-foot">
      <span>
        已收款 <b>{money(sum(board.current, 'received'))}</b>
      </span>
      {pending.length ? (
        <Open onClick={() => board.showHistory('due')}>待收款 {money(sum(pending, 'due'))}</Open>
      ) : (
        <small>{board.current.length ? '暂无待收款' : '尚无记录'}</small>
      )}
    </div>
  )
}
function Salary({ board }: { board: Page }) {
  const weekdays = weekLabels(useTranslation().lang)
  const { current, job, month } = board
  const { salary, basis, cycle, payday, hours, leave } = job.config
  const net = sum(current, 'net'),
    tax = sum(current, (r) => value(r, 'tax')),
    deductions = sum(current, (r) => value(r, 'deduction'))
  const bonuses = sum(current, (r) => value(r, 'bonus'))
  const beforeTax = sum(current, (r) => value(r, 'gross') + value(r, 'bonus'))
  const start = calendarDate(month + '-01')
  const offset = (start.getDay() + 6) % 7,
    count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()
  return (
    <>
      <div className="wd-pair">
        <Panel
          title="本月实发工资"
          scene={board.job.kind}
          variant="wd-hero wd-salary"
          tools={
            <small>
              {monthText(month)} · {current.length} 张工资单
            </small>
          }
        >
          <Headline amount={net}>
            <small>
              税前 {money(beforeTax)}
              {bonuses > 0 && ' · 含奖金 ' + money(bonuses)}
            </small>
          </Headline>
          <Ribbon
            parts={[
              [net, 'green'],
              [tax, 'blue'],
              [deductions, 'violet'],
            ]}
          />
          <Stats
            data={[
              ['实发工资', money(net), 'green'],
              ['预扣税款', money(tax), 'blue'],
              ['其他扣款', money(deductions), 'violet'],
            ]}
          />
          <Settlements board={board} />
        </Panel>
        <Panel title="发薪日历" tools={<Open onClick={() => board.showCalendar()}>{monthText(month)}</Open>}>
          <div className="wd-grid wd-month">
            {weekdays.map(d => (
              <small key={d}>{d}</small>
            ))}
            {Array.from({ length: count }, (_, i) => {
              const date = month + '-' + String(i + 1).padStart(2, '0')
              const entries = current.filter((r) => r.date === date)
              const cellStyle = i === 0 ? { gridColumnStart: offset + 1 } : undefined
              return entries.length ? (
                <button
                  key={date}
                  style={cellStyle}
                  type="button"
                  className={entries.some((r) => r.due > 0) ? 'wd-unpaid' : 'wd-paid'}
                  aria-label={shortDate(date) + ' ' + entries.length + ' 张工资单'}
                  onClick={() => board.showCalendar(date)}
                >
                  {i + 1}
                </button>
              ) : (
                <span key={date} style={cellStyle}>
                  {i + 1}
                </span>
              )
            })}
          </div>
          <div className="wd-tools">
            <small>
              <i className="wd-dot wd-green" />
              已到账
            </small>
            <small>
              <i className="wd-dot wd-gold" />
              待收款
            </small>
          </div>
        </Panel>
      </div>
      <div className="wd-pair">
        <Panel title="近期工资记录" tools={<More board={board} />}>
          <RecordTable
            board={board}
            items={current.slice(0, 4)}
            empty="本月尚未录入工资单"
            cols={[
              ['发薪日', (r) => shortDate(r.date)],
              ['税前工资', (r) => money(value(r, 'gross') + value(r, 'bonus'))],
              ['扣款合计', (r) => money(value(r, 'tax') + value(r, 'deduction'))],
              ['实发工资', (r) => <b>{money(r.net)}</b>],
              ['状态', (r) => r.status],
            ]}
          />
        </Panel>
        <Panel title="薪资设置" tools={<Settings board={board}>编辑</Settings>}>
          <div className="wd-brand">
            <JobArt job={job} />
            <b>{job.name}</b>
          </div>
          <dl className="wd-config">
            <div>
              <dt>{basis || '薪资'}</dt>
              <dd>{salary ? money(Number(salary)) : '未设置'}</dd>
            </div>
            <div>
              <dt>发薪周期</dt>
              <dd>
                {[cycle, payday && (/^\d+$/.test(payday) ? payday + ' 日' : payday)].filter(Boolean).join(' · ') ||
                  '未设置'}
              </dd>
            </div>
            <div>
              <dt>每周工时</dt>
              <dd>{hours ? hours + ' 小时' : '未设置'}</dd>
            </div>
            <div>
              <dt>带薪休假</dt>
              <dd>{leave ? leave + ' 天' : '未设置'}</dd>
            </div>
          </dl>
        </Panel>
      </div>
    </>
  )
}

const overtimeMinutes = (r: WorkRow) => r.values.extraMinutes !== undefined
  ? value(r, 'extraMinutes') : Math.round(value(r, 'extra') * 60)

function Hourly({ board }: { board: Page }) {
  const weekdays = weekLabels(useTranslation().lang, true, true)
  const { current, job } = board
  const regular = sum(current, (r) => value(r, 'regularPay')),
    extra = sum(current, (r) => value(r, 'extraPay')),
    tips = sum(current, (r) => value(r, 'tips'))
  const allMinutes = countMinutes(current)
  const extraMinutes = current.reduce((m, r) => m + overtimeMinutes(r), 0)
  const days = Array.from({ length: 7 }, (_, i) =>
    countMinutes(current.filter((r) => (calendarDate(r.date).getDay() + 6) % 7 === i)),
  )
  const maxMinutes = Math.max(1, ...days)
  return (
    <>
      <div className="wd-pair">
        <Panel
          title="本月税前工资"
          tools={<small>{monthText(board.month)}</small>}
          scene={board.job.kind}
          variant="wd-hero"
        >
          <Headline amount={sum(current, 'gross')}>
            <small>{current.length} 个班次</small>
          </Headline>
          <Ribbon
            parts={[
              [regular, 'green'],
              [extra, 'gold'],
              [tips, 'blue'],
            ]}
          />
          <Stats
            data={[
              ['常规工资', money(regular), 'green', duration(allMinutes - extraMinutes)],
              ['加班工资', money(extra), 'gold', duration(extraMinutes)],
              ['小费', money(tips), 'blue'],
            ]}
          />
          <Settlements board={board} />
        </Panel>
        <Panel title="本月工时" tools={<Open onClick={() => board.showCalendar()}>班次日历</Open>}>
          <div className="wd-hour-title">
            <strong>{duration(allMinutes)}</strong>
            <small>出勤 {dayCount(current)} 天 · 按星期累计</small>
          </div>
          <div className="wd-hours">
            {days.map((mins, i) => (
              <div key={i} data-peak={mins === maxMinutes || undefined} title={duration(mins)}>
                <b>{mins ? Number((mins / 60).toFixed(2)) + ' 时' : '—'}</b>
                <i style={{ height: (mins * 75) / maxMinutes + '%' }} />
                <small>{weekdays[i]}</small>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="wd-pair">
        <Panel title="班次明细" tools={<More board={board} />}>
          <RecordTable
            board={board}
            items={current.slice(0, 4)}
            empty="本月尚未登记班次"
            cols={[
              ['日期', (r) => shortDate(r.date)],
              ['班次时段', (r) => r.values.netMinutes !== undefined ? '—' : r.values.start + ' – ' + r.values.end],
              [
                '计薪工时',
                (r) => (
                  <>
                    {duration(r.minutes)}
                    {overtimeMinutes(r) > 0 && <small className="wd-gold">含加班 {duration(overtimeMinutes(r))}</small>}
                  </>
                ),
              ],
              ['小费', (r) => amount(r, 'tips')],
              ['税前收入', (r) => <b>{money(r.gross)}</b>],
            ]}
          />
        </Panel>
        <Panel title="计薪设置" tools={<Settings board={board}>编辑</Settings>}>
          <div className="wd-brand">
            <JobArt job={job} />
            <b>{job.name}</b>
          </div>
          <dl className="wd-config">
            <div>
              <dt>默认时薪</dt>
              <dd>{money(Number(job.config.rate))} / 小时</dd>
            </div>
            <div>
              <dt>加班倍率</dt>
              <dd>{job.config.factor} 倍</dd>
            </div>
            <div>
              <dt>结算周期</dt>
              <dd>{job.config.groupingOnly === '1' ? '未设置' : job.config.cycle || '未设置'}</dd>
            </div>
            <div>
              <dt>当月休息时间</dt>
              <dd>{duration(current.reduce((n, r) => n + value(r, 'break'), 0))}</dd>
            </div>
          </dl>
        </Panel>
      </div>
    </>
  )
}

function ProjectBanner({ name, index }: { name: string; index: number }) {
  return (
    <span className={'wd-banner wd-banner-' + index}>
      <b>{name}</b>
      <svg viewBox="0 0 250 160" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        {index === 0 ? (
          <g fill="none" stroke="#ccdab9" strokeWidth="1.4" opacity=".65">
            {Array.from({ length: 14 }, (_, k) => (
              <ellipse key={k} cx="145" cy="80" rx="79" ry={29 + k * 4} transform={'rotate(' + k * 13 + ' 145 80)'} />
            ))}
          </g>
        ) : index === 1 ? (
          <>
            <circle cx="159" cy="80" r="99" fill="#544da9" />
            <path d="M0 160 100 32 160 90 211 31 270 160Z" fill="#302a72" />
            <path d="M0 160 160 90 206 160Z" fill="#807ad0" />
            <circle cx="109" cy="40" r="18" fill="#fbebd8" />
          </>
        ) : (
          <>
            <circle cx="173" cy="83" r="61" fill="#ffe9b0" />
            <path fill="#d3794c" d="M0 160Q61 118 147 108Q200 101 250 38V160Z" />
            <path fill="#8b4532" d="M50 160Q113 90 161 119Q206 140 250 102V160Z" />
          </>
        )}
      </svg>
    </span>
  )
}
function Studio({ board }: { board: Page }) {
  const { current } = board
  const delivered = current.filter((r) => r.values.stage === '已交付')
  const scheduled = current
    .filter((r) => r.values.deadline && (r.due > 0 || r.values.stage !== '已交付'))
    .sort((a, b) => a.values.deadline.localeCompare(b.values.deadline))
  const paid = sum(delivered, 'received'),
    due = sum(delivered, 'due')
  return (
    <>
      <div className="wd-pair">
        <Panel
          title="本月已交付收入"
          tools={<small>已交付 {delivered.length} 个项目</small>}
          scene={board.job.kind}
          variant="wd-hero"
        >
          <Headline amount={sum(delivered, 'gross')} />
          <Ribbon
            parts={[
              [paid, 'green'],
              [due, 'gold'],
            ]}
          />
          <Stats
            data={[
              ['已收款', money(paid), 'green'],
              ['待收尾款', money(due), 'gold'],
              ['项目成本', money(sum(current, 'cost'))],
            ]}
          />
          <div className="wd-foot">
            未交付项目预收{' '}
            <b>
              {money(
                sum(
                  current.filter((r) => r.values.stage !== '已交付'),
                  'received',
                ),
              )}
            </b>
          </div>
        </Panel>
        <Panel title="项目安排" tools={<Open onClick={() => board.showHistory('due')}>待收款</Open>}>
          {scheduled.length ? (
            <RowList
              board={board}
              items={scheduled.slice(0, 4)}
              display={(r) => [
                [r.values.client, r.values.deadline].filter(Boolean).join(' · '),
                r.due > 0 ? <b className="wd-gold">收款 {money(r.due)}</b> : r.values.stage,
              ]}
            />
          ) : (
            <Empty>本月项目没有待办日期</Empty>
          )}
        </Panel>
      </div>
      <Panel title="我的项目" tools={<More board={board} />}>
        {!current.length ? (
          <Empty>本月还没有项目</Empty>
        ) : (
          <div className="wd-projects">
            {current.slice(0, 6).map((r, i) => (
              <button type="button" key={r.id} onClick={() => board.openRow(r)}>
                <ProjectBanner name={r.values.client || r.title} index={i % 3} />
                <span className="wd-project-name">
                  <b>{r.title}</b>
                  <small>{r.values.stage}</small>
                </span>
                <span>
                  <small>{r.values.stage === '报价' ? '项目报价' : '合同金额'}</small>
                  <b>{amount(r, 'price')}</b>
                </span>
                <span className="wd-project-note">
                  <small>{r.values.deadline || r.date}</small>
                  {r.due > 0 ? (
                    <b className="wd-gold">登记收款 · {money(r.due)}</b>
                  ) : (
                    <small>已收 {money(r.received)}</small>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </Panel>
    </>
  )
}

function Sales({ board }: { board: Page }) {
  const { current, job } = board
  const base = current.filter((r) => r.values.kind === '底薪')
  const orders = current.filter((r) => r.values.kind === '订单')
  const pending = orders.filter((r) => r.values.stage === '待回款')
  const paid = orders.filter((r) => r.values.stage === '已回款')
  const fixed = sum(base, 'gross'),
    commission = sum(paid, 'gross')
  const goal = Number(job.config.goal),
    volume = sum(paid, (r) => value(r, 'amount'))
  const percent = goal > 0 ? (volume / goal) * 100 : null
  return (
    <>
      <div className="wd-pair">
        <Panel
          title="本月薪酬"
          tools={<small>仅统计已登记的底薪和已回款提成</small>}
          scene={board.job.kind}
          variant="wd-hero"
        >
          <Headline amount={sum(current, 'gross')} />
          <Ribbon
            parts={[
              [fixed, 'blue'],
              [commission, 'green'],
            ]}
          />
          <Stats
            data={[
              ['底薪', base.length ? money(fixed) : '未登记', 'blue'],
              ['本月提成', money(commission), 'green', paid.length + ' 笔已回款订单'],
            ]}
          />
          <Settlements board={board} />
        </Panel>
        <Panel title="月度回款目标" tools={<Settings board={board}>编辑目标</Settings>}>
          <div className="wd-goal">
            <div className="wd-ring">
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx={50} cy={50} r={45} fill="none" stroke="var(--hk-line)" strokeWidth={7} />
                <circle
                  cx={50}
                  cy={50}
                  r={45}
                  fill="none"
                  stroke="var(--hk-positive)"
                  strokeWidth={7}
                  strokeLinecap={percent && percent > 0 ? 'round' : 'butt'}
                  transform="rotate(-90 50 50)"
                  pathLength={100}
                  strokeDasharray={Math.min(percent ?? 0, 100) + ' 100'}
                />
              </svg>
              <b>{percent === null ? '未设置' : percent > 999 ? '已达标' : Number(percent.toFixed(1)) + '%'}</b>
            </div>
            <span>
              <small>已回款</small>
              <strong>{money(volume)}</strong>
              {goal > 0 && <small>目标 {money(goal)}</small>}
            </span>
          </div>
          {goal > 0 && (
            <div className="wd-foot">{volume >= goal ? '已达成回款目标' : '距离目标还差 ' + money(goal - volume)}</div>
          )}
        </Panel>
      </div>
      <div className="wd-pair">
        <Panel title="已回款订单" tools={<More board={board} />}>
          <RecordTable
            board={board}
            items={paid.slice(0, 4)}
            empty="本月还没有已回款订单"
            action={(r) => (r.due > 0 ? '登记结算' : '编辑')}
            cols={[
              ['订单', (r) => <b>{r.title}</b>],
              ['日期', (r) => shortDate(r.date)],
              ['回款金额', (r) => amount(r, 'amount')],
              ['提成率', (r) => r.values.percent + '%'],
              ['提成', (r) => <b className="wd-green">{money(r.gross)}</b>],
            ]}
          />
        </Panel>
        <Panel
          title="待回款订单"
          tools={<Open onClick={() => board.showHistory('orders')}>全部 {pending.length} 笔</Open>}
        >
          <div className="wd-hour-title">
            <strong>{money(sum(pending, (r) => value(r, 'amount')))}</strong>
            <small>尚未计入提成</small>
          </div>
          {pending.length ? (
            <RowList
              board={board}
              items={pending.slice(0, 3)}
              display={(r) => [
                r.date + ' · 提成率 ' + r.values.percent + '%',
                <>
                  <b>{amount(r, 'amount')}</b>
                  <small>登记回款</small>
                </>,
              ]}
            />
          ) : (
            <Empty>当月没有待回款订单</Empty>
          )}
        </Panel>
      </div>
    </>
  )
}

function BusinessIncome({ board }: { board: Page }) {
  const { current } = board
  const costPending = current.some(r => r.costPending)
  return (
    <>
      <Panel title="本月净收入" scene="business" variant="wd-hero" tools={<Settings board={board}>工作资料</Settings>}>
        <Headline amount={costPending ? null : sum(current, 'net')} />
        <Stats data={[
          ['经营收入', money(sum(current, 'gross')), 'green'],
          ['成本', costPending ? '待核实' : money(sum(current, 'cost')), 'gold'],
          ['待收款', money(sum(current, 'due'))],
        ]} />
        <Settlements board={board} />
      </Panel>
      <Panel title="工作记录" tools={<More board={board} />}>
        <RecordTable board={board} items={current.slice(0, 6)} cols={[
          ['日期', r => shortDate(r.date)],
          ['记录', r => r.title],
          ['经营收入', r => money(r.gross)],
          ['成本', r => r.costPending ? '待核实' : money(r.cost)],
          ['净收入', r => <b>{r.costPending ? '待核实' : money(r.net)}</b>],
          ['收款状态', r => r.status],
        ]} />
      </Panel>
    </>
  )
}

function Custom({ board }: { board: Page }) {
  const { job, current } = board
  const latest = current[0]
  const names = (latest?.values.fields || job.config.fields || '')
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const formula = (latest?.values.formula || job.config.formula || '').replaceAll('*', '×').replaceAll('/', '÷')
  const tokens = formula.match(/[\p{L}_][\p{L}0-9_]*|\d+(?:\.\d+)?|[^\s]/gu) || []
  const positive = current.filter((r) => r.net > 0),
    negative = current.filter((r) => r.net < 0)
  return (
    <>
      <div className="wd-pair">
        <Panel
          title="本月净收入"
          scene={board.job.kind}
          variant="wd-hero"
          tools={<small>{current.length} 条记录</small>}
        >
          <Headline amount={sum(current, 'net')} />
          <Stats
            data={[
              ['正收益合计', money(sum(positive, 'net')), 'green'],
              ['负收益合计', money(sum(negative, 'net')), 'gold'],
              ['记录天数', dayCount(current) + ' 天'],
            ]}
          />
          <Settlements board={board} />
        </Panel>
        <Panel title="单笔结算" tools={<Settings board={board}>字段与公式</Settings>}>
          {latest && (
            <div className="wd-subtitle">
              <b>{latest.title}</b>
              <small>{shortDate(latest.date)}</small>
            </div>
          )}
          <div className="wd-expression">
            {tokens.map((t, i) => (names.includes(t) ? <span key={i}>{t}</span> : <b key={i}>{t}</b>))}
          </div>
          {latest ? (
            <>
              <div className="wd-subtitle">
                {tokens.map((t) => (names.includes(t) ? latest.values['v' + names.indexOf(t)] : t)).join(' ')}
              </div>
              <div className="wd-foot">
                本笔净收入 <strong>{money(latest.net)}</strong>
              </div>
            </>
          ) : (
            <Empty>新增第一条记录后显示计算结果</Empty>
          )}
        </Panel>
      </div>
      <Panel title="工作记录" tools={<More board={board} />}>
        <RecordTable
          board={board}
          items={current.slice(0, 6)}
          cols={[
            [
              '记录',
              (r) => (
                <>
                  <b>{r.title}</b>
                  <small>{shortDate(r.date)}</small>
                </>
              ),
            ],
            ...Array.from(new Set(current.slice(0, 6).flatMap((r) => r.details.map(([field]) => field)))).map(
              (name): [string, (r: WorkRow) => string] => [
                name,
                (r) => r.details.find(([field]) => name === field)?.[1] || '—',
              ],
            ),
            ['净收入', (r) => <b className={r.net < 0 ? 'wd-negative' : 'wd-green'}>{money(r.net)}</b>],
          ]}
        />
      </Panel>
    </>
  )
}

export default function WorkHighlights({ board }: { board: Page }) {
  switch (board.job.kind) {
    case 'salary':
      return <Salary board={board} />
    case 'hourly':
      return <Hourly board={board} />
    case 'studio':
      return <Studio board={board} />
    case 'business':
      return isBusinessIncomeJob(board.job) ? <BusinessIncome board={board} /> : <WorkStock board={board} />
    case 'sales':
      return <Sales board={board} />
    case 'custom':
      return <Custom board={board} />
    default:
      return null
  }
}
