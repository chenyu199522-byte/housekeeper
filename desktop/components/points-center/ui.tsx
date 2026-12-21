import React, {useContext} from 'react'
import {X} from 'lucide-react'
import ModalPortal from '../ModalPortal'
import {RewardFace} from '../RewardVisual'
import type {RewardRow} from '../../services/rewardAssets'

export const Saving=React.createContext({busy:false,error:''})
export const num=(n:number)=>n.toLocaleString('en-US',{maximumFractionDigits:2})
export function Thumb({card}:{card:{row:RewardRow}}){
 return <span className="thumb"><RewardFace small row={card.row}/></span>
}

export function Modal({width=520,title,onClose,children}:{width?:number;title:string;onClose:()=>void;children:React.ReactNode}){
 const {busy,error}=useContext(Saving)
 const dismiss=()=>{if(!busy)onClose()}
 return <ModalPortal onEscape={dismiss}>
  <div className="hk-pts rp-overlay" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();dismiss()}}}>
   <section className="rp-window" data-hk-modal-focus="" tabIndex={-1} role="dialog" aria-label={title} aria-modal="true" style={{width}}>
    <div className="rp-window-title"><h2>{title}</h2><button type="button" className="icon" aria-label="关闭" disabled={busy} onClick={dismiss}><X/></button></div>
    <div className="pop-body"><fieldset disabled={busy}>{children}</fieldset>
     {error&&<p className="rp-error" role="alert">{error}</p>}
    </div>
   </section>
  </div>
 </ModalPortal>
}
