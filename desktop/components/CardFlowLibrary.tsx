import {cardDisplayName} from '../services/cardDisplayName';
import React, {useEffect, useId, useRef, useState} from 'react';
import {Archive, ArchiveRestore, Check, ChevronRight, CreditCard, Gift, Pencil, Plus, Search, Trash2, Wallet, X} from 'lucide-react';
import {formatReward,type RewardRow} from '../services/rewardAssets';
import {cardFlow, flowCanLink, type FlowEdge, type FlowNode, type FlowStage} from '../services/cardFlow';
import type { accountReport, AccountSubtotal } from '../services/financeAccounts';
import {AccountSyncStatus} from './FinanceAccountBalances';
import {FinanceArtwork} from './FinanceArtwork';
import {bankMark} from './FinanceCardMark';
import {walletDisplayName} from '../services/cardFlowPresentation';
import FinanceWalletPicture, {walletPictureFor} from './FinanceWalletPicture';
import {WalletArt} from './WalletArt';
import SettingsSelect from './SettingsSelect';
import {Button, ErrorNote, Field, Modal} from './ub/UI';
import './card-flow-library.css';

const stages: Record<FlowStage,string> = {off:'仅存入卡夹',bank:'银行',wallet:'付款钱包',merchant:'消费入口',channel:'收款渠道'};
const cardTypes = ['借记卡','信用卡','预付卡','电子钱包'];
const colors = ['#91b7e4','#a0daba','#e2a276','#b8a3dc','#de8c9c','#75c4d3','#d9c783','#aab3c4'];
const colorLabels = ['海蓝','薄荷','琥珀','丁香','玫瑰','湖青','浅金','银灰'];
type LibraryProps = {
  accounts?: ReadonlyMap<string,ReturnType<typeof accountReport>['cards'][number]>;
  onBalances?: ()=>void;
  nodes: FlowNode[];
  selectedId?: string | null;
  onSelect: (id:string|null)=>void;
  libraryArchivedIds?: readonly string[];
  onArchiveChange?: (id:string, archived:boolean)=>Promise<void>;
  onAdd: ()=>void;
  onEdit: (id:string)=>void;
  currency?: string;
  totals?: {asOf:string;assets:AccountSubtotal|null;liabilities:AccountSubtotal|null;format:(amount:number)=>string};
  onManageAccount?: (accountId:string)=>void;
  onTransfer?: ()=>void;
  onOpen?: (id:string)=>void;
  openedId?: string;
  libraryDeletedIds?: readonly string[];
  onRestoreDeleted?: (id:string)=>Promise<void>;
  productFor?: (node:FlowNode)=>string|undefined;
  last4For?: (node:FlowNode)=>string|undefined;
  rewardBalances?: ReadonlyMap<string,RewardRow>;
  pinned?: ReadonlySet<string>;
  rewardPeriod?: string;
  onRewards?: ()=>void;
};

const sections = [
  {id:'debit', label:'借记卡', icon:Wallet},
  {id:'credit', label:'信用卡', icon:CreditCard},
  {id:'archive', label:'已归档', icon:Archive},
  {id:'deleted', label:'已删除', icon:Trash2},
] as const;
type Section = typeof sections[number]['id'];

function activeWelcome(row?:RewardRow){
  const task=row?.welcome;
  if(task&&task.goalCents>0&&task.spentCents<task.goalCents&&task.remainingCents>0)return task;
}
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:2});
const dollar=(cents:number)=>usd.format(cents/100);
function CardRewards({row,period}:{row?:RewardRow;period:string}){
  const task=activeWelcome(row);
  const hasBalance=!!row&&(row.known||row.balance!==0);
  const money=row?.unit==='USD';
  const hint=!row||!hasBalance?'尚未登记奖励余额':!row.known?'未校准余额，仅显示累计估算':
    row.estimated?'余额包含预估奖励，以实际到账为准':'已登记奖励余额';
  return <>
    <span className="cfl-reward-balance" title={hint}>
      <small className="cfl-reward-caption">奖励余额</small>
      {row&&hasBalance?<b>{!row.known&&<em>约 </em>}{money?formatReward(row.balance,row.unit):row.balance.toLocaleString('en-US')}
        {!money&&<em> {row.unit}</em>}</b>:<span className="cfl-unknown">—</span>}
    </span>
    <span className="cfl-reward-added" data-loss={row&&row.added<0||undefined}
      title={row&&(hasBalance||row.added!==0)?period+'新增 '+formatReward(row.added,row.unit):'暂无奖励记录'}>
      <small className="cfl-reward-caption">{period}新增</small>
      {row&&(hasBalance||row.added!==0)?<b>{row.added>0?'+':''}{money?formatReward(row.added,row.unit):row.added.toLocaleString('en-US')}</b>:
        <span className="cfl-unknown">—</span>}
    </span>
    {task&&<span className="cfl-welcome">
      <span className="cfl-goal">
        <b><Gift size={16} aria-hidden="true"/>开卡奖 {task.reward}</b>
        <strong>还差 {dollar(task.remainingCents)}</strong>
        <time dateTime={task.deadline} title={task.deadline}>{task.deadline.replace(/-/g,'/')} 截止</time>
      </span>
      <span className="cfl-earned">
        <span className="cfl-track" aria-hidden="true"><i style={{width:Math.max(0,task.spentCents/task.goalCents*100)+'%'}}/></span>
        <span>{dollar(task.spentCents)} / {dollar(task.goalCents)}</span>
      </span>
    </span>}
  </>;
}

function LibraryCard({node,product,name,selected,onSelect,onOpen,reward,period}:{
  key?:string; node:FlowNode; product?:string; name:string; selected:boolean; onSelect:LibraryProps['onSelect']; onOpen?:LibraryProps['onOpen'];
  reward?:RewardRow; period?:string;
}) {
  const nameId=useId();
  const mark=bankMark(node.name);
  const type=node.cardType==='信用卡' ? 'credit' : node.cardType==='借记卡' ? 'debit' : undefined;
  const artwork=walletPictureFor(mark.key,type,node.name,product);
  const task=activeWelcome(reward);
  return <div className="cfl-entry" data-selected={selected} data-welcome={task?true:undefined}
    data-reward-unit={reward?.unit} style={{'--cfl-color':node.color} as React.CSSProperties}>
    <button type="button" className="cfl-row" title={name} aria-label={[name,node.cardType].filter(Boolean).join('，')}
      aria-describedby={period?nameId+'-summary':undefined}
      aria-pressed={selected} aria-keyshortcuts={onOpen?'Enter':undefined}
      onClick={event=>{
        if(onOpen && (event.nativeEvent as PointerEvent).pointerType==='touch') onOpen(node.id);
        else onSelect(node.id);
      }}
      onDoubleClick={()=>onOpen?.(node.id)}
      onKeyDown={event=>{
        if(!onOpen || event.key!=='Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if(!event.repeat) onOpen(node.id);
      }}>
      <span className="cfl-thumbnail" aria-hidden="true">
        {product==='amex' || product==='sapphire' ? <WalletArt product={product} small/>
          : artwork ? <FinanceWalletPicture artwork={artwork}/>
          : <FinanceArtwork slot={mark.slot}><CreditCard size={21} strokeWidth={1.6}/></FinanceArtwork>}
      </span>
      <span className="cfl-row-text"><strong id={nameId}>{name}</strong></span>
      {period&&<span className="cfl-reward-values" id={nameId+'-summary'}><CardRewards row={reward} period={period}/></span>}
    </button>
    {onOpen && <button type="button" className="cfl-open" aria-label="查看卡片福利" aria-describedby={nameId}
      title={'查看'+name+'福利'} onClick={()=>onOpen(node.id)}><ChevronRight size={15}/></button>}
  </div>;
}

function LibraryArchiveAction({restore,onSave}:{key?:string; restore:boolean; onSave:()=>Promise<void>}) {
  const hint=useId();
  const saving=useRef(false);
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  async function save() {
    if (saving.current) return;
    saving.current=true; setBusy(true); setProblem('');
    try { await onSave(); }
    catch (error) { setProblem(error instanceof Error ? error.message : '卡夹未能保存，请重试。'); }
    finally { saving.current=false; setBusy(false); }
  }
  return <footer className="cfl-archive-action">
    <button type="button" disabled={busy} onClick={save} aria-describedby={restore ? undefined : hint}>
      {restore ? <ArchiveRestore size={14}/> : <Archive size={14}/>}
      {busy ? '正在保存…' : restore ? '恢复到卡夹' : '归档卡片'}
    </button>
    {!restore && <p id={hint}>只从卡夹收起，不删除账户及交易</p>}
    {problem && <p role="alert">{problem}</p>}
  </footer>;
}

export function CardFlowLibrary({
  nodes,selectedId,onSelect,onEdit,onAdd,currency='USD',totals,accounts,onBalances,onManageAccount,onTransfer,
  libraryArchivedIds=[],onArchiveChange,libraryDeletedIds=[],onRestoreDeleted,onOpen,openedId,productFor,last4For,
  rewardBalances,rewardPeriod='本期',onRewards,pinned,
}:LibraryProps) {
  const [query,setQuery]=useState('');
  const merged=!!rewardBalances&&!openedId;
  const [scope,setScope]=useState<Section|'all'>('all');
  const [expanded,setExpanded]=useState<Section[]>(()=>typeof window!=='undefined'&&window.katanos?.demoMode?['debit','credit']:[]);
  const [hiddenMatches,setHiddenMatches]=useState<Section[]>([]);
  const regions=useId();
  const search=useRef<HTMLInputElement>(null);
  const term=query.trim().toLocaleLowerCase();
  const archived=new Set(libraryArchivedIds),deleted=new Set(libraryDeletedIds);
  const cards=nodes.filter(node=>node.inLibrary!==false);
  const groupOf=(node:FlowNode):Section=>{
    if(deleted.has(node.id)) return 'deleted';
    if(archived.has(node.id)) return 'archive';
    const account=node.accountId ? accounts?.get(node.accountId)?.account : undefined;
    return node.cardType==='信用卡' || (!node.cardType && account?.accountType==='credit') ? 'credit' : 'debit';
  };
  const nameFor=(node:FlowNode)=>walletDisplayName(node,productFor?.(node),last4For?.(node));
  const matching=(node:FlowNode)=>{
    if(!term) return true;
    const product=productFor?.(node);
    const keywords=product==='amex' ? 'American Express Gold 美国运通个人金卡' :
      product==='sapphire' ? 'Chase Sapphire Preferred 大通蓝宝石' : '';
    const reward=node.accountId?rewardBalances?.get(node.accountId):undefined;
    return [cardDisplayName(node.name),nameFor(node),node.cardType,product,keywords,reward?.name,reward?.unit,node.active?'使用中':'闲置']
      .join(' ').toLocaleLowerCase().includes(term);
  };
  const groups:Record<Section,FlowNode[]>={debit:[],credit:[],archive:[],deleted:[]};
  let currentCount=0;
  for(const card of cards){
    const group=groupOf(card);
    if(group==='credit' || group==='debit') currentCount++;
    if(matching(card)) groups[group].push(card);
  }
  const isOpen=(id:Section)=>term ? !hiddenMatches.includes(id) : expanded.includes(id);
  const rewardFor=(node:FlowNode)=>node.accountId?rewardBalances?.get(node.accountId):undefined;
  const inScope=(node:FlowNode)=>scope==='all'?['debit','credit'].includes(groupOf(node)):groupOf(node)===scope;
  const due=(node:FlowNode)=>activeWelcome(rewardFor(node))?.deadline||'9999-12-31';
  const isPinned=(node:FlowNode)=>Number(!!node.accountId&&!!pinned?.has(node.accountId));
  const rows=merged?cards.filter(c=>inScope(c)&&matching(c)).sort((a,b)=>
    Number(!!activeWelcome(rewardFor(b)))-Number(!!activeWelcome(rewardFor(a)))||
    isPinned(b)-isPinned(a)||due(a).localeCompare(due(b))):[];
  const selected=cards.find(node=>node.id===selectedId && matching(node));
  const selectedName=selected && nameFor(selected);
  const selectedGroup=selected && groupOf(selected);
  const account=selected?.accountId ? accounts?.get(selected.accountId) : undefined;
  const normal=selectedGroup==='debit' || selectedGroup==='credit';
  const opened=cards.find(node=>node.id===openedId);
  const target=opened ? groupOf(opened) : normal ? selectedGroup : undefined;
  const highlighted=openedId || selectedId;
  // A card opened elsewhere, or moved while its details are open, follows its ID.
  useEffect(()=>{
    if(target) setExpanded(previous=>previous.includes(target)?previous:[...previous,target]);
  },[target,highlighted]);
  useEffect(()=>{
    if(selectedId && !openedId && (!selected || (merged?!inScope(selected):!normal && selectedGroup && !isOpen(selectedGroup)))) onSelect(null);
  },[selectedId,openedId,selected,normal,selectedGroup,expanded,hiddenMatches,term,onSelect,merged,scope]);

  function chooseCard(id:string|null){
    if(opened && onOpen && id){
      if(id!==opened.id)onOpen(id);
    }else onSelect(id);
  }
  function updateSearch(value:string){
    setQuery(value);
    setHiddenMatches([]);
  }
  function toggle(id:Section){
    if(isOpen(id) && selectedGroup===id && !openedId) onSelect(null);
    const update=term?setHiddenMatches:setExpanded;
    update(previous=>previous.includes(id)?previous.filter(key=>key!==id):[...previous,id]);
  }
  return <aside className="cfl-library" aria-label="我的卡夹" data-reward-list={merged||undefined}>
    <div className="cfl-heading"><h2>我的卡夹</h2><span>{currentCount} 张卡</span>
      {merged&&onRewards&&<button type="button" className="cfl-reward-link" onClick={onRewards}>全部奖励<ChevronRight size={16}/></button>}
    </div>
    <div className="cfl-search"><Search size={15}/>
      <input ref={search} aria-label="搜索卡片" placeholder="搜索卡片" value={query} onChange={e=>updateSearch(e.target.value)}
        onKeyDown={e=>{
          if(query && e.key==='Escape' && !e.nativeEvent.isComposing){e.stopPropagation();updateSearch('');}
        }}/>
      {query && <button type="button" aria-label="清除搜索" onClick={()=>{updateSearch('');search.current?.focus();}}><X size={14}/></button>}
    </div>
    {merged&&<div className="cfl-scopes" role="group" aria-label="筛选卡片">
      <button type="button" aria-pressed={scope==='all'} onClick={()=>setScope('all')}>全部</button>
      {sections.map(({id,label})=><button type="button" key={id} aria-pressed={scope===id} onClick={()=>setScope(id)}>
        {label}<small>{groups[id].length}</small></button>)}
    </div>}
    {merged&&<div className="cfl-reward-head" aria-hidden="true">
      <span>卡片</span><span title="奖励余额包含已登记及估算的积分和返现，未到账的开卡奖不计入">奖励余额</span><span>{rewardPeriod}新增</span>
    </div>}
    <div className="cfl-list" key={merged?scope:'groups'}>
      {merged?<>
        {rows.map(node=><LibraryCard key={node.id} node={node} product={productFor?.(node)} name={nameFor(node)}
          reward={rewardFor(node)} period={rewardPeriod} selected={node.id===highlighted} onSelect={chooseCard} onOpen={onOpen}/>)}
        {!rows.length&&(term||cards.length>0)&&<div className="cfl-empty" role="status">
          {term?'没有匹配的卡片':scope==='all'?'暂无使用中的卡片':'暂无'+sections.find(s=>s.id===scope)?.label+'记录'}
        </div>}
      </>:sections.map(({id,label,icon:Icon})=>{
        const rows=groups[id],open=isOpen(id),region=regions+'-'+id;
        if(term && !rows.length)return null;
        return <section key={id} className="cfl-group" data-group={id}>
          <h3><button className="cfl-group-toggle" type="button" aria-label={label+' ('+rows.length+')'}
            aria-expanded={open} aria-controls={region} onClick={()=>toggle(id)}>
            <span className="cfl-group-icon"><Icon size={17}/></span>{label}
            <span className="cfl-count">{rows.length}</span><ChevronRight size={15}/>
          </button></h3>
          <div role="region" id={region} hidden={!open} aria-label={id==='archive'||id==='deleted'?label+'卡片':label}>
            {open && rows.map(node=><LibraryCard node={node} key={node.id} product={productFor?.(node)} name={nameFor(node)}
              selected={node.id===highlighted} onSelect={chooseCard} onOpen={onOpen}/>)}
            {open && !rows.length && <div className="cfl-empty">暂无{label}{id==='archive'||id==='deleted'?'卡片':''}</div>}
          </div>
        </section>;
      })}
      {!merged && term && sections.every(({id})=>!groups[id].length) && <div className="cfl-empty" role="status">没有匹配的卡片</div>}
      {!term && !cards.length && <div className="cfl-empty"><button type="button" onClick={onAdd}><Plus size={16}/>添加第一张卡</button></div>}
    </div>
    {selected && !openedId && <div className="cfl-details">
      <div><strong title={selectedName}>{selectedName}</strong>{normal && <button type="button" onClick={()=>onEdit(selected.id)} aria-label={'编辑'+selectedName}><Pencil size={13}/>编辑</button>}</div>
      <div className="cfl-status"><span>{selected.cardType}{!selected.active && (selected.cardType?' · 闲置':'闲置')}</span>
        {account && <AccountSyncStatus account={account.account} bank={account.bank} short/>}
      </div>
      <dl><dt>月费</dt><dd>{selected.monthlyFeeCents === undefined ? '待填写' : new Intl.NumberFormat('zh-CN',{style:'currency',currency}).format(selected.monthlyFeeCents/100)}</dd></dl>
      {normal && selected.accountId && <div className="cfl-account-actions">
        {onManageAccount && <button type="button" onClick={()=>onManageAccount(selected.accountId!)}>编辑账户</button>}
        {onTransfer && <button type="button" onClick={onTransfer}>转账</button>}
      </div>}
      {selectedGroup==='deleted'
        ? onRestoreDeleted && <LibraryArchiveAction key={selected.id} restore onSave={()=>onRestoreDeleted(selected.id)}/>
        : onArchiveChange && <LibraryArchiveAction key={selected.id} restore={!normal} onSave={()=>onArchiveChange(selected.id,normal)}/>}
    </div>}
    {onBalances && <button type="button" className="cfl-balance-link" aria-haspopup="dialog" onClick={onBalances}>账户明细<ChevronRight size={14}/></button>}
    {totals && <dl className="cfl-balances" aria-label={'账户合计，截至 '+totals.asOf} title={'当前账户合计 · '+totals.asOf}>
      {(['assets','liabilities'] as const).map(side=>{
        const label = side === 'assets' ? '资产' : '负债';
        if (!totals[side]) return <div key={side}><dt>{label}</dt><dd className="cfl-missing">暂无记录</dd></div>;
        const {amount,missingCount} = totals[side];
        return <div key={side} data-incomplete={missingCount > 0}><dt>{!missingCount ? '总'+label : amount === null ? label : '已知'+label+'小计'}</dt>
          <dd>{amount === null ? (side === 'assets' ? '余额未知' : '欠款未知') : totals.format(amount)}</dd>
          {missingCount > 0 && <dd className="cfl-missing">{missingCount} 项未计入</dd>}
        </div>;
      })}
    </dl>}
  </aside>;
}

type RelationSelection = {incoming:string[];outgoing:string[]};
function getRelations(edges:FlowEdge[],id:string):RelationSelection {
  return {incoming:edges.filter(edge=>edge.to===id).map(edge=>edge.from),outgoing:edges.filter(edge=>edge.from===id).map(edge=>edge.to)};
}

const relationLabels: Record<string,string> = {
  'bank-wallet':'可拉款银行','channel-wallet':'可接收回流的渠道','wallet-bank':'可向此银行拉款的钱包',
  'channel-bank':'可存入此银行的渠道','wallet-merchant':'可付款的钱包','merchant-wallet':'可支付的商户',
  'merchant-channel':'可收款的商户','channel-merchant':'可转入的渠道','bank-channel':'可存入银行','wallet-channel':'可回流钱包'
};

function RelationFields({node,nodes,selection,onChange}:{node:FlowNode;nodes:FlowNode[];selection:RelationSelection;onChange:(v:RelationSelection)=>void}) {
  const directions = ['incoming','outgoing'] as const;
  const groups = directions.flatMap(direction=>{
    const eligible = nodes.filter(n=>n.id!==node.id && (direction==='incoming'?flowCanLink(n,node):flowCanLink(node,n)));
    return Object.keys(stages).flatMap(stage=>{
      const choices=eligible.filter(n=>n.stage===stage);
      return choices.length ? [{direction,stage,choices}] : [];
    });
  });
  if(node.stage==='off')return null;
  return <fieldset className="cfl-relations"><legend>可用连接</legend>{groups.length===0 && <p>添加相邻层级的节点后即可连线。</p>}
    {groups.map(({direction,stage,choices})=><div key={direction+stage}><span>{relationLabels[stage+'-'+node.stage] || (direction==='incoming'?'来自':'去往')+stages[stage as FlowStage]}</span>
      <div className="cfl-pills">{choices.map(choice=>{
        const checked=selection[direction].includes(choice.id);
        return <label key={choice.id} className="cfl-pill"><input type="checkbox" checked={checked} onChange={e=>{
          const next=e.target.checked?[...selection[direction],choice.id]:selection[direction].filter(id=>id!==choice.id);
          onChange({...selection,[direction]:next});
        }}/><span><i>{checked && <Check size={11} strokeWidth={3}/>}</i>{choice.name}</span></label>;
      })}</div></div>)}
  </fieldset>;
}

type EditorProps={
  userId:string;nodes:FlowNode[];edges:FlowEdge[];initialNode?:FlowNode;initialStage?:FlowStage;
  onClose:()=>void;onSaved:(id?:string)=>void;
};

export function CardFlowEditor({userId,nodes,edges,initialNode,initialStage,onClose,onSaved}:EditorProps) {
  const [originalNode] = useState(initialNode);
  const [node,setNode] = useState<FlowNode>(()=>originalNode ? {...originalNode} : {
    id:crypto.randomUUID(),name:'',cardType:'',stage:initialStage || 'off',color:colors[0],active:true,inLibrary:initialStage!=='merchant'
  });
  const [fee,setFee] = useState(originalNode?.monthlyFeeCents==null?'':String(originalNode.monthlyFeeCents/100));
  const [originalRelations] = useState(()=>getRelations(edges,node.id));
  const [selection,setSelection] = useState(originalRelations);
  const [error,setError] = useState('');
  const [deleting,setDeleting] = useState(false);
  const [busy,setBusy] = useState(false);
  const saving=useRef(false);
  const isCard=node.inLibrary!==false;
  function patch(fields:Partial<FlowNode>){setNode(current=>({...current,...fields}));}
  const close=()=>{if(!saving.current)onClose();};
  async function save(remove=false) {
    if(saving.current)return;
    setError('');saving.current=true;setBusy(true);
    try{
      if(remove){await cardFlow.removeNode(userId,node.id);}
      else {
        if(!node.name.trim())throw new Error('请填写名称');
        if(!isCard && node.stage==='off')throw new Error('请选择节点所在层级，或将它加入卡夹');
        if(isCard && fee.trim() && !/^\d+(\.\d{1,2})?$/.test(fee.trim()))throw new Error('月费须为最多两位小数的非负金额');
        const cents=isCard && fee.trim() ? Math.round(Number(fee)*100) : undefined;
        if(cents!==undefined && !Number.isSafeInteger(cents))throw new Error('月费金额超出范围');
        const selectedRelations={
          incoming:selection.incoming.filter(id=>nodes.some(n=>n.id===id && flowCanLink(n,node))),
          outgoing:selection.outgoing.filter(id=>nodes.some(n=>n.id===id && flowCanLink(node,n)))
        };
        await cardFlow.saveNode(userId,{...node,name:node.name.trim(),cardType:isCard?node.cardType:'',monthlyFeeCents:cents,cadence:node.stage==='wallet'?node.cadence:undefined},selectedRelations,originalNode ? {node:originalNode,...originalRelations} : undefined);
      }
      onSaved(remove?undefined:node.id);
    }catch(e){setError(e instanceof Error?e.message:'保存失败，请重试');}
    finally{saving.current=false;setBusy(false);}
  }
  const title=originalNode?(isCard?'渠道与月费':'编辑节点'):(initialStage && initialStage!=='off'?'添加节点':'添加卡片');
  return <Modal title={title} onClose={close}>
    <form className="cfl-form" onSubmit={e=>{e.preventDefault();if(!deleting)void save();}}>
      <ErrorNote message={error}/>
      <div className="ub-grid two"><Field label="名称"><input required maxLength={80} value={node.name} onChange={e=>patch({name:e.target.value})}/></Field>
        <Field label="所在层级"><SettingsSelect value={node.stage} onChange={e=>{const stage=e.target.value as FlowStage;patch({stage,...(stage==='off'?{inLibrary:true}:{})});}}>{Object.entries(stages).map(([key,label])=><option key={key} value={key}>{label}</option>)}</SettingsSelect></Field></div>
      <div className="cfl-checks"><label><input type="checkbox" checked={isCard} disabled={node.stage==='off'} onChange={e=>patch({inLibrary:e.target.checked})}/>显示在我的卡夹</label>
        <label><input type="checkbox" checked={node.active} onChange={e=>patch({active:e.target.checked})}/>使用中</label></div>
      {isCard && <div className="ub-grid two"><Field label="卡类型"><SettingsSelect value={node.cardType} onChange={e=>patch({cardType:e.target.value})}><option value="">未填写</option>{[...new Set([...cardTypes,node.cardType].filter(Boolean))].map(t=><option key={t}>{t}</option>)}</SettingsSelect></Field>
        <Field label="月费"><input type="number" inputMode="decimal" min="0" step=".01" value={fee} placeholder="待填写" onChange={e=>setFee(e.target.value)}/></Field></div>}
      {node.stage==='wallet' && <Field label="使用节奏"><SettingsSelect value={node.cadence || ''} onChange={e=>patch({cadence:e.target.value as FlowNode['cadence'] || undefined})}><option value="">未设置</option><option value="daily">日常</option><option value="monthly">每月一次</option></SettingsSelect></Field>}
      <fieldset className="cfl-color"><legend>识别色</legend><div>{[...new Set([...colors,node.color])].map((c,i)=><label title={colorLabels[i] || c} key={c}><input type="radio" name="node-color" aria-label={colorLabels[i] || c} checked={c===node.color} onChange={()=>patch({color:c})}/><i style={{backgroundColor:c}}>{node.color===c && <Check size={14} strokeWidth={3}/>}</i></label>)}<label className="cfl-custom" title="自选颜色"><input type="color" value={node.color} aria-label="自选颜色" onChange={e=>patch({color:e.target.value})}/><Plus size={14}/></label></div></fieldset>
      <RelationFields node={node} nodes={nodes} selection={selection} onChange={setSelection}/>
      {deleting && <div className="cfl-confirm" role="alert"><strong>移除「{node.name}」？</strong><p>卡夹和流程图会移除此项。资产账户和已登记的流水仍可查看。</p></div>}
      <div className="cfl-actions">
        {originalNode && <Button danger disabled={busy} onClick={()=>{if(deleting)void save(true);else setDeleting(true);}}>{deleting?'确认移除':'移除'}</Button>}
        <span/><Button disabled={busy} onClick={()=>deleting?setDeleting(false):close()}>取消</Button>
        {!deleting && <Button type="submit" primary disabled={busy}>{busy?'正在保存…':'保存'}</Button>}
      </div>
    </form>
  </Modal>;
}

type ConnectionsProps={
  userId:string;nodes:FlowNode[];edges:FlowEdge[];initialNodeId?:string|null;
  onClose:()=>void;onEdit:(id:string)=>void;onAdd:(stage?:FlowStage)=>void;
};

export function CardFlowConnections({nodes,edges,initialNodeId,onClose,onEdit,onAdd}:ConnectionsProps) {
  const available=nodes.filter(node=>node.stage!=='off');
  const [expanded,setExpanded]=useState<FlowStage|null>(()=>available.find(n=>n.id===initialNodeId)?.stage || 'bank');
  return <Modal title="编辑流程" onClose={onClose}><div className="cfl-config">
    {Object.entries(stages).filter(([key])=>key!=='off').map(([key,label])=>{
      const stage=key as FlowStage, section=available.filter(n=>n.stage===stage),open=stage===expanded;
      return <section key={key}><div className="cfl-stagehead"><button type="button" className="cfl-stage-toggle" aria-expanded={open} onClick={()=>setExpanded(open?null:stage)}><ChevronRight size={16} className={open?'is-open':''}/><strong>{label}</strong><small>{section.length}</small></button>
        <Button onClick={()=>onAdd(stage)} aria-label={'添加'+label+'节点'}><Plus size={14}/>添加</Button></div>
        {open && <div className="cfl-node-list">{!section.length && <p>尚无节点</p>}{section.map(n=>{
          const count=edges.filter(e=>e.from===n.id || e.to===n.id).length;
          return <button key={n.id} type="button" onClick={()=>onEdit(n.id)}><i style={{backgroundColor:n.color}}/><strong>{n.name}</strong><span>{count} 条连接</span><Pencil size={13}/></button>;
        })}</div>}
      </section>;
    })}
    {nodes.some(n=>n.inLibrary!==false && n.stage==='off') && <section><div className="cfl-stagehead"><button type="button" className="cfl-stage-toggle" aria-expanded={expanded==='off'} onClick={()=>setExpanded(expanded==='off'?null:'off')}><ChevronRight size={16} className={expanded==='off'?'is-open':''}/><strong>从卡夹选取</strong></button></div>
      {expanded==='off' && <div className="cfl-node-list">{nodes.filter(n=>n.inLibrary!==false && n.stage==='off').map(n=><button key={n.id} type="button" onClick={()=>onEdit(n.id)}><i style={{backgroundColor:n.color}}/><strong>{n.name}</strong><span>{n.cardType}</span><Pencil size={13}/></button>)}</div>}</section>}
  </div></Modal>;
}

