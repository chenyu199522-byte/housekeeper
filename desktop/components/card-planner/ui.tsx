import React,{useContext,useLayoutEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {usePageOverlays} from '../layout/pageOverlays';
import {X} from 'lucide-react'
import {WalletArt} from '../WalletArt'
import {baseColor,tones} from '../asset-metal/Finishes'
import {assetFaceOwner,readFace} from '../asset-metal/Face'
import type {PlannerCard} from '../../services/cardPlanner'

export const PlannerContext=React.createContext({today:'',userId:'',failure:'',busy:false,clear:()=>{}})
export const usePlannerDate=()=>useContext(PlannerContext).today
export const usd=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n)
export function tint(c:PlannerCard) {
 const color=baseColor({name:c.name,credit:true,reward:undefined})
 const [,hi,mid,low,accent]=tones[color]
 return {'--hi':hi,'--mid':mid,'--low':low,'--accent':accent} as React.CSSProperties
}
export function Thumb({card}:{card:PlannerCard}){
 const {userId}=useContext(PlannerContext)
 const face=React.useMemo(()=>readFace(assetFaceOwner(userId),card.id),[userId,card.id])
 return <span className="thumb" style={tint(card)}>
  {face.custom?<img src={face.custom} alt=""/>:<WalletArt name={card.name} product={card.art} credit small/>}
 </span>
}
export function Modal({title,onClose,width=520,children}:any){
  const pageTarget = usePageOverlays();
 const ref=useRef<HTMLDialogElement>(null)
 const {busy,failure,clear}=useContext(PlannerContext)
 const dismiss=()=>{if(!busy){clear();onClose()}}
 useLayoutEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
 return createPortal(<dialog className="hk-plan pop" ref={ref} aria-label={title} style={{width}}
   onCancel={e=>{e.preventDefault();dismiss()}}
   onKeyDown={e=>e.stopPropagation()}
   onClick={e=>{e.stopPropagation();if(e.target===ref.current)dismiss()}}>
   <div className="pop-inner">
     <div className="pop-title"><h2>{title}</h2><button type="button" onClick={dismiss} className="icon" disabled={busy} aria-label="关闭"><X/></button></div>
     <div className="pop-body" aria-busy={busy}>
       <fieldset className="ap-fields" disabled={busy}>{children}</fieldset>
       {failure&&<p className="red ap-error" role="alert">{failure}</p>}
     </div>
   </div>
 </dialog>,pageTarget)
}