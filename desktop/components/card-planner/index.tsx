import React,{useMemo,useRef,useState} from 'react'
import {ArrowLeft} from 'lucide-react'
import type {User} from '../../types'
import {useFinanceModule} from '../../services/useFinanceModule'
import {emptyPlanner,plannerBook,plannerCards,saveFile,type Plan,type PlannerBook,type PlannerCard} from '../../services/cardPlanner'
import {PlannerContext} from './ui'
import {Archive} from './Archive'
import {PlanPage} from './Planning'
import {ApplyRecord} from './ApplyRecord'
import {Insights} from './WalletInsights'
import './planner.css'

type Props={
 key?:string|number
 user:User
 today:string
 hidden?:boolean
 onOpen?:(accountId:string)=>void
 onBack?:()=>void
}
export function useClosedCardIds(user:User){
 const [data]=useFinanceModule(user.id,'planner',emptyPlanner)
 return useMemo(()=>new Set(plannerBook(data).profiles.filter(p=>p.history.some(e=>e.kind==='close')).map(p=>p.id)),[data])
}
type Section='archive'|'insights'|'planner'
type EntryProps=Props & {section:Section;accountId?:string}
export function CardPlanner(props:Props){return <Workspace key={props.user.id} {...props} section="planner"/>}
export function WalletInsights(props:Props){return <Workspace key={props.user.id} {...props} section="insights"/>}
export function CardArchive(props:Props&{accountId:string}){
 return <Workspace key={props.user.id+':'+props.accountId} {...props} section="archive"/>
}
function Workspace({user,today,section,hidden=false,onOpen,onBack,accountId}:EntryProps){
 const [data,write]=useFinanceModule(user.id,'planner',emptyPlanner)
 const book=useMemo(()=>plannerBook(data),[data])
 const cards=useMemo(()=>plannerCards(user,book),[user,book])
 const [view,update]=useState({})
 const [selected,select]=useState('')
 const [dialog,edit]=useState<{item?:Plan;initialStatus?:Plan['status']}>()
 const [failure,error]=useState(''),[busy,setBusy]=useState(false)
 const locked=useRef(false)
 const clear=()=>error('')
 const save=async(changes:Partial<PlannerBook>)=>{
   if(locked.current)return false
   locked.current=true
   setBusy(true)
   clear()
   try{
     await write({...book,...changes})
     return true
   }catch(e){error(e instanceof Error?e.message:'保存失败，请重试。');return false}
   finally{locked.current=false;setBusy(false)}
 }
 const patchById=(card:PlannerCard,changes:Partial<PlannerCard>)=>{
   if(JSON.stringify(cards.find(t=>t.id===card.id))!==JSON.stringify(card)){
     error('卡片资料已更新，请关闭编辑框并重新核对。')
     return Promise.resolve(false)
   }
   return save(saveFile(book,card,changes))
 }
 const open=(card:PlannerCard)=>{
   if(onOpen&&!card.standalone)onOpen(card.id)
   else select(card.id)
 }
 function record(item?:Plan,initialStatus?:Plan['status']){edit({item,initialStatus})}
 async function commit(item:Plan|null){
   const plans=book.plans.filter(p=>p.id!==dialog?.item?.id)
   if(item)plans.push(item)
   if(await save({plans}))edit(undefined)
 }
 const card=cards.find(c=>c.id===(selected||accountId))
 const archive=card?<Archive key={card.id} card={card} patch={changes=>patchById(card,changes)} notify={()=>{}} hidden={hidden}/>:
   <p className="ap-empty">请先确认这张信用卡的账户关联。</p>
 const detail=selected&&<div className="ap-inline"><div className="bar ap-title"><div className="row">
   <button className="btn" onClick={()=>select('')}><ArrowLeft/>返回</button><h3>{card?.name}</h3>
 </div></div>{archive}</div>
 return <PlannerContext.Provider value={{today,userId:user.id,busy,failure,clear}}>
  <div className={'hk-plan ap-'+section}>
   {section==='archive'?archive:detail||(section==='insights'?
    <div className="summary-side"><Insights {...book} cards={cards} hidden={hidden} open={open} save={save}/></div>:
    <PlanPage {...{cards,plans:book.plans,record,open,hidden,view,setView:patch=>update(state=>({...state,...patch})),back:onBack,notify:()=>{},patchById}}/>)}
   {dialog&&<ApplyRecord item={dialog.item} initialStatus={dialog.initialStatus} close={()=>edit(undefined)} save={commit} hidden={hidden}/>}
  </div>
 </PlannerContext.Provider>
}