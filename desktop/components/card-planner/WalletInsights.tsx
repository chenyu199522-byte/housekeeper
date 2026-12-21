import React,{useState} from 'react'
import {CalendarDays,ChevronRight,ChevronDown,CreditCard,History,Info,Landmark,Plus,Pencil,RotateCcw} from 'lucide-react'
import {Modal,Thumb,usePlannerDate} from './ui'
import {plus,exitDay} from '../../services/cardPlanner'
import {InquiryForm} from './InquiryForm'

type Inquiry=NonNullable<React.ComponentProps<typeof InquiryForm>['item']>
type Kind=Inquiry['kind']
const methods={hard:'硬查询',soft:'软查询',unknown:'待核实'}
const showDate=(s:string)=>s.replaceAll('-','/')
function CardCount({cards,skip524=[],open,save}:any){
  const today=usePlannerDate(),periodStart=plus(today,-24)
  const inRange=(card:any)=>card.opened>periodStart&&card.opened<=today
  const [detail,setDetail]=useState(false)
  const [earlier,showEarlier]=useState(false)
  const recent=cards.filter(inRange).sort((a,b)=>a.opened.localeCompare(b.opened))
  const rest=cards.filter(c=>!inRange(c)).sort((a,b)=>(b.opened||'').localeCompare(a.opened||''))
  const counted=recent.filter(c=>!skip524.includes(c.id))
  const next=counted[0]&&exitDay(counted[0].opened)
  const missing=cards.filter(c=>!c.opened).length
  function toggle(id:string){
    save({skip524:skip524.includes(id)?skip524.filter(k=>k!==id):[...skip524,id]})
  }
  function person(c:any){
    const skipped=skip524.includes(c.id),eligible=inRange(c)
    const hint=!c.opened?'开卡日待补':c.opened>today?'开卡日在未来':!eligible?'已移出':skipped?'已排除':showDate(exitDay(c.opened))+' 移出'
    return <div className="wi-person" key={c.id}>
      <button type="button" className="wi-card-open" onClick={()=>{setDetail(false);open(c)}}>
        <Thumb card={c}/>
        <span><b>{c.name}</b><small>{c.opened?showDate(c.opened)+' 开卡':'补充日期'}{c.closed?' · 已关卡':''}</small></span>
      </button>
      <small className={eligible&&!skipped?'mint':''}>{hint}</small>
      {eligible&&<button type="button" className={'wi-skip btn'+(skipped?' mint':'')} onClick={()=>toggle(c.id)}>
        {skipped?<><RotateCcw/>恢复</>:'排除'}</button>}
    </div>
  }
  return <section className="panel wi-cards">
    <button type="button" className="wi-open" onClick={()=>{setDetail(true);showEarlier(!!missing)}}>
      <span className="wi-header"><b><CreditCard className="blue"/>Chase 5/24</b><small>计入明细 <ChevronRight/></small></span>
      <span className="wi-numbers"><span>近 24 个月计入 <strong className={'wi-count '+(counted.length>=5?'gold':'mint')}>{counted.length}</strong> 张</span>
        <small>{recent.length!==counted.length?'手动排除 '+(recent.length-counted.length)+' 张':'按开卡日估算'}</small>
      </span>
      <span className="wi-slots">
        {Array.from({length:5},(_,i)=>{
          const card=counted[i]
          return card?<span className="wi-slot" key={i} title={card.name+' · '+showDate(card.opened)}>
            <Thumb card={card}/>{i===4&&counted.length>5&&<span>+{counted.length-5}</span>}
          </span>:<span key={i} className="wi-vacant" aria-hidden="true"><CreditCard/></span>
        })}
      </span>
      <span className="wi-next"><CalendarDays/>{next?'下次移出':'暂无移出日期'}{next&&<time>{showDate(next)}</time>}
        {missing>0&&<small className="gold">{missing} 张待补日期</small>}</span>
    </button>
    {detail&&<Modal title="Chase 5/24 计入明细" width={625} onClose={()=>setDetail(false)}>
      <div className="wi-overview"><b>已计入 {counted.length} 张</b><small>{showDate(periodStart)} 后至 {showDate(today)}</small></div>
      {recent.map(person)}
      {!recent.length&&<small className="wi-empty">近 24 个月没有已登记的开卡记录</small>}
      {!!rest.length&&<><button type="button" className="wi-earlier" aria-expanded={earlier} onClick={()=>showEarlier(!earlier)}>
        超出范围或日期待补 · {rest.length} 张<ChevronDown/></button>
        {earlier&&rest.map(person)}</>}
      <small className="wi-hint"><Info/>仅按卡夹中的开卡日滚动估算，含已关卡。可手动排除不适用的卡片。实际审批以发卡行确认为准。</small>
    </Modal>}
  </section>
}

function Queries({inquiries=[],save,hidden}:any){
  const [kind,setKind]=useState<Kind>('credit')
  const [detail,setDetail]=useState(false)
  const [draft,setDraft]=useState<Inquiry|null|undefined>()
  const credit=kind==='credit'
  const rows:Inquiry[]=inquiries.filter(q=>q.kind===kind).sort((a,b)=>b.date.localeCompare(a.date))
  async function commit(item:Inquiry|null){
    const updated=!item?inquiries.filter(q=>q.id!==draft?.id):draft?inquiries.map(q=>q.id===item.id?item:q):[item,...inquiries]
    if(!await save({inquiries:updated}))return
    if(item)setKind(item.kind)
    setDraft(undefined)
  }
  const tabs=<div className="wi-tabs" role="group" aria-label="查询记录类别">
    {(['credit','bank'] as const).map(k=><button type="button" key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>
      {k==='credit'?<><CreditCard/>信用卡</>:<><Landmark/>银行开户</>}
      <small>{inquiries.filter(q=>q.kind===k).length}</small>
    </button>)}
  </div>
  const add=<button type="button" className="wi-add link" onClick={()=>setDraft(null)}><Plus/>登记查询</button>
  function line(q:Inquiry,full:boolean){
    return <button key={q.id} type="button" className={full?'wi-event':'wi-inquiry'} onClick={()=>setDraft(q)}>
      <span className="wi-firm"><b>{q.name}</b><small>{q.bureau}</small>{full&&!hidden&&q.note&&<small>{q.note}</small>}</span>
      {credit&&<span className={'wi-method wi-'+q.method}>{methods[q.method]}</span>}
      <time>{showDate(q.date)}</time>
      {full?<Pencil/>:<ChevronRight/>}
    </button>
  }
  const empty=<small className="wi-empty">暂无{credit?'信用卡':'银行开户'}查询记录</small>
  return <section className="panel wi-queries">
    <div className="ap-head"><h3><History className="mint"/>查询记录</h3>{add}</div>
    {tabs}
    {rows.length?rows.slice(0,3).map(q=>line(q,false)):empty}
    <div className="wi-footer">
      <small>查询不计入 5/24</small>
      <button className="wi-all link" type="button" onClick={()=>setDetail(true)}>全部记录<ChevronRight/></button>
    </div>
    {detail&&draft===undefined&&<Modal title="全部查询记录" width={570} onClose={()=>setDetail(false)}>
      <div className="wi-full">
        {tabs}
        {rows.length?rows.map(q=>line(q,true)):empty}
        <div className="wi-footer"><small>仅展示手动登记的记录</small>{add}</div>
      </div>
    </Modal>}
    {draft!==undefined&&<InquiryForm item={draft} kind={kind} close={()=>setDraft(undefined)} save={commit} hidden={hidden}/>}
  </section>
}

export function Insights(props:any){
  return <><CardCount {...props}/><Queries {...props}/></>
}
