import type {StatementLine,Transaction,User} from '../types'
import type {BankSpendingRow} from './financeBankSpending'
import type {PointAccount} from './pointsCenter'
import type {RewardBook} from './rewardAssets'
import {byCode, isCashUnit} from './pointsCenterCatalog'
import {validDate} from './localDate'
import {splitPosting} from './taxIncome'

// A merchant relationship is independent of the payment card. The app
// records the user's choice, never signs up for or switches an external plan.
export const platforms=['Uber','Lyft','DoorDash','PayPal','Venmo'] as const
export type Platform=typeof platforms[number]
export type PartnerRule={platform:Platform;from:string;accountId:string;partner:string;rate?:number}
export const kinds={
 eats:'Uber Eats 餐厅或生鲜配送',hotel:'配送至指定万豪酒店',reserve:'UberX Reserve',
 premiumReserve:'高级车型预约',premium:'XL / Comfort / Black / SUV',
 airport:'UberX 机场行程',other:'其他行程或订单',custom:'已核实的合格消费',skip:'不符合条件或已单独补录'
}
export type RideKind=keyof typeof kinds
export type PartnerReview={rule:PartnerRule;kind:RideKind;eligibleCents?:number;business?:boolean;actual?:number}
type State='check'|'pending'|'estimate'|'credited'|'excluded'
type Quote={state:State;amount?:number;note:string}
export type UberAward=Quote & {
 row:Transaction;key:string;date:string;merchant:string;cents:number;refunded?:boolean;platform:Platform;partner:string
 label:string;unit:string;accountId:string;options:PartnerRule[];review?:PartnerReview
}
type Rule=PartnerRule & {unit:string;label:string}
type Reviewed=PartnerReview & {rule:Rule; key:string; refund:string}
export type PartnerBook={rules:Rule[];reviews:Reviewed[]}

function settings(book?:RewardBook):PartnerBook {
 const value=book?.partners
 return value&&Array.isArray(value.rules)&&Array.isArray(value.reviews)?value:{rules:[],reviews:[]}
}
export function currentRule(book:RewardBook, platform:Platform,date:string) {
 let found:Rule|undefined
 for(const rule of settings(book).rules)if(rule?.platform===platform&&validDate(rule.from)&&rule.from<=date&&(!found||rule.from>=found.from))found=rule
 return found?.accountId?found:undefined
}
export function isPartnerLinked(book:RewardBook,id:string){
 const s=settings(book)
 return s.reviews.some(r=>r?.rule?.accountId===id)||platforms.some(p=>{
   const last=s.rules.filter(x=>x.platform===p).sort((a,b)=>b.from.localeCompare(a.from))[0]
   return last?.accountId===id
 })
}
const validRate=(n?:number)=>n==null||(Number.isFinite(n)&&n>0&&n<=1000)
export function saveRule(book:RewardBook, rule:PartnerRule, accounts:PointAccount[], today:string){
 const {platform,from,partner,rate}=rule
 if(!platforms.includes(platform)||!validDate(from)||from>today)throw Error('请填写已经生效的日期。')
 const state=settings(book)
 let accountId=rule.accountId, unit='',label=''
 if(accountId){
   const uber=platform==='Uber'
   if(uber?!['marriott','delta'].includes(partner):partner!=='custom'||!validRate(rate))throw Error('请核对合作计划与倍率。')
   const account=accounts.find(a=>a.id===accountId)
   if(uber&&accountId==='new'){
     if(accounts.some(a=>a.code===partner)||book.accounts.some(a=>a.program===byCode[partner].title))throw Error('此计划已有账户，请选择该账户。')
     const plan=byCode[partner]
     accountId='program:'+crypto.randomUUID()
     unit=plan.unit
     const added={accountId,label:plan.title,program:plan.title,unit,group:partner==='delta'?'air' as const:'hotel' as const,member:{code:partner}}
     book.accounts=[...book.accounts,added]
   }else{
     if(!account||!account.unit||isCashUnit(account.unit)||uber&&account.code!==partner)throw Error('请选择对应的积分或里程账户。')
     unit=account.unit
   }
   label=uber?(partner==='delta'?'达美':'万豪'):platform
 }
 const value:Rule={platform,from,accountId,partner,unit,label,...(platform!=='Uber'&&accountId&&rate?{rate}:{})}
 // Changes are effective on their own start date. Previously verified
 // transactions retain their original partner even on a same-day change.
 book.partners={...state,rules:[...state.rules.filter(x=>x.platform!==platform||x.from!==from),value]}
 return value
}

const check=(note:string):Quote=>({state:'check',note})
// US partner terms: https://www.uber.com/us/en/u/delta/ and https://uber.marriott.com/en-us
// Bank totals include ineligible items. Only a reviewed eligible subtotal is
// used, and actual credited units always replace the computed estimate.
export function quotePartner(review:PartnerReview):Quote {
 const {rule,kind,eligibleCents:cents,business,actual}=review
 const uber=rule?.platform==='Uber', delta=rule?.partner==='delta'
 if(!rule?.accountId||!Object.hasOwn(kinds,kind)||!platforms.includes(rule.platform)||
    (uber?!['marriott','delta'].includes(rule.partner):rule.partner!=='custom'))return check('合作计划待核对')
 if(kind==='skip')return {state:'excluded',note:kinds.skip}
 if((uber?kind==='custom':kind!=='custom')||kind==='hotel'&&delta||kind==='airport'&&!delta||business&&(!uber||!delta))return check('请核对订单类型')
 if(actual!=null){
   if(!Number.isSafeInteger(actual)||actual<0||actual>999999999999)return check('请核对实到数量')
   return {state:actual===0?'excluded':'credited',amount:actual,note:'按会员账户实到数量记录'}
 }
 if(kind==='other')return {state:'excluded',note:'未匹配合格行程或订单'}
 if(!uber&&!rule.rate)return check('按平台实际到账数量核对')
 if(cents==null||!Number.isSafeInteger(cents)||cents<=0||cents>9999999999)return check('请输入订单的合格金额')
 const delivery=kind==='eats'||kind==='hotel'
 if(delivery&&cents<4000)return {state:'excluded',note:'合格订单金额不足 $40'}
 // The US Delta terms say “over $40”, while some offer screens show $40.
 if(delta&&delivery&&cents===4000)return check('正好 $40，请以达美实到数量为准')
 const rate=!uber?rule.rate:delta?
   (kind==='reserve'||kind==='premiumReserve'?3:kind==='premium'?2:1):
   (kind==='reserve'||kind==='hotel'?2:kind==='eats'?1:3)
 if(!rate||!validRate(rate))return check('倍率待核对')
 const multiplier=rate*(business?2:1)
 return {state:'estimate',amount:Math.round(cents*multiplier)/100,
   note:'合格金额 $'+(cents/100).toFixed(2)+' · '+rate+'×'+(business?' · 企业账户双倍':'')+' · 预计'}
}

const merchants:Record<Platform,RegExp>={
 Uber:/\buber(?:\s*eats|trip)?\b|优步/i,
 Lyft:/\blyft\b/i, DoorDash:/\bdoor\s*dash\b|\bdd\s*\*\s*doordash/i,
 PayPal:/\bpay\s*pal\b/i, Venmo:/\bvenmo\b/i
}
const blocked=/提现|转账|转出|还款|退款|充值|礼品卡|手续费|年费|\b(?:cash advance|refund|payment received|reversal|transfer|p2p|cashout|top up|send money|friends and family|gift card|uber one|lyft pink|dashpass|uber pro card)\b/i
const same=(a:PartnerRule,b:PartnerRule)=>a.platform===b.platform&&a.accountId===b.accountId&&a.partner===b.partner&&a.from===b.from&&a.rate===b.rate
type Posting=Transaction|StatementLine
const refunds=new WeakMap<UberAward,string>()
export function uberPartnerLookup(user:User,transactions:readonly Transaction[],bank:readonly BankSpendingRow[],through:string) {
 const list:UberAward[]=[],map=new Map<Posting,UberAward>()
 const result={list,award:(posting:Posting)=>map.get(posting)}
 const book=user.rewardAssets,s=settings(book)
 if(!book||!s.rules.length||(user.currency||'USD')!=='USD')return result
 const reviews=new Map(s.reviews.filter(x=>x?.rule&&x.key).map(x=>[x.key,x]))
 const bySource=new Map<string,string[]>(),ids=new Set<string>(),dupes=new Set<string>()
 function identify(key:string){if(ids.has(key))dupes.add(key);ids.add(key)}
 for(const row of [...transactions,...bank]){
   if(row.userId!==user.id||row.type!=='expense')continue
   identify('t:'+row.id)
   if(row.sourceId&&!row.statementLines?.length)identify('s:'+row.sourceId)
   for(const l of row.statementLines??[])if(l.key)identify('s:'+l.key)
 }
 for(const row of bank){
   if(row.userId!==user.id||row.bankSpendingStatus!=='refund'||!row.refundFor||row.date>through)continue
   const id=row.refundFor.sourceKey
   const group=bySource.get(id)??[]
   group.push(JSON.stringify([row.sourceId,row.date,row.amount]))
   bySource.set(id,group)
 }
 for(const row of [...transactions,...bank]){
   if(row.userId!==user.id||row.type!=='expense'||!row.id||dupes.has('t:'+row.id)||row.sourceType==='bank_reward'||
      row.repaymentDebtId||row.ubDailyExpense||row.originalCurrency&&row.originalCurrency!=='USD'||
      !Number.isFinite(row.amount)||row.amount<=0||!validDate(row.date?.slice(0,10))||row.date.slice(0,10)>through)continue
   const status=(row as BankSpendingRow).bankSpendingStatus
   if(status==='refund')continue
   splitPosting(row,(cents,accountId,_,name,line)=>{
     const source=line?.key||row.sourceId
     if(!Number.isSafeInteger(cents)||cents<=0||source&&dupes.has('s:'+source))return
     const merchant=(name||row.description||'').trim()
     if(blocked.test(merchant+' '+row.category))return
     const date=line?.date??row.date.slice(0,10)
     if(!validDate(date)||date>through)return
     const key=JSON.stringify([line?'line':'row',source||row.id,date,cents,accountId||''])
     const saved=reviews.get(key)
     const options=platforms.filter(p=>merchants[p].test(merchant.normalize('NFKC'))).map(p=>currentRule(book,p,date))
       .filter((x):x is Rule=>!!x&&!!x.unit&&!isCashUnit(x.unit))
     if(saved&&merchants[saved.rule.platform]?.test(merchant.normalize('NFKC'))&&!options.some(x=>same(x,saved.rule)))options.unshift(saved.rule)
     const rule=saved?options.find(x=>same(x,saved.rule)):options[0]
     if(!rule||rule.accountId.startsWith('program:')&&!book.accounts.some(x=>x.accountId===rule.accountId&&rule.unit===x.unit))return
     const refund=source?bySource.get(source)?.sort().join('|')||'':''
     const review=saved&&saved.refund===refund?saved:undefined
     const quote:Quote=status?{state:'pending',note:'银行尚未完成入账，暂不累计平台奖励'}:
       review?quotePartner(review):check(refund?'存在关联退款，核对剩余奖励':options.length>1?'涉及多个平台，请确认实际获奖计划':'请按订单核对资格与合格金额')
     const {platform,partner,label,unit}=rule
     const award:UberAward={row,key,date,cents,merchant,platform,partner,label,unit,accountId:rule.accountId,options,review,refunded:!!refund,...quote}
     refunds.set(award,refund)
     list.push(award);map.set(line||row,award)
   })
 }
 list.sort((a,b)=>b.date.localeCompare(a.date))
 return result
}
export function savePartnerReview(book:RewardBook,award:UberAward,review:PartnerReview|null){
 if(award.state==='pending'||!refunds.has(award))throw Error('请等消费正式入账后再核对。')
 const s=settings(book)
 const next=s.reviews.filter(x=>x.key!==award.key)
 if(review){
   const rule=award.options.find(x=>same(x,review.rule)) as Rule|undefined
   if(!rule||rule.accountId.startsWith('program:')&&!book.accounts.some(x=>x.accountId===rule.accountId&&rule.unit===x.unit)||
     !s.rules.some(x=>same(x,rule))&&!s.reviews.some(x=>x.key===award.key&&same(x.rule,rule)))throw Error('计划已变化，请重新核对。')
   const q=quotePartner(review)
   if(q.state==='check')throw Error(q.note)
   if(refunds.get(award)&&review.actual==null&&review.kind!=='skip')throw Error('已退款订单请确认实际保留的奖励数量。')
   next.push({rule,key:award.key,refund:refunds.get(award)!,kind:review.kind,
     ...(review.actual!=null?{actual:review.actual}:{}),...(review.business?{business:true}:{}),
     ...(review.eligibleCents!=null?{eligibleCents:review.eligibleCents}:{})})
 }
 book.partners={...s,reviews:next}
}
