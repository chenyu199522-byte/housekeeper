import type {User,Transaction,FinanceRecurring} from '../types'
import {pointAccounts,editMember,changePoints,roundPoints,type PointAccount,type Group} from './pointsCenter'
import {catalog} from './pointsCenterCatalog'
import {rewardBook,rewardRows} from './rewardAssets'
import {bankSpendingPreview} from './financeBankSpending'
import {localDateKey,validDate} from './localDate'

const points=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=999999999999
const today=(v:unknown)=>v===localDateKey()
export function pointsSchema(action:string) {
  if(action==='create')return {fields:{code:(v:unknown)=>catalog.some(item=>item.code===v),points,date:today},required:['code','date']}
  if(action==='update')return {fields:{points,date:today,expectedPoints:(v:unknown)=>v===null||points(v),ownerConfirmed:(v:unknown)=>v===true},
    required:['date','points','expectedPoints','ownerConfirmed']}
}
const quantity=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=999999999999&&roundPoints(v)===v
export const redemptionSchema={
  fields:{
    accountId:(v:unknown)=>typeof v==='string'&&/^[\w:.-]{1,180}$/.test(v),
    date:(v:unknown)=>typeof v==='string'&&validDate(v)&&v<=localDateKey(),
    points:(v:unknown)=>quantity(v)&&v>0,
    expectedPoints:quantity,ownerConfirmed:(v:unknown)=>v===true,
  },
  required:['accountId','date','points','expectedPoints','ownerConfirmed'],
}
const view=(r:PointAccount)=>({id:r.id,name:r.title,unit:r.unit,points:r.points,group:r.group})
// Read the same ledger and use the same single balance owner as the UI.
function accounts(user:User,transactions:Transaction[],plans:FinanceRecurring[],date:string){
  const tx=transactions.filter(r=>r.userId===user.id),recurring=plans.filter(r=>r.userId===user.id)
  const pending=bankSpendingPreview(user,tx,recurring)
  return ()=>pointAccounts(user,rewardRows(user,tx,'1900-01-01',date,date,pending))
}
export function recordRedemption(user:User,transactions:Transaction[],plans:FinanceRecurring[],digest:string,data:Record<string,any>){
  const today=localDateKey(),book=rewardBook(user)
  const rows=accounts(user,transactions,plans,today)
  const matches=rows().filter(r=>r.id===data.accountId)
  const before=matches[0]
  if(matches.length!==1||before.points==null||before.points!==data.expectedPoints||data.ownerConfirmed!==true)
    throw Error('请先查询并确认积分账户和当前余额。')
  if(book.changes.some(e=>e.accountId===before.id&&e.date===data.date&&e.amount===-data.points))
    throw Error('同一账户当天已有相同数量的兑换，请先核对明细，避免重复扣减。')
  const remaining=roundPoints(before.points-data.points)
  if(remaining<Math.max(0,before.source.estimated))
    throw Error('可核实的积分余额不足，预计积分暂不用于后台兑换。')
  const id='assistant:ai-'+digest+':1'
  changePoints(book,before,{id,kind:'redeem',date:data.date,amount:data.points,note:'兑换扣减'},today)
  user.rewardAssets=book
  const after=rows().find(r=>r.id===before.id)
  if(!after||after.points!==remaining||!after.source.events.some(e=>e.entryId===id&&e.kind==='redeem'&&e.amount===-data.points))
    throw Error('未能核对兑换明细和积分余额，请刷新后重试。')
  return {module:'pointRedemptions',action:'create',id,label:after.title,before:view(before),
    after:{...view(after),id,accountId:before.id,date:data.date,delta:-data.points}}
}
export function updatePoints(user:User,transactions:Transaction[],plans:FinanceRecurring[],action:string,id:string,data:Record<string,any>) {
  const date=localDateKey()
  if(data.date!==date)throw Error('请用当天日期重新核对积分余额。')
  const book=rewardBook(user)
  const rows=accounts(user,transactions,plans,date)
  const entries=rows()
  const before=entries.find(r=>r.id===id)
  if(action==='create'){
    const product=catalog.find(p=>p.code===data.code)!
    if(entries.some(r=>r.code===product.code||r.title===product.title))throw Error('已有对应的积分计划，请查询已有账户，避免重复登记。')
    editMember(book,id,{code:product.code,group:product.group as Group,name:product.title,unit:product.unit,points:data.points},date,true)
  }else{
    if(!before?.manual||before.links.length||before.source.estimated||before.points!==data.expectedPoints||!data.ownerConfirmed)
      throw Error('仅可按本人确认的当前余额校准独立计划。有关联卡、估算记录或余额变化时请先核对。')
    changePoints(book,before,{id,kind:'adjust',date,amount:data.points,note:'本人核对余额'},date)
  }
  user.rewardAssets=book
  const after=rows().find(r=>r.id===id)
  if(!after||!after.manual||after.links.length||after.points!==(data.points??null))
    throw Error('重读积分账户失败，请到积分与里程核对。')
  return {module:'pointAccounts',action,id,label:after.title,before:before&&view(before),after:view(after)}
}
