import React,{useState} from 'react';
import {Calendar,ChevronRight,CreditCard,Gift,TicketPercent} from 'lucide-react';
import type {User,Transaction} from '../types';
import type {BankSpendingRow} from '../services/financeBankSpending';
import type {FlowNode} from '../services/cardFlowModel';
import {profileOf,type WalletProduct} from '../services/walletBenefits';
import {annualValue} from '../services/cardOffers';
import {offerHistory} from '../services/offerUsage';
import {formatReward,rewardRows,type RewardRow} from '../services/rewardAssets';
import {Modal,Field} from './ub/UI';

export type CollectionProps={balance?:RewardRow;onRewards:()=>void;transactions?:Transaction[];bankSpending?:readonly BankSpendingRow[];
  archive?:React.ReactNode; backLabel?:string; editAccount?:()=>void;
  flow?:React.ReactNode; onFlowChange?:(visible:boolean)=>void;
  transfer?:()=>void; editChannels?:()=>void;
  initialTab?:'archive'|'flow'; financialSummary?:React.ReactNode;};
export type AnnualTab='info'|'benefits'|'offers';
const dollars=(n:number)=>formatReward(n/100,'USD');
const add=(map:Map<string,number>,date:string,n:number)=>{
  const month=date.slice(0,7);
  map.set(month,(map.get(month)??0)+n);
};

export function walletAnnual(user:User,node:FlowNode,product:WalletProduct|undefined,year:string,today:string,collection:CollectionProps){
  const profile=profileOf(user,node.id);
  const credit=product?product.type==='credit':node.cardType==='信用卡';
  const base=annualValue(profile,year,credit?product?.fee??'':'');
  const row=collection.balance;
  const annualRow=node.accountId&&rewardRows(user,collection.transactions??[],year+'-01-01',year+'-12-31',today,collection.bankSpending)
    .find(r=>r.accountId===node.accountId);
  const unit=(annualRow&&annualRow.unit)||row?.unit||'';
  const cash=new Map<string,number>(),manual=new Map<string,number>(),offers=new Map<string,number>();
  let spendingPoints=0,estimatedPoints=0,estimatedCash=0,creditedPoints=0,pendingPoints=0,pendingCash=0;
  for(const entry of (annualRow&&annualRow.events)||[]){
    if(entry.kind!=='spend')continue;
    if(unit==='USD'){
      if(entry.estimated)estimatedCash+=Math.round(entry.amount*100);
      else add(manual,entry.date,Math.round(entry.amount*100));
    }else if(entry.estimated)estimatedPoints+=entry.amount;
    else spendingPoints+=entry.amount;
  }
  for(const entry of profile?.usage??[]){
    if(entry.id==='cashback'&&entry.date.slice(0,4)===year&&entry.amountCents!=null)add(cash,entry.date,entry.amountCents);
  }
  for(const offer of profile?.offers??[])for(const use of offerHistory(offer)){
    if(use.receivedOn?.slice(0,4)===year){
      creditedPoints+=use.receivedPoints??0;
      if(use.receivedCents!=null)add(offers,use.receivedOn,use.receivedCents);
    }else if(!use.receivedOn&&use.usedOn.slice(0,4)===year&&use.qualified){
      pendingPoints+=use.points;
      pendingCash+=use.cashCents;
    }
  }
  // Monthly cashback in the benefits ledger already includes the matching reward feed.
  let benefits=base.benefits,spendingCash=0;
  for(const n of cash.values())benefits-=n;
  for(const month of new Set([...cash.keys(),...manual.keys()])){
    const n=cash.get(month)??manual.get(month)??0;
    // The debit product reports Chase Offers as a monthly combined settlement.
    spendingCash+=product?.key==='chasedebit'?Math.max(0,n-(offers.get(month)??0)):n;
  }
  const total=benefits+spendingCash+base.offers;
  return {...base,year,credit,total,benefits,spendingCash,net:base.feeCents==null?undefined:total-base.feeCents,
    hasBenefits:!!profile?.usage?.some(u=>u.id!=='cashback'&&u.date.slice(0,4)===year&&u.amountCents!=null),
    unit,spendingPoints,estimatedPoints,estimatedCash,creditedPoints,pendingPoints,pendingCash};
}

type Annual=ReturnType<typeof walletAnnual>;
export function WalletAnnual({v,product,select}:{v:Annual;product?:WalletProduct;select:(view:AnnualTab)=>void}){
  const [detail,setDetail]=useState(false);
  const [price,setPrice]=useState('');
  const unit=v.unit&&v.unit!=='USD'?v.unit:'积分';
  const points=(n:number)=>formatReward(n,unit);
  const gap=v.net!=null&&v.net<0;
  const totalPoints=v.spendingPoints+v.creditedPoints;
  const estimate=/^\d{1,3}(?:\.\d{1,4})?$/.test(price)?Math.round(totalPoints*Number(price)):undefined;
  const mixed=(cash:number,pts:number)=>[cash?dollars(cash):'',pts?points(pts):''].filter(Boolean).join(' + ');
  const groups=[
    {key:'info',title:'消费奖励',icon:CreditCard,amount:mixed(v.spendingCash,v.spendingPoints),hint:mixed(v.estimatedCash,v.estimatedPoints)},
    {key:'benefits',title:'卡片福利',icon:Gift,amount:dollars(v.benefits),hint:''},
    {key:'offers',title:'专属优惠',icon:TicketPercent,amount:mixed(v.offers,v.creditedPoints),hint:mixed(v.pendingCash,v.pendingPoints)}
  ] as const;
  return <section className="aw-annual" aria-label="年度收益">
    <div className="aw-year-head"><b><Calendar size={15}/>{v.year} 年度收益</b>
      <button type="button" onClick={()=>setDetail(true)}>收益明细{totalPoints>0?' · 积分估值':''}<ChevronRight size={14}/></button>
    </div>
    <div className="aw-year-metrics">
      <div>{v.credit?'年费':'月费'}<strong>{v.credit&&v.feeCents===0?'免年费':product?.fee??'未登记'}</strong></div>
      <div>已确认收益<strong>{dollars(v.total)}</strong></div>
      <div data-gap={gap}>{!v.credit?'已确认返现':gap?'距年费回本':'扣除年费后'}
        <strong>{!v.credit?dollars(v.spendingCash):v.net==null?'—':gap?'还差 '+dollars(-v.net):v.net===0&&v.feeCents?'已回本':dollars(v.net)}</strong>
        {!!v.feeCents&&<progress aria-label="年费回收进度" value={Math.min(v.total,v.feeCents)} max={v.feeCents}/>}
      </div>
    </div>
    <div className="aw-year-sources">{groups.map(({title,icon:Icon,amount,hint,key})=>
      <button type="button" key={key} onClick={()=>select(key)}>
        <span><Icon size={14}/>{title}<ChevronRight size={13}/></span>
        <strong>{amount||dollars(0)}</strong>
        <small>{hint?'预计 '+hint:key==='benefits'?'已确认抵扣':key==='info'&&v.spendingPoints||key==='offers'&&v.creditedPoints?'积分未折现':'已确认到账'}</small>
      </button>)}</div>
    {detail&&<Modal title={v.year+' 年度收益'} onClose={()=>setDetail(false)}>
      <div className="ub-stack">
        {groups.map(g=><div key={g.key} className="aw-year-line">{g.title}<strong>{g.amount||dollars(0)}</strong></div>)}
        <div className="aw-year-line">已确认现金收益<strong>{dollars(v.total)}</strong></div>
        {v.net!=null&&<div className="aw-year-line">扣除年费后<strong>{dollars(v.net)}</strong></div>}
        <p>按自然年统计。月度返现已填入卡片福利时，以该金额为准，不重复加上同月的消费返现补录。预计奖励和积分不计入现金收益。</p>
        {totalPoints>0&&<>
          <Field label={'每点价值（美分） · 仅试算 '+points(totalPoints)}><input inputMode="decimal" value={price} maxLength={8} placeholder="例如 1.5" onChange={e=>setPrice(e.target.value)}/></Field>
          <output>{estimate==null?price?'请输入有效单价':'试算不会修改账本':(v.net==null?'含估值收益 ':'含估值扣除年费后 ')+dollars(estimate+(v.net??v.total))}</output>
        </>}
      </div>
    </Modal>}
  </section>;
}
