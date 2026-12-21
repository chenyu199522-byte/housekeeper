import React, {useRef, useState} from 'react';
import {Plus} from 'lucide-react';
import {cardFlow, isPayoutChannelEligible, type FlowEdge, type FlowNode} from '../services/cardFlow';
import {financeAccounts} from '../services/financeAccounts';
import SettingsSelect from './SettingsSelect';
import {Button, ErrorNote, Field, Modal} from './ub/UI';

interface Props {
  userId:string;
  nodes:FlowNode[];
  edges:FlowEdge[];
  initialMerchant?:string;
  newCard?:boolean;
  onOtherCard:()=>void;
  onAddMerchant:()=>void;
  onRecord:(merchantId:string)=>void;
  onClose:()=>void;
}

export default function CardFlowPayoutChannels({userId,nodes,edges,initialMerchant,newCard,onOtherCard,onAddMerchant,onRecord,onClose}:Props) {
  const merchants=nodes.filter(n=>n.active && n.stage==='merchant');
  const [merchantId,setMerchantId]=useState(initialMerchant || (merchants.length===1?merchants[0].id:''));
  const [creating,setCreating]=useState(Boolean(newCard));
  const [name,setName]=useState('');
  const [selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const saving=useRef(false);
  const merchant=merchants.find(n=>n.id===merchantId);
  const links=new Set(edges.filter(e=>e.from===merchantId).map(e=>e.to));
  const choices=nodes.filter(n=>n.active && isPayoutChannelEligible(n));
  const enabled=choices.filter(n=>links.has(n.id));
  const available=choices.filter(n=>!links.has(n.id));
  async function write(operation:()=>Promise<unknown>) {
    if (!merchant || saving.current) return;
    saving.current=true;
    setBusy(true);
    setError('');
    try {await operation();setSelected('');setName('');setCreating(false);}
    catch(e){setError(e instanceof Error?e.message:'收款渠道保存失败。');}
    finally {saving.current=false;setBusy(false);}
  }
  return <Modal title={creating?'添加卡片':'收款渠道'} onClose={()=>{if(!saving.current)onClose();}}>
    <form className="cf-payout-form" onSubmit={e=>{
      e.preventDefault();
      if (creating && name.trim()) void write(()=>financeAccounts.createPayoutCard(userId,merchantId,name.trim()));
      else if (!creating && available.some(n=>n.id===selected)) void write(()=>cardFlow.setPayoutChannel(userId,merchantId,selected,true));
    }}>
      <Field label="经办商户"><SettingsSelect aria-label="经办商户" value={merchant?.id || ''} disabled={busy}
        onChange={e=>{setMerchantId(e.target.value);setSelected('');setError('');}}>
        <option value="">请选择商户</option>{merchants.map(n=><option value={n.id} key={n.id}>{n.name}</option>)}
      </SettingsSelect></Field>
      {!merchants.length && <Button disabled={busy} onClick={onAddMerchant}><Plus size={14}/>添加商户</Button>}
      {creating ? <>
        <Field label="新借记卡名称"><input aria-label="新借记卡名称" required maxLength={60} value={name}
          disabled={busy} placeholder="例如 Ally Debit" onChange={e=>setName(e.target.value)}/></Field>
        <ErrorNote message={error}/>
        <div className="cf-payout-actions">
          <Button disabled={busy} onClick={onOtherCard}>其他类型卡片</Button>
          <Button disabled={busy} onClick={()=>{setCreating(false);setError('');}}>选用已有卡片</Button>
          <Button primary type="submit" disabled={busy || !merchant || !name.trim()}>创建并加入渠道</Button>
        </div>
      </> : merchant && <>
        <section className="cf-payout-current" aria-label="已启用渠道">
          <h3>已启用渠道</h3>
          {enabled.length===0 && <p>该商户还没有收款渠道。</p>}
          {enabled.map(n=><div className="cf-payout-row" key={n.id}>
            <span>{n.name}</span><Button disabled={busy} aria-label={'停用'+n.name+'收款渠道'}
              onClick={()=>void write(()=>cardFlow.setPayoutChannel(userId,merchantId,n.id,false))}>停用</Button>
          </div>)}
        </section>
        <Field label="加入已有卡片或渠道"><SettingsSelect aria-label="加入已有卡片或渠道" disabled={busy}
          value={available.some(n=>n.id===selected)?selected:''} onChange={e=>setSelected(e.target.value)}>
          <option value="">请选择</option>{available.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
        </SettingsSelect></Field>
        <ErrorNote message={error}/>
        <div className="cf-payout-actions">
          <Button disabled={busy} onClick={()=>{setCreating(true);setError('');}}><Plus size={14}/>新建借记卡</Button>
          {enabled.length>0 && <Button disabled={busy} onClick={()=>onRecord(merchantId)}>登记实际流转</Button>}
          <Button type="submit" primary disabled={busy || !available.some(n=>n.id===selected)}>加入渠道</Button>
        </div>
      </>}
    </form>
  </Modal>;
}
