import React,{useEffect,useState} from 'react';
import {BadgeCheck,Check,Columns2,Copy,Languages,Minus,Plus,Rows2} from 'lucide-react';
import type {CardOffer} from '../services/cardOffers';
import {offerReading} from '../services/offerReading';
import {isMacDesktop} from './layout/desktopPlatform';

export function CopyText({text,label,caption=false}:{text:string;label:string;caption?:boolean}){
  const [status,set]=useState('');
  useEffect(()=>{if(status){const t=setTimeout(()=>set(''),1800);return ()=>clearTimeout(t);}},[status]);
  async function copy(){
    try{
      if(window.katanos?.copyText){
        if(!await window.katanos.copyText(text))throw Error();
      }else await navigator.clipboard.writeText(text);
      set('已复制');
    }catch{set(isMacDesktop()?'请选中文字后按 ⌘C':'请选中文字后按 Ctrl+C');}
  }
  return <button type="button" className={'wo-copy'+(caption?' wo-copy-name':'')} title={label}
    aria-label={label} onClick={copy} data-done={status==='已复制'}>
    {status==='已复制'?<Check size={18}/>:<Copy size={17}/>}
    {caption&&<span>{label}</span>}
    {status&&<span className="wo-copy-msg" role="status">{status}</span>}
  </button>;
}

export const zoomLevels=[.91,1,1.14,1.28];
export function ReadingTools({vertical,setVertical,level,setLevel}:{
  vertical:boolean;setVertical:(v:boolean)=>void;level:number;setLevel:(level:number)=>void;
}){
  return <div className="wo-reader wo-flex">
    <div className="wo-switch wo-flex wo-direction" role="group" aria-label="对照方式">
      <button type="button" aria-pressed={!vertical} onClick={()=>setVertical(false)}><Columns2 size={17}/>左右对照</button>
      <button type="button" aria-pressed={vertical} onClick={()=>setVertical(true)}><Rows2 size={17}/>上下对照</button>
    </div>
    <div className="wo-switch wo-flex wo-scale" role="group" aria-label="优惠字号">
      <button type="button" disabled={!level} aria-label="缩小字号" onClick={()=>setLevel(level-1)}><Minus size={16}/></button>
      <span aria-live="polite">{['标准','大字','特大','超大'][level]}</span>
      <button type="button" disabled={level===zoomLevels.length-1} aria-label="放大字号" onClick={()=>setLevel(level+1)}><Plus size={16}/></button>
    </div>
  </div>;
}

export function ParallelTerms({offer}:{offer:CardOffer}){
  if(!offer.terms)return null;
  const {source,rows,title,chinese}=offerReading(offer);
  const caption=offer.corrected?'已编辑条款':!offer.source?'使用条款':chinese?'银行优惠原文':'银行英文原文';
  const zh=<h4>中文译文 <span className="wo-source" data-dot={source==='Dot 核译'}>
    {source==='Dot 核译'?<BadgeCheck size={17}/>:<Languages size={17}/>}{source}</span></h4>;
  const en=<h4>{caption}<CopyText label={'复制完整'+caption} text={offer.terms}/></h4>;
  return <section className="wo-parallel" data-only={!source} aria-label={source?'中英文条件对照':caption}>
    {title&&<p className="wo-bank-title" dir="auto" translate="no">{title}</p>}
    <div className="wo-pair-head">{source&&zh}{en}</div>
    {rows.map((row,i)=><div className="wo-clause" key={i}>
      {source&&<div className="wo-chinese">
        {i===0?zh:<h4>中文</h4>}<p lang="zh-CN" translate="no">{row.zh}</p>
      </div>}
      <div className="wo-original">{i===0?en:<h4>{caption}</h4>}
        <p className="wo-terms" dir="auto" translate={offer.source?'no':undefined} lang={chinese?'zh-CN':undefined}>{row.en}</p></div>
    </div>)}
  </section>;
}
