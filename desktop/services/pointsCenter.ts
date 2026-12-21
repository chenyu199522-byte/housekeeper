import type {User} from '../types'
import {rewardBook, type RewardRow, type AccountReward, type RewardBook} from './rewardAssets'
import {byCode,catalog,detectPlan,isCashUnit} from './pointsCenterCatalog'
import {assertCardNamePrivate} from './cardDisplayName'
import {validDate} from './localDate'

export {catalog,isCashUnit}
export const groups={bank:'银行积分',hotel:'酒店积分',air:'航空里程'}
export type Group=keyof typeof groups
export type Member={alias?:string;last4?:string;tier?:string;expires?:string;code?:string;cardIds?:string[]}
type Profile=AccountReward & {member?:Member}
export type MemberInput=Member & {group:Group;name:string;unit:string;points?:number|null}
const key=(value='')=>value.normalize('NFKC').toLowerCase().replace(/[\s·•.®™-]/g,'')
const cashName=(value='')=>isCashUnit(value)||/返现|现金回馈|现金奖励|现金回赠|cash\s*back|daily\s*cash|cash\s*rewards?|^\s*[$¢]/i.test(value.normalize('NFKC'))
const isCashRow=(row:RewardRow,meta?:Profile)=>cashName(row.unit)||cashName(meta?.program)||cashName(meta?.title)||cashName(meta?.label)||(!row.unit&&cashName(row.name))
export const roundPoints=(n:number)=>Math.round(n*100)/100
function planOf(r:RewardRow,a?:Profile){
 const code=({MR:'mr',UR:'ur',TY:'citi',TYP:'citi'} as Record<string,string>)[r.unit.toUpperCase()]
 return byCode[a?.member?.code||code] || detectPlan(a?.program||'') || detectPlan(r.name)
}
export type PointAccount=Member & {
 id:string;group:Group;title:string;unit:string;brand:string;mark:string;color:string
 points:number|null;source:RewardRow;manual:boolean;links:{id:string;name:string;row:RewardRow}[]
}
function hasHistory(row:RewardRow,a?:Profile){
 return !!(row.known||row.balance||row.events.length||row.estimated||a?.corrections?.length||a?.opening||a?.calibrations?.length)
}
/** Each balance has exactly one owner. Attaching a card changes navigation,
 * never books its opening/corrections/estimates into another account. Bank
 * cards with personal history stay separate unless individually reconciled. */
export function pointAccounts(user:User,rows:RewardRow[]):PointAccount[]{
 const book=rewardBook(user)
 const meta=new Map<string,Profile>(book.accounts.map(a=>[a.accountId,a]))
 const cards=new Map(user.financeAccounts?.map(a=>[a.id,a]))
 const list:PointAccount[]=[]
 const claimed=new Set<string>()
 for(const r of rows){
   const id=r.accountId,a=meta.get(id)
   if(claimed.has(id)||isCashRow(r,a))continue
   const plan=planOf(r,a)
   if(!r.unit&&(!plan||cards.get(id)?.accountType!=='credit'))continue
   const unit=r.unit||plan.unit
   const group:Group=a?.group||(plan?.group as Group)||(/里程|mile/i.test(unit)?'air':'bank')
   const title=a?.program||plan?.title||a?.title||r.name
   const member=a?.member
   claimed.add(id)
   list.push({id,unit,group,title,brand:plan?.brand||(r.manual?groups[group]:r.name),mark:plan?.mark||title.slice(0,2),
     color:plan?.color||({bank:'#72c6f5',hotel:'#acb4fc',air:'#70d8cc'}[group]),manual:r.manual,
     links:r.manual?[]:[{id,name:r.name,row:r}],source:r,points:r.known||r.balance?r.balance:null,
     alias:member?.alias||(!r.manual&&a?.title!==title?a?.title:undefined),tier:member?.tier,last4:member?.last4,
     expires:member?.expires,code:plan?.code||'',cardIds:member?.cardIds})
 }
 const empty=(r:RewardRow)=>!hasHistory(r,meta.get(r.accountId))&&!book.changes.some(e=>e.accountId===r.accountId)
 for(const r of rows){
   if(r.manual||isCashRow(r,meta.get(r.accountId))||!empty(r))continue
   const current=list.find(x=>x.id===r.accountId)
   const options=list.filter(x=>x.manual&&(!current||(!current.code||x.code===current.code)&&current.unit===x.unit))
   const explicit=options.filter(x=>x.cardIds?.includes(r.accountId))
   const possible=explicit.length?explicit:options.filter(x=>!x.cardIds&&current?.code&&current.code===x.code)
   if(possible.length!==1)continue
   const holder=possible[0]
   if(!holder.links.some(l=>l.id===r.accountId))holder.links.push({id:r.accountId,name:r.name,row:r})
   if(current)list.splice(list.indexOf(current),1)
 }
 return list.sort((a,b)=>Number(!!b.links.length)-Number(!!a.links.length))
}
/** Non-mutating card-display projection. Never feed this into rewardRows or add it to money totals. */
export function linkedPointRows(user:User,rows:RewardRow[]):RewardRow[]{
 const map=new Map(pointAccounts(user,rows).flatMap(a=>a.links.map(c=>[c.id,a] as const)))
 return rows.map(row=>{
    const a=map.get(row.accountId)
    if(!a||a.id===row.accountId&&row.unit===a.unit)return row
    const src=a.source
    return {...row,unit:a.unit,balance:src.balance,known:src.known,estimated:src.estimated,added:src.added}
 })
}
export function linkChoices(user:User,rows:RewardRow[],owner:PointAccount){
 const book=rewardBook(user)
 const others=new Set(pointAccounts(user,rows).filter(a=>a.manual&&a.id!==owner.id).flatMap(a=>a.links.map(c=>c.id)))
 return rows.filter(r=>{
   const a=book.accounts.find(x=>x.accountId===r.accountId)
   if(r.manual||isCashRow(r,a)||others.has(r.accountId)||hasHistory(r,a)||book.changes.some(x=>x.accountId===r.accountId))return false
   const plan=planOf(r,a)
   return (!r.unit||r.unit===owner.unit)&&(!plan||plan.code===owner.code)
 })
}
export function editMember(book:RewardBook,id:string,values:MemberInput,today:string,create=false){
 const {alias='',last4='',tier='',expires='',code='',group,unit,name,points,cardIds}=values
 if(!unit.trim()||[unit,name,alias].some(cashName))throw Error('这里只能添加积分或里程计划。')
 for(const text of [name,unit,alias,tier])assertCardNamePrivate(text)
 if(last4&&!/^[A-Za-z0-9]{4}$/.test(last4))throw Error('会员号仅保留末四位。')
 if(expires&&!validDate(expires))throw Error('请检查到期日。')
 let a:Profile|undefined=book.accounts.find(x=>x.accountId===id)
 if(create){
   if(a||!name.trim()||!id.startsWith('program:')||book.accounts.some(x=>x.group===group&&[x.program,x.label].some(s=>key(s)===key(name))))throw Error('此计划已存在或名称无效。')
   if(points!=null&&(!Number.isSafeInteger(points)||points<0||points>999999999999))throw Error('请核对期初余额。')
   a={accountId:id,label:name,program:name,group,unit,...(points==null?{}:{opening:{date:today,amount:points}})}
   book.accounts.push(a)
 }else if(!a){
   a={accountId:id,unit,group,program:name}
   book.accounts.push(a)
 }
 if(a.unit&&a.unit!==unit)throw Error('账户单位已变更，请重新核对。')
 if(!a.unit)a.unit=unit
 a.member={...a.member,alias,tier,last4,expires,code,...(cardIds?{cardIds:[...new Set(cardIds)]}:{})}
}
export type Change={id:string;kind:'earn'|'adjust'|'redeem';date:string;amount:number;note:string;entryId?:string;estimated?:boolean;spend?:boolean}
export function changePoints(book:RewardBook,row:PointAccount,change:Change,today:string){
 const {kind,date,amount,note,entryId}=change
 if(!validDate(date)||date>today||!Number.isFinite(amount)||amount<0||amount>999999999999||roundPoints(amount)!==amount||
    (!amount&&kind!=='adjust'))throw Error('请核对日期及数量。')
 const id=row.id
 let a=book.accounts.find(x=>x.accountId===id)
 if(!a){a={accountId:id,unit:row.unit,group:row.group,program:row.title};book.accounts.push(a)}
 if(!a.unit)a.unit=row.unit
 if(a.unit!==row.unit||cashName(a.unit))throw Error('请先确认该计划的积分单位。')
 if(kind==='adjust'){
   const delta=roundPoints(amount-row.source.balance)
   if(delta||!row.source.known)a.corrections=[...(a.corrections||[]),{date:today,delta,balance:amount,...(note?{note}:{})}]
   return
 }
 const old=entryId?book.changes.find(x=>x.accountId===id&&x.id===entryId):undefined
 if(entryId&&!old)throw Error('记录已发生变化，请重新开启。')
 if(!entryId&&book.changes.some(x=>x.id===change.id))throw Error('这笔变动已保存。')
 const value=kind==='redeem'?-amount:amount
 const active=(day:string)=>!a.opening||day>=a.opening.date
 const before=old&&active(old.date)?old.amount:0
 if((active(date)?value:0)-before<0&&roundPoints(row.source.balance-before+(active(date)?value:0))<0)throw Error('扣减后余额不足，请核对数量。')
 if(!old&&!active(date))throw Error('日期早于期初，请先核对起始余额。')
 const record={id:entryId||change.id,accountId:id,date,amount:value,note,kind:change.spend&&kind==='earn'?'spend' as const:'extra' as const,estimated:kind==='earn'&&!!change.estimated}
 if(old)Object.assign(old,record)
 else book.changes.push(record)
}
