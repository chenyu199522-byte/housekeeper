import type { User } from '../types'
import { bankRewardsName } from './financeButtonAppearance'
import type { LocalPlan } from './aiLocalAction'
import {
  aiErrorMessage, displayAIField, displayAIUncertainty, fieldLabels, offerFromAIProposal, type AIResult,
} from './bank-rewards/ai'
import { rewardRepository } from './bank-rewards/repository'
import type { RewardOffer, RewardState } from './bank-rewards/types'
import { CURRENT_USER, getCurrentUserValue } from './currentUser'
import { COLLECTION_KEYS } from './db'
import { localDateKey } from './localDate'
import { modulesService } from './modules'
import { storageKeyGeneration } from './storage'

type Proposal = NonNullable<AIResult['proposals']>[number]
const linkHelp = '请提供一个无需登录的公开 HTTPS 活动详情链接，勿含邀请、个人识别码或访问参数。'
const insufficient = '网页缺少可核对的银行、奖励或达标条件，请换用有完整条款的公开活动详情页。'
const conflict = '条款或原文依据不一致，未生成保存预览。请核对活动档位与金额、日期和条件。'
const stale = '当前资料或开户活动已更新，请重新预览。'
const normalized = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
const key = (s: string) => normalized(s).replace(/[^\p{L}\p{N}]/gu, '')
const oneLine = (s: string) => s.replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()

// Tool selection belongs to the assistant. The target always comes from the user's text.
export const detectOfferLink = (text: string) => /https?:\/\//i.test(text)

export function publicOfferUrl(text: string): string {
  const links = text.match(/https?:\/\/[^\s<>"'“”‘’【】（）《》，。；！？、\u4e00-\u9fff]+/gi)
  if (links?.length !== 1 || text.match(/:\/\//g)?.length !== 1) throw Error(linkHelp)
  const raw = links[0].replace(/[.,!;)\]]+$/, '')
  try {
    const url = new URL(raw)
    // Deliberately narrower than the sandboxed reader. It also resolves public IPs at load time.
    if (raw.length > 2000 || !/^https:\/\//i.test(raw) || url.username || url.password || url.port ||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:localhost|local|internal|lan)$/i.test(url.hostname) ||
        /[\\@%#;\u0000-\u001f\u007f-\u009f]/.test(raw) ||
        /(?:^|[./_-])(?:referrals?|refer|ref|invite\w*|invitation\w*|login|signin|private|auth|session|token|personalized|applynow)(?:[./_-]|$)/i.test(url.hostname + url.pathname) ||
        /(?:^|\/)(?:\d{8,}|[A-Fa-f0-9-]{24,}|[A-Za-z0-9_]{32,})(?:\/|$)/.test(url.pathname) ||
        !/^[a-z0-9/_~.-]*$/i.test(url.pathname)) throw Error()
    // Ignore tracking. Other query parameters can be required for a private/single-use offer.
    for (const name of url.searchParams.keys()) {
      if (!/^utm_(?:source|medium|campaign|term|content)$/i.test(name)) throw Error()
    }
    url.search = ''
    return url.href
  } catch {
    throw Error(linkHelp)
  }
}

function sourceKey(value: string) {
  try {
    const u = new URL(value)
    return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '').toLowerCase()
  } catch { return '' }
}

function guardProfile(owner: string, signal: AbortSignal) {
  const generation = storageKeyGeneration(CURRENT_USER)
  return () => {
    if (signal.aborted) throw Error('已取消读取活动。')
    const current = getCurrentUserValue()
    if (!owner || current?.id !== owner || storageKeyGeneration(CURRENT_USER) !== generation) throw Error(stale)
    if (!modulesService.isModuleEnabled(current, 'finance')) throw Error('请先启用财务模块。')
    return current
  }
}

async function readPage(user: User, text: string, signal: AbortSignal) {
  const url = publicOfferUrl(text)
  const guard = guardProfile(user.id, signal)
  const { apiKey, aiModel: model } = guard()
  if (!apiKey?.trim()) throw Error('请先在个人管家设置中配置 AI 密钥。')
  if (!window.rewardTools?.aiRun) throw Error('请在支持开户活动网页读取的桌面版中操作。')
  const cancel = () => { void window.rewardTools.aiCancel?.()?.catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  let result: AIResult
  try {
    const input = { kind: 'offer' as const, query: url, apiKey, model, publicOfferOnly: true }
    result = await window.rewardTools.aiRun(input)
  } catch (e) {
    guard()
    const reason = aiErrorMessage(e)
    if (/已有查询/.test(reason)) throw Error('已有开户活动查询正在运行，请等它完成后再试。')
    if (/密钥|授权失败|额度|请求受限|模型/.test(reason)) throw Error('开户活动 AI 请求未完成，请检查设置、模型权限或可用额度。')
    if (/取消|超时/.test(reason)) throw Error('活动查询已取消或超时，请稍后重试。')
    throw Error('无法读取活动条款，请检查网络，使用无需登录、验证或跳转的公开活动详情页。')
  } finally {
    signal.removeEventListener('abort', cancel)
  }
  guard()
  if (result?.kind !== 'offer' || !result.pageText || result.failures?.length || result.sources?.length !== 1 ||
      !result.proposals?.length || result.proposals.length > 6) throw Error(insufficient)
  const source = result.sources[0].url
  if (publicOfferUrl(source) !== source || sourceKey(source) !== sourceKey(url)) throw Error(conflict)
  return { guard, result, proposals: result.proposals }
}

function numericEvidence(field: string, value: number, quote: string) {
  if (!Number.isSafeInteger(value) || value < 0) return false
  const original = quote.replace(/(?<=\d),(?=\d{3}\b)/g, '')
  if (!field.endsWith('Cents')) return [...original.matchAll(/\b\d+(?:\.\d+)?\b/g)].some(([n]) => Number(n) === value)
  const money = /(?:[$€£¥]|\b(?:USD|EUR|GBP|CNY|JPY|CHF|CAD|AUD))\s*(\d+(?:\.\d+)?)(?!\d)|\b(\d+(?:\.\d+)?)\s*(?:dollars?|USD|EUR|GBP|CNY|JPY|CHF|CAD|AUD|美元|元)/gi
  return [...original.matchAll(money)].some(([, prefix, suffix]) => {
    const [whole, fraction = ''] = (prefix || suffix).split('.')
    return fraction.length <= 2 && Number(whole + fraction.padEnd(2, '0')) === value
  })
}

function quotedDate(value: string, quote: string) {
  if (quote.includes(value)) return true
  const [year, month, day] = value.split('-').map(Number)
  const short = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'][month - 1]
  return !!short && new RegExp(
    '\\b(?:0?' + month + '[/-]0?' + day + '[/-](?:' + year + '|' + (year % 100) + ')|' +
    short + '[a-z]*\\.?\\s+0?' + day + '(?:st|nd|rd|th)?,?\\s+' + year + ')\\b|' +
    year + '年0?' + month + '月0?' + day + '日', 'i',
  ).test(quote)
}

// A public offer may state exact thresholds but leave the eligibility of a transfer route
// open to interpretation. Saving that offer never establishes the eligibility of a deposit.
function definitionQuestion(note: string, expiresOn?: string) {
  // “Do not use this date as the offer expiration” is a non-assertion only
  // when no expiration was extracted. Keep the entire note in the saved evidence.
  const s = expiresOn ? note : note.replace(
    /(?:因此|故|所以)?(?:不将|未将|不能将|不把|不能把|不应将)(?:该|此|这个)日期(?:当作|视为|作为)(?:本次|本)?活动截止(?:日期|日)(?=[。.!！]?$)/u, '',
  )
  return /直存来源定义待核实|潜在|可能|歧义|potential|ambiguous/i.test(s) &&
    /ACH|直存|直接存款|direct deposit/i.test(s) &&
    /定义|适用范围|排除范围|definition|scope/i.test(s) &&
    !/金额|门槛|每笔|笔数|天数|期限|档位|优惠码|截止|开户日期|起始日|截止日|发放日|奖金|奖励数额|[$€£¥]|\d+\s*(?:天|日内|笔|美元|days?|dollars?|USD)|payout|expiry|expires|amount|threshold|deadline|tier/i.test(s)
}

function verifiedDraft(result: AIResult, proposal: Proposal, owner: string) {
  const { fields, citations } = proposal
  const source = result.sources[0].url
  const page = normalized(result.pageText!)
  if (!fields || !citations?.length || !fields.bankName?.trim() || !fields.bonusCents) throw Error(insufficient)
  for (const [field, value] of Object.entries(fields)) {
    // The model never supplies identity, write destinations, application status or financial records.
    if (!Object.hasOwn(fieldLabels, field) || !['string', 'number', 'boolean'].includes(typeof value)) throw Error(conflict)
    const evidence = citations.filter(c => c.field === field)
    if (evidence.length !== 1) throw Error(conflict)
    const [{ quote, url }] = evidence
    if (url !== source || !quote?.trim() || !page.includes(normalized(quote)) ||
        (typeof value === 'number' && !numericEvidence(field, value, quote)) ||
        (field.endsWith('Cents') && typeof value !== 'number') ||
        (['startsOn', 'expiresOn'].includes(field) && !quotedDate(String(value), quote)) ||
        (['bankName', 'productName', 'promoCode'].includes(field) && !key(quote).includes(key(String(value))))) throw Error(conflict)
  }
  if (citations.some(c => !c.field || !Object.hasOwn(fields, c.field))) throw Error(conflict)
  const uncertainties = [...new Set([...result.uncertainties, ...proposal.uncertainties].map(oneLine).filter(Boolean))]
  const conflicts = uncertainties.filter(s => /矛盾|冲突|分歧|不一致|无法区分|conflict|contradict|inconsistent/i.test(s))
  const blocked = conflicts.some(s => !definitionQuestion(s, fields.expiresOn))
  if ((fields.rewardMode === 'separate' && (fields.ddBonusCents == null || fields.depositBonusCents == null ||
        fields.bonusCents !== fields.ddBonusCents + fields.depositBonusCents)) ||
      (fields.depositDeadlineDays != null && citations.some(c => c.field === 'depositDeadlineDays' && /redeem|redemption|兑码|兑换/i.test(c.quote))) ||
      (fields.ddAmountCents && fields.ddCount && !fields.ddAmountMode)) throw Error(conflict)
  if (!fields.requirements?.trim() && !fields.ddAmountCents && !fields.ddCount && !fields.cycleDebitCents &&
      !fields.cycleCreditCents && !fields.depositGoalCents && !fields.transactionGoal) throw Error(insufficient)
  if (!fields.currency) {
    if (!citations.some(c => c.field === 'bonusCents' && c.quote.includes('$'))) throw Error(insufficient)
    uncertainties.push('网页未标明币种代码，按默认币种 USD 预览，请核对。')
  }
  // Keep only the cited passages, never a full webpage, model-supplied action or guessed account type.
  const draft = offerFromAIProposal(
    { ...result, pageText: undefined, uncertainties: [] },
    { ...proposal, name: '', summary: '', uncertainties, fields: { ...fields, accountType: fields.accountType || '' } },
    owner,
  )
  if (!draft.docCheckedOn) throw Error(insufficient)
  return { draft, uncertainties, blocked }
}

function describe(result: AIResult, proposal: Proposal, owner: string) {
  const { draft, uncertainties, blocked } = verifiedDraft(result, proposal, owner)
  const title = [draft.bankName, draft.productName, displayAIField('bonusCents', draft.bonusCents, draft.currency)]
    .filter(Boolean).map(oneLine).join(' · ')
  const details = Object.entries(proposal.fields)
    .filter(([field]) => !['bankName', 'productName', 'bonusCents'].includes(field))
    .map(([field, value]) => fieldLabels[field] + '　' + oneLine(displayAIField(field, value, draft.currency)))
  if (!draft.expiresOn) details.push('活动截止日期　未核实')
  if (draft.expiresOn && draft.expiresOn < localDateKey()) details.push('该活动已过页面列明的截止日期。')
  const quotes = [...new Set(proposal.citations.map(c => oneLine(c.quote)))]
  const lines = [
    title,
    ...(blocked ? ['条款有冲突，不能直接保存。'] : uncertainties.some(s => definitionQuestion(s, proposal.fields.expiresOn))
      ? ['合格直存来源有歧义，须向银行核实。记录活动不会认定任何入账合格。'] : []),
    ...details, ...uncertainties.map(s => '待核实　' + displayAIUncertainty(s)),
    '来源　' + draft.sourceUrl + ' · ' + draft.docCheckedOn,
    ...quotes.slice(0, 3).map(q => '原文　“' + (q.length > 220 ? q.slice(0, 220) + '…' : q) + '”'),
  ]
  return { draft, title, summary: lines.join('\n'), blocked }
}

// This result goes directly to the person reading it, never back to a model with tool privileges.
export async function inspectOfferLink(user: User, text: string, signal: AbortSignal): Promise<string> {
  const { result, proposals } = await readPage(user, text, signal)
  return [bankRewardsName(user) + ' · 网页条款（只读，未保存）', ...proposals.map((p, i) =>
    (proposals.length > 1 ? '第 ' + (i + 1) + ' 档　' : '') + describe(result, p, user.id).summary,
  )].join('\n\n')
}

function ensureNew(state: RewardState, draft: RewardOffer) {
  const duplicate = state.offers.some(o =>
    sourceKey(o.sourceUrl) === sourceKey(draft.sourceUrl) || sourceKey(o.docUrl) === sourceKey(draft.sourceUrl) ||
    (key(o.bankName) === key(draft.bankName) && (
      (draft.promoCode && key(o.promoCode || '') === key(draft.promoCode)) ||
      (draft.productName && key(o.productName) === key(draft.productName)) ||
      ((!o.productName || !draft.productName) && o.currency === draft.currency && o.bonusCents === draft.bonusCents)
    )))
  if (duplicate) throw Error('已有同来源或同产品的活动，请先查看已有和已归档活动。未重复添加。')
}

export async function previewOfferLink(user: User, text: string, signal: AbortSignal, tier?: number): Promise<LocalPlan> {
  const owner = user.id
  const { guard, result, proposals } = await readPage(user, text, signal)
  if (tier == null && proposals.length > 1) {
    const choices = proposals.map((p, index) => {
      const { title } = describe(result, p, owner)
      return '第 ' + (index + 1) + ' 档　' + title
    })
    throw Error(['这个网页有多个活动档位，请附上原链接并指定一档，未保存。', ...choices].join('\n'))
  }
  const index = (tier ?? 1) - 1
  if ((tier != null && !Number.isInteger(tier)) || !proposals[index]) throw Error('没有这个活动档位，请核对页面。')
  const { draft, title, summary, blocked } = describe(result, proposals[index], owner)
  if (blocked) throw Error(conflict + '\n' + summary)
  const today = localDateKey()
  const generation = storageKeyGeneration(COLLECTION_KEYS.bankRewards)
  const check = (state: RewardState) => {
    guard()
    ensureNew(state, draft)
    if (state.userId !== owner || today !== localDateKey() || storageKeyGeneration(COLLECTION_KEYS.bankRewards) !== generation)
      throw Error(stale)
  }
  check(rewardRepository.read(owner))
  const id = crypto.randomUUID()
  const metadata:import('./assistantActivity').PlanMetadata={module:'rewardOffers',action:'create',summary:'新增开户活动 · '+title,details:'仅保存活动，申请状态待核对。未新增账户或收入。',auto:true}
  let pending: Promise<string> | undefined
  const save = async () => {
    // Validate again inside the same queue used by manual edits, not just when rendering the preview.
    const state = await rewardRepository.mutate(owner, current => {
      check(current)
      const time = new Date().toISOString()
      current.offers.push({ ...draft, id, createdAt: time, updatedAt: time })
    })
    guard()
    const matching = rewardRepository.read(owner).offers.filter(o => o.id === id)
    if (matching.length !== 1 || JSON.stringify(matching[0]) !== JSON.stringify(state.offers.at(-1)))
      throw Error('已提交但读回未通过，请在「' + bankRewardsName(user) + '」核对，勿重复添加。')
    metadata.undo={kind:'offer',id,digest:await (await import('./aiReceipt')).receiptDigest(matching[0])}
    return '已新增并核对开户活动　' + title + '。申请状态待核对，未创建账户或登记收入。'
  }
  return {
    metadata,summary: [bankRewardsName(user) + ' · 新增一项活动' + (proposals.length > 1 ? '（第 ' + (index + 1) + ' 档）' : ''),
      summary, '确认后只保存活动及条款依据，申请状态待核对。不开立账户，不登记到账或收入。'].join('\n'),
    commit: () => pending ??= save(),
  }
}
