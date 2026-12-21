import WheelInput from './date/WheelInput';
import React, {useRef, useState} from 'react';
import {Archive, ArchiveRestore, Check, Pencil, Trash2} from 'lucide-react';
import {Button, ErrorNote, Modal} from './ub/UI';
import {WalletFace, walletIdentity} from './WalletFace';
import './wallet-controls.css';
import type {User} from '../types';
import {cardFlow, type FlowNode} from '../services/cardFlow';
import {isUberTier, profileOf, uberChargeRates, uberTierNames, walletProduct, type ProfileFields, type UberTier, type WalletProduct} from '../services/walletBenefits';
import {walletProducts} from '../services/walletProducts';
import {walletWrite} from '../services/walletWrite';
import './wallet-profile.css';

type Props = {
  user: User;
  node: FlowNode;
  product?: WalletProduct;
  disabled: boolean;
  onClose: ()=>void;
  editChannels?: ()=>void;
};
const displayDate=(value?:string)=>value?.replaceAll('-','/');
const chargingLabel=(tier:UberTier)=>uberChargeRates[tier]+'% · '+uberTierNames[tier];
const dayOfMonth=(day?:number)=>day?'每月 '+day+' 日':'';
const displayLimit=(cents?:number)=>cents==null?'':(cents/100).toLocaleString('en-US',{
  style:'currency',currency:'USD',minimumFractionDigits:cents%100?2:0
});

function readout(label:string,value?:string,placeholder='未填写',wide=false){
  return <div className={'readout'+(wide?' memo':'')}><dt>{label}</dt><dd className={value?'':'blank'}>{value||placeholder}</dd></div>;
}

// Both the card wall and the open detail edit this exact node. Keep the original
// revision until close, even when a background update refreshes the profile.
export function WalletProfileDialog({user,node,onClose}:Pick<Props,'user'|'node'|'onClose'>&{key?:string}){
  const [original]=useState(()=>profileOf(user,node.id));
  const [identity]=useState(()=>walletIdentity(user,node,walletProduct(node,original)));
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  const deleted=user.cardFlow?.libraryDeletedIds?.includes(node.id);
  const disabled=saving||!!deleted;
  const cancel=()=>{if(!lock.current)onClose();};
  async function save(patch:ProfileFields){
    if(lock.current||disabled)return;
    lock.current=true;setSaving(true);setError('');
    try{
      await walletWrite.profile(user.id,node.id,patch,original?.revision??0);
      onClose();
    }catch(e){
      setError((e instanceof Error?e.message:'保存失败，请重试。')+' 草稿已保留。');
    }finally{lock.current=false;setSaving(false);}
  }
  const [choice,setChoice]=useState(original?.product??'');
  const inferred=walletProduct(node);
  const uber=(choice||inferred?.key)==='uber';
  const credit=node.cardType==='信用卡';
  const hasLimit=credit&&(choice||inferred?.key)!=='amex';
  const locked=!!(original?.usage?.length||walletProduct(node,original)&&original?.offers?.some(o=>o.source||o.uses?.length||o.usedOn));
  const [invalid,setInvalid]=useState('');
  const submit=(form:HTMLFormElement)=>{
    const values=new FormData(form);
    const field=(name:string)=>String(values.get(name)??'').trim()||undefined;
    const opened=field('opened'),expires=field('expires');
    if(opened&&expires&&opened.slice(0,7)>expires){setInvalid('有效期不得早于开卡月份。');return;}
    const last4=field('last4');
    const tier=field('uberTier');
    if(last4&&!/^\d{4}$/.test(last4)){setInvalid('尾号仅填写末 4 位，留空即可清除。');return;}
    const limit=field('limit');
    if(limit&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(limit)){setInvalid('额度请填写非负美元金额，最多 8 位整数和 2 位小数。');return;}
    const [dollars,fraction='']=(limit??'').split('.');
    setInvalid('');
    save({
      product:choice||undefined,opened,expires,last4,kind:field('kind'),memo:field('memo'),
      ...(uber?{uberTier:isUberTier(tier)?tier:undefined}:{}),
      ...(credit?{due:Number(field('due'))||undefined,bill:Number(field('bill'))||undefined,
        limitCents:hasLimit&&limit?Number(dollars)*100+Number(fraction.padEnd(2,'0')):undefined}:{})
    });
  };
  return <Modal title="编辑卡片资料" onClose={cancel}>
    <form className="wallet-profile-editor" autoComplete="off" onSubmit={e=>{e.preventDefault();submit(e.currentTarget);}}>
      <div className="wpe-card"><WalletFace identity={identity} small/>
        <div><strong>{identity.title}</strong><span>{node.cardType}{original?.last4?' · •••• '+original.last4:''}</span></div>
      </div>
      <fieldset className="profile-fields" disabled={disabled}>
        <label className="edit-entry profile-full"><span>卡片产品</span>
          <select name="product" value={choice} disabled={locked} onChange={e=>setChoice(e.currentTarget.value)}>
            <option value="">{inferred?'自动识别 · '+inferred.name:'未指定'}</option>
            {walletProducts.filter(p=>(p.type==='credit')===credit).map(p=><option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
          {locked&&<small>已记录权益，卡片产品已锁定。</small>}
        </label>
        <label className="edit-entry"><span>卡号末四位</span><input name="last4" autoComplete="off" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" placeholder="选填，仅末 4 位" defaultValue={original?.last4}/></label>
        <label className="edit-entry"><span>持卡人类型</span><select name="kind" defaultValue={original?.kind??''}>
          <option value="">未填写</option><option>主卡</option><option>附属卡</option></select></label>
        <label className="edit-entry"><span>开卡日期</span><WheelInput type="date" name="opened" defaultValue={original?.opened}/></label>
        <label className="edit-entry"><span>有效期至</span><WheelInput type="month" name="expires" defaultValue={original?.expires}/></label>
        {uber&&<label className="edit-entry"><span>充电返现比例</span>
          <select name="uberTier" defaultValue={original?.uberTier??''}>
            <option value="">未选择</option>
            {(Object.keys(uberChargeRates) as UberTier[]).map(key=><option key={key} value={key}>{chargingLabel(key)}</option>)}
          </select>
        </label>}
        {credit&&<>
          <label className="edit-entry"><span>每月还款日</span><input name="due" type="number" min="1" max="31" step="1" placeholder="1 至 31" defaultValue={original?.due}/></label>
          <label className="edit-entry"><span>每月账单日</span><input name="bill" type="number" min="1" max="31" step="1" placeholder="1 至 31" defaultValue={original?.bill}/></label>
        </>}
        {hasLimit&&<label className="edit-entry"><span>信用额度（美元）</span>
          <input name="limit" inputMode="decimal" placeholder="未核对" defaultValue={original?.limitCents==null?'':(original.limitCents/100).toFixed(2)}/></label>}
        <label className={'edit-entry'+(hasLimit||uber?'':' profile-full')}><span>备注</span><input name="memo" maxLength={160} defaultValue={original?.memo}/></label>
      </fieldset>
      <ErrorNote message={deleted?'卡片已删除，请先恢复。':invalid||error}/>
      <footer>
        <Button disabled={saving} onClick={cancel}>取消</Button>
        <Button type="submit" disabled={disabled} primary><Check size={16}/>{saving?'保存中…':'保存资料'}</Button>
      </footer>
    </form>
  </Modal>;
}

function moveInWallet(user:User,node:FlowNode){
  if(user.cardFlow?.libraryDeletedIds?.includes(node.id))return walletWrite.deleted(user.id,node.id,false);
  return cardFlow.setLibraryArchived(user.id,node.id,!user.cardFlow?.libraryArchivedIds?.includes(node.id));
}

// Leave the card selected after a move. The sidebar follows its new group
// and the action becomes Restore, even if it was the last active card.
export function WalletShelfButton({user,node,disabled}:Pick<Props,'user'|'node'|'disabled'>){
  const restore=user.cardFlow?.libraryDeletedIds?.includes(node.id)||user.cardFlow?.libraryArchivedIds?.includes(node.id);
  const pending=useRef(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function move(){
    if(disabled||pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{await moveInWallet(user,node);}
    catch(e){setError(e instanceof Error?e.message:'卡夹未能保存，请重试。');}
    finally{pending.current=false;setBusy(false);}
  }
  return <>
    <button type="button" disabled={disabled||busy} onClick={move}
      title={restore?'恢复到卡夹':'从卡墙收起，保留账户、流水和还款提醒'}>
      {restore?<ArchiveRestore size={15}/>:<Archive size={15}/>}
      {busy?'保存中…':restore?'恢复到卡夹':'归档'}
    </button>
    {error&&<span role="alert" className="wallet-invalid">{error}</span>}
  </>;
}

export function WalletProfilePanel(props:Props){
  return <ProfileContent key={JSON.stringify([props.user.id,props.node.id])} {...props}/>;
}

function ProfileContent({user,node,product,disabled,onClose,editChannels}:Props&{key?:string}){
  const credit=node.cardType==='信用卡';
  const deleted=user.cardFlow?.libraryDeletedIds?.includes(node.id);
  const archived=user.cardFlow?.libraryArchivedIds?.includes(node.id);
  const group=deleted?'已删除':archived?'已归档':credit?'信用卡':'借记卡';
  const profile=profileOf(user,node.id);
  const [removing,setRemoving]=useState(false);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const lock=useRef(false);
  const busy=saving||disabled;
  const cancel=()=>{setError('');setRemoving(false);};
  const run=async(action:()=>Promise<void>,close=false)=>{
    if(lock.current||disabled)return;
    lock.current=true;setSaving(true);setError('');
    try{
      await action();
      cancel();
      if(close)onClose();
    }catch(e){
      setError((e instanceof Error?e.message:'保存失败，请重试。'));
    }finally{lock.current=false;setSaving(false);}
  };
  const move=()=>run(()=>moveInWallet(user,node),true);

  return <div className="wallet-profile" aria-busy={busy} onKeyDown={e=>{
    if(e.key==='Escape'&&removing){e.preventDefault();e.stopPropagation();if(!busy)cancel();}
  }}>
    <div className="profile-layout">
      <aside className="profile-pane" aria-label="卡片资料与日期">
          <section className="profile-group">
            <header><h3>卡片资料</h3></header>
            <dl className="facts">
              {readout('卡片类型',node.cardType,'未指定')}
              {readout('卡片产品',product?.name,'未指定')}
              {readout('尾号',/^\d{4}$/.test(profile?.last4??'')?'•••• '+profile?.last4:'')}
              {readout(credit?'年费':'月费',!credit&&node.monthlyFeeCents!=null?displayLimit(node.monthlyFeeCents):product?.fee,'未核对')}
              {credit&&node.monthlyFeeCents!=null&&readout('月费',displayLimit(node.monthlyFeeCents))}
              {credit&&readout('信用额度',product?.key==='amex'?'通常无预设额度':displayLimit(profile?.limitCents),'未核对')}
              {readout('外币交易手续费',product?.foreign,'未核对')}
              {readout('持卡人类型',profile?.kind)}
              {product?.key==='uber'&&readout('充电返现比例',isUberTier(profile?.uberTier)?chargingLabel(profile.uberTier):undefined,'未选择',true)}
            </dl>
          </section>
          <section className="profile-group">
            <header><h3>日期与状态</h3>
              {editChannels&&!deleted&&!archived&&<button type="button" className="profile-edit" disabled={busy||removing} onClick={editChannels}>
                <Pencil size={15}/>渠道与月费
              </button>}
            </header>
            <dl className="facts">
              {readout('卡夹分组',group)}
              {readout('使用状态',node.active?'使用中':'闲置')}
              {readout('开卡日期',displayDate(profile?.opened))}
              {readout('有效期至',displayDate(profile?.expires))}
              {credit&&readout('每月还款日',dayOfMonth(profile?.due))}
              {credit&&readout('每月账单日',dayOfMonth(profile?.bill))}
              {readout('备注',profile?.memo,'未填写',true)}
            </dl>
          </section>
          <div className="profile-tools">
            <span className={removing?'warn':''}>{removing?'仅移入「已删除」，可随时恢复。':'仅改变卡夹分组，不影响账户与交易。'}</span>
            <div className="tool-actions">
              {removing?<><button type="button" className="small-edit" disabled={busy} onClick={cancel}>取消</button>
                <button type="button" className="small-edit negative" disabled={busy}
                  onClick={()=>void run(()=>walletWrite.deleted(user.id,node.id,true),true)}>确认移入已删除</button>
              </>:<>
                <button type="button" className={'small-edit'+(deleted||archived?' positive':'')} disabled={busy} onClick={move}>
                  {deleted||archived?<><ArchiveRestore size={15} aria-hidden="true"/>恢复到卡夹</>:<><Archive size={15} aria-hidden="true"/>归档卡片</>}
                </button>
                {!deleted&&<button type="button" className="small-edit negative" disabled={busy} onClick={()=>{setError('');setRemoving(true);}}>
                  <Trash2 size={15} aria-hidden="true"/>移入已删除
                </button>}
              </>}
            </div>
          </div>
          {error&&<p className="wallet-invalid" role="alert">{error}</p>}
      </aside>
    </div>
    {saving&&<span className="wallet-saving" role="status">正在保存…</span>}
  </div>;
}
