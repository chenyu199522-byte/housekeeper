import React from "react";
import { CalendarDays, Check, ChevronDown, ChevronRight, CircleDollarSign, Gift, Landmark, PencilLine, ShoppingBag, Trash2, Undo2, UserRoundPlus } from "lucide-react";
import type {User} from "../../types";
import type {RewardOffer,RewardTask} from "../../services/bank-rewards/types";
import {language,shortDate,taskSummary,taskKindLabel,payoutBatch,type TaskMoney} from "./RewardTaskLabels";

type Common = {key?:string;today:string; cash:TaskMoney; english:boolean};
const icons={subscription:CircleDollarSign,referral:UserRoundPlus,cashback:ShoppingBag,resale:Gift,other:CircleDollarSign};
function KindIcon({task,cash}:{task:RewardTask;cash:TaskMoney}){
  const Icon=icons[task.kind];
  if(task.kind==='resale') {
    const brand=task.title.replace(/\s*(礼品卡|gift\s*card).*$/i,'').trim();
    return <span className="gft-gift" aria-hidden><b>{brand||<Gift size={18}/>}</b><span>{task.faceValueCents==null?'':cash(task.faceValueCents).replace(/\.00$/,'')}</span></span>;
  }
  return <span className="gft-icon" data-kind={task.kind}><Icon size={19}/></span>;
}
function taskFields(task:RewardTask,{today,cash,english}:Common){
  const v=taskSummary(task,today,english), t=language(english);
  const amount=(value?:number|null,signed=false)=>value==null?'—':cash(value,signed);
  const isSale=task.kind==='resale';
  const cashback=task.kind==='cashback';
  const base=task.purchaseCents;
  const rate=base>0 && task.expectedCents!=null ? (task.expectedCents/base).toLocaleString(undefined,{style:"percent",maximumFractionDigits:2}):"—";
  const showRate=cashback&&base!=null&&!v.costCents&&!task.feeCents;
  const note=isSale&&task.faceValueCents!=null?t('面值 ','Face value ')+amount(task.faceValueCents)
    :task.kind==='subscription'&&task.costDate?shortDate(task.costDate)+' · '+t('首扣','First charge')
    :taskKindLabel(task.kind,english)+' · '+shortDate(task.startedOn);
  const netName=v.received?t('净利润','Net profit'):t('预计利润','Est. profit');
  const rows=showRate?[
    [t('消费金额','Purchase'),amount(base)],
    [t('返现比例','Cash back rate'),rate],
    [v.received?t('实际到账','Received'):t('预计返现','Est. cash back'),amount(v.received?v.paidCents:task.expectedCents,true)]
  ]:[
    [isSale?t('买入价','Buy price'):task.kind==='subscription'&&(!task.periods||task.periods===1)?t('首期成本','First payment'):t('成本','Cost'),amount(v.costCents)],
    [v.received?t('实际到账','Received'):isSale?t('售出价','Sell price'):v.awaitingPayment?t('待收金额','Payout'):t('潜在奖励','Potential reward'),amount(v.received?v.paidCents:task.expectedCents)],
    [netName,amount(v.netCents,true)]
  ];
  return {v,note,rows,when:v.day?shortDate(v.day):t('到账待定','Date unknown'),netTone:v.netCents==null?'muted':v.netCents<0?'negative':'mint'};
}

export function TaskRow({task,selected,onChoose,...common}:Common&{
  task:RewardTask;selected:boolean;onChoose:()=>void;
}){
  const t=language(common.english);
  const {v,note,rows,when,netTone}=taskFields(task,common);
  return <button type="button" className="gft-child" aria-pressed={selected} aria-label={t('查看项目 ','Open project ')+task.title} onClick={onChoose}>
    <span className="gft-child-title"><KindIcon task={task} cash={common.cash}/><span><strong>{task.title}</strong><small>{note}</small></span></span>
    <span className="gft-badge" data-tone={v.tone}>{v.status}</span>
    {rows.map(([name,value],i)=><span className="gft-value" key={name}><small>{name}</small><strong data-tone={i===2?netTone:undefined}>{value}</strong></span>)}
    <span className="gft-when"><strong data-tone={v.tone}>{when}</strong><small>{(v.awaitingPayment&&v.countdown)||(!v.day&&v.reminder)||v.eta}</small></span>
    <ChevronRight size={15}/>
  </button>;
}

export function TaskPanel({task,tasks,user,offer,onEdit,onRemove,onReceive,onRevoke,busy,onAccount,...common}:Common&{
  task:RewardTask;tasks:RewardTask[];offer:RewardOffer;user:User;busy:boolean;
  onEdit:()=>void;onRemove:()=>void;onReceive:(items:RewardTask[])=>void;onRevoke:()=>void;onAccount:()=>void;
}){
  const {today,cash,english}=common;
  const t=language(english);
  const {v,rows,when,netTone}=taskFields(task,common);
  const incoming=user.financeAccounts?.find(a=>a.id===(task.payoutAccountId||offer.payoutAccountId));
  const batch=payoutBatch(tasks,task,offer,today);
  const grouped=batch.length>1;
  const ready=batch.every(r=>r.expectedCents>0&&taskSummary(r,today,english).netCents!=null);
  const canRevoke=!!task.receivedOn&&!task.links?.some(l=>l.role==='payout');
  return <div className="gfl-scroll gft-detail">
    <div className="gft-heading"><KindIcon task={task} cash={cash}/><div><h3>{task.title}</h3><span className="gft-badge" data-tone={v.tone}>{v.status}</span></div></div>
    <div className="gft-date" data-tone={v.received?'mint':v.overdue?'negative':'gold'}>
      <div><span><CalendarDays size={16}/>{v.eta}</span><strong>{when}</strong></div>
      {v.countdown&&<strong>{v.countdown}</strong>}
    </div>
    <div className="gft-receipt">
      {rows.map(([name,value],i)=><React.Fragment key={name}>
        {i===2 && !!task.feeCents && <div><span>{t('手续费','Fees')}</span><strong>{cash(task.feeCents)}</strong></div>}
        <div><span>{name}</span><strong data-tone={i===2?netTone:undefined}>{value}</strong></div>
      </React.Fragment>)}
    </div>
    {v.active&&v.reminder&&<p className="gft-note">{v.reminder}</p>}
    {task.kind==='subscription'&&task.costCents!=null&&<p className="gft-note">{t('每期 ','Per period ')}{cash(task.costCents)} · {t('按 '+(task.periods||1)+' 期计算','Based on '+(task.periods||1)+' billing periods')}</p>}
    {task.notes&&<p className="gft-note">{task.notes}</p>}
    {grouped&&<div className="gft-group">
      <strong>{t('本期合并到账','Combined payout')} · {batch.length} {t('项','items')} {ready&&cash(batch.reduce((s,r)=>s+r.expectedCents,0))}</strong>
      <small>{batch.map(r=>r.title).join(' · ')}</small>
    </div>}
    {v.received&&v.netCents==null&&<p className="gft-note">{t('补齐成本后再核算净收益。','Complete costs to calculate profit.')}</p>}
    <div className="gft-bottom">
      <button className="gft-account" type="button" onClick={onAccount} disabled={busy||v.received}>
        <span><Landmark size={17}/>{t('收款账户','Payout account')}</span>
        <strong>{incoming?.name||t('待设置','Not set')}{!v.received&&<ChevronDown size={15}/>}</strong>
      </button>
      {v.active && (ready?<button type="button" className="gft-receive" disabled={busy} onClick={()=>onReceive(batch)}>
        <Check size={17}/>{grouped?t('确认合并到账','Confirm combined payout'):t('确认到账','Confirm receipt')}
      </button>:<button type="button" className="gft-receive" disabled={busy} onClick={onEdit}><PencilLine size={16}/>{t('补充金额或成本','Complete amount or cost')}</button>)}
      {v.received&&<div className="gft-done"><Check size={17}/>{t('已到账','Received')}</div>}
      <div className="gft-controls">
        <button type="button" className="gfl-link" onClick={onEdit} disabled={busy}><PencilLine size={15}/>{t('编辑项目','Edit project')}</button>
        {canRevoke&&<button type="button" className="gfl-link" disabled={busy} onClick={onRevoke}><Undo2 size={15}/>{t('撤销到账','Undo receipt')}</button>}
        {!v.received&&!task.links?.length&&<button type="button" className="gfl-link" disabled={busy} onClick={onRemove}><Trash2 size={15}/>{t('删除项目','Delete project')}</button>}
      </div>
    </div>
  </div>;
}
