import React from 'react'
import {CardName,SyncDot} from './Face'
import {tones,type Tone} from './Finishes'
import type {AssetCard} from '../../services/assetOverview'
function Etching(){
 return <svg className="mt-wave" viewBox="0 0 320 202" preserveAspectRatio="none" fill="none" aria-hidden="true">
  {Array.from({length:33},(_,i)=><path key={i} d={`M${85+i*5} 218 C ${185+i*3} ${148-i*1.85} ${164+i*4.4} ${35+i*3.2} 341 ${24+i*3.28}`} stroke="currentColor" strokeWidth={i%6===0?.9:.56} opacity={.24+Math.sin(i*.28)*.08}/>)}
 </svg>
}
export function Metal({name,amount,theme,image,sync,placement='edge',credit=false}:{name:string,amount?:string,theme:Tone,image?:string,sync?:AssetCard["sync"],placement?:"stack"|"edge",credit?:boolean}){
 const [,high,base,low]=tones[theme]||tones.steel
 const n=[...name].reduce((s,c)=>s+(/[^\x00-\xff]/.test(c)?1.7:1),0)
 return <span className="mt-face" data-custom={!!image} data-placement={image?placement:"edge"} style={{'--mt-high':high,'--mt-base':base,'--mt-low':low} as React.CSSProperties} aria-hidden="true">
  {image?<><img className="mt-bleed" alt="" src={image} draggable={false}/><img className="mt-photo" alt="" src={image} draggable={false}/></>:<Etching/>}
  {sync&&<SyncDot sync={sync}/>}
  {credit&&!image&&<span className="mt-credit-chip"/>}
  <CardName name={name} className="mt-name" data-size={n>37?"xs":n>20?"sm":"base"}/>
  {(!image||amount===undefined)&&<svg className="mt-nfc" viewBox="0 0 28 29" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
  <path d="M4 11a7 7 0 0 1 0 7m5-10a12 12 0 0 1 0 13M14 5a18 18 0 0 1 0 19M19 2a24 24 0 0 1 0 25"/></svg>}
  <span className="mt-bottom">
   {amount!==undefined&&<strong data-empty={amount==='待补'} style={{'--mt-val':Math.min(9.6,90/Math.max(1,amount.length))+'cqi'} as React.CSSProperties}>{amount}</strong>}
   <span>{credit?'CREDIT CARD':'DEBIT CARD'}</span>
  </span>
 </span>
}
