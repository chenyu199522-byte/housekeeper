import type { User } from '../types'
import { plainText, redactAIText } from '../electron/backup-reading.mjs'
import type {
  AssistantEntryOperation,
  AssistantEntryPreview,
  AssistantEntryResult,
  getAssistantBatchResult,
} from './assistantEntry'
import { handleAssistantCommand } from './assistantEntryBridge'
import { submitLocalToolPlan, undoLocalToolEntry } from './assistantEntry'
import { archivableModules } from './assistantArchive'
import { enabledForAgent, agentNames } from './aiAgentAccess'
import { CURRENT_USER, getCurrentUserValue } from './currentUser'
import { storageKeyGeneration } from './storage'
import { canonicalJSON } from './ub-ledger/migration'
import { calendarDate, localDateKey } from './localDate'
import { cardFlowStateOf, flowNodes } from './cardFlowModel'
import { walletProducts } from './walletProducts'

type Step = AssistantEntryPreview['operations'][number]
type Payload = Parameters<typeof handleAssistantCommand>[1]['payload']
type BatchResult = ReturnType<typeof getAssistantBatchResult>
type Row = Record<string, unknown>
export interface ToolActionMetadata {
  module: string
  action: string
  summary: string
  details?: string
  auto: boolean
  risk?: boolean
  undo?: { kind: 'batch'; batchId: string }
}
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const stale = '当前资料、日期或预览已变化，请重新查询并预览。'
const uncertain = '无法核对本次保存回执。请先查看本机记录，勿重复提交。'
const invisible =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/

async function digest(value: unknown) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJSON(value)))
  return Array.from(new Uint8Array(buffer), (n) => n.toString(16).padStart(2, '0')).join('')
}

// Take a value snapshot before the first await. The model supplies neither a
// batch/confirmation envelope nor executable handlers. Official schemas and
// per-module guards still validate every operation, including nested fields.
function snapshot(input: unknown[]): AssistantEntryOperation[] {
  if (!Array.isArray(input) || !input.length || input.length > 200) throw Error('每次预览需要 1 至 200 项操作。')
  const raw = JSON.stringify(input, (key, value) => {
    if (
      ['__proto__', 'constructor', 'prototype'].includes(key) ||
      (typeof value === 'number' && !Number.isFinite(value)) ||
      (typeof value === 'string' && (invisible.test(value) || redactAIText(value) !== value)) ||
      (value != null && !['string', 'number', 'boolean', 'object'].includes(typeof value)) ||
      value === undefined
    )
      throw Error('操作包含不可见字符、凭据或无效字段，请重新生成。')
    return value
  })
  if (raw.length > 4 * 1024 * 1024) throw Error('本次操作过大，请分批预览。')
  const operations = JSON.parse(raw)
  for (const op of operations) {
    if (
      !object(op) ||
      typeof op.module !== 'string' ||
      typeof op.action !== 'string' ||
      !object(op.data) ||
      Object.keys(op).some((key) => !['module', 'action', 'id', 'data'].includes(key))
    )
      throw Error('助手只接受正式记录操作。')
    if (op.action === 'create' && op.id !== undefined) throw Error('新建记录请由本机分配编号。')
    if (op.module === 'journal' && op.data.content !== undefined) {
      if (
        typeof op.data.content !== 'string' ||
        !op.data.content.trim() ||
        /<[!?/a-z]|&(?:lt|gt|#(?:x[\da-f]+|\d+));/i.test(op.data.content)
      )
        throw Error('日记只接受非空纯文本，请去掉标记后预览。')
    }
  }
  return operations
}

// Lexical amount evidence only. Do not interpret instructions, pick records,
// infer exchange rates or add a currency conversion. One mention funds one
// input, including nested amounts and amounts expressed in integer cents.
const major = new Set([
  'amount',
  'targetAmount',
  'currentAmount',
  'balance',
  'minPayment',
  'totalIncome',
  'weeklyDriverBalance',
  'weeklyCumulative',
  'cashTipIncome',
  'tipIncome',
  'bonusIncome',
  'purchasePrice',
  'preRecoveredAmount',
  'energy',
  'wash',
  'toll',
])
const minorKey = (key: string) => key === 'cents' || key.endsWith('Cents')
function checkAmounts(text: string, operations: AssistantEntryOperation[]) {
  const amounts = new Map<number, number>()
  const source = text
    .normalize('NFKC')
    .replace(/[−–]/g, '-')
    .replace(/(?<!\d),/g, ' ')
    .replace(
      /\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?|\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?\s*(?:年|月|日|号|点|时|单|次|%)/g,
      ' ',
    )
  for (const token of source.matchAll(
    /(?<![\d.,+-])([+-]?)(?:[$€£¥]\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|[.,]\d|[eE][+-]?\d)/g,
  )) {
    const cents =
      (Number(token[2].replaceAll(',', '')) * 100 + Number((token[3] || '').padEnd(2, '0'))) *
      (token[1] === '-' ? -1 : 1)
    if (Number.isSafeInteger(cents)) amounts.set(cents, (amounts.get(cents) || 0) + 1)
  }
  function inspect(row: Row) {
    for (const [key, value] of Object.entries(row)) {
      if (object(value)) inspect(value)
      else if (Array.isArray(value)) value.filter(object).forEach(inspect)
      else if (typeof value === 'number' && (major.has(key) || minorKey(key))) {
        // These fields are independently verified by the official entry point.
        if (
          key === 'expectedAmountCents' ||
          (key === 'openingBalanceCents' && row.openingBalanceKnown === false && value === 0)
        )
          continue
        if (
          key === 'totalCents' &&
          Array.isArray(row.parts) &&
          row.parts.reduce((sum, r) => sum + r?.amountCents, 0) === value
        )
          continue
        const cents = minorKey(key) ? value : Math.round(value * 100)
        const count = amounts.get(cents)
        if (!count || !Number.isSafeInteger(cents) || (!minorKey(key) && Math.abs(value * 100 - cents) > 1e-7))
          throw Error('有金额无法逐笔对应本次输入。请用数字写明每一笔金额，最多两位小数。')
        amounts.set(cents, count - 1)
      }
    }
  }
  for (const op of operations) inspect(op.data)
}

// prettier-ignore
const actions:Record<string,string>={
  create:'新增',update:'修改',append:'追加',check:'勾选状态',classify:'归属标注','assign-payment-account':'补注付款卡',
  'correct-migrated-expense':'更正迁移费用',linkExpense:'关联扣款',unlinkExpense:'解除扣款关联',setup:'设置',record:'登记',
  markReceived:'确认到账',archive:'归档',restore:'恢复',setLinks:'替换关联',setPayoutChannel:'设置结算渠道',setLibraryArchived:'卡夹收起状态',
  recordOfferUse:'登记优惠使用',setBenefit:'登记权益',setWalletProfile:'修改卡片资料',linkWalletAccount:'关联账户',confirmWalletCard:'确认新卡',
  scheduleArrival:'预计回家',rescheduleArrival:'修改预计回家',cancelArrival:'取消预计回家'
}
// prettier-ignore
const labels:Record<string,string>={
  usedOn:'消费日期',spendCents:'实际消费',cardOfferId:'专属优惠',
  text:'内容',title:'标题',content:'正文',date:'日期',mood:'心情',start:'开始',end:'结束',description:'说明',location:'地点',
  isCompleted:'已完成',isChecked:'已勾选',completedAt:'完成时间',amount:'金额',amountCents:'金额',totalCents:'合计',type:'类型',
  name:'名称',status:'状态',author:'作者',notes:'备注',note:'备注',category:'类别',projectId:'项目',accountId:'账户',
  walletCardId:'付款卡',assetAccountId:'关联账户',fromAccountId:'转出账户',toAccountId:'转入账户',paymentAccountId:'扣款账户',assetDate:'入账日期',
  platform:'平台',tripCount:'订单数',points:'积分',vehicleId:'车辆',model:'车型',workTime:'工时',kind:'动作',at:'时刻',
  departedAt:'出门',arrivedAt:'回家',sleptAt:'睡觉',wokeAt:'起床',isRestDay:'休息日',totalIncome:'收入合计',cashTipIncome:'现金小费',
  weeklyDriverBalance:'司机余额',weeklyCumulative:'本周累计',tipIncome:'小费',bonusIncome:'奖励',time:'时间',count:'次数',
  frequency:'频率',scope:'范围',startDate:'起始日期',nextDate:'下次日期',dueDate:'到期日',items:'条目',itemId:'条目编号',reason:'原因',
  openingDate:'建档日期',openingBalanceCents:'期初金额',openingBalanceKnown:'期初金额已知',accountType:'账户类型',cardType:'卡种',
  active:'启用',inLibrary:'加入卡夹',archived:'已归档',opened:'开卡日期',walletProduct:'卡片产品',ownerConfirmed:'本人确认',
  product:'权益产品',benefitId:'权益',period:'适用周期',expectedRevision:'核对版本',used:'已使用',
  opening:'同时登记实际开户',periodRanges:'自定义期次',
  bill:'每月账单日',due:'每月还款日',uberTier:'Uber Pro 等级',debtCents:'消费欠款',remainingDueCents:'账单剩余应还',repaymentDay:'每月提醒日',creditLimitCents:'信用额度',
  rewardCycleCount:'考核期数',cycleBasis:'周期依据',statementDay:'账单截止日',cycleDebitCents:'借记卡消费门槛',cycleCreditCents:'信用卡消费门槛',
  transactionGoal:'合格交易笔数',transactionMode:'交易考核',transactionCycleBasis:'交易周期',transactionCycleCount:'交易考核期数',transactionStatementDay:'交易账单日',transactionDeadlineDays:'交易期限（天）',
  additionalConditions:'附加条件',additionalConditionsMetOn:'附加条件完成日',qualifyingTransactions:'合格交易',componentReceipts:'分项到账',depositBalances:'合格存款余额',
  sourceNote:'依据',months:'月数',anchor:'起算日',manualResult:'人工核对',bonusReceivedOn:'实收日期',bonusReceivedCents:'实收金额',bonusSettled:'按实收结清',promoRedeemedOn:'兑码日',
  depositHoldMonths:'持有月数',depositRestart:'重新计时',depositStartOffsetDays:'持有起始（开户后天数）',depositEndOffsetDays:'持有结束（开户后天数）',
  monthlyFee:'月费',feeMetric:'免月费依据',feeGoalCents:'免月费门槛',feeBasis:'月费周期',feeFreeCycles:'初始豁免期数',minHoldDays:'最低持有天数',
  repeatable:'可重复领奖',repeatAnchor:'重复奖励起算',repeatIntervalMonths:'冷却月数',expiresOn:'活动截止',startsOn:'活动开始',dd:'直存',deposit:'存款',cents:'金额',
  productName:'产品',bankName:'银行',bonusCents:'奖励',openedOn:'开户日期',offerId:'活动',qualifiedDirectDeposit:'合格直存',
  activityType:'活动类型',currency:'币种',requirements:'资格说明',rewardMode:'奖励方式',ddBonusCents:'基础奖励',
  ddAmountCents:'直存门槛',ddAmountMode:'直存计算方式',ddCount:'直存笔数',deadlineDays:'资格期限（天）',ddTargetDays:'直存内部目标（天）',
  depositGoalCents:'存款门槛',depositDeadlineAnchor:'进资起点',depositDeadlineDays:'进资期限（天）',depositHoldDays:'维持天数',
  depositHoldBasis:'维持起点',depositBonusCents:'存款奖励',depositRequiresDd:'存款奖励要求直存达标',
  payoutDays:'发放天数',payoutAnchor:'发放起点',payoutTiming:'发放时间',payoutDayUnit:'发放天数单位',
  targetAmount:'目标金额',currentAmount:'当前金额',balance:'余额',minPayment:'最低还款',dueDay:'还款日',pinned:'置顶',
  rate:'利率',alert:'提醒',repeat:'重复',color:'颜色',incomeClass:'收入大类',incomeType:'收入类型',businessType:'业务类型',
  affiliation:'单位',daysBefore:'提前天数',sound:'声音',affectedRecordIds:'受影响记录',odometers:'后续里程',incoming:'流入关联',outgoing:'流出关联',
  energy:'能源',wash:'洗车',toll:'路桥',stage:'流程阶段',mode:'模式',inFoldedGroup:'收起',tags:'标签',clear:'清除',
}
// prettier-ignore
const choices:Record<string,string>={expense:'支出',income:'收入',wake:'起床',sleep:'睡觉',depart:'出门',arrive:'到家',
  done:'完成',missed:'未完成',skipped:'跳过',independent:'独立补记',credit:'信用卡',debit:'借记卡',read:'已读',toread:'待读',
  glass:'玻璃',birthday:'生日',silent:'静音',tobuy:'待购',one:'仅本次',series:'整个系列',following:'本次及以后',cashback:'返现',interest:'利息',salary:'工资'}

const offerChoices: Record<string, Record<string, string>> = {
  uberTier: {blue:'蓝色',gold:'黄金',platinum:'白金',diamond:'钻石'},
  cycleBasis: {opening:'开户日',calendar:'自然月',statement:'账单周期',custom:'自定义'},
  transactionMode:{total:'累计',periodic:'按期'},
  feeMetric:{dd:'直存',debit:'借记卡消费',credit:'信用卡消费'},
  manualResult:{unknown:'待核实',met:'已满足',blocked:'不符合'},
  activityType: { one_time: '一次性', long_term: '长期' },
  rewardMode: { separate: '分项', combined: '合并' },
  ddAmountMode: { total: '累计', per_deposit: '每笔' },
  depositDeadlineAnchor: { opening: '开户日', redemption: '优惠码兑换日' },
  depositHoldBasis: { opening: '开户日', funded: '合格进资日' },
  payoutAnchor: { qualification: '达标日', opening: '开户日', qualification_month_end: '达标月末' },
  payoutTiming: { within: '期限内', after: '期限后' },
  payoutDayUnit: { calendar: '自然日', business: '工作日' },
}
function safe(value: string) {
  return redactAIText(value)
    .replace(/[\r\n\u2028\u2029]+/g, ' ↵ ')
    .replace(new RegExp(invisible.source, 'g'), '')
}
const recordId = (id: string) => safe(id.replace(/^assistant:ai-[\da-f]{56}([\da-f]{8}):/, '编号 $1/'))
function display(user: User, key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '空'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number')
    return minorKey(key) ? (value / 100).toFixed(2) : major.has(key) ? value.toFixed(2) : String(value)
  if (Array.isArray(value)) return value.length ? value.map((x) => display(user, key, x)).join('、') : '空列表'
  if (object(value))
    return (
      '〔' +
      Object.entries(value)
        .map(([k, v]) => (labels[k] || k) + ' ' + display(user, k, v))
        .join('，') +
      '〕'
    )
  const s = String(value)
  if (Object.hasOwn(offerChoices, key) && Object.hasOwn(offerChoices[key], s)) return offerChoices[key][s]
  if (
    ['type', 'kind', 'status', 'mode', 'scope', 'incomeType', 'accountType'].includes(key) &&
    Object.hasOwn(choices, s)
  )
    return choices[s]
  if (['sourceKey', 'bankActivityId', 'distinctBankReceiptKeys'].includes(key)) return '凭据 …' + safe(s.slice(-8))
  if (key === 'cover') return '封面图片'
  if (key === 'walletCardId') {
    const card=flowNodes(user,cardFlowStateOf(user)).find(n=>n.id===s)
    if(card) return safe(card.name)+' · '+safe(card.cardType||'银行卡')
  }
  const catalog = /accountId$/i.test(key)
    ? user.financeAccounts
    : key === 'category'
      ? user.financeCategoryDefinitions
      : key === 'projectId'
        ? user.financeProjects
        : undefined
  const name = catalog?.find((item) => item.id === s)?.name
  return name ? safe(name) + '（' + recordId(s) + '）' : /(?:[Ii]d|Ids)$/.test(key) ? recordId(s) : safe(s)
}

// Render the submitted fields, not an arbitrary model explanation or an entire
// original record. Preserve every patch value and show prior values for edits.
function review(user: User, op: AssistantEntryOperation, step: Step, index: number) {
  const { module, action, data } = op
  const before = step.before || {}
  const after = step.after || {}
  const wallet = module === 'flowNodes' && (action === 'setBenefit' || action === 'setWalletProfile' || action === 'recordOfferUse')
  const cards = wallet ? flowNodes(user, cardFlowStateOf(user)) : []
  const card = cards.find((n) => n.id === op.id)
  const uniqueCard = !!card && cards.filter((n) => n.name === card.name && n.cardType === card.cardType).length === 1
  const target =
    (card && [card.name, card.cardType, before.title].filter(Boolean).join(' · ')) ||
    before.title ||
    before.text ||
    before.name ||
    before.description ||
    before.productName ||
    before.model ||
    before.date
  const lines = [
    index +
      1 +
      '. ' +
      (agentNames[module] || module) +
      ' · ' +
      (actions[action] || action) +
      (target ? ' · ' + safe(String(target)) : '') +
      (op.id !== undefined && !uniqueCard ? '（' + recordId(String(op.id)) + '）' : ''),
  ]
  if(module==='taxAnnual'){
    const categories:Record<string,string>={report:'通常需申报',review:'待核实',rebate:'通常不计收入'}
    lines.push(after.year+' 年 · '+safe(data.name)+' · '+after.kind,
      '年度收入 '+after.currency+' '+(after.amountCents/100).toFixed(2),
      [after.form,after.status,categories[after.treatment]].join(' · '))
    if(data.note)lines.push('备注 '+safe(data.note))
    return lines
  }
  if(['cardPlans','cardInquiries','cardHistory'].includes(module)){
    const captions:Record<string,string>={name:'名称',date:'日期',bank:'银行',status:'进度',resultDate:'结果日',kind:'类型',method:'查询方式',bureau:'查询机构',product:'变更后产品',amount:'金额（USD）'}
    const labels:Record<string,string>={plan:'计划',pending:'审批中',approved:'获批',declined:'被拒',credit:'信用查询',bank:'银行查询',soft:'软查询',hard:'硬查询',unknown:'待核实',
      apply:'申请',approve:'获批',decline:'被拒',open:'开卡',close:'关卡',replace:'换卡',upgrade:'升级',downgrade:'降级',product:'转换产品',limit:'调整额度',
      fee:'年费',refund:'年费减免',retention:'挽留奖励',upgradeAward:'升级奖励到账',bonus:'开卡奖励到账'}
    for(const [key,title] of Object.entries(captions)){
      const show=(v:unknown)=>!v&&v!==0?'未填':(['status','method','kind'].includes(key)?labels[String(v)]:undefined)||safe(String(v))
      if(after[key]!=null||before[key]!=null)lines.push(title+' '+(action==='update'&&before[key]!==after[key]?show(before[key])+' → ':'')+show(after[key]))
    }
    if(module==='cardHistory')lines.push('目标信用卡 '+recordId(String(data.cardId)))
    lines.push('请核对本人记录。仅保存个人档案，不代办申请、发起查询或记入收支。')
    return lines
  }
  if(module==='pointRedemptions'){
    lines.push(safe(step.label)+' · '+after.date+' · 兑换 '+(-after.delta)+' '+safe(after.unit),
      '积分余额 '+before.points+' → '+after.points,'只登记已完成的兑换，不发起实际兑换，不影响现金收支。')
    return lines
  }
  if(module==='pointAccounts'){
    lines.push(safe(step.label)+' · '+(before?.points??'未登记')+' → '+(after.points??'未登记')+' '+safe(after.unit),'仅修改独立积分计划，不计入现金收支。')
    return lines
  }
  if(module==='appearance'){
    lines.push(safe(step.label))
    for(const key of ['base','narrow']){
      if (!data[key]) continue
      const names:Record<string,string>={title:'标题',heading:'小标题',body:'正文',table:'表格',value:'数值',control:'控件',auxiliary:'辅助',gap:'间距',padding:'内边距',margin:'外边距',width:'宽度',row:'行距',line:'行高',order:'顺序',split:'分栏',columns:'列数',height:'高度',size:'区域宽度'}
      for(const field of Object.keys(data[key]))lines.push((key==='base'?'常规':'窄窗')+' · '+(names[field]||field)+' '+(before[key]?.[field]??'继承')+' → '+(after[key]?.[field]??'继承'))
    }
    if(data.density!==undefined)lines.push('显示密度 '+(before.density??'继承')+' → '+(after.density??'继承'))
    return lines
  }
  if (module==='accounts' && action==='create') lines.push('加入资产与卡夹，可关联消费。不会自动生成交易。')
  if (module==='accounts' && action==='update' && 'remainingDueCents' in data)
    lines.push('仅补录本期账单，保留银行来源和消费流水。')
  if (action === 'recordOfferUse') {
    if (!uniqueCard) throw Error('卡片名称和类型不唯一，请到卡夹核对实际付款卡。')
    const p = after.progress
    lines.push('商家 ' + safe([before.merchantZh, before.merchant].filter(Boolean).join(' · ')))
    lines.push('仅登记优惠使用，确认前请核对付款卡、商家、消费日期和金额。')
    lines.push('本期达标次数 ' + before.progress.used + ' → ' + p.used +
      (p.remainingUses != null ? ' · 剩余 ' + p.remainingUses + ' 次' : ''))
    if (p.qualifyingCents)
      lines.push('累计未达标消费 $' + (p.qualifyingCents / 100).toFixed(2))
    if (p.cashCents !== before.progress.cashCents)
      lines.push('本期预计返现合计 $' + (p.cashCents / 100).toFixed(2))
    if (p.points !== before.progress.points) lines.push('本期预计积分合计 ' + p.points)
  }
  if (module === 'timeUsage' || module === 'events' || (module === 'cardFlow' && action === 'setup'))
    lines.push(safe(step.label))
  if (module === 'journal' && data.content !== undefined && action === 'update') {
    if (/<(?:img|video|audio|iframe|object|embed|attachment)\b/i.test(before.content || ''))
      throw Error('原日记含附件，请使用追加操作，或在日记页面核对后修改。')
    lines.push('将替换此篇日记的全部正文及原格式。')
  }
  if(module==='transactions' && data.walletCardId && !flowNodes(user,cardFlowStateOf(user)).find(n=>n.id===data.walletCardId)?.accountId)
    lines.push('首次用这张卡记账，保留原卡资料，期初金额待补。')
  if (module === 'flowNodes' && action === 'archive') lines.push('将移除流向节点和与它相连的流程。')
  if (data.ownerConfirmed) lines.push('确认保存即代表本人已核实以下内容。')
  if (action === 'setLinks') lines.push('所选方向的全部原有关联都将被替换。')
  if (module === 'countdowns' && data.pinned) lines.push('原有置顶将取消。')
  if (module === 'habits' && action === 'append') lines.push('这一天的习惯状态将按下方选择保存。')
  if (module === 'checklists' && action === 'check') {
    const item = before.items?.find((it: Row) => it.id === data.itemId)
    if (item) lines.push('条目 ' + safe(item.text) + ' · 原勾选 ' + (item.isChecked ? '是' : '否'))
  }
  const currency =
    action === 'setBenefit' || action === 'recordOfferUse' ||
    ['workIncome', 'workExpenses', 'weeklyCardIncome', 'settlements', 'vehicles'].includes(module)
      ? 'USD'
      : module.startsWith('reward')
        ? after.currency || before.currency || '活动币种'
        : user.currency || 'USD'
  const valueFor = (key: string, value: unknown) => {
    if (wallet && (key === 'walletProduct' || key === 'product'))
      return walletProducts.find((p) => p.key === value)?.name ?? display(user, key, value)
    return display(user, key, value) + (typeof value === 'number' && (minorKey(key) || major.has(key)) ? ' ' + currency : '')
  }
  for (const [key, value] of Object.entries(data)) {
    if (card && action === 'recordOfferUse' && key === 'cardOfferId' && value === before.cardOfferId) {
      lines.push('优惠编号末八位 ' + String(value).slice(-8))
      continue
    }
    if (card && action === 'setBenefit' && key === 'benefitId' && value === before.benefitId && before.title) continue
    if (key === 'openingBalanceCents' && data.openingBalanceKnown === false) {
      lines.push('期初金额未知')
      continue
    }
    if(module==='rewardDd' && key==='kind') {
      lines.push('类型 '+({dd:'直存',debit:'借记卡消费',credit:'信用卡消费'}[String(value)] || '待核对'))
      continue
    }
    const original = wallet && key === 'walletProduct' ? before.product :
      module === 'journal' && key === 'content' && before.content ? plainText(before.content) : before[key]
    const change =
      action !== 'append' && original !== undefined && value !== original ? valueFor(key, original) + ' → ' : ''
    lines.push((labels[key] || key) + ' ' + change + valueFor(key, value))
  }
  // These projections include effects beyond the requested fields, not arbitrary
  // hidden fields from the record (e.g. original bank evidence or a profile).
  for (const key of [
    'affectedRecordIds',
    'odometers',
    'incomeClass',
    'incomeType',
    'totalIncome',
    'cashTipIncome',
    'incoming',
    'outgoing',
  ]) {
    const value = after[key]
    if (value === undefined || (Array.isArray(value) && !value.length && !before[key]?.length)) continue
    if (data[key] === value || JSON.stringify(before[key]) === JSON.stringify(value)) continue
    lines.push('保存后 ' + (labels[key] || key) + ' ' + valueFor(key, value))
  }
  return lines.join('\n')
}

// Default to review for new or structurally broad mutations. Only an isolated
// archive with the built-in record archive is equivalent to hiding one item.
const ordinary = new Set([
  'todos',
  'checklists',
  'books',
  'habits',
  'events',
  'countdowns',
  'archives',
  'journal',
  'reminders',
  'transactions',
  'subscriptions',
  'goals',
  'budgets',
  'debts',
  'categories',
  'projects',
  'transfers',
  'calendarCategories',
  'archiveCategories',
  'archiveGroups',
  'countdownCategories',
  'workIncome',
  'weeklyCardIncome',
  'vehicles',
  'workExpenses',
  'timeUsage',
])
function freshBenefit({ data }: AssistantEntryOperation, { before, after }: Step) {
  // The official preview checked the exact product, period and revision, and
  // (if present) revalidated the issuer credit. checkAmounts also requires
  // the submitted amount to occur in the user's input, even for bank proof.
  if (
    !before ||
    !after ||
    before.kind !== 'amount' ||
    !Number.isSafeInteger(data.amountCents) ||
    data.amountCents <= 0 ||
    data.clear ||
    data.used !== undefined ||
    before.revision !== data.expectedRevision ||
    after.revision !== before.revision + 1 ||
    after.origin !== 'assistant' ||
    after.amountCents !== (before.amountCents ?? 0) + data.amountCents
  )
    return false
  if (after.evidence === 'bank')
    return !!after.sourceKey && !!after.transactionId && !before.sources?.some((s: Row) => s.key === after.sourceKey)
  return (
    after.evidence === 'owner' &&
    data.ownerConfirmed === true &&
    !before.origin &&
    !before.sources?.length &&
    before.amountCents === undefined
  )
}
function lowRisk(op: AssistantEntryOperation, step: Step, single: boolean) {
  const { module, action, data } = op
  if (action === 'recordOfferUse' || (module==='transactions' && data.walletCardId)) return false
  if (action === 'setBenefit') return single && module === 'flowNodes' && freshBenefit(op, step)
  if (action === 'archive') return single && archivableModules.has(module) && !module.startsWith('reward')
  if (action === 'setLibraryArchived') return single && module === 'flowNodes'
  if (module === 'timeUsage')
    return ['record', 'scheduleArrival', 'rescheduleArrival', 'cancelArrival', 'update'].includes(action)
  if (!ordinary.has(module) || !['create', 'update', 'append', 'check', 'classify'].includes(action)) return false
  if (
    (data.scope && data.scope !== 'one') ||
    data.count > 1 ||
    (module === 'events' && data.frequency && data.frequency !== 'none')
  )
    return false
  if (
    data.pinned ||
    data.active === false ||
    data.ownerConfirmed ||
    (data.isRestDay && action === 'update') ||
    data.distinctBankReceiptKeys ||
    data.affectedRecordIds ||
    step.after?.affectedRecordIds?.length > 1
  )
    return false
  if (action === 'update') {
    if ((module === 'journal' && data.content !== undefined) || (module === 'books' && data.notes !== undefined))
      return false
    if (module === 'transfers' && step.before?.distinctBankReceiptKeys?.length) return false
    if (module === 'transactions' && (step.before?.sourceDetails || (data.type && data.type !== step.before?.type)))
      return false
    if (module === 'workIncome' && (data.date || (data.platform && data.platform !== step.before?.platform)))
      return false
    if (Object.values(data).some((v) => v === null || v === '' || Array.isArray(v))) return false
  }
  return true
}

// The persistent activity list must not inherit the full temporary approval
// view. No free-form instructions, memo bodies, account IDs or bank captions.
function caption(module: string, value: unknown) {
  if (
    !['events', 'countdowns', 'books', 'habits', 'checklists'].includes(module) ||
    typeof value !== 'string' ||
    value.length > 42 ||
    !/^[\p{L}\p{M}\d 、，。·《》「」（）()!?！？]+$/u.test(value) ||
    /\d{4}|[a-z\d]{14}|密钥|密码|凭据|口令|验证码|账号|卡号|token|secret|passw|apikey/i.test(value) ||
    safe(value) !== value
  )
    return ''
  return value.trim()
}
function activity(
  user: User,
  ops: AssistantEntryOperation[],
  steps: Step[],
  preview: AssistantEntryPreview,
): ToolActionMetadata {
  const single = ops.length === 1
  const archive = single && ops[0].action === 'archive' && archivableModules.has(ops[0].module)
  const auto =
    preview.skipped === 0 &&
    preview.warnings.length === (archive ? 1 : 0) &&
    ops.every((op, i) => lowRisk(op, steps[i], single))
  const module = ops.every((o) => o.module === ops[0].module) ? ops[0].module : 'batch'
  const action = ops.every((o) => o.action === ops[0].action) ? ops[0].action : 'batch'
  const entries = ops.map(({ module, action, data }, i) => {
    const { before, after } = steps[i]
    const type = after?.type || before?.type
    const subject =
      module === 'transactions' && (type === 'expense' || type === 'income')
        ? choices[type]
        : module === 'timeUsage' && action === 'record' && Object.hasOwn(choices, data.kind)
          ? choices[data.kind]
          : agentNames[module] || '模块记录'
    const label =
      action === 'setBenefit'
        ? '登记卡片权益'
        : (actions[action] || '操作') + (action.endsWith('Arrival') || action === 'setWalletProfile' || action === 'recordOfferUse' ? '' : subject)
    const title =
      action === 'setBenefit'
        ? safe(after?.title ?? '')
        : action === 'setWalletProfile'
          ? walletProducts.find((p) => p.key === after?.product)?.name
          : caption(module, after?.title ?? before?.title)
    const date = [data.date, data.usedOn, data.at, data.start, data.nextDate, after?.date, before?.date].find(
      (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d)?$/.test(v),
    )
    const time = typeof data.time === 'string' && /^\d\d:\d\d$/.test(data.time) ? data.time : ''
    const unit =
      action === 'setBenefit' || action === 'recordOfferUse' || ['workIncome', 'workExpenses', 'weeklyCardIncome'].includes(module)
        ? 'USD'
        : module.startsWith('reward')
          ? after?.currency || before?.currency
          : user.currency || 'USD'
    const currency = typeof unit === 'string' && /^[A-Z]{3}$/.test(unit) ? ' ' + unit : ''
    const amounts = Object.entries(data)
      .filter(
        ([k, v]) =>
          typeof v === 'number' &&
          (major.has(k) || minorKey(k)) &&
          k !== 'expectedAmountCents' &&
          k !== 'openingBalanceCents',
      )
      .map(
        ([key, v]) =>
          (labels[key] || '金额') + ' ' + (minorKey(key) ? Number(v) / 100 : Number(v)).toFixed(2) + currency,
      )
    const amount = after?.amount ?? before?.amount
    if (!amounts.length && module === 'transactions' && typeof amount === 'number')
      amounts.push(amount.toFixed(2) + currency)
    return { label, detail: [label, title, date?.replace('T', ' '), time, ...amounts].filter(Boolean).join(' · ') }
  })
  const distinct = [...new Set(entries.map((e) => e.label))]
  const summary = single
    ? entries[0].label
    : distinct.slice(0, 3).join('、') + (distinct.length > 3 ? '等' : '') + '，共 ' + ops.length + ' 项'
  return {
    module,
    action,
    summary,
    details: entries.map((e) => e.detail).join('\n'),
    auto,
    risk: !auto,
    ...(preview.skipped < ops.length ? { undo: { kind: 'batch' as const, batchId: preview.batchId } } : {}),
  }
}

export async function undoToolBatch(userId: string, batchId: string): Promise<string> {
  if (!userId || !/^ai-[a-f0-9]{64}$/.test(batchId)) throw Error('缺少本机助手的原批次。')
  const generation = storageKeyGeneration(CURRENT_USER)
  const result = await undoLocalToolEntry(userId, batchId, (user, modules) => {
    if (user.id !== userId || getCurrentUserValue()?.id !== userId || storageKeyGeneration(CURRENT_USER) !== generation)
      throw Error(stale)
    if (modules.some((module) => !enabledForAgent(user, module))) throw Error('请先启用原模块再撤销。')
  })
  const receipt = await handleAssistantCommand(userId, {
    version: 1,
    id: crypto.randomUUID(),
    action: 'result',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    payload: { expectedUserId: userId, batchId },
  })
  if (
    !result.undone ||
    !('batch' in receipt) ||
    receipt.userId !== userId ||
    receipt.batch.batchId !== batchId ||
    !receipt.batch.undoneAt ||
    !receipt.batch.undoControl
  )
    throw Error('无法核对撤销回执，请先查看本机记录。')
  return ['已撤销并核对 ' + receipt.batch.applied + ' 项操作。', ...result.warnings.map(safe)].join('\n')
}

export async function previewToolActions(
  user: User,
  text: string,
  operations: unknown[],
  day: string,
  expectedRevision?: string,
): Promise<{ summary: string; metadata: ToolActionMetadata; commit: () => Promise<string> }> {
  if (!text?.trim()) throw Error('请先说明要记录的内容。')
  const owner = user.id
  const generation = storageKeyGeneration(CURRENT_USER)
  const expires = Date.now() + 10 * 60_000
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const ops = snapshot(operations)
  function guard() {
    const current = getCurrentUserValue()
    if (
      !owner ||
      current?.id !== owner ||
      storageKeyGeneration(CURRENT_USER) !== generation ||
      day !== localDateKey() ||
      zone !== Intl.DateTimeFormat().resolvedOptions().timeZone ||
      Date.now() >= expires
    )
      throw Error(stale)
    if (ops.some((op) => !enabledForAgent(current, op.module))) throw Error('对应模块未启用或不支持此操作。')
    return current
  }
  const command = (action: string, payload: Payload = {}) =>
    handleAssistantCommand(owner, {
      version: 1,
      id: crypto.randomUUID(),
      action,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      payload: { ...payload, expectedUserId: owner },
    })
  guard()
  const capabilities = await command('capabilities')
  if (
    !('mutations' in capabilities) ||
    ops.some(
      (op) =>
        !Object.hasOwn(capabilities.mutations, op.module) ||
        !Object.hasOwn(capabilities.mutations[op.module], op.action),
    )
  )
    throw Error('当前版本不支持该记录操作。')
  if (ops.some((op) => op.action === 'recordOfferUse')) {
    const evidence = text.normalize('NFKC')
    if (/比如|举例|例子|示例|假设|假如|如果|要是|打算|准备|计划|还没|没有|没买|没花|不要|别记|取消|退款|撤销|退货|\b(?:if|would|could|suppose|example|plan to|not|refund)\b/i.test(evidence) ||
        !/(?:消费|花了|花掉|花费|刷了|刷卡|付了|支付|买了|购买|用了|使用了|已用|\b(?:spent|purchased|bought|paid|used)\b)/i.test(evidence))
      throw Error('只接受本人已实际发生的消费，请确认卡片、商家、日期与实付金额。')
  }
  if(ops.some(op=>op.module==='cardHistory'&&['open','close'].includes(op.data.kind) ||
       op.module==='rewardOffers'&&op.data?.opening ||
       op.module==='rewardAccounts'&&op.action==='create'&&!op.data.historyOnly)) {
    const source=text.normalize('NFKC')
    const dates=new Set<string>()
    for(const [,year,month,date] of source.matchAll(/(?<!\d)(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})(?!\d)/g))
      dates.add([year||day.slice(0,4),month.padStart(2,'0'),date.padStart(2,'0')].join('-'))
    for(const [i,pattern] of [/今天|今日|today/i,/昨天|昨日|yesterday/i,/前天/].entries()){
      if(!pattern.test(source)) continue
      const d=calendarDate(day)
      d.setDate(d.getDate()-i)
      dates.add(localDateKey(d))
    }
    if(ops.some(op=>op.module==='cardHistory')){
      const op=ops[0]
      if(!dates.has(op.data.date)||/未开卡|还没|计划|打算|准备|如果|假设|以后|尚未|预计|取消操作|不要/.test(source)||
        !(op.data.kind==='open'?/开卡|opened/i:/关卡|销卡|closed/i).test(source))throw Error('请明确实际开卡或关卡事件以及发生的日期。')
    }else if(ops.some(op=>op.module==='rewardOffers'&&op.data?.opening&&!dates.has(op.data.opening.openedOn) ||
          op.module==='rewardAccounts'&&op.action==='create'&&!op.data.historyOnly&&!dates.has(op.data.openedOn)) ||
       /还没(?:有)?开户|尚未开户|未开户|打算开户|计划开户|准备开户|如果|假如|假设|明天开户/.test(source)||
       !/已.{0,14}开户|开户(?:日期|日|了|成功)|(?:今天|昨天|前天)开户|开了(?:户|账户)|开户[于在是为]|实际开户|[0-9日号]\s*开户|opened/i.test(source))
      throw Error('请确认已实际开户并给出开户日期。只登记活动时请省略 opening。')
  }
  checkAmounts(text, ops)
  // Same owner, local business date and resolved changes yield the same batch
  // even on a new invocation. Keep the original prompt out of the receipt.
  const batchId = 'ai-' + (await digest({ owner, day, operations: ops }))
  const batch = { version: 1, batchId, operations: ops }
  const raw = JSON.stringify(batch)
  const signature = await digest(batch)
  guard()
  const preview = await command('preview', { raw })
  const current = guard()
  if (
    !('planDigest' in preview && 'operations' in preview) ||
    preview.batchId !== batchId ||
    (expectedRevision !== undefined && preview.baseRevision !== expectedRevision)
  )
    throw Error(stale)
  const { baseRevision, planDigest, moneyDelta, alreadyApplied, skipped } = preview
  const issuedPlan = preview
  if (
    !alreadyApplied &&
    (preview.operations.length !== ops.length ||
      preview.operations.some((step, i) => step.module !== ops[i].module || step.action !== ops[i].action))
  )
    throw Error('预览操作不完整，请重新核对。')
  const targets = preview.operations.map(({ module, action, id }) => ({ module, action, id }))
  const verify = async () => {
    const result = await command('result', { batchId })
    if (!('batch' in result) || result.userId !== owner) throw Error(uncertain)
    const receipt: BatchResult = result.batch
    if (
      receipt.batchId !== batchId ||
      receipt.digest !== signature ||
      receipt.undoneAt ||
      receipt.targets?.length !== ops.length ||
      receipt.targets.some(
        (t, i) =>
          t.module !== ops[i].module ||
          t.action !== ops[i].action ||
          (!alreadyApplied && t.id !== targets[i].id) ||
          (!alreadyApplied && t.action === 'setWalletProfile' &&
            ['product','opened','bill','due','uberTier','revision'].some(key=>
              t.wallet?.[key] !== issuedPlan.operations[i].after?.[key])) ||
          (!alreadyApplied && t.action === 'recordOfferUse' &&
            ['cardOfferId','usedOn','spendCents','revision'].some((key) =>
              t.offerUse?.[key] !== issuedPlan.operations[i].after?.[key])) ||
          (!alreadyApplied &&
            t.action === 'setBenefit' &&
            [
              'product',
              'benefitId',
              'period',
              'date',
              'revision',
              'amountCents',
              'used',
              'origin',
              'evidence',
              'sourceKey',
              'transactionId',
            ].some((key) => t.wallet?.[key] !== issuedPlan.operations[i].after?.[key])),
      ) ||
      (!alreadyApplied &&
        (receipt.applied !== ops.length - skipped ||
          receipt.moneyDelta?.incomeCents !== moneyDelta?.incomeCents ||
          receipt.moneyDelta?.expenseCents !== moneyDelta?.expenseCents))
    )
      throw Error(uncertain)
    if(!alreadyApplied){
      for(const [i,op] of ops.entries()){
        if(op.module!=='transactions'||op.action!=='create'||!op.data.walletCardId)continue
        const expected=issuedPlan.operations[i].after?.assetAccountId
        const row=await command('query',{query:{module:'transactions',id:targets[i].id,limit:1}})
        if(!expected || !('total' in row) || row.total!==1 || row.records[0]?.assetAccountId!==expected ||
           row.records[0].type!=='expense'||row.records[0].amount!==op.data.amount)throw Error(uncertain)
      }
    }
    if(!alreadyApplied&&targets[0]?.module==='taxAnnual'){
      const expected=issuedPlan.operations[0].after!
      const row=await command('query',{query:{module:'taxAnnual',id:targets[0].id,date:expected.date,limit:1}})
      if(!('total' in row)||row.total!==1||!row.records[0]||
        ['id','year','currency','kind','amountCents','status','treatment','form','linked','adjusted'].some(key=>row.records[0][key]!==expected[key]))
        throw Error(uncertain)
    }
    return receipt
  }
  if (alreadyApplied) {
    await verify()
    guard()
    throw Error('本次操作已处理，已核对原批次回执，无需重复保存。')
  }
  // The archive projection contains only an ID and status. Obtain a precise
  // caption for an affected record, without reading the whole collection.
  const steps = [...preview.operations]
  for (const [i, step] of steps.entries()) {
    if (step.action !== 'archive' || !archivableModules.has(step.module)) continue
    const res = await command('query', { query: { module: step.module, id: step.id, limit: 1 } })
    guard()
    if (!('total' in res) || res.revision !== baseRevision || res.total !== 1 || res.records[0]?.id !== step.id)
      throw Error(stale)
    const { name, title, text, date, description, amount, type } = res.records[0]
    steps[i] = { ...step, before: { ...step.before, name, title, text, date, description, amount, type } }
  }
  const summary = [
    '待确认 · 共 ' + ops.length + ' 项',
    ...ops.map((op, i) => review(current, op, steps[i], i)),
    ...(moneyDelta && (moneyDelta.incomeCents || moneyDelta.expenseCents)
      ? [
          '账本变动（' +
            (current.currency || 'USD') +
            '） · 收入 ' +
            (moneyDelta.incomeCents / 100).toFixed(2) +
            ' · 支出 ' +
            (moneyDelta.expenseCents / 100).toFixed(2),
        ]
      : []),
    ...(skipped ? ['其中 ' + skipped + ' 项状态未变，将跳过。'] : []),
    ...preview.warnings.map((w) => '请核对 · ' + safe(w)),
  ].join('\n\n')
  // Never truncate an approval view. A shorter batch is safer than a hidden tail.
  if (summary.length > 50000) throw Error('完整预览过长，请分批提交。')
  let pending: Promise<string> | undefined
  async function save() {
    guard()
    const result = await submitLocalToolPlan(issuedPlan, guard, () => command('commit', { raw, baseRevision, planDigest }))
    if (!('applied' in result) || result.batchId !== batchId || result.applied + result.skipped !== ops.length)
      throw Error(uncertain)
    const saved: AssistantEntryResult = result
    try {
      await verify()
    } catch {
      throw Error(uncertain)
    }
    return [
      '已核对保存回执 · 写入 ' +
        saved.applied +
        ' 项' +
        (saved.skipped ? '，跳过 ' + saved.skipped + ' 项' : '') +
        '。',
      ...saved.warnings.map(safe),
    ].join('\n')
  }
  return { summary, metadata: activity(current, ops, steps, preview), commit: () => (pending ??= save()) }
}
