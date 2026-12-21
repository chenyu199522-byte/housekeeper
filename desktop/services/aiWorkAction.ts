import type { User } from '../types'
import { CURRENT_USER, getCurrentUserSettings } from './currentUser'
import { localDateKey, validDate } from './localDate'
import { storageKeyGeneration } from './storage'
import { driverJob, minor, money, platforms, reviseWork, workRows, type WorkEntry, type WorkJob } from './workIncome'
import { getWork, saveWork } from './workIncomeStore'
import { customFields } from './workFormula'
import { clockOf } from './aiTimeAction'
import { prepareAssistantWorkDraft } from './assistantOperationalRecords'
import { formatWorkDuration, formatWorkTime, roundMoney } from './ub-ledger/calculations'
import { alignDailyExpenses } from './ub-ledger/dailyExpenses'
import type { LedgerEngine } from './ub-ledger/engine'
import { syncUberIncome, uberRate } from './ub-ledger/financeSync'
import { canonicalJSON } from './ub-ledger/migration'
import { ubRepository } from './ub-ledger/repository'
import { UB_KEY } from './ub-ledger/state'
import { WORK_PLATFORM_LABELS, type WorkPlatform } from './ub-ledger/types'

type Plan = import('./aiLocalAction').LocalPlan
type Book = ReturnType<typeof getWork>
const example = '例如「记录今天 Uber 收入 200 美元，含小费 20，15 单，工时 8 小时」。'
const stale = '预览后资料或工作记录已变化，请重新预览。'
const duplicate = '今天这份工作已有记录。如需修改，请打开原记录核对。'
const mismatch = '保存后无法核对结果，请先查看工作收入，勿重复录入。'
const platformNames: [WorkPlatform, RegExp][] = [
  ['uber_eats', /^(?:ubereats|uber外卖|ub外卖|优步外卖)/i],
  ['doordash', /^doordash/i],
  ['uber', /^(?:uber|ub|优步)/i],
  ['lyft', /^lyft/i],
]

function checkedProfile(uid: string) {
  if (!uid || getCurrentUserSettings()?.id !== uid) throw Error('当前个人资料已切换，请回到原资料重新预览。')
}

// Parse the entire local instruction. Never extract a plausible number from an
// otherwise unrecognised sentence (questions, corrections, other dates, etc.).
function normalize(text: string) {
  if (!text?.trim() || text.length > 500) throw Error('请一次只记录一天的一份工作。' + example)
  const value = text.replace(/[０-９：．＄]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  if ((value.match(/[（(]/g) || []).length !== (value.match(/[）)]/g) || []).length)
    throw Error('请检查括号中的收入说明。')
  if (
    /昨天|昨日|明天|明日|上周|上月|后天|前天|本周|本月|[?？]|不要|不记|取消|撤销|修改|改成|如果|预计|假设|大概|大约|能否|是否|多少|查询|统计/.test(
      value,
    )
  )
    throw Error('这里仅能新增今天已确定的工作。' + example)
  return value
    .replace(/(\d)\s+(?=\d)/g, '$1，')
    .replace(/[（(）)]/g, '，')
    .replace(/\s/g, '')
    .replace(/[。！!]+$/, '')
    // Only strip a complete trailing request. Any further amounts or qualifiers must still be validated.
    .replace(/[，、,；;]?(?:(?:请|麻烦)?(?:帮我|给我|替我)|请|麻烦)(?:记录(?:一下|下)?|记一下|记一笔|记下)$/, '')
}

const strip = (s: string) => s.replace(/^[，、,；;:]+/, '')
const lead =
  /^(?:麻烦|请|帮我|给我|替我|我|记录一下|记录下|记一下|记一笔|记录|记下|记入|录入|登记|新增|保存|今天的?|今日的?|在|每日工作|工作情况|工作内容|每日记录|工作记录|工作日报|平台接单|跑了|跑|一下)/
function skipLead(s: string) {
  s = strip(s)
  while (lead.test(s)) s = strip(s.replace(lead, ''))
  return s
}
function identify(source: string, jobs: WorkJob[]) {
  let s = skipLead(source)
  if (s.startsWith('工作收入') && !/^工作收入[:$0-9]/.test(s)) s = skipLead(s.slice(4))
  if (s.startsWith('工作') && !/^工作(?:时间|时长|了|[0-9])/.test(s)) s = skipLead(s.slice(2))
  const driver = jobs.find((j) => j.kind === 'driver') || (!jobs.length ? driverJob() : undefined)
  const active = jobs.filter((j) => !j.archived)
  const named = jobs
    .filter((j) => j.kind !== 'driver')
    .flatMap((job) => {
      const name = job.name.trim().replace(/\s/g, '')
      const match = ['「' + name + '」', name].find((n) => s.startsWith(n))
      return match ? [{ job, rest: skipLead(s.slice(match.length)) }] : []
    })
  const hit = platformNames.find(([, pattern]) => pattern.test(s))
  if (named.length > 1 || (named.length && hit)) throw Error('工作名称有歧义，请用「工作名」明确指定。')
  if (named.length) {
    if (named[0].job.archived) throw Error('该工作已归档，请先恢复。')
    return { ...named[0], platform: undefined }
  }
  if (!driver) throw Error('请提供已添加的工作名称，或先在工作收入中添加「平台接单」。')
  if (driver.archived) throw Error('平台接单已归档，请先恢复这份工作。')
  const enabled = platforms(driver)
  const delivery = !hit && s.startsWith('外卖')
  const possible = delivery ? enabled.filter((p) => p === 'uber_eats' || p === 'doordash') : enabled
  if (!hit && !delivery && active.length > 1) throw Error('有多份工作，请说明工作名称或接单平台。')
  const platform = hit?.[0] || (possible.length === 1 ? possible[0] : undefined)
  if (!platform) throw Error('请明确接单平台，如 Uber、Uber Eats、Lyft 或 DoorDash。')
  if (!enabled.includes(platform))
    throw Error('这份工作尚未启用 ' + WORK_PLATFORM_LABELS[platform] + '，请先检查接单平台设置。')
  s = hit ? s.replace(hit[1], '') : delivery ? s.slice(2) : s
  s = skipLead(s.replace(/^司机/, '')).replace(/^工作(?=收入)/, '')
  return { job: driver, platform, rest: skipLead(s) }
}

type NumberField =
  | 'totalIncome'
  | 'tipIncome'
  | 'cashTipIncome'
  | 'bonusIncome'
  | 'points'
  | 'tripCount'
  | 'drivingMiles'
  | 'emptyMiles'
  | 'personalMiles'
  | 'minutes'
const clock = (value: string) => value.padStart(5, '0')
function parsePlatform(source: string) {
  const fields: Partial<Record<NumberField, number>> = {}
  let s = source,
    departureTime = '',
    arrivalTime = ''
  function set(field: NumberField, value: number) {
    if (fields[field] !== undefined) throw Error('同一项出现多次，请只填写一次。收入和小费分开注明。')
    if (!Number.isFinite(value) || value > 999999999) throw Error('数值超出范围，请核对。')
    fields[field] = value
  }
  while (s) {
    let m: RegExpMatchArray | null
    if (
      (m = s.match(
        /^(?:上班|出门|出发|开始|工作时间|工时|工作)?(\d{1,2}:\d{2})(?:到|至|[-~—])(\d{1,2}:\d{2})(?:下班|到家|结束)?/,
      ))
    ) {
      if (departureTime || arrivalTime) throw Error('请只提供一组上下班时间。')
      departureTime = clock(m[1])
      arrivalTime = clock(m[2])
    } else if ((m = s.match(/^(?:上班|出门|出发|开始|下班|到家|结束)(?:时间)?:?(\d{1,2}:\d{2})/))) {
      if (/^(上班|出门|出发|开始)/.test(m[0])) {
        if (departureTime) throw Error('请只填写一次开始时间。')
        departureTime = clock(m[1])
      } else {
        if (arrivalTime) throw Error('请只填写一次结束时间。')
        arrivalTime = clock(m[1])
      }
    } else if (
      (m = s.match(
        /^(?:工作时长|工作时间|工作了?|工时|时长|在线)?[:]?(\d{1,2}(?:\.\d{1,2})?)(?:小时|个小时|h)(?:(半)|(\d{1,2})(?:分钟|分|min))?/i,
      ))
    ) {
      const mins = Number(m[1]) * 60
      if (/\.\d{2}$/.test(m[1])) throw Error('为避免把小数当成分钟，请直接写「8 小时 30 分钟」。')
      if (Number(m[3]) > 59 || Math.abs(mins - Math.round(mins)) > 1e-8 || (m[1].includes('.') && (m[2] || m[3])))
        throw Error('请用小时和分钟明确填写工时，例如「8 小时 30 分钟」。')
      set('minutes', Math.round(mins) + (m[2] ? 30 : Number(m[3] || 0)))
    } else if ((m = s.match(/^(?:工作时长|工作时间|工作了?|工时|时长|在线)?(\d{1,4})分钟/))) {
      set('minutes', Number(m[1]))
    } else if (
      (m = s.match(/^(?:订单数?|单数|接单数?|完成|跑了|接了|共)[:]?(\d+)(?:笔订单|单)?/)) ||
      (m = s.match(/^(\d+)(?:笔订单|单)/))
    ) {
      set('tripCount', Number(m[1]))
    } else if ((m = s.match(/^(?:今日)?积分数?[:]?(\d+)(?:分)?/)) || (m = s.match(/^(\d+)(?:个积分|点积分|积分)/))) {
      set('points', Number(m[1]))
    } else if (
      (m = s.match(
        /^(行驶总里程|实际行驶|总里程|行驶里程|行驶距离|里程|行驶了?|空跑里程|空跑|空驶|私人里程|非工作里程|私人|个人里程)[:]?(\d+(?:\.\d{1,2})?)(?:英里|miles?|mi)?/i,
      )) ||
      (m = s.match(/^(?:跑了)?()(\d+(?:\.\d{1,2})?)(?:英里|miles?|mi)/i))
    ) {
      set(
        /^空/.test(m[1]) ? 'emptyMiles' : /^(私人|个人|非工作)/.test(m[1]) ? 'personalMiles' : 'drivingMiles',
        Number(m[2]),
      )
    } else if (
      (m = s.match(
        /^(平台总收入|平台收入|当日收入|工作收入|订单总收入|总收入|今日收入|收入|(?:[总一]?共)?赚了?|入账|(?:其中)?(?:已含|包括|包含|含)?(?:app内?|平台)?小费(?:已含)?|(?:另有|另加|另计)?现金小费|(?:其中)?(?:已含|包括|包含|含)?(?:平台)?奖励|奖金)(?:是|为|:)?(?:US)?\$?(\d+(?:\.\d{1,2})?)(?:美元|美金|刀|USD)?/i,
      ))
    ) {
      const label = m[1]
      const field = label.includes('现金')
        ? 'cashTipIncome'
        : label.includes('小费')
          ? 'tipIncome'
          : /奖励|奖金/.test(label)
            ? 'bonusIncome'
            : 'totalIncome'
      set(field, Number(m[2]))
    } else if (
      (m = s.match(/^(?:US)?\$(\d+(?:\.\d{1,2})?)(?:美元|美金|刀)?/i)) ||
      (m = s.match(/^(\d+(?:\.\d{1,2})?)(?:美元|美金|刀)/))
    ) {
      set('totalIncome', Number(m[1]))
    } else throw Error('有一部分未能确认，请用明确的字段和数字，金额用美元，里程用英里。' + example)
    const rest = s.slice(m[0].length)
    // A field must not consume just the first two decimals of a longer number.
    if (/\d$/.test(m[0]) && /^\d/.test(rest)) throw Error('请核对小数位数，并用空格或逗号分隔相邻的数字。')
    s = strip(rest)
  }
  if (fields.totalIncome === undefined) throw Error('今天的平台总收入是多少美元？请包含平台小费和奖励，现金小费另填。')
  if (fields.drivingMiles === undefined && (fields.emptyMiles !== undefined || fields.personalMiles !== undefined))
    throw Error('今天总共行驶了多少英里？总里程应包含空跑和私人里程。')
  if (!!departureTime !== !!arrivalTime || (departureTime && departureTime === arrivalTime))
    throw Error('请给出完整的起止时间，例如「09:00 到 17:30」，或只填工时。')
  if (fields.minutes !== undefined && (departureTime || fields.minutes <= 0 || fields.minutes > 1440))
    throw Error('请在起止时间和工时中选一种，工时须大于零且不超过 24 小时。')
  const { minutes, ...reading } = fields
  return {
    ...reading,
    ...(departureTime ? { departureTime, arrivalTime } : {}),
    ...(minutes ? { workTime: formatWorkTime(minutes), workTimeManuallyAdjusted: true } : {}),
  }
}

function scopeGuard(id: string) {
  checkedProfile(id)
  const day = localDateKey()
  const revisions = () => [CURRENT_USER, 'chronos_users', 'chronos_transactions', UB_KEY].map(storageKeyGeneration)
  const start = revisions()
  return () => {
    checkedProfile(id)
    if (localDateKey() !== day) throw Error('已经跨日，请按当前日期重新预览。')
    if (revisions().some((revision, i) => revision !== start[i])) throw Error(stale)
  }
}
function once(id: string, commit: () => Promise<string>) {
  let running: Promise<string> | undefined
  // The same approved preview, including a double click, has only one outcome.
  return async () => {
    checkedProfile(id)
    return (running ??= commit())
  }
}
const usd = (amount: number) => '$' + money(Math.round(amount * 100))
function platformPlan(id: string, date: string, platform: WorkPlatform, text: string, guard: () => void): Plan {
  const reading = parsePlatform(text)
  const name = WORK_PLATFORM_LABELS[platform]
  function prepare(engine: LedgerEngine) {
    guard()
    const state = engine.state
    if (state.mode !== 'unified') throw Error('请先打开工作收入，完成原平台账本的升级。')
    const vehicleId = state.settings.currentVehicleId
    const vehicle = engine.getVehicle(vehicleId)
    if (state.daily.some((r) => r.date === date && r.platform === platform))
      throw Error('今天这个平台已有记录，请在每日记录中按车辆核对或添加。')
    const draft = state.settings.draft
    const previous = state.daily.map((r) => [r.id, canonicalJSON(r)] as const)
    const { profile, txs } = getWork(id)
    const enabled = profile.workIncome?.jobs.find((j) => j.kind === 'driver')
    if (enabled && !platforms(enabled).includes(platform)) throw Error(stale)
    const rate = uberRate(profile)
    const amounts = [reading.totalIncome!, reading.cashTipIncome || 0].filter((n) => n > 0)
    const potential = new Set(
      [...amounts, roundMoney(reading.totalIncome! + (reading.cashTipIncome || 0))].map((n) => roundMoney(n * rate)),
    )
    if (amounts.some((n) => roundMoney(n * rate) <= 0)) throw Error('换算后的财务金额过小，请先核对汇率。')
    if (
      txs.some(
        (t) =>
          t.date.slice(0, 10) === date &&
          t.type === 'income' &&
          t.amount > 0 &&
          potential.has(t.amount) &&
          !(t.sourceType === 'uber_daily' && t.platform && t.platform !== platform),
      )
    )
      throw Error('今天已有同额财务收入，请先核对，避免重复记账。')
    const input = prepareAssistantWorkDraft({ date, vehicleId, platform, ...reading }, undefined, state)
    const { record } = engine.saveDaily(input)
    state.settings.draft = draft
    // The regular form may rebase weekly readings or odometers. A one-line
    // addition must not change any older record or detach an existing expense.
    const after = new Map(state.daily.map((row) => [row.id, row]))
    if (previous.some(([key, value]) => canonicalJSON(after.get(key)) !== value))
      throw Error('这会联动调整其他日报的收入或里程，请在工作收入页面确认。')
    const sources = [String(record.id), record.id + ':cash']
    if (
      txs.some(
        (t) =>
          (t.sourceType === 'uber_daily' && sources.includes(t.sourceId || '')) ||
          t.ubDailyExpense?.dailyId === record.id,
      )
    )
      throw Error('新日报编号已有财务关联，请先核对。')
    // Check that the regular sync would preserve every existing transaction. Missing historical
    // postings are deliberately excluded from this approval and never passed to the writer.
    const projected = syncUberIncome(state, alignDailyExpenses(txs, id, state.daily), profile)
    const byId = new Map(projected.map((t) => [t.id, t]))
    if (
      byId.size !== projected.length ||
      new Set(txs.map((t) => t.id)).size !== txs.length ||
      txs.some((t) => !byId.has(t.id) || canonicalJSON(JSON.parse(JSON.stringify(byId.get(t.id)))) !== canonicalJSON(t))
    )
      throw Error('财务中已有需要核对的工作收入或费用，请先在工作收入页面确认。')
    const extra = projected.filter((t) => t.sourceType === 'uber_daily' && sources.includes(t.sourceId || ''))
    if (extra.length !== amounts.length) throw Error('工作收入与财务记录未能逐笔对应，请核对后再试。')
    const hasGaps = projected.length > txs.length + extra.length
    return {
      record,
      vehicle: vehicle.model || '车辆 ' + vehicleId,
      extra,
      hasGaps,
      currency: profile.currency || 'USD',
    }
  }
  const plan = prepare(ubRepository.read(id))
  const { record, extra } = plan
  const details: string[] = []
  if (reading.tripCount !== undefined) details.push(reading.tripCount + ' 单')
  if (reading.points !== undefined) details.push(reading.points + ' 积分')
  if (reading.drivingMiles !== undefined) details.push('行驶 ' + reading.drivingMiles + ' 英里')
  if (reading.emptyMiles !== undefined) details.push('空跑 ' + reading.emptyMiles + ' 英里')
  if (reading.personalMiles !== undefined) details.push('私人 ' + reading.personalMiles + ' 英里')
  if (record.departureTime)
    details.push(
      record.departureTime + '–' + record.arrivalTime + (record.arrivalTime < record.departureTime ? '（次日）' : ''),
    )
  if (record.workMinutes) details.push('工时 ' + formatWorkDuration(record.workMinutes))
  const included = []
  if (reading.tipIncome !== undefined) included.push('小费 ' + usd(reading.tipIncome))
  if (reading.bonusIncome !== undefined) included.push('奖励 ' + usd(reading.bonusIncome))
  const title = date + ' · ' + name + ' · ' + plan.vehicle
  const posting = extra.length
    ? '同步到财务收入 ' +
      extra.length +
      ' 笔，合计 ' +
      plan.currency +
      ' ' +
      money(extra.reduce((n, t) => n + Math.round(t.amount * 100), 0)) +
      '。不登记银行卡到账。'
    : '零收入日报，不新增财务流水。'
  const effect = posting + (plan.hasGaps ? '部分旧日报缺少对应流水，本次不补录。' : '')
  const summary = [
    title,
    '平台收入 ' +
      usd(reading.totalIncome!) +
      (included.length ? '（已含' + included.join('、') + '）' : '') +
      (reading.cashTipIncome !== undefined ? '，另计现金小费 ' + usd(reading.cashTipIncome) : ''),
    details.join(' · '),
    effect,
  ]
    .filter(Boolean)
    .join('\n')
  return {
    summary,
    commit: once(id, async () => {
      guard()
      const saved = await ubRepository.appendLocalDaily(id, (engine) => {
        const candidate = prepare(engine)
        if (
          candidate.record.id !== record.id ||
          candidate.record.vehicleId !== record.vehicleId ||
          candidate.record.totalIncome !== record.totalIncome ||
          candidate.currency !== plan.currency ||
          candidate.hasGaps !== plan.hasGaps ||
          candidate.extra.length !== extra.length ||
          candidate.extra.some((t, i) => t.amount !== extra[i]?.amount)
        )
          throw Error(stale)
        return candidate
      })
      checkedProfile(id)
      const row = ubRepository.read(id).state.daily.find((r) => r.id === saved.id)
      const { txs } = getWork(id)
      if (
        !row ||
        canonicalJSON(row) !== canonicalJSON(JSON.parse(JSON.stringify(saved))) ||
        !extra.every((t) =>
          txs.some(
            (a) =>
              a.id === t.id &&
              a.sourceId === t.sourceId &&
              a.sourceType === 'uber_daily' &&
              a.platform === platform &&
              a.date === date &&
              a.amount === t.amount,
          ),
        )
      )
        throw Error(mismatch)
      return '已保存并核对 ' + title + '，共 ' + usd(row.totalIncome) + '。' + effect
    }),
  }
}

// The salary template stores gross and itemised deductions. A stated net is
// a cross-check, never an invented tax breakdown or a second receipt.
function salarySummary(values: WorkEntry['values']) {
  const { gross, tax, deduction, bonus, net } = values
  delete values.net
  const before = minor(gross) + minor(bonus, '奖金', true)
  const after = before - minor(tax, '预扣税', true) - minor(deduction, '扣款', true)
  if (tax === undefined && deduction === undefined) {
    if (net === undefined) throw Error('请补充预扣税或扣款。若确实没有扣款，请写「扣款 0」。')
    if (minor(net) !== before) throw Error('税前加奖金与实发有差额，请补充预扣税或扣款明细。')
  }
  if (net !== undefined && minor(net) !== after) throw Error('实发与税前工资加奖金减预扣税和其他扣款不符，请核对。')
  const missing = [
    bonus === undefined && '奖金',
    tax === undefined && '预扣税',
    deduction === undefined && '其他扣款',
  ].filter(Boolean)
  return [
    '实发 = 税前工资 + 奖金 − 预扣税 − 其他扣款。',
    missing.length ? '未填写的' + missing.join('、') + '按 $0.00 计算，请核对。' : '',
    net !== undefined ? '已核对实发 $' + money(minor(net)) + '。' : '',
  ].join('')
}

function employeePlan(id: string, date: string, book: Book, job: WorkJob, text: string, guard: () => void): Plan {
  if (!['salary', 'hourly'].includes(job.kind))
    throw Error('这份工作的项目或计价规则需要更多信息，请使用对应的工作表单。')
  if (book.state.entries.some((e) => e.date === date && e.jobId === job.id)) throw Error(duplicate)
  const item: WorkEntry = { id: crypto.randomUUID(), jobId: job.id, date, title: job.name, values: {} }
  if (book.state.entries.some((e) => e.id === item.id)) throw Error(stale)
  const v = item.values
  let s = text
  if (job.kind === 'hourly') {
    if (job.config.clock) throw Error('这份工作正在打卡，请先在原班次中结束打卡。')
    const shift = s.match(/^(?:上班|班次|工作时间|工作)?(\d{1,2}:\d{2})(?:到|至|[-~—])(\d{1,2}:\d{2})(?:下班)?/)
    if (!shift) throw Error('请说明上班和下班时间，例如「09:00 到 17:30，休息 30 分钟」。')
    Object.assign(v, { start: clock(shift[1]), end: clock(shift[2]), rate: job.config.rate, factor: job.config.factor })
    s = strip(s.slice(shift[0].length))
  }
  while (s) {
    let m: RegExpMatchArray | null
    let key: string, value: string
    if ((m = s.match(/^(已到账|待收款)/))) {
      key = 'paid'
      value = m[1]
    } else if (
      job.kind === 'salary' &&
      (m = s.match(
        /^(税前工资|税前薪资|税前|奖金|预扣税|扣款|其他扣款|实发工资|实发|到手工资|到手):?\$?(\d+(?:\.\d{1,2})?)(?:美元|美金|刀)?/,
      ))
    ) {
      key = m[1].startsWith('税前')
        ? 'gross'
        : m[1] === '奖金'
          ? 'bonus'
          : m[1] === '预扣税'
            ? 'tax'
            : /^(实发|到手)/.test(m[1])
              ? 'net'
              : 'deduction'
      value = m[2]
    } else if (job.kind === 'salary' && (m = s.match(/^(无扣款|没有扣款|扣款为零|扣款零|预扣税为零|预扣税零)/))) {
      key = m[1].startsWith('预扣税') ? 'tax' : 'deduction'
      value = '0'
    } else if (
      job.kind === 'hourly' &&
      (m = s.match(/^(?:休息(\d+)分钟|加班(\d+(?:\.\d{1,2})?)小时|小费\$?(\d+(?:\.\d{1,2})?)(?:美元|美金|刀)?)/))
    ) {
      key = m[1] ? 'break' : m[2] ? 'extra' : 'tips'
      value = m[1] || m[2] || m[3]
    } else
      throw Error(
        job.kind === 'salary'
          ? '请注明税前工资、预扣税、其他扣款和到账状态。'
          : '请核对班次、休息分钟、加班小时、小费和到账状态。',
      )
    if (v[key] !== undefined) throw Error('同一项出现多次，请只填写一次。')
    v[key] = value
    s = strip(s.slice(m[0].length))
  }
  if (job.kind === 'salary' && !v.gross) throw Error('请明确这次的税前工资。')
  if (!v.paid) throw Error('这笔工资是「已到账」还是「待收款」？请在原句后注明。')
  const explanation = job.kind === 'salary' ? salarySummary(v) : ''
  const row = workRows(reviseWork(book.state, item)).find((r) => r.id === item.id)!
  const summary = [
    date + ' · ' + job.name,
    job.kind === 'hourly'
      ? v.start +
        '–' +
        v.end +
        ' · 休息 ' +
        (v.break || 0) +
        ' 分钟 · 工时 ' +
        formatWorkDuration(row.minutes) +
        ' · 时薪 $' +
        v.rate +
        ' · 加班 ' +
        (v.extra || 0) +
        ' 小时 × ' +
        v.factor
      : '',
    row.details.map(([label, amount]) => label + ' ' + amount).join(' · '),
    explanation,
    (job.kind === 'salary' ? '实发 ' : '合计 ') +
      usd(row.gross) +
      ' · ' +
      row.status +
      '。只保存工作记录，不新增财务流水。',
  ]
    .filter(Boolean)
    .join('\n')
  return jobPlan(id, book, item, row, date + ' · ' + job.name + ' · ' + usd(row.gross), summary, guard)
}

function jobPlan(
  id: string, book: Book, item: WorkEntry, row: Book['rows'][number], caption: string, summary: string,
  guard: () => void, auto = true,
): Plan {
  const revision = book.state.revision
  const metadata:import('./assistantActivity').PlanMetadata={module:'workEntries',action:'create',summary:caption,details:summary,auto}
  return {
    metadata,summary,
    commit: once(id, async () => {
      guard()
      await saveWork(id, revision, item, [], guard)
      checkedProfile(id)
      const saved = getWork(id).rows.find((r) => r.id === item.id)
      if (!saved || canonicalJSON(saved) !== canonicalJSON(row)) throw Error(mismatch)
      metadata.undo={kind:'work',id:item.id,digest:await (await import('./aiReceipt')).receiptDigest(item)}
      return '已保存并核对 ' + caption + '，未新增财务流水。'
    }),
  }
}

// Preserve the evidence from the user's request before rendering a local payroll command.
// A timestamp cannot supply an amount and a single number cannot fund two fields.
function workNumbers(text: string, job: WorkJob, a: Record<string, unknown>) {
  let source = text.replaceAll(job.name, ' ').normalize('NFKC')
  if (/昨[天日夜晚早]|前天|明[天日早晚]|后天|上[周月]|下[周月]|上个[月星]|下个[月星]|星期[一二三四五六日天]|周[一二三四五六日天]|修改|更正|撤销|取消|预计|大约|假设|如果|[\d一二三四五六七八九十]{1,4}\s*[年月日号]|\d{1,4}[-/]\d{1,2}(?!:|\d)/.test(source))
    throw Error('此处只新增今天已确认的工作明细。')
  if (job.kind === 'hourly') {
    const clocks: string[] = []
    source = source.replace(
      /(?<!\d)(?:(?:凌晨|早上|上午|中午|下午|晚上)\s*)?(?:\d{1,2}:\d{2}|[\d零一二两三四五六七八九十]{1,3}[点时](?:半|整|一刻|三刻|[\d零一二两三四五六七八九十]{1,3}分?)?)(?!\d)/g,
      (match) => {
        try { clocks.push(clockOf(match.replace(/\s/g, ''))) }
        catch { throw Error('请核对上下班时间，建议使用 24 小时制。') }
        return ' '
      },
    )
    if (clocks.length !== 2 || clocks[0] !== a.start || clocks[1] !== a.end || /\b(?:am|pm)\b/i.test(source))
      throw Error('请用原话里明确的上下班时间，例如 09:00 到 17:30。')
  }
  source = source.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[−–-]\s*\$?\s*(?=\d)/g, '-')
  const numbers = Array.from(source.matchAll(/(?<![\d.+-])\d+(?:\.\d+)?(?!\d|\.\d)/g), m => Number(m[0]))
  const take = (value: unknown, name: string) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !numbers.includes(value))
      throw Error('请明确填写' + name + '，不能从其他数字推算。')
    numbers.splice(numbers.indexOf(value), 1)
    return String(value)
  }
  if (job.kind === 'salary' || job.kind === 'hourly') {
    // When the user has already labelled a number, a model cannot silently
    // reassign it (e.g. swap a bonus with a withholding of the same payslip).
    const bound: Record<string, RegExp> = job.kind === 'salary' ? {
      gross: /税前(?:工资|薪资)?$/, tax: /预扣税$/, deductions: /(?:其他)?扣款$/,
      net: /(?:实发|到手)(?:工资)?$/, bonus: /奖金$/,
    } : { breakMinutes: /休息$/, tips: /小费$/, overtimeHours: /加班$/ }
    for (const m of source.matchAll(/\d+(?:\.\d+)?/g)) {
      const prefix = source.slice(Math.max(0, m.index - 32), m.index).replace(/[\s$为是:]+$/, '')
      for (const [key, pattern] of Object.entries(bound)) {
        if (pattern.test(prefix) && a[key] !== Number(m[0])) throw Error('工资或工时数值与原话中的对应项不符。')
      }
    }
    const explicitZero: Record<string, RegExp> = {
      tax: /(?:无|没有)预扣税|预扣税(?:为)?零/,
      deductions: /(?:无|没有)(?:其他)?扣款|扣款(?:为)?零/,
      bonus: /(?:无|没有)奖金|奖金(?:为)?零/,
      overtimeHours: /(?:无|没有|没|不)加班/,
      tips: /(?:无|没有|没)小费|小费(?:为)?零/,
      breakMinutes: /(?:无|没有|没|不)休息/,
    }
    for (const [key, value] of Object.entries(a)) {
      if (['job','status','start','end'].includes(key)) continue
      if (value === 0 && explicitZero[key]?.test(source) && !numbers.includes(0)) continue
      take(value, '每项工资和工时数值')
    }
    if (numbers.length) throw Error('工资或工时中还有未对应的数字，请逐项核对。')
  }
  return take
}

// Only named, existing templates. Local workRows owns the formula, inventory and commission calculations.
export function previewJobAction(user: User, a: Record<string, any>, text: string, date: string): Plan | undefined {
  if (!validDate(date) || typeof a.job !== 'string' || !a.job.trim() || !text.includes(a.job))
    throw Error('请指明已有工作名称。')
  const guard = scopeGuard(user.id)
  const book = getWork(user.id)
  const job = book.jobs.find(j => j.name === a.job && !j.archived)
  if (!job || job.kind === 'driver') throw Error('请确认工作名称和模板，平台接单用工作日报。')
  const only = (...keys: string[]) => {
    if (Object.keys(a).some(k => k !== 'job' && !keys.includes(k))) throw Error('工作模板与提交的字段不一致。')
  }
  if (job.kind === 'salary' || job.kind === 'hourly') {
    if (job.kind === 'salary') only('status', 'gross', 'tax', 'deductions', 'bonus', 'net')
    else only('status', 'start', 'end', 'breakMinutes', 'overtimeHours', 'tips')
    workNumbers(text, job, a)
    return undefined
  }
  const number = workNumbers(text, job, a)
  const literal = (key: string, name: string, choices?: string[]): string => {
    const value = a[key]
    if (typeof value !== 'string' || !value.trim() || value.length > 120 || !text.includes(value) ||
        /[\r\n<>]/.test(value) || (choices && !choices.includes(value))) throw Error('请明确填写' + name + '。')
    return value
  }
  const item: WorkEntry = {id:crypto.randomUUID(), date, jobId:job.id, title:job.name, values:{}}
  const v = item.values
  const paid = () => literal('status','到账情况',['已到账','待收款'])
  let auto = true
  if (job.kind === 'studio') {
    only('title','price','stage','deposit','received','cost')
    item.title = literal('title','项目名称')
    v.stage = literal('stage','项目状态',['报价','制作中','已交付'])
    v.price = number(a.price,'项目金额')
    for (const [key, label] of [['deposit','定金'],['received','其他已收'],['cost','成本']]) {
      if (a[key] !== undefined) v[key] = number(a[key],label)
      else auto = false
    }
  } else if (job.kind === 'business') {
    only('kind','store','product','quantity','price','fee')
    v.kind = literal('kind','买卖方向',['买入','卖出'])
    v.store = literal('store','采购平台')
    v.product = literal('product','商品名')
    v.quantity = number(a.quantity,'数量')
    v.price = number(a.price,'单价')
    if (a.fee !== undefined) v.fee = number(a.fee,'手续费')
    else auto = false
    item.title = v.product + ' · ' + v.kind
    if (v.kind === '卖出') {
      const lots = book.rows.filter(r => r.jobId===job.id && r.values.kind==='买入' && r.date<=date &&
        r.values.store===v.store && r.values.product===v.product && Number(r.values.remainingQty)>0)
      if (lots.length !== 1) throw Error('无法唯一确定采购批次，请在进销记录中选择原批次。')
      v.lot = lots[0].id
      auto = false
    }
  } else if (job.kind === 'sales') {
    only('kind','status','amount','stage','percent')
    v.kind = literal('kind','订单或底薪',['订单','底薪'])
    v.amount = number(a.amount,'金额')
    if (v.kind === '订单') {
      v.stage = literal('stage','回款状态',['已回款','待回款'])
      v.percent = number(a.percent,'提成率')
    } else if (a.stage !== undefined || a.percent !== undefined) throw Error('底薪不能附带提成或订单状态。')
    if (v.stage !== '待回款') v.paid = paid()
    else if (a.status !== undefined) throw Error('待回款订单请勿提前登记提成到账。')
    item.title += ' · ' + v.kind
  } else if (job.kind === 'custom') {
    only('custom','status')
    const fields = customFields(job.config.fields)
    if (!Array.isArray(a.custom) || a.custom.length !== fields.length) throw Error('请逐项填写模板中的自定义字段。')
    fields.forEach((key, index) => {
      const field = a.custom.find((f: any) => f?.name === key)
      if (!field || !text.includes(key) || Object.keys(field).length !== 2) throw Error('自定义字段与工作模板不一致。')
      v['v'+index] = number(field.value,key)
    })
    v.fields = job.config.fields
    v.formula = job.config.formula
    v.paid = paid()
  } else throw Error('请选择已有的工作模板。')
  if (book.state.entries.some(e => e.id === item.id || (e.jobId === job.id && e.date === date &&
      (e.title === item.title || canonicalJSON(e.values) === canonicalJSON(v))))) throw Error(duplicate)
  const row = workRows(reviseWork(book.state, item)).find(r => r.id === item.id)!
  const caption = [date,job.name,row.status,job.kind === 'business' && v.kind === '买入'
    ? row.details[0].join(' ') : '净额 ' + usd(row.net)].join(' · ')
  const summary = [caption, item.title !== job.name && item.title,
    job.kind === 'studio' && ('定金 ' + (v.deposit ?? '未填') + ' · 其他已收 ' + (v.received ?? '未填')),
    job.kind === 'business' && (v.store + ' · ' + v.quantity + ' × $' + v.price + ' · 手续费 ' + (v.fee ?? '未填')),
    row.details.map(([label, value]) => label + ' ' + value).join(' · '),
    '只保存工作记录，不新增财务流水。'].filter(Boolean).join('\n')
  return jobPlan(user.id, book, item, row, caption, summary, guard, auto)
}

export async function previewWorkAction(user: User, text: string, today: string): Promise<Plan> {
  if (!validDate(today)) throw Error('请核对本机日期。')
  const id = user.id
  const guard = scopeGuard(id)
  const book = getWork(id)
  const { job, platform, rest } = identify(normalize(text), book.jobs)
  if (platform) return platformPlan(id, today, platform, rest, guard)
  return employeePlan(id, today, book, job, rest, guard)
}
