import WheelInput from '../date/WheelInput';
import React, { useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Check, Info, Search, Settings2 } from 'lucide-react'
import Art from './Art'
import WorkScene from './WorkScene'
import {
  artFor,
  isBusinessIncomeJob,
  jobLabels,
  driverJob,
  money,
  minor,
  occupations,
  platforms,
  platformLabels,
  validateJob,
  type WorkJob,
  type WorkKind,
  type Values,
} from '../../services/workIncome'
import { openUBSettings } from '../../services/navigation'
import { customFields, workFormula } from '../../services/workFormula'

const copy: Record<WorkKind, [string, string]> = {
  salary: ['按年薪或月薪领工资', '发薪周期、工资单、奖金和休假'],
  hourly: ['按工作时长结算', '班次、时薪、加班费和小费'],
  driver: ['网约车与外卖配送共用一份每日记录', '按平台记录收入、小费、工时、里程和运营成本'],
  studio: ['按客户和项目收费', '项目报价、进度、定金和尾款'],
  business: ['零售、电商或礼品卡买卖', '采购、销售、库存和利润'],
  sales: ['按业绩或成交额获取报酬', '底薪、佣金比例、业绩和待结算提成'],
  custom: ['从空白开始搭建工作台', '自选记录字段、计算方式和统计指标'],
}
export function WorkLibrary({
  choose,
  back,
  hasDriver,
}: {
  choose: (k: WorkKind) => void
  back?: () => void
  hasDriver: boolean
}) {
  const [q, search] = useState('')
  const list = occupations.filter((k) =>
    [jobLabels[k], ...copy[k], k === 'driver' ? 'Uber Lyft Uber Eats DoorDash 司机' : '']
      .join('')
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
  return (
    <section className="wi wi-library">
      {back && (
        <button className="wi-link" onClick={back}>
          <ChevronLeft />
          工作收入
        </button>
      )}
      <header>
        <div>
          <h1>选择职业模板</h1>
          <p>每份工作独立统计。网约车和外卖共用一份运营档案。</p>
        </div>
        <label className="wi-search">
          <Search size={18} />
          <input
            type="search"
            placeholder="搜索职业或收入方式"
            aria-label="搜索职业模板"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <span className="studio-edit-slot" />
      </header>
      <div className="wi-grid hk-workspace-grid">
        {list.map((k) => (
          <button
            key={k}
            data-job={k === 'driver' ? undefined : k}
            className={'wi-template wi-panel wi-' + k}
            onClick={() => choose(k)}
          >
            <WorkScene kind={k} />
            <div className="wi-art">
              <Art type={artFor[k]} size={121} />
              {k === 'driver' && (
                <>
                  <Art type={3} size={83} />
                  <div className="wi-vendors">
                    <span>Uber · Lyft</span>
                    <span>Uber Eats · DoorDash</span>
                  </div>
                </>
              )}
            </div>
            <strong>
              {jobLabels[k]}
              <ChevronRight />
            </strong>
            <p>{copy[k][0]}</p>
            <small>{k === 'driver' && hasDriver ? '使用现有平台接单档案 · 调整设置' : copy[k][1]}</small>
          </button>
        ))}
      </div>
      {!list.length && (
        <p role="status">
          没有匹配的模板。
          <button className="wi-link" onClick={() => search('')}>
            清空搜索
          </button>
        </p>
      )}
    </section>
  )
}
export function newJob(kind: WorkKind): WorkJob {
  const configs: Record<WorkKind, Values> = {
    salary: { basis: '年薪', cycle: '每月两次', payday: '15', hours: '40' },
    hourly: { factor: '1.5', cycle: '每周' },
    driver: {},
    studio: { mode: '按项目' },
    business: {},
    sales: { cycle: '每月', basis: '已回款金额' },
    custom: { fields: '每场人数,每人收费,本场材料费,场地费', formula: '每场人数 × 每人收费 − 本场材料费 − 场地费' },
  }
  return kind === 'driver'
    ? driverJob()
    : { kind, id: crypto.randomUUID(), name: jobLabels[kind], config: configs[kind] }
}
export function payCents(c: Values) {
  const periods: Record<string, number> = { 每月: 12, 每月两次: 24, 每两周: 26, 每周: 52 }
  return Math.round((minor(c.salary, '薪资') * (c.basis === '月薪' ? 12 : 1)) / periods[c.cycle])
}
export function Input({
  label,
  value,
  onChange,
  type = 'text',
  unit,
  choices,
  required = false,
  placeholder = '',
  max = 90,
}: {
  label: string
  value?: string
  onChange: (s: string) => void
  type?: string
  unit?: string
  choices?: string[]
  required?: boolean
  placeholder?: string
  max?: number
}) {
  return (
    <label className="wi-field">
      <span>{label}</span>
      <div>
        {choices ? (
          <select aria-label={label} value={value || ''} onChange={(e) => onChange(e.target.value)}>
            {choices.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        ) : (
          <WheelInput
            aria-label={label}
            type={type}
            inputMode={unit && type === 'text' ? 'decimal' : undefined}
            maxLength={max}
            required={required}
            placeholder={placeholder}
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        {unit && <small>{unit}</small>}
      </div>
    </label>
  )
}
function setupExample(job: WorkJob): [string, string, string][] {
  const c = job.config
  switch (job.kind) {
    case 'salary':
      return [
        ['每次税前工资', c.salary ? '$' + money(payCents(c)) : '—', c.cycle + '发薪'],
        ['每周工时', c.hours ? c.hours + ' 小时' : '—', '以工资单填写实际到手金额'],
      ]
    case 'hourly':
      return [
        ['常规时薪', c.rate ? '$' + money(minor(c.rate)) : '—', '按班次时长扣除休息'],
        [
          '加班时薪',
          c.rate && c.factor ? '$' + money(Math.round((minor(c.rate) * minor(c.factor)) / 100)) : '—',
          '加班时长由你填写',
        ],
      ]
    case 'driver':
      return [
        [
          '接单平台',
          platforms(job).length + ' 个',
          platforms(job)
            .map((x) => platformLabels[x])
            .join(' · '),
        ],
        ['每日记录', '共用', '订单和积分按平台选填，不计入收入'],
      ]
    case 'studio':
      return [
        ['结算方式', c.mode, '未交付的定金单独记为收款'],
        ['交付后', '核对尾款', '按项目金额扣除已收款'],
      ]
    case 'business':
      if (isBusinessIncomeJob(job)) return [['经营收支', c.cycle, '经营收入扣除成本后计入净收入']]
      return [
        ['买入', '增加库存', '按平台和商品建立采购批次'],
        ['卖出', '确认利润', '销售额扣除已售成本和手续费'],
      ]
    case 'sales':
      return [
        ['月度底薪', '$' + money(minor(c.base, '底薪', true)), '每月登记一次'],
        [
          '目标提成',
          c.goal && c.percent ? '$' + money(Math.round((minor(c.goal) * minor(c.percent)) / 10000)) : '—',
          '只计算已回款的订单',
        ],
      ]
    case 'custom': {
      const fields = customFields(c.fields || '')
      workFormula(fields, c.formula || '')
      return [
        ['记录字段', fields.length + ' 个', fields.join(' · ')],
        ['每笔净收入', '按公式计算', c.formula],
      ]
    }
  }
}
export function WorkSetup({
  initial,
  editing,
  actions,
  save,
  back,
  busy,
  error,
}: {
  initial: WorkJob
  editing: boolean
  actions?: React.ReactNode
  save: (j: WorkJob) => void
  back: () => void
  busy: boolean
  error: string
}) {
  const [job, set] = useState(initial),
    c = job.config,
    k = job.kind
  const put = (key: string, value: string) => set({ ...job, config: { ...c, [key]: value } })
  const field = (key: string, label: string, unit?: string, choices?: string[], placeholder?: string) => (
    <Input
      label={label}
      value={c[key]}
      onChange={(s) => put(key, s)}
      unit={unit}
      choices={choices}
      placeholder={placeholder}
    />
  )
  let preview: [string, string, string][] = []
  let issue = ''
  try {
    preview = setupExample(job)
  } catch (e) {
    issue = e.message
  }
  const [validation, invalid] = useState('')
  const available = platforms(job)
  return (
    <form
      className="wi wi-setup"
      data-job={k === 'driver' ? undefined : k}
      onSubmit={(e) => {
        e.preventDefault()
        try {
          const updated = { ...job, name: job.name.trim() }
          validateJob(updated)
          invalid('')
          save(updated)
        } catch (err) {
          invalid(err.message)
        }
      }}
    >
      <button type="button" className="wi-link" disabled={busy} onClick={back}>
        <ChevronLeft />
        {editing ? '工作收入' : '职业模板'}
      </button>
      <header>
        <div className="wi-identity">
          <Art type={artFor[k]} size={80} />
          <div>
            <h1>设置{jobLabels[k]}</h1>
            <p>{isBusinessIncomeJob(job) ? '经营收支' : copy[k][1]}</p>
          </div>
        </div>
      </header>
      <div className="wi-duo">
        <section className="wi-panel wi-setup-fields">
          <h2>工作资料</h2>
          <Input label="工作名称" max={50} required value={job.name} onChange={(name) => set({ ...job, name })} />
          {k === 'driver' && (
            <>
              <div className="wi-field">
                <span>接单平台</span>
                <div className="wi-chips">
                  {Object.entries(platformLabels).map(([id, name]) => {
                    const checked = available.some((a) => a === id)
                    return (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={checked}
                        onClick={() =>
                          put(
                            'platforms',
                            (checked ? available.filter((a) => a !== id) : [...available, id]).join(','),
                          )
                        }
                      >
                        {checked && <Check size={15} />}
                        {name}
                      </button>
                    )
                  })}
                </div>
              </div>
              <label className="wi-field">
                <span>默认平台</span>
                <div>
                  <select
                    value={available[0] || ''}
                    aria-label="默认平台"
                    onChange={(e) =>
                      put('platforms', [e.target.value, ...available.filter((a) => a !== e.target.value)].join(','))
                    }
                  >
                    {available.map((a) => (
                      <option key={a} value={a}>
                        {platformLabels[a]}
                      </option>
                    ))}
                  </select>
                </div>
              </label>
              <button type="button" className="wi-link" onClick={openUBSettings}>
                <Settings2 />
                车辆、能源与运营设置
                <ChevronRight />
              </button>
              <p>勾选项用于新建记录。所有历史、周统计和入卡关联都会保留。</p>
            </>
          )}
          {k === 'salary' && (
            <>
              {field('basis', '薪资方式', undefined, ['年薪', '月薪'])}
              {field('salary', c.basis, '美元')}
              {field('cycle', '发薪周期', undefined, ['每月', '每月两次', '每两周', '每周'])}
              {field('payday', '发薪日', undefined, undefined, '1 至 31 或月末')}
              {field('hours', '每周工时', '小时')}
              {field('leave', '带薪假余额', '天')}
            </>
          )}
          {k === 'hourly' && (
            <>
              {field('rate', '基本时薪', '美元 / 小时')}
              {field('factor', '加班倍率', '倍')}
              {c.groupingOnly === '1' ? <p>按月汇总，结算周期未设置</p> :
                field('cycle', '结算周期', undefined, ['每周', '每两周', '每月两次', '每月'])}
            </>
          )}
          {k === 'studio' && (
            <>
              {field('mode', '计费方式', undefined, ['按项目', '按小时'])}
              {field('client', '常用客户')}
              {c.mode === '按小时' && field('rate', '参考时薪', '美元 / 小时')}
            </>
          )}
          {k === 'business' && !isBusinessIncomeJob(job) && (
            <>
              {field('store', '常用采购平台')}
              {field('product', '常用商品')}
              <p>售出时选择采购批次，未售库存与买卖记录放在一起。</p>
            </>
          )}
          {k === 'sales' && (
            <>
              {field('base', '月度底薪', '美元')}
              {field('percent', '提成比例', '%')}
              {field('goal', '月度回款目标', '美元')}
            </>
          )}
          {k === 'custom' && (
            <>
              <label>
                记录字段
                <textarea
                  aria-label="记录字段"
                  value={c.fields}
                  onChange={(e) => put('fields', e.target.value)}
                  maxLength={255}
                  rows={2}
                />
              </label>
              <p>填入你需要的字段，最多 12 个，用逗号分隔。</p>
              <label>
                净收入公式
                <textarea
                  aria-label="净收入公式"
                  value={c.formula}
                  onChange={(e) => put('formula', e.target.value)}
                  maxLength={256}
                  rows={2}
                />
              </label>
              <p>支持字段名、数字、括号和加减乘除。旧记录保留原公式。</p>
            </>
          )}

        </section>
        <aside className="wi-panel wi-example">
          <WorkScene kind={k} />
          <h2>
            {job.name || jobLabels[k]}
            <small>预览</small>
          </h2>
          {preview.map(([label, n, desc]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{n}</strong>
              <p>{desc}</p>
            </div>
          ))}
          {issue && <p role="status">{issue}</p>}
          <p className="wi-hint">
            <Info size={19} />
            设置仅用于新记录。实际收支在保存记录时确认。
          </p>
        </aside>
      </div>
      <div className="wi-bottom">
        {actions}
        {(error || validation) && <span role="alert">{error || validation}</span>}
        <button type="button" onClick={back} disabled={busy}>
          取消
        </button>
        <button className="wi-primary" disabled={busy}>
          {busy ? '保存中…' : editing ? '保存设置' : '创建工作'}
          <ArrowRight size={18} />
        </button>
      </div>
    </form>
  )
}
