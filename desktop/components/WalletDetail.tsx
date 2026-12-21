import {WalletResearch} from './WalletResearch';
import WheelInput from './date/WheelInput';
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ChartNoAxesCombined,ChevronUp,ArrowLeft,ArrowRightLeft,BedDouble,Bike,BookOpen,Calendar,Car,CheckCircle2,Circle,Coins,CreditCard,Gift,TicketPercent,Pencil,Hotel,Landmark,PackageCheck,ScanFace,ShieldCheck,ShoppingBag,Sparkles,Ticket,Tv,Users,Utensils,Wallet} from 'lucide-react';
import type {User} from '../types';
import type {FlowNode} from '../services/cardFlowModel';
import {profileOf,walletProduct,termsForDate,walletSnapshot,type WalletItem,type WalletProduct} from '../services/walletBenefits';
import {walletWrite} from '../services/walletWrite';
import {WalletArt} from './WalletArt';
import {WalletProfileDialog,WalletProfilePanel} from './WalletProfile';
import './wallet-detail.css';
import {WalletOffers} from './WalletOffers';
import {OfferEditor,type OfferDraft} from './OfferEditor';
import {walletAnnual} from './WalletAnnual';
import {annualValue} from '../services/cardOffers';
import {Clock3} from 'lucide-react';
import {WalletHistory,WalletOverview,WalletRates,type CollectionProps} from './WalletOverview';

const dollars=(c:number)=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:c%100?2:0,maximumFractionDigits:2});
const icons:Record<string,typeof Gift>={
  'shopping-bag':ShoppingBag,'bed-double':BedDouble,'scan-face':ScanFace,tv:Tv,bike:Bike,sparkles:Sparkles,
  'arrow-right-left':ArrowRightLeft,users:Users,dining:Utensils,'uber-cash':Car,dunkin:Gift,resy:Ticket,
  'hotel-collection':Hotel,venue:Landmark,cashback:Coins,hertz:Car,'cover-purchase':PackageCheck
};
function parseCents(raw:string,limit=999999999){
  if(!/^\d{1,7}(?:\.\d{0,2})?$/.test(raw))return;
  const [whole,frac='']=raw.split('.');
  const cents=Number(whole)*100+Number(frac.padEnd(2,'0'));
  return cents<=limit?cents:undefined;
}
function annualLabel(v:ReturnType<typeof annualValue>){
  if(v.net===undefined||!(v.total||v.hasOffers||v.hasBenefits))return '—';
  return v.net>0?'净赚 '+dollars(v.net):v.net<0?'还差 '+dollars(-v.net):'已回本';
}
function benefitLimit(product:WalletProduct,items:WalletItem[]){
  const current=items.filter(item=>product.credits.some(c=>c.id===item.id&&!c.optional&&c.limit)&&item.limitCents!=null);
  return current.length?current.reduce((n,it)=>it.id==='doordash'&&it.amountCents?n:n+Math.max(0,it.limitCents!-(it.amountCents??0)),0):undefined;
}
function ValueStrip({product,items,v,date}:{product:WalletProduct;items:WalletItem[];v:ReturnType<typeof annualValue>;date:string}){
  const monetary=!!v.total||v.hasOffers||v.hasBenefits;
  if(product.type!=='credit'||(v.feeCents===undefined&&!monetary))return null;
  const available=benefitLimit(product,items);
  const net=annualLabel(v);
  const ratio=v.feeCents?Math.min(100,v.total*100/v.feeCents):monetary?100:0;
  return <div className="value-strip" aria-live="polite">
    <div className="value-cell"><span>常规福利 / 专属优惠</span><strong data-amount="used">{v.hasBenefits?dollars(v.benefits):'—'} / {v.hasOffers?dollars(v.offers):'—'}</strong><small>{date.slice(0,4)} 自然年 · 已确认</small></div>
    <div className="value-cell"><span>本期可抵上限</span><strong data-amount="available">{available!==undefined?dollars(available):'—'}</strong><small>仅常规福利</small></div>
    <div className="value-cell"><span>年费 / 已确认收益</span><strong data-amount="fee-total">{product.fee} / {monetary?dollars(v.total):'—'}</strong><small>按全年年费比较</small></div>
    <div className="value-cell"><span>扣除年费后</span><div className="amount-pair"><strong data-amount="progress" data-net={v.net!==undefined&&v.net<0?'gap':'gain'}>{net}</strong></div>
      {v.feeCents!==undefined&&v.feeCents>0&&<div className="fee-track"><div style={{width:ratio+'%'}}/></div>}</div>
  </div>;
}

type Save=(item:WalletItem,value:{amountCents?:number;clear?:true;used?:boolean},revision:number)=>Promise<boolean>;
function Amount({scope,item,credit,revision,save,disabled}:{key?:string;scope:string;item:WalletItem;credit:WalletProduct['credits'][number];revision:number;save:Save;disabled:boolean}){
  const base=item.amountCents==null?'':String(item.amountCents/100);
  // The revision covers the whole card. A sibling save can advance it without
  // changing this credit. Retain the exact evidence seen when editing began.
  const baseline=JSON.stringify([scope,item.id,item.period,item.kind,item.limitCents,item.uncertain,
    item.date,item.origin,item.amountCents,item.used,item.sources?.map(s=>[s.key,s.amountCents])]);
  const [draft,setDraft]=useState<{value:string;baseline:string}|null>(null);
  const raw=draft?.value??base;
  const cents=raw?parseCents(raw,item.limitCents):undefined;
  const invalid=raw!==''&&cents===undefined;
  const pending=useRef(false);
  const confirmedRevision=useRef<number|null>(null);
  const [phase,setPhase]=useState<'idle'|'saving'|'saved'|'failed'>('idle');
  const Glyph=icons[item.icon||item.id]||Wallet;
  const saved=item.amountCents;
  const estimated=!!credit.limit&&!credit.optional;
  const monthly=credit.period==='月'&&estimated;
  const spentOnce=item.id==='doordash'&&!!saved;
  const remaining=estimated&&saved!=null?Math.max(0,item.limitCents!-saved):undefined;
  const periodLabel=item.period.endsWith('-H1')?item.period.slice(0,4)+' 上半年':
    item.period.endsWith('-H2')?item.period.slice(0,4)+' 下半年':item.period==='account-cycle'?'按账户年核对':item.period;
  const stale=!!draft&&draft.baseline!==baseline&&phase!=='saving';
  const changed=!!draft&&cents!==saved;
  const quick=monthly&&saved==null&&!raw&&!stale;
  const busy=disabled||phase==='saving';
  const source=item.sources?.length&&item.origin==='assistant'&&item.sources.every(s=>s.amountCents!=null)?'账单 · '+item.sources.length+' 笔':
    item.origin==='manual'&&base!==''?'本人填写':item.origin==='assistant'&&base!==''?'助手填写':item.id==='hotel'?'按账户年核对':
    item.id==='trusted-traveler'?'以最近一次为准':monthly?'未填写':periodLabel;
  const status=phase==='saving'?'保存中…':stale?'未保存':phase==='failed'?'未保存，已保留输入':invalid?'待修改':
    changed?'待确认':phase==='saved'&&revision===confirmedRevision.current?(saved==null?'已清空':'已保存'):source;
  const action=phase==='failed'?'重试':quick?'确认用满 '+dollars(item.limitCents!):changed&&!raw?'确认清空':'确认';

  function reset(){
    if(pending.current)return;
    setDraft(null);setPhase('idle');
  }
  async function commit(full=false){
    if(busy||pending.current||stale||invalid||(!full&&!changed))return;
    const amount=full?item.limitCents:cents;
    const expected=revision;
    pending.current=true;
    setPhase('saving');
    if(full)setDraft({value:String(amount!/100),baseline});
    try {
      const ok=await save(item,amount===undefined?{clear:true}:{amountCents:amount},expected);
      if(ok){confirmedRevision.current=expected+1;setDraft(null);}
      setPhase(ok?'saved':'failed');
    }finally{pending.current=false;}
  }
  return <article className="benefit-row credit-row" data-benefit-id={item.id}>
    <div className="offer-head">
      <span className="badge green"><Glyph size={18}/></span><div className="subject"><h4>{item.title}</h4><span>{item.sub}</span></div>
      {item.limitCents!=null&&<div className="figure">
        {monthly?<>{saved==null?'—':dollars(saved)}<span className="monthly-limit"> / {dollars(item.limitCents)}</span>
          <small>{Number(item.period.slice(5))} 月已用</small></>:<>
          {remaining!=null?dollars(remaining):dollars(item.limitCents)}
          <small>{remaining!=null?'本期剩余':credit.period==='每次入住'?'每次入住上限':'每'+credit.period+'上限'}</small></>}
      </div>}
    </div>
    <p className="condition">{item.detail}</p>
    {estimated&&<div className="usage-line"><span style={{width:Math.min(100,100*(saved??0)/item.limitCents!)+'%'}}/></div>}
    <div className="tools">
      <span className="subdued credit-status" role="status" data-phase={phase}>{status}
        {monthly&&saved!=null&&<span>{spentOnce?'本月已使用':'剩余 '+dollars(remaining!)}</span>}
        {item.id==='trusted-traveler'&&!!saved&&<span>已使用</span>}
      </span>
      <div className="amount-editor">
        <label className="wallet-field">{item.id==='cashback'?'实际到账':'实际已用'}<span>$<input type="text" inputMode="decimal" autoComplete="off" maxLength={10}
          aria-label={item.title+'实际金额（美元）'} placeholder="未填写" value={raw} readOnly={busy}
          aria-invalid={invalid} onChange={e=>{setPhase('idle');setDraft({value:e.target.value.trim(),baseline:draft?.baseline??baseline});}}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
            if(e.key==='Escape'){e.preventDefault();e.stopPropagation();reset();e.currentTarget.blur();}
            if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(!e.repeat)void commit();}
          }}/></span></label>
        <button type="button" className="confirm-amount" disabled={busy||invalid||stale||(!quick&&!changed)}
          onClick={()=>void commit(quick)}>{action}</button>
      </div>
    </div>
    {invalid&&<p className="wallet-invalid" role="alert">请填非负金额{item.limitCents?'，不超过 '+dollars(item.limitCents):''}，最多两位小数。</p>}
    {stale&&<button type="button" className="wallet-invalid" onClick={reset}>记录已更新，点此读回最新值</button>}
  </article>;
}
function Status({item,save,revision,disabled,cover=false}:{key?:string;item:WalletItem;save:Save;revision:number;disabled:boolean;cover?:boolean}){
  const Glyph=icons[item.icon||item.id]||(cover?ShieldCheck:Sparkles);
  const toggle=item.uncertain?<span className="subdued">待核实</span>:<button type="button" className="compact-action" disabled={disabled}
    aria-label={item.title+'，'+(item.used?'已使用':'未使用')} aria-pressed={!!item.used}
    onClick={()=>void save(item,{used:!item.used},revision)}>{item.used?<CheckCircle2 size={14}/>:<Circle size={14}/>}{item.used?'已使用':'未使用'}</button>;
  if(cover)return <article className="cover-row" data-benefit-id={item.id}>
    <div className="cover-head"><Glyph className="icon" size={16}/><h4>{item.title}</h4><span className="limit">{item.value}</span>{toggle}</div>
    <p className="condition">{item.detail}</p></article>;
  return <article className="benefit-row" data-benefit-id={item.id}>
    <div className="offer-head"><span className="badge"><Glyph size={17}/></span><div className="subject"><h4>{item.title}</h4><span>{item.sub}</span></div>
      <div className="figure">{item.value}</div></div>
    <p className="condition">{item.detail}</p>
    <div className="tools">{toggle}</div>
  </article>;
}
function Section({title,children,caption}:{title:string;children:React.ReactNode;caption:string}){
  return <section className="open-section"><header><h3>{title}</h3><span>{caption}</span></header><div className="open-list">{children}</div></section>;
}
// Summary row (44) minus the gap between the hero and tabs (16).
const PIN_DISTANCE=44-16;
// The card scrolls inside its column on desktop and inside the page when stacked.
// Never shrink the full hero in place: that would move the scroll threshold.
function walletViewport(pane:HTMLElement){
  let parent:HTMLElement|null=pane;
  while(parent&&!['auto','scroll'].includes(getComputedStyle(parent).overflowY))parent=parent.parentElement;
  return parent||pane;
}
function walletTop(pane:HTMLElement){
  const root=walletViewport(pane);
  const y=root===pane?0:Math.max(0,root.scrollTop+pane.getBoundingClientRect().top-root.getBoundingClientRect().top);
  root.scrollTo({top:y,behavior:'instant'});
}

// Preserve a partially scrolled hero and a pinned rail alike. Reserve space
// before React replaces a tall tab so a short tab cannot clamp the scroll.
function holdWalletRail(pane:HTMLElement,header:HTMLElement){
  const body=pane.querySelector<HTMLElement>('.wallet-tab-content');
  if(!body)return;
  const root=walletViewport(pane);
  const start=header.getBoundingClientRect().bottom+parseFloat(getComputedStyle(header).marginBottom);
  const offset=start-root.getBoundingClientRect().top-root.clientTop;
  const clipped=start-body.getBoundingClientRect().top;
  body.style.minHeight='max(0px, calc(var(--wallet-room) - '+Math.floor(offset)+'px))';
  // Only rewind content already hidden above the sticky tabs. Do it before
  // painting the next view so no intermediate frame shows the old offset.
  if(clipped>0.5)root.scrollTo({top:root.scrollTop-clipped,behavior:'instant'});
}

type WalletTab='benefits'|'info'|'offers'|'history'|'archive'|'flow';
export function WalletDetail({user,node,today,onClose,initialOffer,onOfferCard,collection}:{initialOffer?:string;onOfferCard?:(nodeId:string,offerId?:string)=>void;key?:string;user:User;node:FlowNode;today:string;onClose:()=>void;collection?:CollectionProps}){
  const [tab,setTab]=useState<WalletTab>(initialOffer?'offers':collection?.initialTab??(collection?.archive?'archive':collection?.flow?'flow':collection?'info':'benefits'));
  useLayoutEffect(()=>{collection?.onFlowChange?.(tab==='flow');},[tab]);
  const [compare,setCompare]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [offerId,setOfferId]=useState(initialOffer);
  const [draft,setDraft]=useState<OfferDraft>();
  const [feedback,setFeedback]=useState('');
  const showingOffer=tab==='offers';
  const compareView=(open:boolean)=>{
    setCompare(open);setTab('offers');setFeedback('');
    requestAnimationFrame(()=>{
      const pane=scroller.current;
      if(pane)walletTop(pane);
      pane?.querySelector<HTMLElement>(open?'.wo-shop input':'[data-wallet-tab=offers]')?.focus({preventScroll:true});
    });
  };
  useEffect(()=>{if(feedback){const t=setTimeout(()=>setFeedback(''),3600);return ()=>clearTimeout(t);}},[feedback]);
  const [day,setDay]=useState('');
  const [message,setMessage]=useState('');
  const [saving,setSaving]=useState(false);
  const [editing,setEditing]=useState(false);
  const date=tab==='benefits'&&day||today;
  const profile=profileOf(user,node.id);
  const product=useMemo(()=>termsForDate(walletProduct(node,profile),date),[node,profile,date]);
  const deleted=user.cardFlow?.libraryDeletedIds?.includes(node.id);
  const snapshot=walletSnapshot(user,node.id,date);
  const scroller=useRef<HTMLElement>(null);
  const lock=useRef(false);
  const rail=useRef<HTMLDivElement>(null);
  const year=date.slice(0,4);
  const summary=useMemo(()=>collection?walletAnnual(user,node,product,year,today,collection):undefined,
    [user,node.id,node.accountId,node.cardType,product,year,today,collection?.transactions,collection?.bankSpending,collection?.balance]);
  const annual=product?.type==='credit'&&snapshot?(summary??annualValue(profile,year,product.fee)):undefined;
  useLayoutEffect(()=>{
    const pane=scroller.current;
    if(!pane)return;
    walletTop(pane);
  },[node.id,expanded]);

  useLayoutEffect(()=>{
    const pane=scroller.current,header=rail.current,hero=pane?.querySelector<HTMLElement>('.hero');
    if(!pane||!header||!hero||compare)return;
    let root=walletViewport(pane);
    let lastHeight=0;
    const measure=()=>{
      const rect=hero.getBoundingClientRect(),top=root.getBoundingClientRect().top;
      if(rect.top>=top-1)pane.querySelector<HTMLElement>('.wallet-tab-content')?.style.removeProperty('min-height');
      // Short content may scroll just enough to clip the title, without reaching
      // the sticky threshold. Fill only the remaining gap, never reflow the page.
      const remaining=rect.bottom-top-PIN_DISTANCE;
      const collapsed=remaining<=26&&rect.top<top-18;
      if(header.hasAttribute('data-pinned')!==collapsed)header.toggleAttribute('data-pinned',collapsed);
      const height=collapsed?Math.max(0,Math.ceil(remaining)):0;
      if(lastHeight!==height){
        header.style.setProperty('--wallet-extra',height+'px');
        lastHeight=height;
      }
    };
    const resize=()=>{
      const current=walletViewport(pane);
      if(current!==root){
        root.removeEventListener('scroll',measure);
        root=current;
        root.addEventListener('scroll',measure,{passive:true});
      }
      pane.style.setProperty('--wallet-room',root.clientHeight+'px');
      pane.style.setProperty('--wallet-offset','calc(var(--wallet-bar) + '+(header.offsetHeight+4)+'px)');
      measure();
    };
    const observer=new ResizeObserver(resize);
    observer.observe(pane);observer.observe(hero);observer.observe(header);
    root.addEventListener('scroll',measure,{passive:true});
    resize();
    return ()=>{observer.disconnect();root.removeEventListener('scroll',measure);};
  },[compare,node.id]);
  const goToTop=()=>{
    const pane=scroller.current;
    if(!pane)return;
    walletTop(pane);
    pane.querySelector<HTMLElement>('.hero .wallet-return')?.focus({preventScroll:true});
  };
  const reveal=(e:React.FocusEvent<HTMLElement>)=>{
    const target=e.target;
    if(compare||target.closest('.wallet-rail,[role=dialog]'))return;
    requestAnimationFrame(()=>{
      if(!target.isConnected||document.activeElement!==target||!rail.current||!scroller.current)return;
      if(target.closest('.hero')){
        if(rail.current.hasAttribute('data-pinned'))walletTop(scroller.current);
        return;
      }
      const floor=rail.current.getBoundingClientRect().bottom;
      const list=target.closest('.wo-list');
      const rowHeader=list?.querySelector('.wo-head');
      const edge=rowHeader&&!rowHeader.contains(target)?Math.max(floor,rowHeader.getBoundingClientRect().bottom):floor;
      if(target.getBoundingClientRect().top<edge)target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    });
  };

  useEffect(()=>{
    const handle=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!e.defaultPrevented&&!lock.current&&scroller.current?.getClientRects().length&&!document.querySelector('[role=dialog]')&&
        !(e.target as Element)?.closest?.('input,textarea,select,form')){if(compare)setCompare(false);else onClose();}
    };
    document.addEventListener('keydown',handle);
    return ()=>document.removeEventListener('keydown',handle);
  },[onClose,compare]);
  const save:Save=async(item,value,revision)=>{
    if(!product||deleted||lock.current)return false;
    setMessage('');lock.current=true;setSaving(true);
    const task=walletWrite.benefit(user.id,node.id,{product:product.key,benefitId:item.id,period:item.period,expectedRevision:revision,...value},date);

    try{await task;return true;}
    catch(e){setMessage(e instanceof Error?e.message:'保存失败，请重试。');return false;}
    finally{lock.current=false;setSaving(false);}
  };
  const edit=()=>{if(!deleted&&!lock.current)setEditing(true);};
  const select=(view:WalletTab)=>{
    if(lock.current)return;
    if(tab===view)return;
    if(scroller.current&&rail.current)holdWalletRail(scroller.current,rail.current);
    setFeedback('');setTab(view);setMessage('');
  };
  const items=snapshot?.items??[];
  const revision=profile?.revision??0;
  const scope=JSON.stringify([user.id,node.id,product?.key,date]);
  const credit=node.cardType==='信用卡';
  const visible=product&&snapshot;
  const showDate=tab==='benefits'&&visible;
  const available=collection&&showDate&&product?.type==='credit'?benefitLimit(product,items):undefined;
  const picker=<label className="wallet-date"><Calendar size={14}/>记录日期<WheelInput type="date" aria-label="权益记录日期" required disabled={saving} value={date} min={profile?.opened||undefined} max={today} onChange={e=>{if(e.target.value&&e.target.validity.valid)setDay(e.target.value);}}/></label>;
  return <section className="wallet-detail" ref={scroller} onFocusCapture={reveal} aria-label="卡片详情">
    {!compare&&<>{collection&&summary?<WalletOverview annual={summary} select={select} user={user} node={node} product={product} collection={collection}
      today={today} expanded={expanded} toggle={()=>setExpanded(open=>!open)} edit={edit} back={onClose} saving={saving}>
      <WalletProfilePanel user={user} node={node} product={product} disabled={saving} onClose={onClose} editChannels={collection?.editChannels}/>
    </WalletOverview>:<div className="hero" data-expanded={expanded}><WalletArt product={product?.key} name={node.name} credit={credit}/>
      <div className="hero-copy"><div className="issuer">{product?.bank||node.cardType}</div><h2 title={product?.name||node.name}>{product?.name||node.name}</h2>
        <button type="button" className="wallet-breakdown" aria-expanded={expanded} onClick={()=>setExpanded(open=>!open)}>
          {!expanded&&annual&&annualLabel(annual)!=='—'&&<strong data-net={(annual.net??0)<0?'gap':'gain'}>
            {(annual.net??0)<0?'回本'+annualLabel(annual):annualLabel(annual)}
          </strong>}
          <span>{expanded?'收起明细':'查看明细'}</span><ChevronUp size={14} aria-hidden="true"/>
        </button>
        <div className="meta">{product?<><span>{product.plan}</span><span>外币手续费 <b>{product.foreign}</b></span></>:'尚未指定权益产品'}</div>
      </div>
      {visible&&annual&&<ValueStrip product={product} items={items} v={annual} date={date}/>}
      <div className="wallet-links">{!deleted&&<button type="button" className="wallet-return" disabled={saving} onClick={edit} aria-haspopup="dialog"><Pencil size={16}/>编辑这张卡</button>}
      <button type="button" className="wallet-return"  disabled={saving} onClick={onClose}><ArrowLeft size={15}/>返回收支流向</button></div>
    </div>}
    <div ref={rail} className="wallet-rail">
      <button type="button" className="wallet-summary" title="返回卡片顶部" onClick={goToTop}>
        <span className="wallet-thumb"><WalletArt product={product?.key} name={node.name} credit={credit} small/></span>
        <span className="wallet-name">{product?.name||node.name}</span>
        {annual&&annualLabel(annual)!=='—'&&<strong data-net={(annual.net??0)<0?'gap':'gain'}>{annualLabel(annual)}</strong>}
        <ChevronUp size={16}/><span className="sr-only">回到卡片顶部</span>
      </button>
    <div className="tabs" role="group" aria-label="卡片详情视图" onKeyDown={event=>{
      if(!['ArrowLeft','ArrowRight'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey||lock.current)return;
      const buttons=Array.from((event.currentTarget as HTMLDivElement).querySelectorAll<HTMLButtonElement>('[data-wallet-tab]'));
      const index=buttons.indexOf(event.target as HTMLButtonElement);
      if(index<0)return;
      event.preventDefault();
      const target=buttons[(index+(event.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length];
      target.focus({preventScroll:true});target.click();
    }}>
      {collection?.archive&&<button type="button" data-wallet-tab="archive" aria-pressed={tab==='archive'} onClick={()=>select('archive')}><BookOpen size={17}/>卡片档案</button>}
      <button type="button" data-wallet-tab="info" aria-pressed={tab==='info'} onClick={()=>select('info')}><CreditCard size={17}/>消费奖励</button>
      <button type="button" data-wallet-tab="benefits" aria-pressed={tab==='benefits'} onClick={()=>select('benefits')}><Gift size={17}/>卡片福利</button>
      <button type="button" data-wallet-tab="offers" aria-pressed={showingOffer} onClick={()=>select('offers')}><TicketPercent size={17}/>专属优惠</button>
      {collection&&<button type="button" data-wallet-tab="history" aria-pressed={tab==='history'} onClick={()=>select('history')}><Clock3 size={17}/>使用记录</button>}
      {collection?.flow&&<button type="button" data-wallet-tab="flow" aria-pressed={tab==='flow'} onClick={()=>select('flow')}><ChartNoAxesCombined size={17}/>单卡流向</button>}
    </div></div></>}
    {editing&&<WalletProfileDialog key={node.id} user={user} node={node} onClose={()=>setEditing(false)}/>}
    {draft&&<OfferEditor user={user} node={node} today={today} draft={draft} close={()=>setDraft(undefined)}
      done={(note,id)=>{setDraft(undefined);setFeedback(note);if(id&&draft.action!=='use')setOfferId(id);}}/>}
    <div className="wallet-tab-content">
    {feedback&&<div role="status" className="offer-feedback">{feedback}</div>}
    {message&&<p className="wallet-invalid" role="alert">{message}</p>}
    {saving&&<span role="status" className="wallet-saving">正在保存…</span>}
    {showingOffer?<WalletOffers user={user} node={node} today={today} disabled={!!deleted||saving||!!draft||!!user.cardFlow?.libraryArchivedIds?.includes(node.id)}
      initialId={offerId} compare={compare} onCompare={compareView}
      onCard={(target,id)=>{if(target===node.id){setOfferId(id);compareView(false);}else onOfferCard?.(target,id);}}
      onAction={(action,offer,useId)=>{setFeedback('');setDraft({action,offer,useId,revision});}}/>:
      collection?.archive&&tab==='archive'?collection.archive:
      collection?.flow&&tab==='flow'?collection.flow:
      collection&&tab==='history'?<WalletHistory user={user} node={node} product={product} collection={collection}/>:
      tab==='info'&&product?<WalletRates product={product} uberTier={profile?.uberTier}/>:
      tab==='info'&&!collection?<WalletProfilePanel user={user} node={node} product={product} disabled={saving} onClose={onClose}/>:
      !visible&&!deleted&&node.cardType==='信用卡'&&(tab==='benefits'||tab==='info')?<div>
        <div className="wallet-empty"><button type="button" onClick={edit} aria-haspopup="dialog">选择卡片产品</button></div>
        <WalletResearch user={user} node={node} tab={tab} today={today} disabled={saving||!!user.cardFlow?.libraryArchivedIds?.includes(node.id)}/>
      </div>:
      !visible?<div className="wallet-empty">{deleted?'该卡已移到「已删除」，恢复后可继续使用。':'选择卡片产品后即可查看对应的消费奖励与福利。'}
      {!deleted&&<button type="button" onClick={edit} aria-haspopup="dialog">选择卡片产品</button>}</div>:
      <>
        <div className="wallet-period">{showDate&&picker}{available!==undefined&&<span>本期可抵上限 <b>{dollars(available)}</b></span>}{product.note&&<span>{product.note}</span>}</div>
        <div className={'open-grid '+(product.credits.length?'three is-value':'two')} key={scope}>
          {!!product.credits.length&&<div className="stack credits">
            <Section title={product.type==='credit'?'抵扣福利':'返现与报销'} caption="填写本期累计金额，回车或点击确认">
              {product.credits.map(c=><Amount key={c.id} scope={scope} item={items.find(it=>it.id===c.id)!} credit={c} revision={revision} disabled={saving} save={save}/>)}
            </Section>
            {product.key==='sapphireBusiness'&&<p className="terms-note">按各项当前周期显示额度。旅行抵扣和通关费请对照账单确认重置日。</p>}
            {['sapphire','amex'].includes(product.key)&&<p className="terms-note">{product.key==='amex'?'上限按本月及本半年常规抵扣估算，未含按次酒店和场馆优惠。':'上限按当月优惠及当前酒店周期估算。酒店与通关费按账单核对，不自动重置。'} 年费进度按所选自然年已填金额计算。</p>}
          </div>}
          <div className="stack members"><Section title={credit?'会员权益':'卡片服务'} caption={product.perks.length+' 项'}>
            {product.perks.map(c=><Status key={c.id} item={items.find(it=>it.id===c.id)!} revision={revision} disabled={saving} save={save}/>)}
          </Section></div>
          <div className="stack travel"><Section title="保障与服务" caption={product.covers.length+' 项'}>
            {product.covers.map(c=><Status cover key={c.id} item={items.find(it=>it.id===c.id)!} revision={revision} disabled={saving} save={save}/>)}
          </Section><p className="terms-note">保障上限不计入抵扣，实际资格和理赔条件以发卡行条款为准。</p></div>
        </div>
      </>}
    {!showingOffer&&tab!=='flow'&&product&&<footer className="direct-sources"><BookOpen size={15}/>官方条款
      {product.sources.map(([label,url])=><a key={url+label} href={url} target="_blank" rel="noopener noreferrer">{label.replace(/^.+? · /,'')} ↗</a>)}
      <span className="source-time">核对日期 {product.verified?.replaceAll('-','/')||'2026/12/14'}</span></footer>}
    </div>
  </section>;
}
