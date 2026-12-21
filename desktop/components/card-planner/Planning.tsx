import WheelInput from '../date/WheelInput';
import React,{useState,useId} from 'react'
import {CalendarClock,ArrowLeft,ChevronRight,ChevronDown,Plus,CalendarDays,CalendarCheck,ShieldCheck,Gift,ArrowUpRight,ArrowRight,RotateCcw,Clock3,History,Search,CheckCircle2,Info,Pencil,LockKeyhole,FilePenLine,CreditCard,ChartNoAxesCombined,Hourglass} from 'lucide-react'
import {usePlannerDate,Thumb,tint,usd} from './ui'
import {review,events,defaults,anchorName,plus} from '../../services/cardPlanner'
import {HistoryEditor,RuleEditor,kinds} from './Archive'


const fmt=(x:string)=>x?.replaceAll('-','/')||'待补'
const diff=(x:string,ref:string)=>Math.round((Date.parse(x)-Date.parse(ref))/86400000)
function when(date:string,today:string){
 const n=diff(date,today)
 return n===0?'今天':n===1?'明天':n<0?'已过 '+(-n)+' 天':'还有 '+n+' 天'
}
const byDate=(a,b)=>a.date.localeCompare(b.date)
const isPlan=p=>!p.status||p.status==='plan'
function collect(cards,plans,trial:string){
 const rows=cards.map(card=>({card,tests:Object.values(review(card,trial))}))
 const scheduled=plans.filter(isPlan).sort(byDate)
 const pending=plans.filter(p=>p.status==='pending').sort(byDate)
 const dates=rows.flatMap(({card,tests})=>tests.map((test,index)=>({card,index,...test}))).filter(a=>a.tone==='gold'&&a.date).sort(byDate)
 const verify=rows.filter(r=>r.tests.some(t=>t.tone==='muted'))
 return {rows,scheduled,pending,dates,verify}
}
const rulesFor=t=>[0,1].map(i=>t.rules?.[i]||defaults(i))
const getKey=(d)=>d.card.id+'-'+d.index

function Horizon(){
 const id=useId().replaceAll(':','')
 return <svg className="ap-sky" viewBox="0 0 285 112" fill="none" aria-hidden="true">
 <defs>
 <radialGradient id={id+'sun'}><stop stopColor="#ffdb9f" stopOpacity=".57"/><stop offset="1" stopColor="#ffb178" stopOpacity="0"/></radialGradient>
 <linearGradient id={id+'ridge'} x2="0" y2="1"><stop stopColor="#759fbc"/><stop offset="1" stopColor="#3e577c"/></linearGradient>
 <linearGradient id={id+'front'} x2=".9" y2=".3"><stop stopColor="#234560"/><stop offset="1" stopColor="#1d304e"/></linearGradient>
 </defs>
 <circle cx="197" cy="53" r="58" fill={'url(#'+id+'sun)'}/>
 <circle cx="197" cy="53" r="27" fill="#ffe5b5"/>
 <path d="M0 98L40 78 49 81 100 57 114 64 136 52 151 61 168 55 183 66 209 48 225 54 259 32 285 48V112H0Z" fill={'url(#'+id+'ridge)'}/>
 <path d="M114 64L136 52 151 61 139 58 136 60 131 57ZM183 66L209 48 225 54 212 53 215 59 205 54ZM225 54L259 32 278 44 260 38 250 48 251 41Z" fill="#d6e6fc" opacity=".85"/>
 <path d="M0 94L52 72 70 79 115 52 143 70 159 65 189 81 246 53 252 54 285 39V112H0Z" fill="#305879"/>
 <path d="M115 52L95 64 106 61 100 69 115 57 128 61ZM237 58L246 53 252 54 285 39V43L268 53 271 49 253 59Z" fill="#86b4ca"/>
 <path d="M0 94Q50 78 102 78L149 70 175 80 185 78 198 84Q233 73 285 51V112H0Z" fill={'url(#'+id+'front)'}/>
 <path d="M107 91L142 86 155 87 176 82Q202 86 238 92L196 93 156 91Z" fill="#83b1c4" opacity=".35"/>
 <path d="M1 112V92L80 86 103 93 137 102 171 98 204 101 224 94 245 91 285 71V112Z" fill="#142d47"/>
 <path d="M79 66Q85 13 174 14" stroke="#dfedff" strokeWidth="1" strokeLinecap="round" strokeDasharray="2 4" opacity=".6"/>
 <path d="M172 13l8 1-4-6 2 .3 6 6 6 1q3 1 0 2l-6-.2-7 4.4-2-.3 5-4.7-6-.9z" fill="#fff2d5"/>
 {[[90,15],[126,32],[145,9],[242,37],[255,14],[66,45],[223,19],[273,25],[163,37]].map(([x,y],i)=><circle key={i} cx={x} cy={y} fill="#fff" opacity=".72" r={i%3===0?1:.6}/>)}
 </svg>
}
function Highlight({plan,record,pending,hidden}){
 const today=usePlannerDate()
 const waiting=!plan&&!!pending,p=plan||pending
 return <button className={'ap-feature '+(p?'plan-entry':'ap-no-plan')} onClick={()=>record(p)}>
 <Horizon/><span className="ap-fg">
 <small>{waiting?<Clock3/>:<CalendarDays/>}{!p?'申请计划':waiting?'审批中':p.date<today?'计划日已过':'下次申卡计划'}</small>
 <b title={p?.name}>{p?.name||'添加想申请的信用卡'}</b>
 <span>{p?<>{fmt(p.date)}<em/>{waiting?'已等 '+(-diff(p.date,today))+' 天':when(p.date,today)}</>:<>选择日期 <ArrowRight/></>}</span>
 </span></button>
}
function Rule({test:t,rule:r,edit,card,index}){
 const {tone}=t,ok=tone==='mint',later=tone==='gold'
 const Icon=ok?CheckCircle2:later?Hourglass:tone==='red'?LockKeyhole:Info
 return <button className={'ap-rule '+tone} onClick={edit} aria-label={card.name+' · 编辑'+(index?'开卡奖励':'再次申请')+'规则'}>
  <span className="ap-pair"><strong><Icon/>{ok?'已满期':later?'还剩 '+t.left+' 天':t.label}</strong>{t.date&&<b>{fmt(t.date)}</b>}</span>
  <span className="ap-track">{t.date&&<i style={{width:(t.elapsed*100)+'%'}}/>}</span>
  <span className="ap-pair"><small>{t.date?(r.start==='bonus'?'奖励到账':anchorName(r.start))+'后 '+r.months+' 个月':t.hint}</small>{t.date&&<small>从 {fmt(t.start)} 起</small>}</span>
  <Pencil className="ap-pencil"/>
 </button>
}

const statuses={pending:['审批中',Clock3,'gold'],approved:['已获批',CheckCircle2,'mint'],declined:['已拒绝',LockKeyhole,'red']}
const logs=['全部记录','申卡','开关卡','升降级','奖励']
function records(cards,plans){
 const list=cards.flatMap(card=>events(card).map(item=>{
  const group=['apply','approve','decline'].includes(item.kind)?1:['open','close'].includes(item.kind)?2:['upgrade','downgrade','product'].includes(item.kind)?3:['bonus','upgradeAward','retention'].includes(item.kind)?4:0
  return {group,key:card.id+'-'+item.id,card,item,day:item.date,kind:kinds[item.kind]||kinds.note,name:card.name,desc:[item.product,item.note].filter(Boolean).join(' · ')}
 }))
 for(const item of plans.filter(x=>!isPlan(x)))list.push({group:1,key:'log-'+item.id,item,day:item.resultDate||item.date,kind:statuses[item.status],name:item.name,desc:[item.bank,'申请于 '+fmt(item.date),item.note].filter(Boolean).join(' · ')})
 return list.sort((a,b)=>b.day.localeCompare(a.day))
}
function Recent({cards,plans,record,edit,hidden,view,setView}){
 const {log=0,count=6}=view
 const all=records(cards,plans).filter(r=>!log||log===r.group)
 return <section className="panel ap-history">
 <div className="ap-head"><h3><History className="blue"/>历史记录 <small>{all.length} 条</small></h3>
 <div className="seg slim">{logs.map((x,i)=><button key={i} className={i===log?'on':''} onClick={()=>setView({log:i,count:6})}>{x}</button>)}</div></div>
 {all.slice(0,count).map(({key,item,kind,card,day,name,desc})=>{
 const [title,Icon,col]=kind
 return <button className="ap-log" key={key} onClick={()=>card?edit({card,item}):record(item)}>
 <time>{fmt(day)}</time><span className={col}><Icon/>{title}</span><b>{name}</b>
 <small>{hidden?(card?'卡片档案':'独立记录'):desc||'—'}</small><strong>{item.amount!=null&&(hidden?'••••':usd(item.amount))}</strong><ChevronRight/>
 </button>})}
 {!all.length&&<p className="ap-empty">暂无这类记录</p>}
 {all.length>6&&<button className="ap-show" onClick={()=>setView({count:count>=all.length?6:count+10})}>{count>=all.length?'收起记录':'展开更多记录'}<ChevronDown style={{rotate:count>=all.length?'180deg':'0deg'}}/></button>}
 </section>
}


function Frequency({cards,open}){
 const today=usePlannerDate()
 const [term,setTerm]=useState(24)
 const start=n=>plus(today,-n)
 const inRange=n=>cards.filter(c=>c.opened&&c.opened>start(n)&&c.opened<=today).sort((a,b)=>b.opened.localeCompare(a.opened))
 const within=inRange(term)
 return <section className="panel ap-frequency">
 <div className="ap-head"><h3><ChartNoAxesCombined className="mint"/>开卡频率</h3><small>含已关卡</small></div>
 <div className="ap-counters">{[6,12,24].map(n=><button key={n} onClick={()=>setTerm(n)} aria-pressed={term===n}><small>近 {n} 个月</small><b>{inRange(n).length}<small> 张</small></b></button>)}</div>
 <div className="ap-months">{Array.from({length:24},(_,i)=>{
   const begin=start(24-i),end=start(23-i)
   const set=cards.filter(c=>c.opened>begin&&c.opened<=end)
   return <i key={i} className={i<24-term?'out':set.length?'filled':''} title={fmt(begin)+' 后至 '+fmt(end)+' · '+set.length+' 张'}/>
 })}</div>
 {within.map(c=><button className="ap-recent" onClick={()=>open(c)} key={c.id}><Thumb card={c}/><span>{c.name}</span><time>{fmt(c.opened)}</time><ChevronRight/></button>)}
 {!within.length&&<p className="ap-empty">这段时间没有开卡记录</p>}
 </section>
}
function Agenda({cards,plans,record,open,hidden,setView}){
 const today=usePlannerDate()
 const {dates,scheduled,pending}=collect(cards,plans,today)
 const items=[...dates,...scheduled.slice(1).map(item=>({item,date:item.date}))].sort(byDate)
 const next=scheduled[0]||pending[0]
 return <section className="panel ap-agenda">
 <div className="ap-head"><h3><CalendarDays className="blue"/>申卡日程</h3><small>{fmt(today)}</small></div>
 <Highlight plan={scheduled[0]} pending={pending[0]} record={record} hidden={hidden}/>
 {next&&<div className="ap-note"><small>{!hidden&&next.note}</small>{isPlan(next)&&next.date>=today&&<button className="link" onClick={()=>setView({trial:next.date})}>试算当日冷却期<ArrowRight/></button>}</div>}
 {pending.filter(v=>v!==next).map(p=><button className="ap-extra" key={p.id} onClick={()=>record(p)}><Clock3 className="gold"/><span>{p.name}</span><small>审批中</small><ChevronRight/></button>)}
 <div className="ap-timeline">
 {items.map(d=>{
   const Icon=d.item?CalendarCheck:d.index?Gift:CreditCard
   const tone=d.item?'mint':d.index?'gold':'blue'
   return <button key={d.item?'plan-'+d.item.id:getKey(d)} className={'ap-moment '+tone} onClick={()=>d.item?record(d.item):open(d.card)}>
   <time>{fmt(d.date).slice(0,4)}<b>{fmt(d.date).slice(5)}</b></time>
   <span className="ap-dot"><Icon/></span>
   <span className="ap-name"><b>{(d.card||d.item).name}</b><small>{d.item?'计划申请':d.index?'开卡奖励冷却期满':'再次申请冷却期满'}</small></span>
   <ChevronRight/></button>
 })}
 </div>
 </section>
}
const scopes=['全部','冷却中','已满期','待核实','已关卡']
function filter(r,scope){
 if(scope==='已关卡')return !!r.card.closed
 if(scope==='全部')return true
 return r.tests.some(t=>t.tone===({'冷却中':'gold','已满期':'mint','待核实':'muted'} as any)[scope])
}
export function PlanPage(props){
 const {cards,plans,record,open,hidden,view,setView,back,notify,patchById}=props
 const today=usePlannerDate()
 const {trial=today,scope='全部',query=''}=view,[modal,edit]=useState<any>(null)
 const {rows}=collect(cards,plans,trial)
 const search=rows.filter(({card:c})=>[c.name,c.bank,c.product].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 const matches=search.filter(r=>filter(r,scope))
 const close=()=>edit(null)
 async function commit(changes){
  if(!await patchById(modal.card,changes))return;close();notify('已保存并重新计算冷却期')
 }
 return <main className="ap-page">
 <div className="bar ap-title"><div className="row">{back&&<button className="btn" onClick={back}><ArrowLeft/>返回卡夹</button>}<h1>申请规划</h1></div>
 <div className="row"><button className="btn ap-register" onClick={()=>record(undefined,'pending')}><FilePenLine/>登记申请</button><button className="btn primary plan-new" onClick={()=>record()}><Plus/>新增计划</button></div></div>
 <div className="ap-grid">
 <div className="ap-left">
 <section className="panel ap-compare">
 <div className="ap-head ap-tools">
 <h3><ShieldCheck className="mint"/>资格与冷却期</h3>
 <div className="seg slim">{scopes.map(s=><button key={s} title={s==='已关卡'?'已关闭的信用卡':s==='全部'?'所有信用卡':'至少有一项'+s} className={scope===s?'on':''} onClick={()=>setView({scope:s})}>{s}<small>{search.filter(r=>filter(r,s)).length}</small></button>)}</div>
 <label className="find"><Search/><input type="search" aria-label="搜索信用卡" value={query} placeholder="搜索卡名或银行" onChange={e=>setView({query:e.target.value})}/></label>
 <label className="ap-date">试算至<WheelInput aria-label="全部信用卡试算日期" required type="date" min={today} max="2099-12-31" value={trial} onChange={e=>{const t=e.target.value;if(t>=today&&t<='2099-12-31')setView({trial:t})}}/></label>
 {trial!==today&&<button className="icon" title="回到今天" onClick={()=>setView({trial:today})}><RotateCcw/></button>}
 </div>
 <div className="ap-caption ap-cols"><span>信用卡</span><span><CreditCard/>再次申请</span><span><Gift/>开卡奖励</span><span>管理</span></div>
 {matches.map(({card,tests})=>{
 const rules=rulesFor(card)
 return <article className="ap-row ap-cols" style={tint(card)} key={card.id}>
 <button className="ap-identity" onClick={()=>open(card)}><Thumb card={card}/><span className="ap-name"><b>{card.name}</b><small>{card.closed?'已关卡 · '+fmt(card.closed):card.opened?fmt(card.opened)+' 开卡':'开卡日待补'}</small>{card.product!==card.name&&card.history.some(r=>r.product)&&<small>{card.product}</small>}</span></button>
 {tests.map((test,index)=><div key={index} className="ap-cell"><small>{index?'开卡奖励':'再次申请'}</small><Rule test={test} card={card} rule={rules[index]} index={index} edit={()=>edit({card,index})}/></div>)}
 <div className="ap-manage"><button className="link" onClick={()=>open(card)}>档案<ChevronRight/></button><button onClick={()=>edit({card})}><Plus/>记录</button></div>
 </article>})}
 {!matches.length&&<p className="ap-empty">没有匹配的信用卡</p>}
 <small className="ap-help"><Info/>按已登记的规则试算。已满期仅表示时间条件满足，审批和奖励资格由发卡行确认。</small>
 </section>
 <Recent {...props} edit={edit}/>
 </div>
 <aside className="ap-right"><Agenda {...props}/><Frequency cards={cards} open={open}/></aside>
 </div>
 {modal&&(modal.index!=null?<RuleEditor {...modal} trial={trial} close={close} save={v=>commit({rules:rulesFor(modal.card).map((r,i)=>modal.index===i?v:r)})}/>:<HistoryEditor {...modal} hidden={hidden} close={close} save={commit}/>)}
 </main>
}

