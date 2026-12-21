import WheelInput from '../components/date/WheelInput';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {
  AlertCircle, ArrowLeft, ArrowRight, Ban, CheckCircle2, ChevronRight, CircleHelp, Clock3,
  History, RefreshCw, RotateCcw, Search, ShieldAlert, Undo2, XCircle,
} from 'lucide-react'
import type {User} from '../types'
import {listActivity, subscribeActivity, undoActivity, type Activity} from '../services/assistantActivity'
import {calendarDate, localDateKey} from '../services/localDate'
import {useLocalToday} from '../services/useLocalToday'
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor'
import './assistant-activity.css'

const sources = {api:'API 助手',external:'Dot / 外部',user:'本人',system:'系统'} as const
const statuses = {
  started:['进行中',Clock3], ok:['成功',CheckCircle2], blocked:['已拦截',Ban],
  failed:['失败',XCircle], cancelled:['已取消',RotateCcw], undone:['已撤销',Undo2],
  uncertain:['待核实',CircleHelp],
} as const
const pageSize = 60
const normalize = (value:string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
const abnormal = (row:Activity) => row.risk || ['blocked','failed','uncertain'].includes(row.status)
const time = new Intl.DateTimeFormat('zh-CN',{hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'})

function describe(row:Activity) {
  const at = new Date(row.at)
  const valid = Number.isFinite(at.getTime())
  return {
    row, day:valid ? localDateKey(at) : '', clock:valid ? time.format(at) : '时间未知',
    searchable:normalize([row.module,row.action,row.summary,row.details,sources[row.source],statuses[row.status][0],
      row.requestId,row.targetId,row.id].join(' ')),
  }
}

// Keep each call available for audit. By default present one outcome per conversation turn,
// including every intermediate send/read and its own timestamp in the expanded view.
function byRequest(events:Activity[]){
 const result:Activity[]=[]
 const groups=new Map<string,Activity[]>()
 for(const row of events){
   if(row.source!=='api'||!row.requestId){result.push(row);continue}
   const key=localDateKey(new Date(row.at))+'|'+row.requestId
   const old=groups.get(key)
   if(old)old.push(row)
   else{const first={...row};result.push(first);groups.set(key,[first])}
 }
 for(const rows of groups.values()){
   if(rows.length===1)continue
   const first=rows[0]
   const trail=rows.slice().reverse().map(r=>[time.format(new Date(r.at)),r.action,r.summary,statuses[r.status][0],r.details,r.id].filter(Boolean).join(' · ')).join('\n')
   first.risk=rows.some(abnormal)
   first.details=[first.details,'本次共 '+rows.length+' 步',trail].filter(Boolean).join('\n\n')
   if(first.action==='发送'&&first.status==='ok'){
     const reads=rows.filter(r=>r.action==='查询')
     first.action=reads.length?'查询':'对话'
     first.summary=reads.length?reads.map(r=>r.summary).reverse().join('、')+' · 未改动资料':'本轮未写入 · '+rows.at(-1)!.summary.replace('发送请求 · ','')
   }
 }
 return result
}
function ActivityItem({entry,showDate,busy,undo}:{
  key?:string
  entry:ReturnType<typeof describe>
  showDate:boolean
  busy:string
  undo:(event:Activity)=>Promise<void>
}) {
  const {row,clock,day} = entry
  const [label,Icon] = statuses[row.status]
  const [confirm,setConfirm] = useState(false)
  return <li data-testid="activity-row" data-source={row.source} data-status={row.status}>
    <details onToggle={e=>{if (!e.currentTarget.open) setConfirm(false)}}>
      <summary>
        <time dateTime={row.at}>{showDate && day && <span>{day}</span>}{clock}</time>
        <span className="hk-act-origin">{sources[row.source]}</span>
        <span className="hk-act-what">
          <strong>{row.module}<span className="hk-act-divider">·</span>{row.action}
            {row.risk && <span className="hk-act-risk"><ShieldAlert size={14} aria-hidden/>需留意</span>}
          </strong>
          <span className="hk-act-caption">{row.summary}</span>
        </span>
        <span className="hk-act-status"><Icon size={16} aria-hidden/>{label}</span>
        <ChevronRight className="hk-act-expand" size={17} aria-hidden/>
      </summary>
      <div className="hk-act-body">
        {row.details && <p>{row.details}</p>}
        {row.source === 'external' && <p>来自外部助手接口，可能由 Dot 或其他已授权助手发起。</p>}
        <dl>
          <dt>本机时间</dt><dd>{day} {clock}</dd>
          {row.requestId && <><dt>请求编号</dt><dd>{row.requestId}</dd></>}
          {row.targetId && <><dt>关联记录</dt><dd>{row.targetId}</dd></>}
          <dt>操作编号</dt><dd>{row.id}</dd>
        </dl>
        {row.canUndo && row.status === 'ok' && (confirm ?
          <div className="hk-act-confirm" role="group" aria-label="确认撤销操作">
            <p>要撤销这次“{row.action}”操作吗？</p>
            <button type="button" disabled={!!busy} onClick={()=>setConfirm(false)}>取消</button>
            <button type="button" disabled={!!busy} className="hk-act-undo"
              onClick={()=>void undo(row).finally(()=>setConfirm(false))}>
              {busy===row.id?'撤销中…':'确认撤销'}
            </button>
          </div>
          : <button type="button" disabled={!!busy} onClick={()=>setConfirm(true)}><Undo2 size={15} aria-hidden/>撤销操作</button>
        )}
      </div>
    </details>
  </li>
}

function ActivityLog({userId}:{userId:string; key?:string}) {
  const today = useLocalToday()
  const [selected,setSelected] = useState<string | undefined>()
  const day = selected ?? today
  const [source,setSource] = useState('')
  const [exceptions,setExceptions] = useState(false)
  const [query,setQuery] = useState('')
  const [limit,setLimit] = useState(pageSize)
  const [records,setRecords] = useState<Activity[]>()
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState(false)
  const [notice,setNotice] = useState<{failed:boolean;text:string}>()
  const [busy,setBusy] = useState('')
  const request = useRef(0)
  const locked = useRef(false)
  const mounted = useRef(false)
  const refresh = useCallback(async () => {
    const run = ++request.current
    setLoading(true)
    try {
      const data = await listActivity(userId)
      if (!data.every(row=>row && Object.hasOwn(statuses,row.status) && Object.hasOwn(sources,row.source)
        && [row.id,row.at,row.action,row.summary,row.module].every(value=>typeof value==='string'))) {
        throw new Error('操作记录格式异常。')
      }
      if (mounted.current && run === request.current) {
        setRecords(data)
        setError(false)
      }
    } catch {
      if (mounted.current && run === request.current) setError(true)
    } finally {
      if (mounted.current && run === request.current) setLoading(false)
    }
  },[userId])
  useEffect(()=>{
    mounted.current = true
    const unsubscribe = subscribeActivity(userId,()=>{void refresh()})
    void refresh()
    return () => { mounted.current=false; request.current++; unsubscribe() }
  },[userId,refresh])
  const undo = async (row:Activity) => {
    if (locked.current || !row.canUndo || row.status !== 'ok') return
    locked.current=true
    setBusy(row.id)
    setNotice(undefined)
    try {
      const text=await undoActivity(userId,row.id)
      if (mounted.current) setNotice({failed:false,text})
    } catch (e) {
      if (mounted.current) setNotice({failed:true,text:e instanceof Error ? e.message : '撤销结果待核实，请刷新后检查。'})
    } finally {
      if (mounted.current) await refresh()
      locked.current=false
      if (mounted.current) setBusy('')
    }
  }
  const [allSteps,showSteps]=useState(false)
  const prepared=useMemo(()=>(allSteps?records??[]:byRequest(records??[])).map(describe),[records,allSteps])
  const term = normalize(query)
  const matching = useMemo(()=>prepared.filter(entry =>
    (!day || day === entry.day) && (!source || entry.row.source === source) &&
    (!term || entry.searchable.includes(term))
  ),[prepared,day,source,term])
  const issues = matching.filter(entry=>abnormal(entry.row))
  const visible = exceptions ? issues : matching
  useEffect(()=>setLimit(pageSize),[day,source,term,exceptions])
  const step = (offset:number) => {
    const date = calendarDate(day || today)
    date.setDate(date.getDate() + offset)
    const next = localDateKey(date)
    setSelected(next===today ? undefined : next)
  }
  const reset = () => { setSelected(undefined); setSource(''); setExceptions(false); setQuery('') }
  const filtered = !!(source || query || exceptions)
  return <section className="hk-activity" aria-labelledby="activity-title" data-testid="assistant-activity">
    <header className="hk-act-header">
      <div>
        <h1 id="activity-title">操作记录</h1>
        <p>按本机时间显示。展开查看发送范围、处理步骤和撤销选项。</p>
      </div>
      <span className="studio-edit-slot" />
      <button type="button" onClick={()=>void refresh()} disabled={loading} aria-label="刷新操作记录">
        <RefreshCw size={16} aria-hidden/>{loading?'读取中':'刷新'}
      </button>
    </header>
    <div className="hk-act-panel">
      <div className="hk-act-controls">
        <div className="hk-act-period" role="group" aria-label="日期范围">
          <button type="button" aria-pressed={day===today} onClick={()=>setSelected(undefined)}>今天</button>
          <button type="button" aria-pressed={!day} onClick={()=>setSelected('')}>全部日期</button>
        </div>
        <div className="hk-act-date">
          <button type="button" aria-label="前一天" onClick={()=>step(-1)}><ArrowLeft size={15} aria-hidden/></button>
          <WheelInput type="date" aria-label="操作日期" max={today} value={day}
            onChange={e=>setSelected(e.target.value===today ? undefined : e.target.value)}/>
          <button type="button" aria-label="后一天" disabled={!day||day>=today} onClick={()=>step(1)}><ArrowRight size={15} aria-hidden/></button>
        </div>
        <select aria-label="操作来源" value={source} onChange={e=>setSource(e.target.value)}>
          <option value="">全部来源</option>
          {Object.entries(sources).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        <label className="hk-act-search">
          <Search size={16} aria-hidden/>
          <input type="search" placeholder="搜索操作、摘要或编号" aria-label="搜索操作记录"
            value={query} onChange={e=>setQuery(e.target.value)}/>
        </label>
      </div>
      {notice && <p className="hk-act-notice" role={notice.failed?'alert':'status'}>{notice.text}</p>}
      {error ? <div role="alert" className="hk-act-empty">
        <AlertCircle aria-hidden size={26}/><h2>无法读取操作记录</h2>
        <button type="button" disabled={loading} onClick={()=>void refresh()}>重试</button>
      </div> : !records ? <p className="hk-act-empty" role="status">正在读取操作记录…</p> : <>
        <div className="hk-act-stats">
          <span role="status"><strong>{visible.length}</strong> 条操作
            <span className="hk-act-divider">·</span>异常 {issues.length} 条</span>
          <div className="flex gap-2 flex-wrap">
          <button type="button" aria-pressed={allSteps} onClick={()=>showSteps(v=>!v)}>逐步显示</button>
          <button type="button" aria-pressed={exceptions} title="显示失败、已拦截、待核实及标记风险的操作"
            onClick={()=>setExceptions(x=>!x)}><ShieldAlert size={15} aria-hidden/>只看异常</button></div>
        </div>
        {visible.length ? <>
          <div className="hk-act-labels" aria-hidden="true">
            <span>时间</span><span>来源</span><span>操作与摘要</span><span>结果</span>
          </div>
          <ol aria-label="操作列表">
            {visible.slice(0,limit).map(entry=><ActivityItem
              key={entry.row.id + ':' + entry.row.status} entry={entry}
              showDate={!day} busy={busy} undo={undo}/>)}
          </ol>
          {limit < visible.length && <button type="button" className="hk-act-more"
            onClick={()=>setLimit(value=>value+pageSize)}>加载更多（余 {visible.length-limit} 条）</button>}
        </> : <div className="hk-act-empty">
          <History size={28} aria-hidden/>
          <h2>{filtered?'没有符合条件的操作':day===today?'今天还没有操作记录':day?'这一天没有操作记录':'暂无操作记录'}</h2>
          {filtered ? <button type="button" onClick={reset}>清除筛选</button> :
            day && <button type="button" onClick={()=>setSelected('')}>查看全部日期</button>}
        </div>}
      </>}
    </div>
  </section>
}

export default function AssistantActivity({user}:{user:User}) {
  // A profile switch invalidates the entire view, including expanded details and undo prompts.
  return <PageAppearanceEditor user={user} page="assistantActivity">
    <ActivityLog key={user.id} userId={user.id}/>
  </PageAppearanceEditor>
}
