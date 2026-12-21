import WheelInput from './date/WheelInput';
import React, {useRef, useState} from 'react';
import {ArrowRight, Plus, Trash2} from 'lucide-react';
import {Button, ErrorNote, Field, Modal} from './ub/UI';
import SettingsSelect from './SettingsSelect';
import DatePicker from './DatePicker';
import './card-flow-movements.css';
import {cardFlow, isPayoutChannel, type FlowEdge, type FlowNode, type FlowRecord} from '../services/cardFlow';
import type {FlowActivityItem} from '../services/cardFlowActivity';
import {localToday,validDate} from '../services/ub-ledger/state';

type AmountFormatter = (cents:number)=>string;
type Kind = 'transfer'|'spend'|'return';
type SpendMode = 'ordinary'|'channel'|'split';
type Part = {key:string; other:string; amount:string};
const newPart=(other='',amount=''):Part=>({key:crypto.randomUUID(),other,amount});
const kinds:Record<Kind,string>={transfer:'转账',spend:'支出',return:'回收'};
const spendModes:Record<SpendMode,string>={ordinary:'日常消费',channel:'全部进入一个渠道',split:'拆分用途'};

function parseCents(text:string) {
  const raw=text.trim();
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(raw)) return null;
  const [integer,decimal='']=raw.split('.');
  const cents=Number(integer||0)*100+Number(decimal.padEnd(2,'0'));
  return Number.isSafeInteger(cents)?cents:null;
}
const decimal=(cents:number)=>(cents/100).toFixed(2);

interface FormProps {
  userId:string;
  nodes:FlowNode[];
  edges:FlowEdge[];
  initialId:string|null;
  initialDate?:string;
  initialKind?:Kind;
  initialSpendMode?:SpendMode;
  disabledPayoutChannels?:FlowEdge[];
  editing?:FlowRecord[];
  pending?:FlowActivityItem;
  evidenceTime?:string;
  money:AmountFormatter;
  onSaved:(group:string,date:string)=>void;
  onClose:()=>void;
}

function initialDraft({nodes,initialId,initialDate,initialKind,initialSpendMode,editing=[],pending}:FormProps) {
  const node=(id?:string)=>nodes.find(n=>n.id===id);
  const first=editing[0], from=node(first?.from), to=node(first?.to), selected=node(initialId||undefined);
  const legacyMerchant=from?.stage==='merchant' && !!to && isPayoutChannel(to);
  const kind:Kind=pending?.kind || first?.kind || (from?.stage==='channel'?'return':from?.stage==='wallet'||legacyMerchant?'spend':initialKind||(selected?.stage==='channel'?'return':'transfer'));
  const receipt= pending?.id || first?.bankActivityId;
  const isDeposit=pending?.evidenceType==='check-deposit'||Boolean(!pending && receipt && kind==='return');
  let incoming=kind==='transfer' ? selected?.stage!=='bank' : false;
  if(first) incoming=new Set(editing.map(row=>row.from)).size>1;
  if(isDeposit) incoming=true;
  if(kind==='spend') incoming=false;
  const merchant=pending?.merchantId||first?.merchantId||(legacyMerchant?first?.from:to?.stage==='merchant'?first?.to:selected?.stage==='merchant'?selected.id:'')||'';
  const sources = kind==='spend' ? ['wallet'] : kind==='transfer' ? ['bank'] : ['channel'];
  const targets = kind==='spend' ? ['merchant','channel'] : kind==='transfer' ? ['wallet'] : ['bank','wallet'];
  const defaultAnchor=selected&&(incoming?targets:sources).includes(selected.stage)?selected.id:'';
  const anchor=pending ? (isDeposit?pending.to:pending.from) : first ? (incoming?first.to:first.from) : defaultAnchor;
  const ordinary=editing.filter(row=>row.to===merchant);
  const channels=editing.filter(row=>row.to!==merchant);
  const mode:SpendMode|''=pending&&!first?'':!first?(initialSpendMode || 'ordinary'):!channels.length?'ordinary':ordinary.length||channels.length>1?'split':'channel';
  const values=kind==='spend'?channels:editing;
  return {
    kind,incoming,receipt,isDeposit,legacyMerchant,anchor:anchor||'',merchant,mode,
    date:pending?.date||first?.date||initialDate||localToday(),
    time:pending?.time||first?.time||'',
    total:pending?decimal(pending.amountCents):first?decimal(editing.reduce((a,r)=>a+r.amountCents,0)):'',
    personal:ordinary.length?decimal(ordinary.reduce((a,r)=>a+r.amountCents,0)):'',
    parts:values.length?values.map(row=>newPart(incoming?row.from:row.to,decimal(row.amountCents))):[newPart()],
  };
}

function AccountSelect({label,options,value,onChange,preferred,disabled}:{
  label:string;options:FlowNode[];value:string;onChange:(id:string)=>void;preferred?:Set<string>;disabled?:boolean;
}) {
  const choices=(list:FlowNode[])=>list.map(n=><option key={n.id} value={n.id}>{n.name}</option>);
  const usual=options.filter(n=>preferred?.has(n.id));
  return <SettingsSelect aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>
    <option value="">请选择</option>
    {usual.length ? <><optgroup label="已关联">{choices(usual)}</optgroup>
      {usual.length!==options.length&&<optgroup label="其他账户">{choices(options.filter(n=>!preferred?.has(n.id)))}</optgroup>}</> : choices(options)}
  </SettingsSelect>;
}

export function CardFlowMovementForm(props:FormProps) {
  const {userId,nodes,edges,initialId,money,onSaved,onClose,pending}=props;
  // Keep both the evidence and edit revision fixed for this dialog; a background import
  // must be caught by the queued write rather than silently overwriting this draft.
  const [original]=useState(()=>props.editing?.slice()||[]);
  const [base]=useState(()=>initialDraft(props));
  const [kind,setKind]=useState<Kind>(base.kind), [incoming,setIncoming]=useState(base.incoming);
  const [anchor,setAnchor]=useState(base.anchor), [merchant,setMerchant]=useState(base.merchant);
  const [mode,setMode]=useState<SpendMode|''>(base.mode), [parts,setParts]=useState<Part[]>(base.parts);
  const fixedTime=pending?.time||props.evidenceTime;
  const [date,setDate]=useState(base.date), [time,setTime]=useState(fixedTime||base.time), [total,setTotal]=useState(base.total);
  const [inTransit,setInTransit]=useState(original[0]?.status==='in-transit');
  const [personal,setPersonal]=useState(base.personal),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [groupId]=useState(()=>original[0]?movementGroup(original[0]):crypto.randomUUID());
  const writing=useRef(false), linked=Boolean(base.receipt), spend=kind==='spend';
  const merchantSource=spend&&base.legacyMerchant&&original[0]?.from===anchor;
  const active=nodes.filter(n=>n.active && (n.stage!=='off' || isPayoutChannel(n)));
  const merchants=active.filter(n=>n.stage==='merchant');
  const sources=active.filter(n=>spend?n.stage==='wallet'||((merchantSource||linked)&&n.id===anchor):kind==='transfer'?n.stage==='bank':isPayoutChannel(n));
  const acceptsMerchant=(n:FlowNode)=>{
    if (!isPayoutChannel(n)) return false;
    if (original.some(r=>r.to===n.id && (r.merchantId===merchant || r.from===merchant))) return true;
    if (props.disabledPayoutChannels?.some(e=>e.from===merchant && e.to===n.id)) return false;
    return n.stage==='channel' || edges.some(e=>e.from===merchant && e.to===n.id);
  };
  const targets=active.filter(n=>spend?acceptsMerchant(n):kind==='transfer'?n.stage==='wallet':n.stage==='wallet'||n.stage==='bank');
  const anchorOptions=incoming?targets:sources, otherOptions=incoming?sources:targets;
  const preferred=new Set(edges.filter(e=>incoming?e.to===anchor:e.from===(spend?merchant:anchor)).map(e=>incoming?e.from:e.to));
  const anchorLabel=incoming?'实际去向':'实际来源', otherLabel=spend?'收款渠道':incoming?'实际来源':'实际去向';
  const divided=spend?mode==='split':parts.length>1;
  const cents=parseCents(total)??0, personalCents=parseCents(personal||'0');
  const sum=(spend&&mode==='split'?(personalCents??0):0)+parts.reduce((amount,row)=>amount+(parseCents(row.amount)??0),0);
  const patch=(key:string,change:Partial<Part>)=>setParts(all=>all.map(row=>row.key===key?{...row,...change}:row));
  const clearParts=()=>{setParts([newPart()]);setPersonal('');setError('');};
  function changeKind(next:Kind) {
    if(next===kind)return;
    const prefill=initialDraft({...props,editing:undefined,pending:undefined,initialKind:next,initialId});
    setKind(next);setIncoming(prefill.incoming);setAnchor(prefill.anchor);setMode('ordinary');setMerchant(prefill.merchant);clearParts();
  }
  function changeMode(next:SpendMode) {
    if(next===mode)return;
    if(next==='channel')setParts(old=>[old[0]||newPart()]);
    setMode(next);setError('');
  }
  async function submit(event:React.FormEvent) {
    event.preventDefault();
    if(writing.current)return;
    let allocation:{from:string;to:string;amountCents:number;bankActivityId?:string}[]=[];
    try {
      if(original.some(row=>row.source!=='manual'))throw Error('请在原账本中核对这笔转账。');
      if(spend&&!mode)throw Error('请选择这笔消费的实际用途。');
      if(!validDate(date)||date>localToday())throw Error('请选择不晚于今天的实际日期。');
      if(!cents)throw Error('请填写大于零的总额，最多两位小数。');
      if(!anchorOptions.some(n=>n.id===anchor))throw Error('请选择实际来源和去向。');
      if(spend&&!merchants.some(n=>n.id===merchant))throw Error('请选择实际消费商户。');
      if(spend&&mode==='ordinary')allocation.push({from:anchor,to:merchant,amountCents:cents});
      else {
        if(spend&&divided){
          if(personalCents===null)throw Error('日常消费金额最多两位小数，全部分到渠道时可留空。');
          if(personalCents>0)allocation.push({from:anchor,to:merchant,amountCents:personalCents});
        }
        const used=new Set<string>();
        for(const row of parts){
          if(!otherOptions.some(n=>n.id===row.other))throw Error('请选择每个分笔的实际账户。');
          if(used.has(row.other))throw Error('同一账户请合并填写一行。');
          used.add(row.other);
          const amount=divided?parseCents(row.amount):cents;
          if(!amount)throw Error('每笔金额须大于零，最多两位小数。');
          allocation.push({from:incoming?row.other:anchor,to:incoming?anchor:row.other,amountCents:amount});
        }
      }
      if(allocation.reduce((a,row)=>a+row.amountCents,0)!==cents)throw Error('分配金额合计须等于原总额。');
      if(base.receipt)allocation=allocation.map(row=>({...row,bankActivityId:base.receipt}));
      const status=inTransit&&!linked&&!spend?'in-transit' as const:undefined;
      const input={id:groupId,date,totalCents:cents,time:fixedTime||time||undefined,status,merchantId:spend&&!merchantSource?merchant:undefined,parts:allocation};
      writing.current=true;setBusy(true);setError('');
      if(original.length)await cardFlow.replaceMovements(userId,input,original);
      else await cardFlow.saveMovements(userId,input);
      onSaved(groupId,date);
    } catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。');}
    finally{writing.current=false;setBusy(false);}
  }
  const displayedAnchor=nodes.find(n=>n.id===anchor)?.name || (incoming?pending?.toName:pending?.fromName) || (incoming?original[0]?.toName:original[0]?.fromName);
  return <Modal title={linked?'核对银行流水':original.length?'修改流转记录':'登记实际流转'} onClose={()=>{if(!writing.current)onClose();}}>
    <form onSubmit={submit} className="cf-movement-form">
      <fieldset disabled={busy}>
        {linked?<div className="cf-evidence"><strong>{pending?.sourceLabel||'原银行流水'}</strong>
          <p>{base.date} · {displayedAnchor||'账户待核对'}{spend&&' · '+(nodes.find(n=>n.id===merchant)?.name||pending?.merchantName||original[0]?.merchantName||'商户待核对')} · {money(cents)}</p></div>:
          <div className="cf-direction" role="group" aria-label="流转类型">{(Object.keys(kinds) as Kind[]).map(k=><button type="button" key={k}
            aria-pressed={kind===k} disabled={k==='spend' && original[0]?.status==='in-transit'} onClick={()=>changeKind(k)}>{kinds[k]}</button>)}</div>}
        <div className="cf-form-pair">
          {!linked&&<Field label="日期"><DatePicker lang="zh" allowClear={false} value={date} onChange={setDate}/></Field>}
          <Field label="时间（选填）"><WheelInput type="time" aria-label="时间" value={time} disabled={Boolean(fixedTime)} onChange={e=>setTime(e.target.value)}/></Field>
          {!linked&&<Field label="本次总额"><input aria-label="本次总额" inputMode="decimal" value={total} placeholder="0.00" onChange={e=>setTotal(e.target.value)}/></Field>}
        </div>
        {!linked&&!spend&&<div className="cf-direction" role="group" aria-label="分配方向">
          <button type="button" aria-pressed={!incoming} onClick={()=>{if(incoming){setIncoming(false);setAnchor('');clearParts();}}}>同一来源</button>
          <button type="button" aria-pressed={incoming} onClick={()=>{if(!incoming){setIncoming(true);setAnchor('');clearParts();}}}>同一去向</button>
        </div>}
        {!linked&&<Field label={anchorLabel}><AccountSelect label={anchorLabel} options={anchorOptions} value={anchor} onChange={v=>{setAnchor(v);clearParts();}}/></Field>}
        {spend&&!linked&&<Field label="实际商户"><AccountSelect label="实际商户" options={merchants} value={merchant} disabled={merchantSource} onChange={id=>{setMerchant(id);clearParts();}}/></Field>}
        {spend&&<div className="cf-direction" role="group" aria-label="消费用途">
          {(Object.keys(spendModes) as SpendMode[]).filter(option=>!merchantSource||option!=='ordinary').map(option=><button type="button" key={option} aria-pressed={mode===option} onClick={()=>changeMode(option)}>{spendModes[option]}</button>)}
        </div>}
        {spend&&divided&&!merchantSource&&<Field label="其中日常消费"><input aria-label="其中日常消费" inputMode="decimal" placeholder="0.00" value={personal} onChange={e=>setPersonal(e.target.value)}/></Field>}
        {(!spend||mode==='channel'||mode==='split')&&parts.map((part,index)=><div className="cf-allocation" key={part.key}>
          <Field label={otherLabel}><AccountSelect label={otherLabel+(index+1)} value={part.other} options={otherOptions} preferred={preferred} onChange={v=>patch(part.key,{other:v})}/></Field>
          {divided&&<Field label="分笔金额"><input aria-label={'分笔金额'+(index+1)} inputMode="decimal" value={part.amount} placeholder="0.00" onChange={e=>patch(part.key,{amount:e.target.value})}/></Field>}
          {parts.length>1&&<Button aria-label={'移除分笔'+(index+1)} onClick={()=>setParts(old=>old.filter(row=>row.key!==part.key))}><Trash2 size={14}/></Button>}
        </div>)}
        {(!spend||divided)&&<div className="cf-split-footer"><Button onClick={()=>setParts(old=>[...old,newPart()])}><Plus size={14}/>添加分笔</Button>
          {divided&&<span>已分配 {money(sum)} · {sum>cents?'超出':'剩余'} {money(Math.abs(cents-sum))}</span>}</div>}
        {!linked&&!spend&&<label className="cf-in-transit">
          <input type="checkbox" checked={inTransit} disabled={original[0]?.status==='in-transit'} onChange={event=>setInTransit(event.target.checked)}/>
          {original[0]?.arrivedDate ? '已确认到账 · '+original[0].arrivedDate : '已转出，尚未到账'}
        </label>}
        <ErrorNote message={error}/>
        <div className="cf-modal-actions"><Button onClick={onClose}>取消</Button><Button type="submit" primary disabled={busy}>{busy?'正在保存…':linked?'确认用途':'保存流转'}</Button></div>
      </fieldset>
    </form>
  </Modal>;
}
export const movementGroup = (record: FlowRecord) => record.groupId || record.id;

export function CardFlowHistory({ userId, records, money, onEdit, onClose }: {
  userId: string; records: FlowRecord[]; money: AmountFormatter; onEdit?:(rows:FlowRecord[])=>void; onClose: () => void;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const groups = new Map<string, FlowRecord[]>();
  for (const row of records) {
    const key = movementGroup(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  async function remove(id: string) {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError('');
    try { await cardFlow.removeMovement(userId, id); setConfirm(null); }
    catch (e) { setError(e instanceof Error ? e.message : '删除失败，请重试。'); }
    finally { saving.current = false; setBusy(false); }
  }
  return <Modal title="本期流转记录" onClose={() => { if (!saving.current) onClose(); }} wide>
    <div className="cf-history"><ErrorNote message={error}/>
    {!groups.size && <p className="cf-footnote">所选期间暂无实际流转。可登记一笔，或查看其他日期。</p>}
    {[...groups.entries()].sort((a,b) => b[1][0].date.localeCompare(a[1][0].date)).map(([id, rows]) => <article key={id}>
      <header><strong>{rows[0].date} {rows[0].time}</strong><span>{rows[0].bankActivityId ? '银行凭证已核对' : rows[0].source === 'transfer' ? '账本转账' : '手动登记'}{rows.length > 1 && ' · '+rows.length+' 笔'}</span></header>
      {rows.map(row => <div key={row.id} className="cf-history-item"><span>{row.fromName}</span><ArrowRight size={15}/>{row.merchantId && row.merchantId !== row.to && <><span>{row.merchantName}</span><ArrowRight size={15}/></>}<span>{row.toName}</span><strong>{money(row.amountCents)}</strong></div>)}
      <div className="cf-history-actions">
      {rows[0].source === 'manual' && onEdit && <Button disabled={busy} onClick={()=>onEdit(rows)}>修改</Button>}
      {rows[0].source === 'manual' && (confirm === id ? <><Button danger disabled={busy} onClick={() => void remove(id)}>{rows[0].bankActivityId ? '撤销本组确认' : '确认删除本组记录'}</Button><Button disabled={busy} onClick={() => setConfirm(null)}>取消</Button></> : <Button disabled={busy} onClick={() => setConfirm(id)}>{rows[0].bankActivityId ? '撤销确认' : '删除'}</Button>)}</div>
    </article>)}</div>
  </Modal>;
}

