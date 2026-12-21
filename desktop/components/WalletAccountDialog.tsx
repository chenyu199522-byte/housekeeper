import React,{useRef,useState} from 'react';
import type {User} from '../types';
import {compatibleWalletCard,decideWalletAccount} from '../services/walletLink';
import {profileOf,type walletQueue} from '../services/walletBenefits';
import {changeWallet} from '../services/walletWrite';
import {Button,ErrorNote,Field,Modal} from './ub/UI';

export function WalletAccountDialog({user,queue,onClose}:{
  user:User;queue:ReturnType<typeof walletQueue>;onClose:()=>void
}){
  const [account,setAccount]=useState(queue.pending.length===1?queue.pending[0].id:'');
  const [choice,setChoice]=useState('');
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const bank=queue.pending.find(n=>n.id===account);
  const cards=bank?queue.standalone.filter(n=>compatibleWalletCard(user,n,bank)):[];
  const selected=cards.find(c=>'link:'+c.id===choice);
  const separate=choice==='separate';
  function close(){if(!saving.current)onClose();}
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(!bank?.accountId||(!separate&&!selected)||saving.current)return;
    saving.current=true;setBusy(true);setProblem('');
    const accountId=bank.accountId;
    const oldRevision=selected?(profileOf(user,selected.id)?.revision??0):undefined;
    try{
      await changeWallet(user.id,next=>{
        if(JSON.stringify(next.cardFlow)!==JSON.stringify(user.cardFlow))
          throw Error('卡夹已变化，请重新打开后核对。');
        decideWalletAccount(next,selected?.id??bank.id,separate?'confirmWalletCard':'linkWalletAccount',
          {accountId,expectedRevision:oldRevision,ownerConfirmed:true,reason:'本人在卡夹确认'});
      });
      onClose();
    }catch(error){setProblem(error instanceof Error?error.message:'暂时无法保存，请重试。');}
    finally{saving.current=false;setBusy(false);}
  }
  return <Modal title="关联银行账户" onClose={close}>
    <form className="cf-movement-form" onSubmit={submit}><fieldset disabled={busy}>
      <Field label="已同步账户" hint="账户已在资产中。请核对卡片后再加入卡夹。">
        <select value={bank?.id??''} onChange={e=>{setAccount(e.target.value);setChoice('');setProblem('');}}>
          <option value="" disabled>选择账户</option>
          {queue.pending.map((n,i)=><option key={n.id} value={n.id}>{n.name} · {n.cardType}{queue.pending.filter(a=>a.name===n.name).length>1?'（账户 '+(i+1)+'）':''}</option>)}
        </select>
      </Field>
      <Field label="我的卡夹">
        <select value={selected||separate?choice:''} disabled={!bank} onChange={e=>{setChoice(e.target.value);setProblem('');}}>
          <option value="" disabled>选择已有卡片或单独添加</option>
          {cards.map((n,i)=>{
            const opened=profileOf(user,n.id)?.opened;
            return <option key={n.id} value={'link:'+n.id}>{n.name}{opened?' · '+opened+' 开卡':''}{cards.filter(c=>c.name===n.name).length>1?'（卡片 '+(i+1)+'）':''}</option>;
          })}
          <option value="separate">这是另一张卡，单独添加</option>
        </select>
      </Field>
      {selected&&<div className="cf-evidence"><strong>{selected.name}</strong><p>保留原卡的卡面、开卡日期和福利记录。银行账户与交易保持原样。</p></div>}
      <ErrorNote message={problem}/>
      <div className="cf-modal-actions"><Button onClick={close} disabled={busy}>暂不处理</Button>
        <Button type="submit" primary disabled={!bank||(!selected&&!separate)||busy}>{busy?'保存中…':separate?'确认添加':'确认关联'}</Button>
      </div>
    </fieldset></form>
  </Modal>;
}

