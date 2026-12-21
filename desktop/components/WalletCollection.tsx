import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Archive,ChevronDown,ChevronRight,CircleCheck,CreditCard,LayoutGrid,List,Search,Star,Trash2,WalletCards,X} from 'lucide-react';
import type {User} from '../types';
import type {FlowNode} from '../services/cardFlowModel';
import {standaloneKey, type StandaloneCard} from './asset-metal/BoardCard';
import type {CardState} from '../services/assetOverview';
import {accountSyncState} from '../services/financeAccountModel';
import {profileOf,walletProduct,type WalletProduct,type WalletProfile} from '../services/walletBenefits';
import type {RewardRow} from '../services/rewardAssets';
import {SyncDot} from './asset-metal/Face';
import {WalletFace,walletIdentity,type WalletIdentity} from './WalletFace';
import './wallet-collection.css';

type Card={node:FlowNode;profile?:WalletProfile;product?:WalletProduct;row?:RewardRow;identity:WalletIdentity;pinned:boolean};
type Group={label:string;cards:Card[];secondary:boolean};
const labels=['信用卡','借记卡与钱包','已归档','已删除'];

export function walletGroups(user:User,nodes:FlowNode[],pinned:ReadonlySet<string>,balances?:ReadonlyMap<string,RewardRow>):Group[]{
  const groups:Group[]=labels.map((label,i)=>({label,cards:[],secondary:i>1}));
  const deleted=new Set(user.cardFlow?.libraryDeletedIds), archived=new Set(user.cardFlow?.libraryArchivedIds);
  for(const node of nodes){
    if(node.inLibrary===false)continue;
    const profile=profileOf(user,node.id);
    const product=walletProduct(node,profile);
    const row=node.accountId?balances?.get(node.accountId):undefined;
    const identity=walletIdentity(user,node,product,row);
    const group=deleted.has(node.id)?3:archived.has(node.id)?2:identity.credit?0:1;
    groups[group].cards.push({node,profile,product,row,identity,pinned:!!node.accountId&&pinned.has(node.accountId)});
  }
  for(const group of groups)group.cards.sort((a,b)=>Number(b.pinned)-Number(a.pinned));
  return groups.filter(group=>group.cards.length);
}

// The wall follows the same groups as the sidebar. Never drop the underlying
// financial account from totals, bills or the transaction ledger.
export function walletOverview(groups:Group[],accounts:ReadonlyMap<string,CardState>){
  const hiddenCards=new Set<string>(),standaloneCards:StandaloneCard[]=[];
  for(const group of groups)for(const card of group.cards){
    const id=card.node.accountId;
    if(group.secondary){
      if(id)hiddenCards.add(id);
    }else if(!id||!accounts.has(id)){
      const {node,identity,product}=card;
      standaloneCards.push({node,identity,product,id:standaloneKey(node.id),name:identity.original,credit:identity.credit,
        dueDay:card.profile?.due,billDay:card.profile?.bill});
    }
  }
  return {hiddenCards,standaloneCards};
}

export function WalletCollection({groups,accounts,user,selectedId,onSelect,onAdd}:{
  groups:Group[];accounts:ReadonlyMap<string,CardState>;user:User;selectedId?:string;onSelect:(id:string)=>void;onAdd:()=>void
}){
  const [query,setQuery]=useState('');
  const [compact,setCompact]=useState(()=>{
    try{return localStorage.getItem('housekeeper.wallet.compact')==='1';}catch{return false;}
  });
  const resize=(next:boolean)=>{
    setCompact(next);
    try{localStorage.setItem('housekeeper.wallet.compact',next?'1':'0');}catch{/* Still switch for this session. */}
  };
  const search=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null);
  const term=query.trim().toLowerCase();
  const [collapsed,setCollapsed]=useState<Record<string,boolean>>({});
  const selectedGroup=groups.find(g=>g.cards.some(c=>c.node.id===selectedId))?.label;
  const synced=useMemo(()=>{
    const states=new Map<string,ReturnType<typeof accountSyncState>>();
    for(const account of user.financeAccounts??[]){
      const state=accounts.get(account.id);
      if(state&&!account.deleted)states.set(account.id,accountSyncState(account,state.bank));
    }
    return states;
  },[accounts,user.financeAccounts]);
  const filtered=groups.map(group=>({...group,cards:group.cards.filter(({product:p,identity:i,node,row})=>
    !term||[i.name,i.original,i.title,i.issuer,i.plan,i.sub,node.cardType,group.label,p?.short,p?.name,p?.plan,p?.bank,p?.key,row?.unit,row?.name]
      .join(' ').toLowerCase().includes(term))
  })).filter(g=>g.cards.length);
  useLayoutEffect(()=>{
    if(selectedGroup)setCollapsed(prev=>({...prev,[selectedGroup]:false}));
  },[selectedGroup,selectedId]);
  useLayoutEffect(()=>{
    const area=list.current;
    const button=area?.querySelector<HTMLButtonElement>('.aw-card-option[aria-pressed=true]');
    if(!area||!button)return;
    const row=button.getBoundingClientRect(),box=area.getBoundingClientRect();
    if(row.top<box.top)area.scrollTop+=row.top-box.top;
    else if(row.bottom>box.bottom)area.scrollTop+=row.bottom-box.bottom;
  },[selectedId,term,compact,selectedGroup,collapsed[selectedGroup]]);
  const clear=()=>{setQuery('');search.current?.focus();};
  const showLegend=filtered.some(g=>g.cards.some(c=>synced.get(c.node.accountId||'')?.status==='success'));
  const firstSecondary=filtered.find(g=>g.secondary);
  const legend=showLegend&&<span className="aw-sync-key"><i className="sync-dot"/>已同步</span>;
  return <aside className="aw-collection" aria-label="我的卡夹" data-compact={compact}>
    <div className="aw-library-head"><h2>我的卡夹</h2>
      <span>{groups.reduce((sum,g)=>sum+(g.secondary?0:g.cards.length),0)} 张</span>
      <div className="aw-modes" role="group" aria-label="卡夹显示方式">
        <button type="button" onClick={()=>resize(false)} aria-pressed={!compact}><LayoutGrid size={15}/>卡面</button>
        <button type="button" onClick={()=>resize(true)} aria-pressed={compact}><List size={15}/>列表</button>
      </div>
    </div>
    <div className="aw-card-search"><Search size={17} aria-hidden="true"/>
      <input type="text" ref={search} placeholder="搜索卡名或奖励计划" aria-label="搜索卡名或奖励计划" value={query}
        onChange={event=>{setQuery(event.target.value);if(list.current)list.current.scrollTop=0;}}
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing)return;
          if(event.key==='Escape'&&query){event.stopPropagation();clear();}
          if(event.key==='Enter'&&filtered[0])onSelect(filtered[0].cards[0].node.id);
        }}/>
      {query&&<button type="button" aria-label="清除搜索" onClick={clear}><X size={18}/></button>}
    </div>
    <div className="aw-card-groups" ref={list}>
      {filtered.map(group=>{
        const {label,secondary,cards}=group;
        const open=!!term||!(collapsed[label]??secondary);
        const Icon=label==='信用卡'?CreditCard:label==='已归档'?Archive:label==='已删除'?Trash2:WalletCards;
        const Arrow=open?ChevronDown:ChevronRight;
        return <section key={label} data-secondary={secondary} data-debit={label==='借记卡与钱包'}>
          <h3><button type="button" aria-expanded={open} disabled={!!term}
            onClick={()=>setCollapsed(prev=>({...prev,[label]:open}))}>
            <Icon size={secondary?15:16}/>{label}<span>{cards.length}</span>{!secondary&&<i/>}<Arrow size={secondary?14:16}/>
          </button>{firstSecondary===group&&legend}</h3>
          {open&&<div className="aw-card-set">
            {cards.map(({node,identity,pinned})=>{
              const sync=node.accountId?synced.get(node.accountId):undefined;
              const picked=node.id===selectedId;
              const {name,sub,accent,last4}=identity;
              return <button key={node.id} type="button" className="aw-card-option" title={name+' · '+sub+(last4?' · 尾号 '+last4:'')}
                style={{'--aw-base':accent} as React.CSSProperties} onClick={()=>onSelect(node.id)} aria-pressed={picked}>
                <WalletFace identity={identity} small/>
                <strong>{pinned&&<Star size={13} aria-label="已置顶"/>}{name}</strong>
                {last4&&<span className="sr-only">尾号 {last4}</span>}
                <small>{sub}</small>
                {sync&&<SyncDot sync={sync}/>}
                <span className="aw-choice" aria-hidden="true">{picked?<CircleCheck size={18}/>:<ChevronRight size={15}/>}</span>
              </button>;
            })}
          </div>}
        </section>;
      })}
      {!firstSecondary&&showLegend&&<div className="aw-legend">{legend}</div>}
      {!filtered.length&&<p role="status">{groups.length?'没有匹配的卡片':<button type="button" onClick={onAdd}>添加卡片</button>}</p>}
    </div>
  </aside>;
}
