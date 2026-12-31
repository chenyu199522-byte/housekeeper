import type { User } from '../types'
import { enabledForAgent, agentNames } from './aiAgentAccess'
import { handleAssistantCommand } from './assistantEntryBridge'
import { CURRENT_USER, getCurrentUserValue } from './currentUser'
import { storageKeyGeneration } from './storage'
import { localDateKey, validDate } from './localDate'
import { getWork } from './workIncomeStore'
import { walletProducts } from './walletProducts'
import { walletProductKey } from './walletCardType'

export type Row = Record<string, any>
type Contract = { fields: string[]; required: string[] }
type ReadSpec = { fields: string[]; filters: string[] }
const work: Record<string, ReadSpec> = {
  workJobs: { fields: ['id', 'name', 'kind', 'archived'], filters: ['query', 'limit', 'offset'] },
  workEntries: {
    fields: ['id', 'jobId', 'date', 'title', 'gross', 'cost', 'net', 'received', 'due', 'minutes', 'status'],
    filters: ['query', 'date', 'from', 'to', 'limit', 'offset'],
  },
}
export function ensure(condition: unknown, msg: string): asserts condition {
  if (!condition) throw Error(msg)
}
export const object = (o: unknown): o is Row => !!o && typeof o === 'object' && !Array.isArray(o)
const privateKey =
  /^(?:userId|sourceId|sourceKey|secret|apiKey|bankId|credential|password|cardNumber|key|sources|officialSources|phone|email|cover|url|sourceUrl|docUrl|reasoning)$/i
const identity =
  /^(?:id|fromAccountId|toAccountId|from|to|nodeIds|incoming|outgoing|disabledPayoutChannels|[a-zA-Z]+Id)$/
export const secret =
  /(?:sk-[\w-]{12,}|enc\$\S+|bearer\s+\S+|(?:api[\s_-]*key|password|密码|口令|token|验证码|卡号|安全码|cvv|cvc|密钥)\s*[:=：为是]?\s*[a-zA-Z0-9_-]{3,}|(?:\d[ -]?){13})/i
export function scrub(data: string) {
  return (secret.test(data.normalize('NFKC')) ? data.normalize('NFKC') : data)
    .replace(new RegExp(secret.source, 'ig'), '[已隐藏]')
    .replace(/\b(?:\d[ -]?){9,12}\b/g, '[已隐藏]')
    .replace(/[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[已隐藏]')
}
const can = (u: User, m: string) => enabledForAgent(u, m) && !['archivedItems'].includes(m)

// References identify *records*, not raw values. Only views of the same
// underlying record share a namespace (e.g. daily earnings and their costs).
const links: Record<string, string> = {
  vehicleId: 'vehicles',
  projectId: 'projects',
  jobId: 'workJobs',
  offerId: 'rewardOffers',
  dailyId: 'workIncome',
  assetAccountId: 'accounts',
  walletCardId: 'flowNodes',
  originalWalletCardId: 'flowNodes',
  linkedNodeId: 'flowNodes',
  fromAccountId: 'accounts',
  toAccountId: 'accounts',
  paymentAccountId: 'accounts',
  energyPaymentAccountId: 'accounts',
  sessionId: 'timeUsage',
  restId: 'timeUsage',
  planId: 'arrivalPlans',
  benefitId: 'benefits',
  itemId: 'items',
  transactionId: 'transactions',
  matchedTransactionId: 'transactions',
  matchTransactionId: 'transactions',
  unlinkTransactionId: 'transactions',
  merchantId: 'flowNodes',
  from: 'flowNodes',
  to: 'flowNodes',
  nodeIds: 'flowNodes',
  incoming: 'flowNodes',
  outgoing: 'flowNodes',
  disabledPayoutChannels: 'flowNodes',
  channelId: 'flowNodes',
  bankActivityId: 'flowActivity',
}
function referenceKind(module: string, key: string, parent: string, action: string) {
  if (key === 'id') {
    if (parent === 'benefits' || parent === 'items' || parent === 'depositBalances' || parent === 'qualifyingTransactions') return parent
    if (parent === 'arrivalPlan') return 'arrivalPlans'
    if (module === 'cardFlow')
      return action === 'markReceived' ? 'flowRecords' : action === 'restore' ? 'archivedFlowGroups' : 'flowGroups'
    if (action === 'restore' && module === 'flowNodes') return 'archivedFlowNodes'
    if (action === 'restore' && module === 'settlements') return 'archivedSettlements'
    if (module === 'walletCards') return 'flowNodes'
    if (module === 'workExpenses') return 'workIncome'
    return module
  }
  if (module === 'pointRedemptions' && key === 'accountId') return 'pointAccounts'
  if (module === 'cardHistory' && key === 'cardId') return 'cardEligibility'
  if (module === 'walletOfferUsage' && key === 'nodeId') return 'flowNodes'
  if (module === 'flowNodes' && action === 'recordOfferUse' && key === 'cardOfferId') return 'walletOfferUsage'
  if (key === 'recordId' && module === 'flowActivity') return 'flowRecords'
  if (key === 'accountId') return module === 'rewardDd' || module === 'rewardAccounts' ? 'rewardAccounts' : 'accounts'
  if (key === 'groupId') return module === 'archives' ? 'archiveGroups' : 'flowGroups'
  if (key === 'category' || key === 'expectedCategory')
    return module === 'archives' ? 'archiveCategories' : module === 'countdowns' ? 'countdownCategories' : 'categories'
  if (key === 'type' && module === 'events') return 'calendarCategories'
  if (key === 'mood' && module === 'journal') return 'journalMoods'
  return links[key] || key
}
export function referenceTable() {
  const refs = new Map<string, { value: unknown; type: string }>(),
    reverse = new Map<string, string>()
  const issue = (v: unknown, type: string) => {
    const token = JSON.stringify([type, v])
    if (!reverse.has(token)) {
      const key = '@r' + (refs.size + 1)
      reverse.set(token, key)
      refs.set(key, { value: v, type })
    }
    return reverse.get(token)
  }
  function map(v: any, k = '', inbound = false, depth = 0, module = '', parent = '', action = ''): any {
    ensure(depth < 10, '工具参数嵌套过深。')
    if (v === null || v === undefined || v === '') return v
    if (Array.isArray(v)) {
      // Top-level groups are complete. A partial list of links or habit dates
      // could otherwise be mistaken for the complete set and replace real data.
      ensure(inbound || depth === 0 || v.length <= 50, '所选字段包含超过 50 项明细，请缩小范围、减少字段或使用汇总。')
      return v.map((x) => map(x, k, inbound, depth + 1, module, parent, action))
    }
    if (object(v)) {
      const out: Row = Object.create(null)
      for (const [key, value] of Object.entries(v)) {
        ensure(!['__proto__', 'constructor', 'prototype'].includes(key), '参数不受支持。')
        if (inbound || !privateKey.test(key)) out[key] = map(value, key, inbound, depth + 1, module, k, action)
      }
      return { ...out }
    }
    const dateFilter =
      inbound && !action && depth === 1 && (k === 'from' || k === 'to') && typeof v === 'string' && validDate(v)
    const labelRef =
      inbound &&
      typeof v === 'string' &&
      v.startsWith('@r') &&
      (k === 'category' ||
        k === 'expectedCategory' ||
        (module === 'events' && k === 'type') ||
        (module === 'journal' && k === 'mood'))
    if ((identity.test(k) && !dateFilter) || labelRef) {
      const type = referenceKind(module, k, parent, action)
      if (!inbound) return issue(v, type)
      const ref = typeof v === 'string' ? refs.get(v) : undefined
      // These two read filters explicitly support both a finance account and
      // its flow node. Do not extend the alias to account writes or other views.
      const flowFilter =
        !action && depth === 1 && k === 'accountId' && (module === 'flowActivity' || module === 'flowRecords')
      ensure(
        ref && (ref.type === type || (flowFilter && ref.type === 'flowNodes')),
        '请先查询并选择对应模块的实际记录，不能猜测编号。',
      )
      return ref.value
    }
    if (!inbound && typeof v === 'string') return scrub(v.length > 2500 ? v.slice(0, 2500) + '…' : v)
    return v
  }
  return {
    mask: (v: any, module = '') => map(v, '', false, 0, module),
    resolve: (v: any, module = '') => map(v, '', true, 0, module, '', v?.action || ''),
  }
}
const pick = (row: Row, fields: string[]) =>
  Object.fromEntries(fields.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]))
const sumFields =
  /^(?:amount|amountUsd|ledgerAmount|gross|cost|net|received|due|minutes|workMinutes|tripCount|points|totalIncome|baseIncome|bonusIncome|tipIncome|cashTipIncome|energyUsd|tollUsd|washUsd|workMiles|amountCents|bonusCents|energyCost|tollCost|paymentAmount|receivedAmount)$/
export function totals(rows: Row[], field: string, group?: string) {
  ensure(
    sumFields.test(field) &&
      (!group || /^(date|type|category|platform|status|kind|incomeType|workDate|businessType)$/.test(group)),
    '请选择可合计的数值和分组。',
  )
  const result = new Map<string, { count: number; sum: number; missing: number }>()
  const scale = /Cents$/.test(field) ? 1 : 100
  for (const row of rows) {
    const label =
      (group && group !== 'type' && row.type ? row.type + ' · ' : '') +
      (group ? String(row[group] ?? '未提供') : '合计')
    const bucket = result.get(label) ?? { count: 0, sum: 0, missing: 0 }
    const x = row[field]
    if (!Number.isFinite(x)) bucket.missing++
    else {
      bucket.sum += Math.round(x * scale)
      bucket.count++
    }
    ensure(Number.isSafeInteger(bucket.sum), '金额超出可核算范围。')
    result.set(label, bucket)
  }
  return Array.from(result, ([group, r]) => ({ group, ...r, sum: r.count ? r.sum / scale : null }))
}
// Only public catalog entries. A card nickname or issuer is never a product binding.
const walletCatalog = walletProducts
  .map((p) => p.key + '=' + p.name + (p.type === 'credit' ? '（信用卡）' : '（借记卡）'))
  .join('、')
function resolveWalletProduct(op: Row) {
  if (!(op.module === 'flowNodes' && op.action === 'setWalletProfile' ||
        op.module === 'accounts' && op.action === 'create') || !object(op.data)) return op
  const name = op.data.walletProduct
  if (typeof name !== 'string' || walletProducts.some((p) => p.key === name)) return op
  const product = walletProductKey(name)
  ensure(product, '没有唯一匹配的卡片产品，请核对完整产品名。')
  // Keep the queried card reference, revision and owner confirmation. The official
  // preview will also reject a credit/debit mismatch before a write can take place.
  return { ...op, data: { ...op.data, walletProduct: product } }
}
const hints: Record<string, string> = {
  cardEligibility:'只读。开卡日期、冷却期及本机 5/24 试算不能代替发卡行结果。不要推定开卡、资格和限制。',
  cardPlans:'只记计划及申请进度。status=plan/pending/approved/declined。date 为计划日或实际申请日，后者不能推断。resultDate 可选，仅审批后。先查重，逐条预览，需本人确认 ownerConfirmed=true。update 须带原 id 及 expectedDate。不可同时建卡、入账或写历史。',
  cardInquiries:'仅登记已发生的查询。kind=credit 信用查询，bureau 可为 Experian/Equifax/TransUnion，method=hard/soft/unknown。kind=bank 银行查询，bureau 可为 ChexSystems/Early Warning Services，不写 method。未知机构留空。先查重，需本人确认 ownerConfirmed=true，逐条预览，update 须带原 id 及 expectedDate。',
  cardHistory:'信用卡事件。cardId 来自 cardEligibility.id，先查重，需本人确认 ownerConfirmed=true，逐条预览。update 需原事件 id、原 kind、expectedDate。kind=apply/approve/decline/open/close/replace/upgrade/downgrade/product/limit/fee/refund/retention/upgradeAward/bonus。升降级或转换必填 product。金额 amount 按 USD。仅实际开卡同步卡夹日期，关卡进入已关卡，不建卡不记账，不更改 5/24 设置。',
  rewardOffers:
    '只登记活动用 rewardOffers.create，不新增账户、直存或收款。本人明确已经开户并提供实际日期才可同时附 opening:{openedOn,ownerConfirmed:true,name?,promoRedeemedOn?}，自动建立首个活动账户，无需再建 rewardAccounts。金额字段为整数分。activityType=one_time 开户或 long_term 长期。ddAmountMode=total 累计或 per_deposit 每笔。普通非周期开户活动的 deadlineDays 是从开户日起算的官方期限，分期或特殊活动要核对周期规则，ddTargetDays 仅为直存内部目标。rewardMode=separate 分项（须有 ddBonusCents 和 depositBonusCents）或 combined 合并。depositGoalCents 为合格存款，depositDeadlineDays 的起点 depositDeadlineAnchor=opening 开户或 redemption 兑码。depositHoldDays 维持天数从存入起算用 depositHoldBasis=funded。depositRequiresDd=true 指存款奖励要求直存达标。payoutAnchor=qualification 达标或 opening 开户，payoutTiming=within 期限内或 after 之后，payoutDayUnit=calendar 自然日或 business 工作日。只填用户明确的条件，未给的日期或金额不推断。rewardCycleCount 期内各期累计 DD、借记卡及信用卡消费分别用 ddAmountCents、cycleDebitCents、cycleCreditCents，cycleBasis=opening/calendar/statement/custom。账单周期需 statementDay，不与 ddCount 混用。月费条件 feeMetric=dd/debit/credit。合格交易 transactionGoal 按 transactionMode=total 或 periodic，后者用 transactionCycleBasis=opening/calendar/statement、transactionCycleCount、transactionStatementDay。存款持有天数与 depositHoldMonths 互斥。开户日起区间用 depositHoldBasis=opening 和 depositStartOffsetDays、depositEndOffsetDays。其他条件写 additionalConditions，payoutAnchor 也支持 qualification_month_end。',
  rewardRules: '已有活动使用 offerId。kind=current_account/account_history/bonus_history/membership_history/calendar_limit/household_limit/lifetime_limit/other。description 为原条件，回溯月份 months，anchor=open/close/bonus。manualResult=unknown，只有本人明确核实后才填 met/blocked。',
  rewardAccounts: '只有本人确已开户方可用原 offerId 和实际 openedOn 登记。按 offerId 查询，自定义周期按 periodRanges:{"0":{"start":"YYYY-MM-DD","end":"YYYY-MM-DD"}} 从第 0 项起按期更新，未列项保留。periods 是普通分期的起止、DD、借记和信用消费、达标日；ally300 是专用进度。追加合格存款余额用 depositBalances:[{date,amountCents,note}]，合格交易用 qualifyingTransactions:[{date,note}]，已有项修改带原 id 引用。附加条件完成日 additionalConditionsMetOn。实际到账才记 bonusReceivedOn 和 bonusReceivedCents，分项到账仅填 componentReceipts:{dd:{date,cents},deposit:{date,cents}} 中已到账的项。按实际金额结清只能单独更新 bonusSettled=true，不补记第二笔收入。',
  rewardDd: '用 rewardAccounts 的 accountId，实际日期 date、实付整数分 amountCents、依据 sourceNote。kind=dd 直存、debit 借记消费、credit 信用消费。仅已核实的 ALLY300 直存使用 qualifiedDirectDeposit=true。别再创建一笔消费或收入。',
  rewardEntries: '长期活动的实际到账净收益用 kind=earning。存取款保留历史。兼职使用 rewardTasks，不要再创建明细或财务流水。',
  rewardTasks: '兼职挂在 activityType=long_term、activityGroup=jobs 的原平台下。按 offerId 和 reference 先查，只有实收才填写 receivedOn、receivedCents（总回款分）；costCents 是成本，feeCents 是另付手续费，系统计算净收益。预计仅写 expectedCents。',
  workJobs: '固定工资 salary、计时 hourly、自由职业 studio、个体经营 business、销售提成 sales、自定义 custom 均用 work_template 登记今天已有工作的单条记录。采购、项目和订单不可改记成财务流水。driver 平台日报走 workIncome。',
  workEntries: '按 jobId 对应 workJobs 的工作。只读工资、项目、进销、提成和自定义记录，新增用 work_template，平台日报另查 workIncome。',
  pointRedemptions:'只登记本人已完成的积分或里程兑换。先查 pointAccounts 取 accountId 和 expectedPoints，再按 accountId、date 查本表有无同笔记录。单独 create，date 为实际兑换日，points 正数，ownerConfirmed=true 须本人已确认。查回 delta 为负数与余额。不能用校准代替兑换，不操作银行或现金。',
  pointAccounts:'兑换请用 pointRedemptions。只管理积分里程。points 已含 includedEstimate。先查重，新增独立计划 create，code 从 mr ur citi capital hilton marriott ihg hyatt delta aa united southwest 选择。date 当天，points 本人给出的当前总额，未知省略。校准独立计划用 update，须无关联卡与待估，expectedPoints 取回读原值，points 是新总额，date 当天，本人明确核对后 ownerConfirmed=true。单独预览。现金返现禁止写入。',
  taxAnnual:'date 选所属自然年，例如 2025-01-01。先查本年，amountCents 为已合并来源的年度分值。只补录本人确认且没有现有记录的来源。逐条 create，不传 id。必填 date、name、kind（银行奖励/工资/平台收入/利息/活动奖励/返现/其他收入）、amountCents 非负整数分、currency 当前账本币种及 ownerConfirmed=true。可选 form（待确认/W-2/1099-INT/1099-K/1099-NEC/1099-MISC/1099-DIV/其他/不适用）、status（已收到/未收到/待核对/不适用）、treatment（report/review/rebate）、note。勿填证件号、纳税识别号或账号。不新建交易，不推断应缴税。',
  appearance:'显示密度、字号和模块布局。先按页面或板块名 query，取 id 引用与 controls 范围。update 仅填变更项，base 常规，narrow 窄窗，如 {"narrow":{"body":15,"value":18}}。null 取消单项覆盖。density 仅整页或全局 auto/compact/comfortable/custom。单独预览，确认后生效。',
  countdowns:
    '定点提醒用 countdowns。date 是事件日，time 是事件时刻。用户指定提醒时刻时务必另传 alert，例如当天 09:00 提醒用 {"time":"09:00","alert":{"daysBefore":0,"time":"09:00","count":1,"sound":"glass"}}。daysBefore 可选 0/1/2/3/7/14/30/90/180，count 为 1 或 3，sound 为 glass/birthday/silent。仅登记应用内提醒，不能保证系统通知送达。',
  cardFlow:
    'markReceived 用 flowRecords.id，其余修改或归档用 flowRecords.groupId，恢复用 archivedFlowGroups.id。parts 的 from 和 to 均来自 flowNodes.id。',
  events: 'start,end 本地 YYYY-MM-DDTHH:mm。可选 type 默认为 personal。',
  vehicles: '车辆名称字段为 model。查询最少字段 id 和 model。',
  transactions:
    '普通账目 type=income/expense，amount 主币单位，account 使用 assetAccountId。不要把平台日报再记成一笔。指定卡片消费先查 walletCards，精确唯一匹配后用 walletCards.id 作 walletCardId。未关联账户也可用，首次消费将沿用原卡开通手动记账。直接指定资金账户时用 accounts.id 作 assetAccountId。两字段互斥，不得漏卡记成无账户支出。category 用系统代码 food 食品及杂货。明确餐饮或美国超市先选同名类别，若无，用 food 并按实际补 tags 中的餐饮或美国超市，不能猜测高倍积分或支付方式、transport 交通、utilities 水电、entertainment 娱乐、salary 工资、investment 投资、other 其他。其他类先查 categories 的 id 与 name，使用 @r 引用。汇总时不能用 type 筛选，已自动按 type 分组。',
  walletOfferUsage: '用 walletCards.id 填 nodeId，query 查中英文店名，date 填消费日期后核对该期 progress、rule 与限制。只在本人明确实际消费时按卡、商家、有效期、规则和未用额度核实唯一优惠。缺信息或多条时先问。口述消费只生成待确认预览，不代表到账。禁止假设、示例、计划、猜测或重复登记。记录前请 describe flowNodes。',
  walletCards: '普通消费用 transactions.create 的 walletCardId 引用当前 id。信用卡和借记卡均可，无需先建账户或重加原卡。专属优惠使用查 walletOfferUsage。修改已有卡先查卡片的 id、cardType、revision、product。用 flowNodes 修改。登记福利须按使用日期查询 benefits，原样使用对应 benefits.id、period 与 product。amountCents 单位为分，按月区分已用总额。产品名请按产品表展示。productMatch=name 表示仅按原卡名识别，specified 表示已指定。大通蓝宝石商业卡、大通商业蓝宝石卡或 Chase Sapphire Reserve for Business 对应 sapphireBusiness，个人 Preferred 对应 sapphire。',
  workIncome:
    '平台 uber,uber_eats,lyft,doordash。totalIncome 含平台小费，现金小费另列，单位美元。日报按原有业务同步，不能再登记同一收入。车辆不明确先查 vehicles(id,model)。单一默认车辆可省略 vehicleId。',
  timeUsage:
    'record kind=depart/arrive/sleep/wake。at 为本地日期T时间。独立起床才带 mode=independent。预计回家须先查 timeUsageStatus，scheduleArrival 的 id=sessionId，data.at 取未来时间。',
  habits: 'append 用 date 与 status=done/skipped/missed。',
  journal: 'content 纯文本。已有日记使用 append，原文不得默改。',
  books: 'status=tobuy/toread/read。',
  subscriptions: 'type=income/expense，frequency=weekly/monthly/yearly。',
  flowNodes: '记录本人确认的专属优惠使用仅用独立 recordOfferUse 操作。id 取 walletCards.id，data.cardOfferId 取该卡 walletOfferUsage.id，expectedRevision 取 cardRevision，usedOn 为消费日，spendCents 填实际消费美元的整数美分，ownerConfirmed=true 表示提交前须本人核实消费及优惠。仅预览，不能添加收支、到账或代领。卡夹新增用 add_card；stage=bank/wallet/merchant/channel/off。已有卡绑定使用 setWalletProfile，walletProduct 填产品表的等号左侧代码。按原卡 id、卡种及本人确认的具体产品核对，不按发卡行猜。卡号与尾号不要写入。setWalletProfile 也可单独修改每月账单日 bill 或还款日 due（1–31），以及本人选择的 Uber Pro Card 等级 uberTier=blue/gold/platinum/diamond。用卡片 revision 填 expectedRevision，附本人确认 ownerConfirmed=true 与 reason。',
  accounts: 'accountType=credit/debit。信用卡 openingBalanceCents 是期初可用额度，0 表示已用尽，不能从总额度推算。余额未知用 openingBalanceKnown=false、openingBalanceCents=0。先查指定卡的 name/accountType/dueDate/remainingDueCents/debtCents/billSource，再用原 id 更新。dueDate 是本期还款日期，remainingDueCents 是本期账单剩余应还，debtCents 是消费欠款，repaymentDay 是每月提醒日。只补缺失的银行字段，不能改银行原始记录。补录账单不生成收支。',
}
export async function getAgentRecords(user: User, day: string, signal: AbortSignal, allowJournal = true) {
  const refs = referenceTable(),
    generation = storageKeyGeneration(CURRENT_USER)
  const guard = () => {
    signal.throwIfAborted()
    const live = getCurrentUserValue()
    ensure(
      live && live.id === user.id && storageKeyGeneration(CURRENT_USER) === generation && localDateKey() === day,
      '资料或日期已经变化，请重新发起。',
    )
    return live
  }
  const run = async (action: string, query?: Row) => {
    guard()
    const res: any = await handleAssistantCommand(user.id, {
      action,
      version: 1,
      id: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 30000).toISOString(),
      payload: { expectedUserId: user.id, query },
    })
    guard()
    return res
  }
  const caps = await run('capabilities')
  const reads: Record<string, ReadSpec> = { ...caps.queryModules, ...work }
  const writes: Record<string, Record<string, Contract>> = caps.mutations
  const active = guard()
  const modules = [...new Set([...Object.keys(reads), ...Object.keys(writes)])].filter(
    (k) => can(active, k) && (allowJournal || !['journal', 'journalMoods'].includes(k)),
  )
  const catalog = modules
    .map(
      (m) =>
        m +
        '(' +
        (agentNames[m] || '扩展') +
        ')' +
        (!reads[m] ? '仅操作' : !Object.keys(writes[m] || {}).length ? '只读' : ''),
    )
    .join(' ')
  function check(m: string) {
    ensure(modules.includes(m) && can(guard(), m), '该模块未开启或不属于可用工具。')
  }
  function describe(names: string[]) {
    ensure(Array.isArray(names) && names.length > 0 && names.length <= 10, '每次查询 1 到 10 个模块的能力。')
    return names.map((module) => {
      check(module)
      const q = reads[module]
      return {
        module,
        read: q ? { fields: q.fields.filter((k) => !privateKey.test(k)), filters: q.filters } : undefined,
        write: writes[module],
        hint: hints[module],
        ...((module === 'flowNodes' || module === 'walletCards' || module === 'accounts') && { walletProducts: walletCatalog }),
      }
    })
  }
  let revision: string | undefined
  async function queryPage(m: string, q: Row) {
    const local = Object.hasOwn(work, m)
    const r = await run(local ? 'status' : 'query', local ? undefined : { ...q, module: m })
    if (revision !== undefined) ensure(r.revision === revision, '资料在查询期间已变化，请重新发起。')
    revision = r.revision
    if (!local) return r as { records: Row[]; total: number }
    const b = getWork(user.id),
      all: Row[] = m === 'workJobs' ? b.jobs : b.rows
    const rows = all.filter(
      (x) =>
        (!q.query || String(x.title || x.name).includes(q.query)) &&
        (!q.date || x.date === q.date) &&
        (!q.from || x.date >= q.from) &&
        (!q.to || x.date <= q.to),
    )
    return { records: rows.slice(q.offset, q.offset + q.limit), total: rows.length }
  }
  async function query(item: Row) {
    const { module: m, view = 'rows', fields, filters = {}, sum, groupBy } = item
    check(m)
    const spec = reads[m]
    ensure(spec && object(filters) && ['rows', 'count', 'totals'].includes(view), '该查询格式不受支持。')
    ensure(
      Object.keys(filters).every((k) => spec.filters.includes(k)),
      '仅使用已公布的筛选字段。',
    )
    ensure(
      fields === undefined ||
        (Array.isArray(fields) &&
          fields.length <= 24 &&
          fields.every((k) => spec.fields.includes(k) && !privateKey.test(k))),
      '请求了未开放字段，请只选必要字段。',
    )
    const f = refs.resolve(filters, m)
    if (Object.hasOwn(work, m)) {
      ensure(
        f.query === undefined || (typeof f.query === 'string' && !!f.query.trim() && f.query.length <= 500),
        '查询文本无效。',
      )
      ensure(
        ['date', 'from', 'to'].every((k) => f[k] === undefined || (typeof f[k] === 'string' && validDate(f[k]))) &&
          !(f.date && (f.from || f.to)) &&
          !(f.from && f.to && f.from > f.to),
        '查询日期无效。',
      )
    }
    const offset = f.offset ?? 0,
      limit = f.limit ?? 10
    ensure(
      Number.isInteger(limit) && limit >= 1 && limit <= 100 && Number.isInteger(offset) && offset >= 0,
      '分页范围无效。',
    )
    const take = view === 'rows' ? Math.min(limit, 25) : 100
    const first = await queryPage(m, { ...f, limit: take, offset: view === 'rows' ? offset : 0 })
    const base = { module: m, total: first.total }
    if (view === 'count') return base
    const finance = [
      'transactions',
      'subscriptions',
      'accounts',
      'projects',
      'budgets',
      'goals',
      'debts',
      'transfers',
      'bankSpending',
    ]
    const operating = [
      'workIncome',
      'workExpenses',
      'vehicles',
      'weeklyCardIncome',
      'settlements',
      'archivedSettlements',
    ]
    const currency = finance.includes(m) ? active.currency || 'USD' : operating.includes(m) ? 'USD' : undefined
    const range = f.date || ([f.from, f.to].some(Boolean) && [f.from || '起始', f.to || '至今'].join(' 至 '))
    const result = { ...base, ...(currency ? { currency } : {}), ...(range ? { range } : {}) }
    if (view === 'totals') {
      ensure(
        first.total <= 5000 && spec.fields.includes(sum) && (!groupBy || spec.fields.includes(groupBy)),
        '请限定日期范围，选择可合计字段。',
      )
      const rows = [...first.records]
      for (let i = 100; i < first.total; i += 100)
        rows.push(...(await queryPage(m, { ...f, limit: 100, offset: i })).records)
      ensure(rows.length === first.total, '合计前记录发生变化。')
      const group = m === 'transactions' ? groupBy || 'type' : groupBy
      return { ...result, field: sum, groupBy: group, groups: refs.mask(totals(rows, sum, group)) }
    }
    const chosen = fields?.length
      ? fields
      : spec.fields
          .filter(
            (k) => !privateKey.test(k) && !['description', 'notes', 'content', 'sourceNote', 'benefits'].includes(k),
          )
          .slice(0, 9)
    return {
      ...result,
      offset,
      rows: refs.mask(
        first.records.map((r) => pick(r, ['id', ...chosen])),
        m,
      ),
      more: offset + first.records.length < first.total,
    }
  }
  return {
    catalog,
    describe,
    guard,
    modules,
    get revision() {
      return revision
    },
    async query(items: Row[]) {
      ensure(Array.isArray(items) && items.length > 0 && items.length <= 6, '一次最多查询六个范围。')
      const result = []
      for (const item of items) result.push(await query(item))
      return result
    },
    prepare(items: Row[]) {
      ensure(Array.isArray(items) && items.length && items.length <= 12, '一次预览需包含 1 至 12 项更改。')
      for (const item of items) {
        check(item.module)
        ensure(Object.hasOwn(writes[item.module] || {}, item.action), '当前模块不支持该操作。')
        ensure(
          !(item.module === 'flowNodes' && item.action === 'create' && item.data?.inLibrary !== false),
          '请使用专用的 add_card 添加卡片。',
        )
      }
      return items.map((item) => resolveWalletProduct(refs.resolve(item, item.module)))
    },
  }
}
