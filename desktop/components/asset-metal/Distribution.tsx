import React, { useState } from 'react'
import { ChartPie, ChevronDown, EyeOff } from 'lucide-react'
import './distribution.css'

type Slice = { id:string; name:string; value:number|null; color:string }
type Props = {
  rows: Slice[]
  metric: string
  hidden: boolean
  fmt: (n:number|null)=>string
  selected: string
  onSelect: (id:string) => void
  onHover: (id:string) => void
}
const percent = (part:number,total:number) => {
  if (part === 0 || total === 0) return '0%'
  const p = part * 100 / total
  return p < .05 ? '<0.1%' : p > 99.95 && p < 100 ? '>99.9%' : Number(p.toFixed(1))+'%'
}
const turn = Math.PI * 2
const pt = (radius:number,a:number) => [100+radius*Math.sin(a),100-radius*Math.cos(a)].join(',')
// Trim each end independently so even small slices retain their own hit area.
function sector(a:number,b:number,r:number,trim:number) {
  const from=a+trim, to=b-trim, large=to-from>Math.PI?1:0
  return 'M'+pt(r,from)+'A'+r+','+r+' 0 '+large+' 1 '+pt(r,to)+
    'L'+pt(76,to)+'A76,76 0 '+large+' 0 '+pt(76,from)+'Z'
}

export function Distribution({ rows, metric, fmt, hidden, selected, onSelect, onHover }:Props) {
  const [hot, setHot] = useState('')
  const [expanded, setExpanded] = useState(false)
  const hover = (id:string) => { setHot(id); onHover(id) }
  const toggle = (id:string) => onSelect(id === selected ? '' : id)
  const active = hidden ? '' : hot || selected
  const current = rows.find(a => a.id === active)
  const known = rows.filter(a => a.value !== null)
  const positive = known.filter(a => a.value! > 0).sort((a,b) => b.value!-a.value!)
  const others = known.filter(a => a.value! <= 0)
  const unknown = rows.filter(a => a.value === null)
  const total = positive.reduce((v,a) => v + a.value!,0)
  const net = others.reduce((v,a) => v + a.value!,total)
  const negative = others.filter(a => a.value! < 0).length
  const summary = [negative && ('负余额 '+negative), others.length-negative && ('零余额 '+(others.length-negative)), unknown.length && ('待补 '+unknown.length)].filter(Boolean).join('　')
  const number = fmt(current ? current.value : known.length ? net : null)
  const line = (a:Slice) => (
    <button type="button" className="hd-dist-line" key={a.id} aria-pressed={a.id===selected}
      data-hover={a.id===active} onClick={()=>toggle(a.id)}
      onPointerEnter={()=>hover(a.id)} onPointerLeave={()=>hover('')}
      onFocus={e=>{ if (e.currentTarget.matches(':focus-visible')) hover(a.id) }} onBlur={()=>hover('')}>
      <span className="hd-dot" style={{background:a.color}}/>
      <span className="hd-dist-name" title={a.name}>{a.name}</span>
      <span className="hd-dist-amount" data-negative={(a.value??0)<0}>{fmt(a.value)}</span>
      <span className="hd-dist-share">{a.value===null || a.value<0 ? '—' : percent(a.value,total)}</span>
    </button>
  )
  let sum = 0
  return <section className="ah-panel hd-dist" aria-label="资金分布">
    <div className="hd-dist-heading"><ChartPie aria-hidden="true"/><h3>资金分布</h3><small>{metric}</small></div>
    {hidden ? <div className="hd-dist-locked"><EyeOff/>金额与占比已隐藏</div> : !rows.length ?
      <div className="hd-dist-locked">暂无可展示的账户</div> : <>
      <div className="hd-wheel" onPointerLeave={()=>hover('')}>
        <svg viewBox="0 0 200 200" aria-hidden="true" className="hd-ring">
          <circle cx="100" cy="100" r="85" fill="none" stroke="var(--aw-line,#29394e)" strokeWidth="18"/>
          {positive.map(a=>{
            const start=sum*turn/total, end=(sum+=a.value!)*turn/total
            const focus=active===a.id
            const trim=Math.min(.014,(end-start)*.1)
            return <g key={a.id} onPointerEnter={()=>hover(a.id)} onClick={()=>toggle(a.id)}
              opacity={current && (current.value??0)>0 && !focus ? .46 : 1}>
              {positive.length===1 ?
                <circle cx="100" cy="100" r={focus?87:85} strokeWidth={focus?22:18} fill="none" stroke={a.color}/> :
                <path fill={a.color} d={sector(start,end,focus?98:94,trim)}/>}
              {positive.length>1 && <path fill="transparent" d={sector(start,end,100,0)}/>}
            </g>
          })}
        </svg>
        <div className="hd-dist-center">
          <span>{current ? current.name : unknown.length ? '已知合计' : '合计'}</span>
          <strong style={{fontSize:'min(23px, '+Math.min(12.4,122/Math.max(1,number.length))+'cqi)'}}>{number}</strong>
          {current && current.value!==null && current.value>=0 && <span>{percent(current.value,total)}</span>}
        </div>
      </div>
      {positive.map(line)}
      {!!summary && <button type="button" className="hd-dist-expand" aria-expanded={expanded}
        onClick={()=>{hover('');setExpanded(!expanded)}}>{summary}<ChevronDown aria-hidden="true"/></button>}
      {expanded && [...others,...unknown].map(line)}
      {!!negative && <small className="hd-dist-foot">合计含负余额，占比按正余额计算。</small>}
    </>}
  </section>
}
