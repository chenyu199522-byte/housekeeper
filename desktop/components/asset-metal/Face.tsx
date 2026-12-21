import React,{useEffect,useState} from 'react'
import {Check,ImagePlus,Paintbrush,RotateCcw,X} from 'lucide-react'
import {preferenceKey,type BoardCard} from './BoardCard'
import type {AssetCard} from '../../services/assetOverview'
import {assertCardNamePrivate} from '../../services/cardDisplayName'
import {storageGetRaw,storageSetBatch} from '../../services/storage'
import {baseColor,tones,type Tone} from './Finishes'

export type FaceStyle={alias?:string,tone?:Tone,custom?:string,placement?:'edge'|'stack'}
type Draft={key:string,id:string,style:FaceStyle}
const syncStatus:Record<string,string>={success:'已同步',failed:'同步异常',waiting:'待同步',incomplete:'部分同步',disconnected:'未连接'}
export const syncTitle=(sync:AssetCard['sync'])=>syncStatus[sync.status]||'待核实'
export function SyncDot({sync}:{sync:AssetCard['sync']}){
 if(sync.status!=='success')return null
 return <span className="sync-dot" role="img" aria-label="已同步"/>
}
export function CardName({name,...props}:{name:string,className?:string,'data-size'?:string}){
 return <b {...props} title={name}><span className="face-label">{name}</span></b>
}
export function Sync({sync}:{sync:AssetCard['sync']}){
 return <small className="pv-sync" data-sync={sync.status}><span aria-hidden="true"/>{syncTitle(sync)}</small>
}
export function PaintButton({card,edit}:{card:BoardCard,edit:(card:BoardCard)=>void}){
 return <button type="button" className="cm-paint" aria-label={'调整 '+card.name+' 卡面'} title="调整卡面与配色" onClick={()=>edit(card)}><Paintbrush/></button>
}

// The same protected local store as other app preferences. Demo mode has its own database.
// Persist only raster data that has been decoded and redrawn locally, never a path or URL.
export const assetFaceOwner=(userId:string)=>'hk.asset.layout.'+(window.katanos?.demoMode?'preview.':'')+userId
const faceKey=(owner:string,id:string)=>'hk.asset.face.'+encodeURIComponent(owner)+'.'+encodeURIComponent(id)
export function readFace(owner:string,id:string):FaceStyle{
 try{
  const v=JSON.parse(storageGetRaw(faceKey(owner,id))||'{}')
  return {
   tone:Object.hasOwn(tones,v.tone)?v.tone:undefined,
   alias:typeof v.alias==='string'?v.alias.slice(0,32):undefined,
   custom:typeof v.custom==='string'&&/^data:image\/(webp|png);base64,[a-z0-9+/=]+$/i.test(v.custom)?v.custom:undefined,
   placement:v.placement==='edge'?'edge':'stack'
  }
 }catch{return {}}
}
async function readArt(file:File){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)
  throw Error('请选择 8 MB 以内的 PNG、JPEG 或 WebP 图片。')
 const image=await createImageBitmap(file).catch(()=>{throw Error('无法识别图片。')})
 try{
  const canvas=document.createElement('canvas'),scale=Math.min(1,1200/Math.max(image.width,image.height))
  canvas.width=Math.max(1,Math.round(image.width*scale))
  canvas.height=Math.max(1,Math.round(image.height*scale))
  const ctx=canvas.getContext('2d')
  if(!ctx)throw Error('无法读取图片。')
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/webp',.91)
 }finally{image.close()}
}

export function useFaces(owner:string){
 const [draft,setDraft]=useState<Draft>()
 const [saved,setSaved]=useState(()=>new Map<string,FaceStyle>())
 const key=(id:string)=>faceKey(owner,id)
 const active=draft&&draft.key===key(draft.id)?draft:undefined
 const cache=React.useRef(new Map<string,FaceStyle>())
 function style(c:BoardCard){
   const k=key(preferenceKey(c))
   if(active?.key===k)return active.style
   if(!cache.current.has(k))cache.current.set(k,readFace(owner,preferenceKey(c)))
   return saved.get(k)??cache.current.get(k)!
 }
 function edit(c:BoardCard){const id=preferenceKey(c);if(active?.id===id)return;setDraft({id,key:key(id),style:style(c)})}
 function update(patch:FaceStyle|null){
   setDraft(prev=>prev&&prev.key===active?.key?{...prev,style:patch?{...prev.style,...patch}:{}}:prev)
 }
 async function save(){
   if(!active)return
   const style={...active.style,alias:active.style.alias?.trim()||undefined}
   if(style.alias)assertCardNamePrivate(style.alias)
   await storageSetBatch([[active.key,JSON.stringify(style)]]).catch(()=>{throw Error('卡面未能保存，请检查本机存储后重试。')})
   setSaved(prev=>new Map(prev).set(active.key,style))
   setDraft(prev=>prev===active?undefined:prev)
 }
 return {active,style,edit,update,save,cancel:()=>setDraft(undefined)}
}
export type Faces=ReturnType<typeof useFaces>
export function Palette({faces,card,cards}:{faces:Faces,card:BoardCard,cards:BoardCard[],key?:string}){
 const [error,notice]=useState(''),[busy,wait]=useState(false)
 const input=React.useRef<HTMLInputElement>(null)
 const bar=React.useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const esc=(e:KeyboardEvent)=>{if(!busy&&e.key==='Escape')faces.cancel()}
   document.addEventListener('keydown',esc)
   return ()=>document.removeEventListener('keydown',esc)
 },[busy,faces.cancel])
 React.useLayoutEffect(()=>{bar.current?.scrollIntoView({block:'nearest'});bar.current?.focus({preventScroll:true})},[])
 const {tone,alias,custom,placement}=faces.style(card)
 const selected=tone||baseColor(card)
 const change=(patch:FaceStyle|null)=>{notice('');faces.update(patch)}
 async function run(fn:()=>Promise<void>){
  notice('');wait(true)
  try{await fn()}catch(e){notice(e instanceof Error?e.message:'无法更改卡面')}finally{wait(false)}
 }
 return <div className="cm-panel" role="region" aria-label="单卡配色" tabIndex={-1} ref={bar}>
  <select disabled={busy} aria-label="选择要配色的卡片" value={card.id} onChange={e=>{
   const next=cards.find(c=>c.id===e.currentTarget.value)
   if(next)faces.edit(next)
  }}>{cards.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
  <input aria-label="卡面名称" disabled={busy} placeholder="自定义卡名" maxLength={32} value={alias||''} onChange={e=>change({alias:e.target.value})}/>
  <div className="cm-colors" role="group" aria-label="金属配色">
   {Object.entries(tones).map(([k,[name,hi,mid,low]])=><button key={k} type="button" title={name} disabled={busy}
    style={{backgroundImage:'linear-gradient(130deg,'+[low,mid,hi,mid,low].join(',')+')'}} aria-label={name}
    aria-pressed={selected===k&&(!custom||card.credit)} onClick={()=>change({tone:k as Tone,custom:card.credit?custom:undefined})}>
    {selected===k&&(!custom||card.credit)&&<Check/>}</button>)}
  </div>
  <small>{custom&&!card.credit?'自定义图片':tones[selected][0]}</small>
  <input ref={input} hidden type="file" accept="image/png,image/webp,image/jpeg" aria-label="本地卡面图片" onChange={e=>{
   const file=e.target.files?.[0]
   e.target.value=''
   if(file)void run(async()=>{const custom=await readArt(file);if(input.current)change({custom,placement:'stack'})})
  }}/>
  <button disabled={busy} onClick={()=>input.current?.click()}><ImagePlus/>{custom?'更换图片':'导入图片'}</button>
  {custom&&!card.credit&&<div className="ah-switch">{(['stack','edge'] as const).map(k=><button disabled={busy} key={k}
   aria-pressed={placement===k} onClick={()=>change({placement:k})}>{k==='stack'?'整卡图':'背景图'}</button>)}</div>}
  {custom&&<button disabled={busy} onClick={()=>change({custom:undefined})}>移除图片</button>}
  <button disabled={busy} onClick={()=>change(null)}><RotateCcw/>重置此卡</button>
  <small>请使用不含卡号的图片。切换前请保存，仅存本机。</small>
  <i/>
  {error&&<span role="alert" className="ah-red">{error}</span>}
  <button disabled={busy} onClick={faces.cancel}><X/>取消</button>
  <button disabled={busy} className="ah-main" onClick={()=>void run(faces.save)}><Check/>保存</button>
 </div>
}

