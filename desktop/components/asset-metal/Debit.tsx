import React,{useState,useEffect} from 'react'
import {Wallet,ArrowDownWideNarrow,ArrowLeft,ArrowRight,Pin,PinOff,GripVertical,Check} from 'lucide-react'
import {Distribution} from './Distribution'
import {preferenceKey,standalone,type BoardCard} from './BoardCard'
import {syncTitle,PaintButton,SyncDot,type Faces} from './Face'
import {FinanceArtwork} from '../FinanceArtwork'
import {tones,baseColor} from './Finishes'
import {Metal} from './Metal'
import {moveVisible} from './CardOrder'
import {CardLast4} from './CardLast4'

type Metric='availableCents'|'balanceCents'
type View=ReturnType<typeof useDebit>
type Shared={view:View,visible:BoardCard[]}
type Prefs={manual:string[],pins:string[],mode:string,amount:Metric}
function preferences(key:string):Prefs{
 const fallback:Prefs={manual:[],pins:[],mode:'default',amount:'availableCents'}
 try{
  const pref=JSON.parse(localStorage.getItem(key)||'null')
  if(pref&&Object.hasOwn(labels,pref.mode)&&['availableCents','balanceCents'].includes(pref.amount)
   &&[pref.manual,pref.pins].every(list=>Array.isArray(list)&&list.every(x=>typeof x==='string')))return pref
 }catch{}
 return fallback
}
const labels={default:'默认顺序',down:'当前余额从高到低',up:'当前余额从低到高',available:'可用金额从高到低',availableUp:'可用金额从低到高',recent:'最近使用',name:'账户名称',custom:'自定义顺序'}
const recent=(a:BoardCard)=>standalone(a)?'':a.movements.reduce((d,v)=>v.date>d?v.date:d,'')
export function useDebit(data:BoardCard[],hidden:boolean,key:string,faces:Faces,fmt:(n:number|null)=>string){
 const [saved,setSaved]=useState(()=>({key,value:preferences(key)}))
 const pref=saved.key===key?saved.value:preferences(key)
 const {mode,pins,amount}=pref
 const [selected,select]=useState(''),[hot,hover]=useState(''),[editing,edit]=useState(false)
 const accounts=data.filter(a=>!a.credit)
 const manual=[...new Set([...pref.manual,...accounts.map(preferenceKey)])]
 const keyById=new Map(accounts.map(a=>[a.id,preferenceKey(a)]))
 const stored=(id:string)=>keyById.get(id)??id
 const hasPin=(id:string)=>pins.includes(stored(id))
 function save(patch:Partial<Prefs>){
   const value={...pref,...patch}
   setSaved({key,value})
   try{localStorage.setItem(key,JSON.stringify(value))}catch{}
 }
 const tone=(card:BoardCard)=>faces.style(card).tone||baseColor(card)
 const tint=(card:BoardCard)=>tones[tone(card)][4]
 const metric=amount==='availableCents'?'可用金额':'当前余额'
 const value=(a:BoardCard)=>standalone(a)?null:a.amounts[amount]??null
 useEffect(()=>{select('');hover('')},[hidden])
 useEffect(()=>{edit(false)},[key])
 const rank=(ids:string[],id:string)=>{const index=ids.indexOf(stored(id));return index<0?Infinity:index}
 function order(items:BoardCard[]){
  const field:Metric=mode==='available'||mode==='availableUp'?'availableCents':'balanceCents'
  return items.slice().sort((a,b)=>{
   if(mode==='default')return 0
   if(mode==='custom'){
    const pinned=rank(pins,a.id)-rank(pins,b.id)
    if(pinned)return pinned
    return rank(manual,a.id)-rank(manual,b.id)
   }
   if(mode==='recent')return recent(b).localeCompare(recent(a))
   if(mode==='name')return (faces.style(a).alias?.trim()||a.name).localeCompare(faces.style(b).alias?.trim()||b.name,'zh',{numeric:true})
   const x=standalone(a)?null:a.amounts[field],y=standalone(b)?null:b.amounts[field]
   if(x==null||y==null)return x==null?(y==null?0:1):-1
   return mode==='up'||mode==='availableUp'?x-y:y-x
  })
 }
 function change(next:string){
   save(next==='custom'&&!pref.manual.length?{mode:next,manual:order(accounts).map(preferenceKey)}:{mode:next})
   edit(next==='custom')
 }
 function metricChange(k:Metric){
   if(k!==amount)save({amount:k})
 }
 function pick(id:string){
  select(id)
  if(!id)return
  const tile=document.querySelector('[data-pv-card="'+CSS.escape(id)+'"]')
  tile?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth',block:'nearest'})
 }
 function move(from:string,to:string,visible:BoardCard[]){
   if(!editing||!from||!to||from===to)return
   const pinned=hasPin(from)
   if(pinned!==hasPin(to))return
   const ids=visible.filter(a=>hasPin(a.id)===pinned).map(preferenceKey)
   const ordered=moveVisible(pinned?pins:manual,ids,stored(from),stored(to))
   save(pinned?{pins:ordered}:{manual:ordered})
 }
 const toggle=(id:string)=>save({pins:hasPin(id)?pins.filter(t=>t!==stored(id)):[...pins,stored(id)]})
 return {mode,order,change,metric,faces,tint,tone,fmt,metricChange,value,hasPin,toggle,editing,edit,move,selected,hot,pick,hover,hidden}
}
export function DebitAside({view:v,visible}:Shared){
 const rows=v.order(visible).map(a=>({id:a.id,name:v.faces.style(a).alias||a.name,value:v.value(a),color:v.tint(a)}))
 return <div className="pv-distribution">
 <div className="pv-order"><span><ArrowDownWideNarrow size={16}/>借记卡排序</span>
 <select aria-label="借记卡排序" value={v.mode} onChange={e=>v.change(e.target.value)}>
 {Object.entries(labels).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select></div>
 <Distribution fmt={v.fmt} rows={rows} selected={v.selected} onSelect={v.pick} onHover={v.hover} metric={v.metric} hidden={v.hidden}/>
 </div>
}
export function DebitArea({view:v,visible,cols,columnPicker,detail,editButton,last4,picture}:Shared&{cols:string,columnPicker?:React.ReactNode,detail:(card:BoardCard)=>void,editButton?:(card:BoardCard)=>React.ReactNode,last4?:(card:BoardCard)=>string|undefined,picture?:(card:BoardCard)=>string|undefined}){
 const items=v.order(visible)
 const [drop,setDrop]=useState(''),[src,setSrc]=useState('')
 const hasPin=v.hasPin
 return <section className="pv-debit">
  <header className="ah-heading"><Wallet/><h3>借记卡与钱包</h3><small>{items.length} {items.some(standalone)?'项':'个账户'}</small><i/>
  {v.mode==='custom'&&<button className="pv-edit" onClick={()=>v.edit(!v.editing)}>{v.editing?<Check/>:<GripVertical/>}{v.editing?'完成排序':'调整顺序'}</button>}
  <div className="ah-switch">{[['availableCents','可用金额'],['balanceCents','当前余额']].map(([f,t])=><button key={f} aria-pressed={v.metric===t} onClick={()=>v.metricChange(f as Metric)}>{t}</button>)}</div>
  {editButton&&<select aria-label="借记卡排序" value={v.mode} onChange={e=>v.change(e.target.value)}>
    {Object.entries(labels).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select>}
  {columnPicker}
  </header>
  <div className={'pv-debit-cards pv-'+cols}>
   {items.map((a,i)=>{
    const face=v.faces.style(a),label=v.fmt(v.value(a)),suffix=v.hidden?undefined:last4?.(a)
    
    const status=standalone(a)?'未关联记账账户':syncTitle(a.sync)
    const isPinned=v.mode==='custom'&&hasPin(a.id)
    const canMove=(j)=>items[j]&&hasPin(items[j].id)===isPinned
    return <div key={a.id} data-pv-card={a.id} data-cm-id={a.id} className="pv-cell"
     data-active={!v.hidden&&((v.hot||v.selected)===a.id)} data-over={a.id===drop} data-editing={v.editing}
     style={{'--tile-accent':v.tint(a)} as React.CSSProperties} draggable={v.editing}
     onDragStart={e=>{if(!v.editing){e.preventDefault();return}e.dataTransfer.setData('text/plain',a.id);setSrc(a.id)}}
     onDragOver={e=>{if(src&&hasPin(src)===isPinned){e.preventDefault();setDrop(a.id)}}}
     onDrop={e=>{e.preventDefault();v.move(src,a.id,items);setDrop('');setSrc('')}}
     onDragEnd={()=>{setDrop('');setSrc('')}}>
     <button className="pv-card" type="button" aria-label={(face.alias?.trim()||a.name)+(suffix?' 尾号 '+suffix:'')+' '+v.metric+' '+label+' '+status}
      title={v.editing?'拖动调整顺序':a.name+' · '+v.metric+' '+label+' · '+status}
      onMouseEnter={()=>v.hover(a.id)} onMouseLeave={()=>v.hover('')}
      onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))v.hover(a.id)}} onBlur={()=>v.hover('')}
      onClick={()=>{if(!v.editing){v.hover('');detail(a)}else v.toggle(a.id)}}>
       <DebitFace card={a} view={v} label={label} picture={picture?.(a)} suffix={suffix}/>
       {isPinned&&!v.editing&&<span className="pv-pinned"><Pin size={14}/></span>}
     </button>
     {!v.editing&&<PaintButton card={a} edit={v.faces.edit}/>}
     {!v.editing&&!v.hidden&&editButton?.(a)}
     {v.editing&&<div className="pv-move"><GripVertical/>
       <button aria-label={a.name+(isPinned?'取消置顶':'置顶')} title={isPinned?'取消置顶':'置顶'} onClick={()=>v.toggle(a.id)}>{isPinned?<PinOff/>:<Pin/>}{isPinned?'取消置顶':'置顶'}</button>
       <button aria-label={a.name+'前移'} disabled={!canMove(i-1)} onClick={()=>v.move(a.id,items[i-1]?.id,items)}><ArrowLeft/></button>
       <button aria-label={a.name+'后移'} disabled={!canMove(i+1)} onClick={()=>v.move(a.id,items[i+1]?.id,items)}><ArrowRight/></button>
     </div>}
    </div>
   })}
  </div>
 </section>
}

export function DebitFace({card,view,label,picture,suffix}:{card:BoardCard;view:View;label:string;picture?:string;suffix?:string}){
 const face=view.faces.style(card),name=face.alias?.trim()||card.name
 const sync=standalone(card)?undefined:card.sync
 const fallback=<><Metal name={name} sync={sync} placement={face.placement} amount={label} theme={view.tone(card)} image={face.custom}/><CardLast4 value={suffix}/></>
 if(face.custom||face.tone||!picture)return fallback
 return <span className="pv-issued">
   <FinanceArtwork slot={'card.'+picture} className="pv-issued-image">{fallback}</FinanceArtwork>
   <span className="pv-issued-caption"><span>{name}</span><CardLast4 value={suffix}/><strong>{label}</strong></span>
   {sync&&<SyncDot sync={sync}/>}
 </span>
}
