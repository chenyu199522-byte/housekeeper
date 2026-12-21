import React,{useRef,useState} from 'react';
import {ArrowLeft,ArrowRightLeft,Car,ChevronDown,CreditCard,Fuel,Gift,Hotel,Info,Pencil,Plane,Settings2,Plus,ShoppingBag,ShoppingCart,Utensils,Zap} from 'lucide-react';
import type {User} from '../types';
import {db} from '../services/db';
import type {FlowNode} from '../services/cardFlowModel';
import {profileOf,isUberTier,uberChargeRates,type UberTier,type WalletProduct} from '../services/walletBenefits';
import {WalletAnnual,type AnnualTab,type CollectionProps,type walletAnnual} from './WalletAnnual';
import {offerUses} from '../services/offerUsage';
import {formatReward,rewardBook,type RewardRow} from '../services/rewardAssets';
import {WalletFace,walletIdentity} from './WalletFace';
import {WalletShelfButton} from './WalletProfile';
import {Modal,Button,Field,ErrorNote} from './ub/UI';

export type {CollectionProps} from './WalletAnnual';
type CardProps={user:User;node:FlowNode;product?:WalletProduct;collection:CollectionProps};
const dollars=(cents:number)=>'$'+(cents/100).toLocaleString('en-US',{minimumFractionDigits:cents%100?2:0,maximumFractionDigits:2});
const longDate=(date:string)=>date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/,'$1 年 $2 月 $3 日');

export function PriorSpending({user,row,close}:{user:User;row:RewardRow;close:()=>void}){
  const [initial]=useState(()=>row.welcome!);
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [raw,setRaw]=useState((initial.priorCents/100).toFixed(2));
  const cents=/^\d{1,7}(?:\.\d{0,2})?$/.test(raw)?Math.round(Number(raw)*100):undefined;
  async function save(e:React.FormEvent){
    e.preventDefault();
    if(lock.current||cents===undefined)return;
    lock.current=true;setBusy(true);setProblem('');
    try{
      await db.profile.updateSettings(user.id,current=>{
        const book=rewardBook(current);
        const selected=book.accounts.find(a=>a.accountId===row.accountId);
        const task=selected?.target;
        if(!task||task.start!==initial.start||task.deadline!==initial.deadline||task.goalCents!==initial.goalCents||
          task.priorCents!==initial.priorCents||task.reward!==initial.reward||task.received!==initial.received)
          throw Error('任务已变更，请关闭后重新核对。');
        return {rewardAssets:{...book,accounts:book.accounts.map(a=>a===selected?{...a,target:{...task,priorCents:cents}}:a)}};
      });
      window.dispatchEvent(new Event('katanos:profile-changed'));
      close();
    }catch(e){setProblem(e instanceof Error?e.message:'保存失败，请重试。');}
    finally{lock.current=false;setBusy(false);}
  }
  return <Modal title="补记开卡消费" onClose={()=>{if(!lock.current)close();}}>
    <form className="ub-stack" onSubmit={save}>
      <strong>{row.name} · {initial.start} 至 {initial.deadline}</strong>
      <p>填写这段时间内尚未录入账本的合资格消费总额，含之前的补记金额。保存后会替换原补记值，仅用于开卡进度。</p>
      <Field label="已补记的累计消费（美元）"><input autoFocus inputMode="decimal" autoComplete="off" value={raw} maxLength={10}
        onChange={e=>setRaw(e.target.value)} onFocus={e=>e.target.select()} disabled={busy}/></Field>
      <p>原补记 {dollars(initial.priorCents)} · 请勿重复填写已关联的账本流水。开卡奖到账后请在资产页登记。</p>
      <ErrorNote message={problem||(cents===undefined?'请输入非负金额，最多七位整数、两位小数。':'')}/>
      <div className="ub-actions"><Button onClick={close} disabled={busy}>取消</Button>
        <Button type="submit" primary disabled={busy||cents===undefined||cents===initial.priorCents}>{busy?'保存中…':'保存补记'}</Button></div>
    </form>
  </Modal>;
}

export function WalletOverview({user,node,product,collection,annual,select,today,expanded,toggle,edit,back,saving,children}:CardProps&{
  annual:ReturnType<typeof walletAnnual>;select:(tab:AnnualTab)=>void;today:string;expanded:boolean;toggle:()=>void;edit:()=>void;back:()=>void;saving:boolean;children?:React.ReactNode
}){
  const [correction,setCorrection]=useState<RewardRow>();
  const row=collection.balance,task=row?.target;
  const identity=React.useMemo(()=>walletIdentity(user,node,product,row),[user,node,product,row]);
  const {title,issuer,plan}=identity;

  const spent=row?.spentCents??0;
  const progress=task&&task.goalCents>0?Math.min(100,Math.max(0,100*spent/task.goalCents)):0;
  const days=task?Math.round((Date.parse(task.deadline)-Date.parse(today))/86400000):0;
  const status=task?.received?'奖励已到账':task&&spent>=task.goalCents?'已达标 · 待到账':
    task&&today<task.start?'尚未开始':days<0?'已截止':days===0?'今天截止':'还剩 '+days+' 天';
  const canEdit=!user.cardFlow?.libraryArchivedIds?.includes(node.id)&&!user.cardFlow?.libraryDeletedIds?.includes(node.id);
  const unit=row?.unit==='USD'?'现金奖励':row?.unit;
  return <div className="hero aw-card-hero">
    <WalletFace identity={identity}/>
    <div className="aw-identity">
      <div>{[issuer,node.cardType].filter(Boolean).join(' · ')}</div>
      <h2>{title}</h2>
      <div>{plan||'未指定奖励计划'}</div>
      <dl>
        {collection.financialSummary}
        <div><dt>{unit||'奖励'}余额</dt><dd><button type="button" onClick={collection.onRewards} title="查看奖励明细"
          aria-label={'查看奖励明细，'+(row&&(row.known||row.balance!==0)?(row.known?'':'约 ')+formatReward(row.balance,row.unit):'尚未登记余额')}>
          {row&&(row.known||row.balance!==0)?(row.known?'':'约 ')+formatReward(row.balance,row.unit==='USD'?'USD':''):'—'}</button></dd></div>
      </dl>
    </div>
    <div className="aw-card-tools" role="group" aria-label="卡片操作">
      <button type="button" className="wallet-return" onClick={back} disabled={saving}><ArrowLeft size={15}/>{collection.backLabel||'返回卡夹'}</button>
      {!user.cardFlow?.libraryDeletedIds?.includes(node.id)&&<button type="button" className="aw-edit-card" onClick={edit} disabled={saving} aria-haspopup="dialog"
        title="编辑卡片产品、尾号、开卡日期等资料"><Pencil size={15}/>编辑这张卡</button>}
      {collection.editAccount&&<button type="button" onClick={collection.editAccount} disabled={saving} aria-haspopup="dialog"
        title={identity.credit?'管理账户、欠款、额度与账单':'管理账户、余额和起始日期'}><Settings2 size={15}/>账户设置</button>}
      {collection.transfer&&<button type="button" onClick={collection.transfer} disabled={saving} aria-haspopup="dialog"><ArrowRightLeft size={15}/>转账</button>}
      <button type="button" onClick={toggle} aria-expanded={expanded}>卡片资料<ChevronDown size={15}/></button>
      {!expanded&&<WalletShelfButton user={user} node={node} disabled={saving}/>}
    </div>
    <WalletAnnual v={annual} product={product} select={select}/>
    {row&&task&&<div className="aw-welcome" data-received={task.received||undefined}>
      <span><Gift size={16}/>开卡奖励 <strong>{task.reward}</strong></span>
      <progress aria-label="开卡消费进度" title={progress.toFixed(1)+'%'} value={progress} max={100}/>
      <span>{dollars(spent)} / {dollars(task.goalCents)}</span>
      <b>{task.received||spent>=task.goalCents||days<0?status:today<task.start?longDate(task.start)+' 开始':'还差 '+dollars(task.goalCents-spent)}</b>
      <span>{longDate(task.deadline)} 截止</span>
      {canEdit&&row.welcome?<button type="button" onClick={()=>setCorrection(row)}><Plus size={15}/>补记消费</button>:
        <button type="button" onClick={collection.onRewards}>查看奖励明细</button>}
    </div>}
    {expanded&&<div className="aw-existing-profile">{children}</div>}
    {correction&&<PriorSpending row={correction} user={user} close={()=>setCorrection(undefined)}/>}
  </div>;
}

function simulated(rate:string,cents:number|undefined,product:WalletProduct){
  if(cents===undefined)return '—';
  const points=/^(\d+(?:\.\d+)?)×$/.exec(rate);
  const cash=/^([+]?)(\d+(?:\.\d+)?)(?:[–-](\d+(?:\.\d+)?))?%$/.exec(rate);
  if(points)return formatReward(Math.round(cents*Number(points[1])/100),product.key==='amex'?'MR':['sapphire','sapphireBusiness'].includes(product.key)?'UR':'积分');
  if(cash){
    const at=(n:string)=>dollars(Math.round(cents*Number(n)/100));
    return cash[1]+at(cash[2])+(cash[3]?' – '+at(cash[3]):'');
  }
  return '按活动条款';
}

export function WalletRates({product,uberTier}:{product:WalletProduct;uberTier?:UberTier}){
  const [amount,setAmount]=useState('100');
  const cents=/^\d{1,7}(?:\.\d{0,2})?$/.test(amount)?Math.round(Number(amount)*100):undefined;
  const points=product.rewards.some(([rate])=>rate.endsWith('×'));
  return <section className="aw-rates">
    <header><h3>{points?'积分倍率':'消费奖励'}</h3>
      <label>模拟消费<span>$<input type="text" inputMode="decimal" value={amount} aria-label="模拟消费金额"
        maxLength={10} aria-invalid={cents===undefined} onChange={event=>setAmount(event.target.value)}/></span></label>
    </header>
    {cents===undefined&&<p role="alert">请输入非负金额，最多七位整数、两位小数。</p>}
    <div className="aw-rule aw-rule-head"><span>消费类别</span><span>适用条件</span><span>{points?'积分倍率':'奖励比例'}</span><span>预计奖励</span></div>
    {product.rewards.map(([baseRate,title,sub,detail])=>{
      const rate=product.key==='uber'&&title==='电动车充电'&&isUberTier(uberTier)?uberChargeRates[uberTier]+'%':baseRate;
      const Icon=/餐/.test(title)?Utensils:/超市/.test(title)?ShoppingCart:/充电/.test(title)?Zap:/油/.test(title)?Fuel:
        /酒店|住宿/.test(title)?Hotel:/机票|旅行|Travel/.test(title)?Plane:/Lyft|租车/.test(title)?Car:/购物|门店|消费/.test(title)?ShoppingBag:CreditCard;
      return <article className="aw-rule" key={title}><h4><span><Icon size={21}/></span>{title}</h4>
        <p>{[sub,detail].filter(Boolean).join('。').replaceAll('。。','。')}</p><strong>{rate}</strong>
        <b>{simulated(rate,cents,product)}</b></article>;
    })}
    <footer><Info size={17}/>按所示比例估算，假设消费符合条件且未超过奖励上限。试算不会改变账户余额。{product.note}</footer>
  </section>;
}

export function WalletHistory({user,node,product,collection}:CardProps){
  const profile=profileOf(user,node.id);
  const terms=[...product?.credits??[],...product?.perks??[],...product?.covers??[]];
  const records:{date:string;name:string;reason:string;value:string}[]=[];
  for(const item of profile?.usage??[]){
    if(item.amountCents===undefined&&!item.used)continue;
    records.push({date:item.date,name:terms.find(t=>t.id===item.id)?.title??item.id,reason:'卡片福利',value:item.amountCents===undefined?'已使用':dollars(item.amountCents)});
  }
  for(const offer of profile?.offers??[])for(const use of offerUses(offer)){
    const value=use.receivedOn?(use.receivedPoints!==undefined?formatReward(use.receivedPoints,'积分'):
      use.receivedCents!==undefined?dollars(use.receivedCents):'已到账'):'待到账';
    records.push({date:use.usedOn,name:offer.merchantZh||offer.merchant||offer.title,reason:'专属优惠'+(use.receivedOn?' · '+use.receivedOn+' 到账':''),value});
  }
  const row=collection.balance;
  if(row)for(const entry of rewardBook(user).changes)if(entry.accountId===row.accountId){
    const source=entry.amount<0?'兑换扣除':entry.kind==='spend'?'消费奖励':entry.kind==='extra'?'额外奖励':'奖励补录';
    records.push({date:entry.date,name:entry.note||'奖励变动',reason:source+(entry.estimated?' · 预估':''),value:formatReward(entry.amount,row.unit)});
  }
  records.sort((a,b)=>b.date.localeCompare(a.date));
  return <section className="aw-rates aw-history">
    <header><h3>使用记录</h3><span>按使用日期倒序排列</span></header>
    {row?.target&&<div className="aw-event"><span>{row.target.start} 起</span><strong>开卡消费任务</strong><span>累计合资格消费</span><b>{dollars(row.spentCents)}</b></div>}
    {records.map(({date,name,reason,value},i)=><article className="aw-event" key={i}>
      <time dateTime={date}>{date}</time><strong>{name}</strong><span>{reason}</span><b>{value}</b></article>)}
    {!records.length&&!row?.target&&<p>暂无福利使用、优惠到账或奖励变动记录。</p>}
  </section>;
}
