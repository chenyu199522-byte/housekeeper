import type {User} from '../types'
import {accountNode, cardFlowStateOf, flowNodes} from './cardFlowModel'
import {profileOf, setWalletProfile, walletProduct, walletQueue} from './walletBenefits'
import {validDate} from './localDate'

export type CardEvent={id:string;kind:string;date:string;note:string;product?:string;amount?:number}
export type Rule={start:string;months:number|'';date:string;limit:string;confirmed:string;source:string;verified:string}
export type Plan={id:string;name:string;date:string;note:string;bank?:string;status?:'plan'|'pending'|'approved'|'declined';resultDate?:string}
export type Inquiry={id:string;kind:'credit'|'bank';date:string;name:string;bureau:string;method:'hard'|'soft'|'unknown';note:string}
export type FileRecord={
 id:string;nodeId:string;name:string;history:CardEvent[];rules:Rule[];originalProduct:string;
 openedChange?:{id:string;before:string;after:string}
}
export type PlannerBook={profiles:FileRecord[];plans:Plan[];inquiries:Inquiry[];skip524:string[]}
export const emptyPlanner:PlannerBook={profiles:[],plans:[],inquiries:[],skip524:[]}
export function plannerBook(value:unknown):PlannerBook {
 const p=(value??{}) as Partial<PlannerBook>
 return {profiles:p.profiles??[],plans:p.plans??[],inquiries:p.inquiries??[],skip524:p.skip524??[]}
}

export const defaults=(i:number):Rule=>({start:i?'bonus':'open',months:'',date:'',limit:'none',confirmed:'unknown',source:'',verified:''})
export const amountKinds=['fee','refund','retention','limit','upgradeAward','bonus','approve']
export const conversions=['upgrade','downgrade','product']
const time=(d:string)=>Date.parse(d+'T00:00:00Z')
export const days=(a:string,b:string)=>Math.round((time(b)-time(a))/86400000)
export function plus(date:string,months:number){
 const v=new Date(time(date)),day=v.getUTCDate()
 v.setUTCDate(1);v.setUTCMonth(v.getUTCMonth()+months)
 v.setUTCDate(Math.min(day,new Date(Date.UTC(v.getUTCFullYear(),v.getUTCMonth()+1,0)).getUTCDate()))
 return v.toISOString().slice(0,10)
}
export function exitDay(opened:string){
 const date=plus(opened,24)
 if(plus(date,-24)>=opened)return date
 return new Date(time(date)+86400000).toISOString().slice(0,10)
}
export function events(card:{history:CardEvent[]}){
 return card.history.slice().sort((a,b)=>a.date.localeCompare(b.date))
}
export function derive(card:{product:string;originalProduct?:string;history:CardEvent[]},history:CardEvent[]){
 const sorted=events({history}),last=(k:string)=>sorted.filter(x=>x.kind===k).at(-1)
 const originalProduct=card.history.some(h=>conversions.includes(h.kind))?card.originalProduct||card.product:card.product
 const product=sorted.filter(x=>conversions.includes(x.kind)).at(-1)?.product||originalProduct
 return {history,opened:last('open')?.date||'',closed:last('close')?.date||'',product,originalProduct}
}

// The accounting start date is not evidence of the card's opening date.
// Read walletProfile.opened as the current opening, including edits made by the
// existing wallet editor. Do not infer an opening from approval or inquiry logs.
export function plannerCards(user:User,book:PlannerBook){
 const state=cardFlowStateOf(user)
 const nodes=flowNodes(user,state)
 const pending=new Set(walletQueue(user,nodes).pending.map(n=>n.id))
 const accountIds=new Map(user.financeAccounts?.map(a=>[a.id,a]))
 const resolved=new Map(nodes.map(n=>[n.id,n]))
 const accounts=[...accountIds.values()].filter(a=>a.accountType==='credit'&&!a.deleted)
 const list=accounts.map(a=>{
  const fallback=accountNode(a)
  return resolved.get(fallback.id)??fallback
 }).concat(nodes.filter(n=>!n.accountId&&n.cardType==='信用卡'&&n.inLibrary!==false&&!state.libraryDeletedIds?.includes(n.id)))
 const seen=new Set<string>()
 const cards:PlannerCard[]=[]
 for(const node of list){
   if(pending.has(node.id))continue
   const id=node.accountId||'node:'+node.id
   if(seen.has(id))continue
   seen.add(id)
   const profile=profileOf(user,node.id)
   const product=walletProduct(node,profile)
   const file=book.profiles.find(p=>p.id===id)
   let history=file?.history||[]
   const prior=history.find(e=>e.kind==='open')
   if(profile){
     const opened=profile.opened
     history=history.filter(e=>e.kind!=='open')
     if(validDate(opened))history=[{id:'open',kind:'open',note:'',...prior,date:opened},...history]
   }
   const dates=derive({history,originalProduct:file?.originalProduct,product:product?.name||node.name},history)
   cards.push({id,nodeId:node.id,name:node.name,bank:product?.bank||'',art:product?.key,credit:true,
    rules:file?.rules||[defaults(0),defaults(1)],...dates,standalone:!node.accountId})
 }
 // Preserve already recorded card histories even if the user has removed
 // a historical card from the wallet. No finance account is recreated.
 for(const file of book.profiles){
   if(seen.has(file.id)||!file.history?.length||pending.has(file.nodeId))continue
   const dates=derive({history:file.history,originalProduct:file.originalProduct,product:file.originalProduct||file.name},file.history)
   cards.push({id:file.id,nodeId:file.nodeId,name:file.name,bank:'',credit:true,rules:file.rules,...dates,standalone:true,archived:true})
 }
 return cards
}
export type PlannerCard=ReturnType<typeof derive>&{
 id:string;nodeId:string;name:string;credit:boolean;bank:string;art?:string;rules:Rule[];standalone:boolean;archived?:boolean
}
export function historyWarning(result:ReturnType<typeof derive>) {
   const next=result.history
   for(const k of ['open','close'])if(next.filter(x=>x.kind===k).length>1)return '已有'+anchorName(k)+'记录，请直接编辑原记录。'
   if(result.closed&&result.opened&&result.closed<result.opened)return '关卡日期不能早于开卡日期。'
   if(next.some(x=>[...conversions,'fee','limit','bonus','replace','upgradeAward'].includes(x.kind)&&result.opened&&x.date<result.opened))return '请先核对开卡日期，部分持卡记录早于开卡。'
   if(next.some(x=>[...conversions,'limit','replace'].includes(x.kind)&&result.closed&&x.date>result.closed))return '关卡后不能再转换产品或调整额度。'
   return ''
}
export function saveFile(book:PlannerBook,card:PlannerCard,patch:Partial<PlannerCard>,changeId?:string):PlannerBook{
 const existing=book.profiles.find(p=>p.id===card.id)
 const file:FileRecord={...existing,id:card.id,nodeId:card.nodeId,name:card.name,
  history:patch.history??card.history,rules:patch.rules??card.rules,originalProduct:patch.originalProduct??card.originalProduct}
 const opened=file.history.find(e=>e.kind==='open')?.date||''
 if(opened!==card.opened&&!card.archived){
   file.openedChange={id:changeId??crypto.randomUUID(),before:card.opened,after:opened}
 }
 return {...book,profiles:[...book.profiles.filter(p=>p.id!==file.id),file]}
}

// Called inside the parent profile transaction. Never save a second copy of
// the user or write finance transactions from an application-history form.
export function applyPlannerOpenDates(user:User,previous:unknown,next:unknown):void {
 const prior=plannerBook(previous)
 for(const entry of plannerBook(next).profiles){
  const change=entry.openedChange
  if(!change||prior.profiles.find(p=>p.id===entry.id)?.openedChange?.id===change.id)continue
  const profile=profileOf(user,entry.nodeId)
  if((profile?.opened||'')!==change.before)throw Error('开卡日期已更新，请重新打开卡片后核对。')
  if((entry.history.find(e=>e.kind==='open')?.date||'')!==change.after)throw Error('请先核对开卡历史和开卡日期。')
  const node=flowNodes(user,cardFlowStateOf(user)).find(n=>n.id===entry.nodeId)
  if(!node||(node.accountId||'node:'+node.id)!==entry.id)throw Error('卡片关联已变化，请重新打开后核对。')
  setWalletProfile(user,entry.nodeId,{opened:change.after||undefined},profile?.revision??0)
 }
}
export const restrictions={none:'无额外限制',family:'同系列持卡限制',bank:'发卡行申请限制',lifetime:'终身一次奖励',other:'其他条件'}
export const anchors={manual:'指定日期',open:'开卡',close:'关卡',apply:'提交申请',approve:'批准申请',decline:'拒绝申请',bonus:'开卡奖励到账',upgrade:'升级',downgrade:'降级',upgradeAward:'升级奖励到账'}
export const anchorName=(k:string)=>anchors[k]||'待核对'
export function evaluate(card:PlannerCard,r:Rule,date:string){
 const list=events(card).filter(h=>h.date<=date)
 const start=r.start==='manual'?r.date:list.filter(h=>h.kind===r.start).at(-1)?.date
 const monthCount=Number(r.months)
 const validStart=validDate(start)&&start>='1900-01-01'&&start<='2099-12-31'
 const end=validStart&&r.months!==''&&Number.isInteger(monthCount)&&monthCount>=0&&monthCount<=120?plus(start,monthCount):''
 const left=end?days(date,end):0
 const elapsed=end?(left<=0?1:Math.min(1,Math.max(0,days(start,date)/Math.max(1,days(start,end))))):0
 const result=(label:string,tone:string,hint:string,hide=false)=>({label,tone,hint,start,date:hide?'':end,left,elapsed})
 if(r.limit==='lifetime'&&list.some(h=>h.kind==='bonus'))return result('已领过奖励','red','已记录开卡奖励，终身限制生效',true)
 if(r.limit!=='none'&&r.confirmed!=='yes')return result(r.confirmed==='no'?'条件未满足':'待核实',r.confirmed==='no'?'red':'muted',restrictions[r.limit]+' · '+(r.confirmed==='no'?'暂不符合':'请核对'),true)
 if(!end)return result('待核实','muted',validStart?'补充冷却月数':r.start==='manual'?'补充起算日期':'缺少「'+anchorName(r.start)+'」记录')
 if(left>0)return result('冷却中','gold','还剩 '+left+' 天')
 return result('时间已满足','mint',left===0?'今天到期':'已满 '+r.months+' 个月')
}
export function review(card:PlannerCard,asOf:string){
 const calc=(i:number)=>evaluate(card,card.rules?.[i]||defaults(i),asOf)
 return {apply:calc(0),bonus:calc(1)}
}
