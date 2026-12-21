import WheelInput from '../date/WheelInput';
import React,{useState} from 'react'
import {History,CalendarClock,Plus,Pencil,ArrowUpRight,ArrowDownRight,FileCheck,FileText,CircleMinus,CircleCheck,CircleX,CreditCard,Gift,Coins,ArrowLeftRight,ShieldCheck,Hourglass,Info,Send,ChevronRight,Trash2,RotateCcw,LockKeyhole} from 'lucide-react'
import {Modal,usd,usePlannerDate} from './ui'

const kinds:any={
  apply:['提交申请',Send,'blue'],approve:['批准申请',FileCheck,'mint'],decline:['拒绝申请',CircleX,'red'],
  open:['开卡',CreditCard,'mint'],bonus:['开卡奖励到账',Gift,'gold'],upgrade:['升级',ArrowUpRight,'blue'],
  downgrade:['降级',ArrowDownRight,'blue'],product:['转换产品',ArrowLeftRight,'blue'],limit:['调整额度',CreditCard,'blue'],
  fee:['收取年费',Coins,'red'],refund:['年费减免',Coins,'mint'],retention:['挽留奖励',Gift,'gold'],
  upgradeAward:['升级奖励到账',Gift,'gold'],replace:['换卡',ArrowLeftRight,'blue'],close:['关卡',CircleMinus,'red'],note:['其他记录',FileText,'muted']
}
import {derive,events,defaults,conversions,anchorName,evaluate,restrictions} from '../../services/cardPlanner'
import {amountKinds,historyWarning} from '../../services/cardPlanner'
const starts=['open','apply','approve','decline','bonus','close','upgrade','downgrade','upgradeAward','manual']
const ruleNames=['再次申请','开卡奖励']
const fmt=(d:string)=>d?.replaceAll('-','/')||'待补'
const tone=(name:string)=>({color:'var(--'+name+')'})
function Progress({data,r}:{data:any,r:any}){
 const {label,date,start,hint,tone:t,elapsed}=data
 const Symbol=t==='mint'?CircleCheck:t==='gold'?Hourglass:t==='red'?LockKeyhole:Info
 return <div className="arch-progress">
   <div className="arch-between"><span className="arch-chip" style={tone(t)}><Symbol/>{label}</span>
     <strong style={tone(t)}>{hint}</strong></div>
   {date?<><div className="arch-progressbar" style={tone(t)}><i style={{width:Math.max(0,elapsed*100)+'%'}}/></div>
     <div className="arch-between"><span>{anchorName(r.start)} · {fmt(start)}</span><span>满 {r.months} 个月 · <b>{fmt(date)}</b></span></div></>:
   <div className="arch-unknown">{anchorName(r.start)}起算 · {r.months===''?'冷却期待补':r.months+' 个月'}</div>}
 </div>
}
function RuleEditor({card,index,save,close,trial}:any){
 const today=usePlannerDate()
 const [r,update]=useState({...defaults(index),...card.rules?.[index]})
 const field=(key:string)=>(e:any)=>update({...r,[key]:e.target.value,...(key==='limit'?{confirmed:'unknown'}:{})})
 return <Modal width={560} title={ruleNames[index]+'资格'} onClose={close}>
   <form className="arch-form" onSubmit={ev=>{ev.preventDefault();save({...r,months:Number(r.months)})}}>
     <label className="field">起算事件<select value={r.start} onChange={field('start')}>{starts.map(k=><option key={k} value={k}>{anchorName(k)}</option>)}</select></label>
     <label className="field">冷却期（月）<input type="number" min="0" max="120" required value={r.months} onChange={field('months')}/></label>
     {r.start==='manual'&&<label className="field arch-full">起算日期<WheelInput type="date" min="1900-01-01" max="2099-12-31" required value={r.date} onChange={field('date')}/></label>}
     <label className={'field '+(r.limit==='none'?'arch-full':'')}>额外条件<select value={r.limit} onChange={field('limit')}>{Object.keys(restrictions).filter(k=>index||k!=='lifetime').map(k=><option key={k} value={k}>{restrictions[k]}</option>)}</select></label>
     {r.limit!=='none'&&<label className="field">人工核对<select value={r.confirmed} onChange={field('confirmed')}><option value="unknown">待核实</option><option value="yes">符合</option><option value="no">不符合</option></select></label>}
     <label className="field">规则来源<input value={r.source} onChange={field('source')} maxLength={120} placeholder="例如发卡行活动条款"/></label>
     <label className="field">核对日期<WheelInput type="date" max={today} value={r.verified} onChange={field('verified')}/></label>
     <div className="arch-live arch-full"><small>按 {fmt(trial)} 试算</small><Progress data={evaluate(card,r,trial)} r={r}/></div>
     <div className="actions arch-full"><button type="button" className="btn" onClick={close}>取消</button><button className="btn primary">保存规则</button></div>
   </form>
 </Modal>
}
function HistoryEditor({card,item,save,close,hidden,kind}:any){
 const today=usePlannerDate()
 const [e,update]=useState(item||{kind:kind||'apply',date:today,amount:'',note:'',product:''})
 const [error,fail]=useState(''),[confirm,setConfirm]=useState(false)
 const field=(key:string)=>(ev:any)=>{update({...e,[key]:ev.target.value});fail('');setConfirm(false)}
 const change=conversions.includes(e.kind)
 function apply(remove=false){
   let next=events(card)
   const v:any={id:item?.id||'manual'+crypto.randomUUID(),kind:e.kind,date:e.date,note:hidden?item?.note||'':e.note.trim()}
   if(change){
     if(!remove&&!e.product?.trim())return fail('请填写新的卡片产品。')
     v.product=e.product?.trim()
   }
   if(amountKinds.includes(e.kind)&&e.amount!==''&&e.amount!=null)v.amount=Number(e.amount)
   if(remove)next=next.filter((x:any)=>x.id!==item.id)
   else if(item)next=next.map((x:any)=>x.id===item.id?v:x)
   else next.push(v)
   const result=derive(card,next)
   if(!remove&&e.date>today)return fail('发生日期不能晚于今天。')
   const warning=historyWarning(result)
   if(warning)return fail(warning)
   save(result,remove)
 }
 return <Modal title={item?'编辑历史记录':'新增历史记录'} width={500} onClose={close}>
   <form className="arch-form" onSubmit={ev=>{ev.preventDefault();apply()}}>
   <label className="field">事件类型<select value={e.kind} onChange={field('kind')}>{Object.keys(kinds).map(k=><option key={k} value={k}>{kinds[k][0]}</option>)}</select></label>
   <label className="field">发生日期<WheelInput type="date" required min="1900-01-01" max={today} value={e.date} onChange={field('date')}/></label>
   {change&&<label className="field arch-full">变更后的卡片产品<input value={e.product||''} required maxLength={60} placeholder="输入新的产品名称" onChange={field('product')}/></label>}
   {amountKinds.includes(e.kind)&&<label className="field arch-full">{['limit','approve'].includes(e.kind)?'信用额度':'记录金额'}（USD，可选）{hidden&&item?.amount!=null?<input disabled placeholder="请先显示金额再修改"/>:<input type="number" min="0" step=".01" max="999999999" value={e.amount??''} onChange={field('amount')} placeholder="仅记录历史，不计入账单"/>}</label>}
   {hidden?<small className="arch-full">显示金额后可查看和编辑备注。</small>:<label className="field arch-full">备注<textarea value={e.note} onChange={field('note')} maxLength={250} rows={2} placeholder="记录变更原因或补充信息"/></label>}
   <small className="arch-full">{change?'保留旧卡历史和账户别名，仅更新档案中的产品。':e.kind==='close'?'关卡后保留历史和未清欠款，卡片移入「已关卡」。':'历史关联资格试算，金额仅供查阅。'}</small>
   {error&&<p role="alert" className="arch-full" style={tone('red')}>{error}</p>}
   <div className="actions arch-full">
     {item&&<button type="button" className="link" style={{marginRight:'auto',...tone('red')}} onClick={()=>confirm?apply(true):setConfirm(true)}><Trash2/>{confirm?'确认删除':'删除'}</button>}
     <button type="button" className="btn" onClick={close}>取消</button><button className="btn primary">保存记录</button>
   </div>
   </form>
 </Modal>
}
export {HistoryEditor,RuleEditor,kinds}
export function Archive({card,patch,notify,hidden,focus}:any){
 const today=usePlannerDate()
 const [edit,setEdit]=useState<any>(focus==='new'?{event:true}:null),[trial,setTrial]=useState(today),[reverse,order]=useState(true)
 const history=events(card)
 if(reverse)history.reverse()
 const close=()=>setEdit(null)
 const rules=[0,1].map(i=>card.rules?.[i]||defaults(i))
 return <div className="arch-region">
 <div className="arch-grid" data-focus={focus}>
  <section className="panel arch-history">
   <div className="arch-top"><History/><h3>卡片历史</h3><small>{history.length} 条</small><i/>
     <button className="link" onClick={()=>order(!reverse)}>{reverse?'最新在前':'最早在前'}</button>
     <button className="btn primary" onClick={()=>setEdit({event:true})}><Plus/>新增记录</button>
   </div>
   {card.credit&&!card.closed&&<div className="arch-shortcuts">{(card.opened?['upgrade','downgrade',...(!history.some(e=>e.kind==='bonus')?['bonus']:[]),'close']:['apply','approve','open']).map(kind=>{const [title,Icon]=kinds[kind];return <button key={kind} onClick={()=>setEdit({event:true,kind})}><Icon/>{title}</button>})}</div>}
   <div className="arch-path">
   {history.map((e:any)=>{
      const [title,Icon,t]=kinds[e.kind]||kinds.note
      return <button className="arch-step" key={e.id} onClick={()=>setEdit({event:true,item:e})} aria-label={'编辑'+title+' '+e.date}>
       <time>{fmt(e.date)}</time><span className="arch-node" style={tone(t)}><Icon/></span>
       <span className="arch-event"><b>{title}</b>{(e.product||!hidden&&e.note)&&<small>{[e.product,hidden?null:e.note].filter(Boolean).join(' · ')}</small>}</span>
       {e.amount!=null&&<b style={tone(t)}>{hidden?'••••':usd(e.amount)}</b>}<ChevronRight/>
      </button>})}
   {!history.length&&<p>暂无历史，可从开卡或申请开始记录。</p>}
   </div>
  </section>
  {card.credit&&<section className="panel arch-rules">
   <div className="arch-top"><CalendarClock/><h3>申请资格与冷却期</h3><i/>
      <label>试算至 <WheelInput aria-label="资格试算日期" required type="date" min={today} max="2099-12-31" value={trial} onChange={e=>{const v=e.target.value;if(v>=today&&v<='2099-12-31')setTrial(v)}}/></label>
      {trial!==today&&<button className="icon" title="回到今天" onClick={()=>setTrial(today)}><RotateCcw/></button>}
   </div>
   <div className="arch-rule-grid">
   {rules.map((r,i)=>{
     const data=evaluate(card,r,trial)
     return <div key={i} className="arch-rule">
       <div className="arch-between"><h4>{i?<Gift/>:<ShieldCheck/>}{ruleNames[i]}资格</h4>
       <button className="link" aria-label={'编辑'+ruleNames[i]+'规则'} onClick={()=>setEdit({index:i})}><Pencil/>编辑规则</button></div>
       <Progress r={r} data={data}/>
       <div className="arch-source"><small>{r.source||'来源待补'} · {r.verified?fmt(r.verified)+' 核对':'尚未核对'}</small>
        {data.left>0&&data.date&&data.date<='2099-12-31'&&<button className="link" onClick={()=>setTrial(data.date)}>试算到期日<ChevronRight/></button>}</div>
     </div>})}
   </div>
   <small className="arch-caption"><Info/>仅按已登记的规则与历史记录试算。审批结果和奖励资格以发卡行确认为准。</small>
  </section>}
 </div>
 {edit?.event&&<HistoryEditor item={edit.item} kind={edit.kind} card={card} hidden={hidden} close={close} save={async(changes:any,removed:boolean)=>{if(!await patch(changes))return;notify((removed?'记录已删除':'历史已保存')+(card.credit?'，资格已重算':''));close()}}/>}
 {edit?.index!=null&&<RuleEditor card={card} index={edit.index} close={close} trial={trial} save={async(v:any)=>{if(!await patch({rules:rules.map((r,i)=>i===edit.index?v:r)}))return;notify('规则已更新');close()}}/>}
 </div>
}
