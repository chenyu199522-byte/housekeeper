import React,{useId,useRef} from 'react';
import {ArrowDown,ArrowUp,Check,ChevronDown} from 'lucide-react';
import type {OfferSort} from '../services/offerOrder';

function OrderMenu({label,caption,active,value,options,choose}:{label:string;caption:string;active:boolean;value:string;
  options:{value:string;label:string;count?:number}[];choose:(s:string)=>void}){
  const box=useRef<HTMLDetailsElement>(null);
  const menuId=useId();
  function close(){
    const root=box.current;
    if(!root)return;
    root.open=false;
    root.querySelector('summary')?.focus({preventScroll:true});
  }
  return <details ref={box} className="wo-order" data-active={active}
    onToggle={e=>{
      const el=e.currentTarget;
      if(!el.open)return;
      const rect=el.getBoundingClientRect();
      const down=window.innerHeight-rect.bottom-26;
      const up=rect.top-70;
      const above=down<140&&up>down;
      el.dataset.up=String(above);
      el.style.setProperty('--drop-height',Math.max(100,above?up:down)+'px');
    }}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))e.currentTarget.open=false;}}
    onKeyDown={e=>{
      if(e.key==='Escape'&&box.current?.open){e.preventDefault();e.stopPropagation();close();}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.stopPropagation();e.preventDefault();
      const root=e.currentTarget;
      root.open=true;
      const items=Array.from((root as HTMLDetailsElement).querySelectorAll('button'));
      const n=items.findIndex(b=>b===document.activeElement);
      const index=e.key==='Home'?0:e.key==='End'?items.length-1:n===-1?Math.max(0,options.findIndex(v=>v.value===value)):(n+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
      items[index]?.focus();
    }}>
    <summary aria-label={label} aria-controls={menuId} title={label}>{caption}<ChevronDown size={15}/></summary>
    <div id={menuId} role="group" aria-label={label+'选项'} onMouseDown={e=>{if(e.target===e.currentTarget)e.preventDefault();}}>
      {options.map(v=><button type="button" key={v.value} aria-pressed={v.value===value}
        onClick={()=>{choose(v.value);close();}}>{v.label}{v.count!=null&&<small>{v.count}</small>}{v.value===value&&<Check size={16}/>}</button>)}
    </div>
  </details>;
}
export function OfferOrder({options,first,sort,chooseType,chooseSort}:{options:{name:string;count:number}[];first:string;sort:OfferSort;
  chooseType:(s:string)=>void;chooseSort:(s:OfferSort)=>void}){
  return <div className="wo-line wo-head wo-order-row">
    <OrderMenu label="商家类型" value={first} caption={first?first+'优先':'商家类型'} active={!!first} choose={chooseType}
      options={[{value:'',label:'全部类型'},...options.map(v=>({value:v.name,label:v.name,count:v.count}))]}/>
    <OrderMenu label="优惠条件" value={sort} caption={sort==='rate'?'返现比例 ↓':sort==='amount'?'返现金额 ↓':'优惠条件'}
      active={sort==='amount'||sort==='rate'} choose={v=>chooseSort(v as OfferSort)}
      options={[{value:'amount',label:'返现金额从高到低'},{value:'rate',label:'返现比例从高到低'}]}/>
    <button type="button" data-active={sort==='soon'||sort==='late'} aria-label={sort==='soon'?'到期日，最近到期在前，点击反转':'到期日，点击最近到期优先'}
      onClick={()=>chooseSort(sort==='soon'?'late':'soon')}>到期日{sort==='late'?<ArrowDown size={15}/>:<ArrowUp size={15}/>}</button>
  </div>;
}
