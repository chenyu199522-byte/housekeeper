import type { FinanceRecurring, Transaction, User } from '../types'
import type { RewardState } from './bank-rewards/types'
import { bankSpendingPreview } from './financeBankSpending'
import { localDateKey, validDate } from './localDate'
import { rewardRows } from './rewardAssets'
import { pointAccounts } from './pointsCenter'
import { exitDay, plannerBook, plannerCards, plus, review } from './cardPlanner'
import { emptyTaxState, projectIncome, type TaxState } from './taxIncome'
import { taxForms, taxStatuses, taxTreatments, yearRows, type TaxRow } from './taxAnnual'

export const financeViewModules = {
  pointRedemptions: {source:'@financeView', day:'date', accounts:'accountId', fields:'accountId date unit delta'},
  pointAccounts: {source:'@financeView', fields:'group title unit points includedEstimate manual linkedCardCount expires'},
  cardPlans: {source:'@financeView', day:'date', fields:'date name bank status resultDate'},
  cardInquiries: {source:'@financeView', day:'date', fields:'date name kind bureau method'},
  cardHistory: {source:'@financeView', day:'date', fields:'date cardId name kind product amount'},
  cardEligibility: {source:'@financeView', day:'date', fields:'date name product opened closed archived applyStatus applyUntil bonusStatus bonusUntil counts524 skipped524 exit524'},
  taxAnnual: {source:'@financeView', day:'date', fields:'date year currency kind name form status treatment amountCents receiptCount linked adjusted changed'},
} as const

// Do not copy free-form notes, tax keys (which contain payees), member aliases,
// provider payloads or identifiers from the account holder into a projection.
function label(raw?: string) {
  if (!raw || typeof raw !== 'string') return ''
  const text = raw.normalize('NFKC').trim()
  if (text.length > 90 || /[@<>:/\\=]|(?:\p{Nd}\D*){4}|密码|卡号|验证码|token|bearer|password|api.?key|sk-/iu.test(text)) return '已隐藏'
  return text
}
function safeId(id: string) {
  // Generated UUIDs, unlike names, may include long consecutive digits.
  if (typeof id==='string' && /^(?:program:|node:)?(?:account:)?assistant:ai-[a-f\d]{64}:\d{1,4}$/i.test(id)) return id
  if (typeof id !== 'string' || !/^[\w:.-]{1,180}$/.test(id) ||
      /(?:\d\D*){4}|token|bearer|password|api.?key|sk-/i.test(id.replace(/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/gi,''))) return undefined
  return id
}
const day = (value?: string) => validDate(value) ? value : undefined
const choice = (value: string, values: string[]) => values.includes(value) ? value : undefined

/** Use the wallet's single balance owner. includedEstimate is a subset of
 * points, never a second balance or cash posting. */
export function pointAccountViews(user:User, transactions:Transaction[], recurring:FinanceRecurring[], today:string) {
  const bank = bankSpendingPreview(user,transactions,recurring)
  const rows = rewardRows(user,transactions,'1900-01-01',today,today,bank)
  return pointAccounts(user,rows).map(r=>({
    id:safeId(r.id), group:choice(r.group,['bank','air','hotel']), title:label(r.title), unit:label(r.unit),
    points:Number.isFinite(r.points)?r.points:null, includedEstimate:Number.isFinite(r.source.estimated)?r.source.estimated:0,
    manual:r.manual, linkedCardCount:r.links.length, expires:day(r.expires),
  }))
}

type Own = (key:string) => Record<string,unknown>[]
export function annualTaxSnapshot(user:User, own:Own, date:string) {
  const states=own('bank_rewards')
  if(states.length>1) throw Error('此资料的奖励档案重复，请先核对。')
  const rewards=states[0] as unknown as RewardState|undefined
  const state=(user.financeModules?.tax?.data as TaxState)??emptyTaxState
  const year=date.slice(0,4), now=localDateKey()
  const end=year===now.slice(0,4)?now:year+'-12-31'
  const tx=own('transactions') as unknown as Transaction[]
  const {income}=projectIncome(user,tx,rewards,year+'-01-01',end,state.matches)
  return {state,year,now,rewards,tx,rows:yearRows(income,state.taxes,year)}
}
// Avoid exposing tax keys, clients or notes. UI-only rows use snapshot-local
// indexes. A created supplement keeps an opaque ID when a higher amount sorts first.
export function annualTaxView(user:User,r:TaxRow,date:string,index:number) {
  const year=r.year
  const id=typeof r.assistantId==='string'&&/^tax:\d{4}:a[a-f0-9]{32}$/.test(r.assistantId)&&r.assistantId.startsWith('tax:'+year+':')
    ?r.assistantId:'tax:'+year+':'+index
  return {id,date,year,currency:label(user.currency||'USD'),
    kind:choice(r.kind,['银行奖励','工资','平台收入','利息','活动奖励','返现','其他收入']),
    name:['工资','其他收入'].includes(r.kind)?undefined:label(r.name),
    form:choice(r.form,taxForms),
    status:choice(r.status,taxStatuses),treatment:choice(r.treatment,taxTreatments),
    amountCents:Number.isSafeInteger(r.value)?r.value:null, receiptCount:r.entries.length,
    linked:r.linked, adjusted:r.amount!=null, changed:r.changed,
  }
}

export function financeViewRows(user:User, module:string, own:Own, date:string) {
  if(module==='pointAccounts'||module==='pointRedemptions'){
    const tx=own('transactions') as unknown as Transaction[],plans=own('finance_recurring') as unknown as FinanceRecurring[]
    const today=localDateKey()
    if(module==='pointAccounts')return pointAccountViews(user,tx,plans,today)
    const rows=rewardRows(user,tx,'1900-01-01',today,today,bankSpendingPreview(user,tx,plans))
    return pointAccounts(user,rows).flatMap(a=>a.source.events
      .filter(e=>e.kind==='redeem'&&e.entryId)
      .map(e=>({id:safeId(e.entryId!),accountId:safeId(a.id),date:day(e.date),unit:label(a.unit),delta:e.amount})))
  }
  if(module==='taxAnnual') return annualTaxSnapshot(user,own,date).rows.map((r,i)=>annualTaxView(user,r,date,i))
  const book=plannerBook(user.financeModules?.planner?.data)
  if(module==='cardPlans') return book.plans.map(p=>({
    id:safeId(p.id), name:label(p.name), date:day(p.date), bank:label(p.bank),
    status:choice(p.status??'plan',['plan','pending','approved','declined']), resultDate:day(p.resultDate),
  }))
  if(module==='cardInquiries') return book.inquiries.map(i=>({
    id:safeId(i.id), name:label(i.name), date:day(i.date), method:choice(i.method,['hard','soft','unknown']),
    kind:choice(i.kind,['credit','bank']), bureau:choice(i.bureau,['Experian','Equifax','TransUnion','ChexSystems','Early Warning Services','其他','待核实']),
  }))
  const cards=plannerCards(user,book)
  if(module==='cardHistory') return cards.flatMap(c=>c.history.map(e=>({
    id:safeId(c.id)&&safeId(e.id)?c.id+':'+e.id:undefined, cardId:safeId(c.id),
    amount:Number.isFinite(e.amount)?e.amount:undefined,
    name:label(c.name), date:day(e.date), kind:label(e.kind), product:label(e.product),
  })))
  if(module!=='cardEligibility') throw Error('未知的财务查询。')
  const start=plus(date,-24)
  return cards.map(c=>{
    const {apply,bonus}=review(c,date)
    const opened=day(c.opened), skipped524=book.skip524.includes(c.id)
    const counts524=opened?opened>start&&opened<=date&&!skipped524:null
    return {
      id:safeId(c.id), name:label(c.name), product:label(c.product), date, opened, closed:day(c.closed), archived:!!c.archived,
      applyStatus:apply.label, applyUntil:day(apply.date), bonusStatus:bonus.label, bonusUntil:day(bonus.date),
      counts524, skipped524, exit524:counts524?exitDay(opened):undefined,
    }
  })
}
