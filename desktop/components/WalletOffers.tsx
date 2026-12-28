import React,{useId,useRef,useState} from 'react';
import {
  Archive,ArchiveRestore,ArrowDownWideNarrow,ArrowLeft,ArrowRight,BedDouble,
  Bike,CalendarDays,Check,ChevronRight,CircleCheck,Coffee,Download,Fuel,Headphones,Info,
  Flower2,Footprints,Gem,PhoneCall,PocketKnife,TrainFront,Hotel,ChevronLeft,Maximize2,Minimize2,
  Languages,Layers,Pencil,Plus,Search,ShoppingBag,ShoppingCart,Store,TicketPercent,Utensils,
} from 'lucide-react';
import type {User} from '../types';
import type {FlowNode} from '../services/cardFlowModel';
import {profileOf,walletProduct} from '../services/walletBenefits';
import {
  compareOffers,getOffers,offerCandidateNotice,offerMerchants,offerReview,offerRule,offerState,quoteOffer,type CardOffer,
} from '../services/cardOffers';
import {canTranslateTerms} from '../services/offerTranslation';
import {offerSummary} from '../services/offerSummary';
import {WalletArt} from './WalletArt';
import {offerUses,offerProgress} from '../services/offerUsage';
import {orderOffers,type OfferSort} from '../services/offerOrder';
import {merchantTypeOptions,merchantTypes} from '../services/offerMerchantTypes';
import {ProgressView,UseHistory,progressText} from './OfferProgress';
import {OfferOrder} from './OfferOrder';
import {merchantDisplay,machineType} from '../services/offerReading';
import {CopyText,ParallelTerms,ReadingTools,zoomLevels} from './OfferReading';
import './wallet-offers.css';
import './offer-reading.css';

type Props={
  key?:string;user:User;node:FlowNode;today:string;disabled:boolean;compare:boolean;
  onCompare:(on:boolean)=>void;
  onCard:(nodeId:string,offerId?:string)=>void;
  initialId?:string;
  onAction:(action:'new'|'translate'|'import'|'edit'|'use'|'archive'|'restore',offer?:CardOffer,useId?:string)=>void;
};
type State=ReturnType<typeof offerState>;
type Channel='store'|'online';
type Filter='all'|'enrolled'|'available'|'used'|'expired'|'archived';
const labels:Record<State,string>={
  archived:'已归档',received:'已到账',used:'已使用',expired:'已过期',upcoming:'未开始',
  available:'待领取',enrolled:'已领取',unknown:'待核实',
};
const filters=['all','enrolled','available','used'] as const;
const channels={store:'门店',online:'线上',both:'门店和线上'};
const dollars=(cents:number,compact=false)=>(cents/100).toLocaleString('en-US',{
  style:'currency',currency:'USD',minimumFractionDigits:compact&&cents%100===0?0:2,
});
const dateLabel=(value:string,full=false)=>{
  const [y,m,d]=value.split('-');
  return (full?y+' 年 ':'')+Number(m)+' 月 '+Number(d)+' 日';
};
function parseSpend(raw:string){
  if(!/^\d{1,7}(?:\.\d{0,2})?$/.test(raw))return;
  const [whole,fraction='']=raw.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'))||undefined;
}
function validity(offer:CardOffer,today:string){
  const days=offer.end?(Date.parse(offer.end)-Date.parse(today))/86400000:NaN;
  return days>=0&&days<=3&&!offerProgress(offer,today).exhausted&&!offer.archived?
    days===0?'今天到期':'还剩 '+days+' 天':'';
}
const summaryOf=(o:CardOffer)=>o.source?offerSummary(o):undefined;
const displayRule=(o:CardOffer)=>summaryOf(o)??(o.translationZh?(o.translationZh.length>54?o.translationZh.slice(0,52)+'…':o.translationZh):undefined)??(!o.rateBps&&!o.rewardCents?'查看优惠条款':offerRule(o));
function ruleNotes(offer:CardOffer,today:string){
  if(!offer.channel)return '渠道未注明';
  const {remainingCents}=offerProgress(offer,today);
  return remainingCents==null?channels[offer.channel]:
    <>{channels[offer.channel]} · <span>剩余返现</span> {dollars(remainingCents,true)}</>;
}
function lastImport(offers:CardOffer[]){
  const latest=offers.reduce((time,o)=>Math.max(time,Date.parse(o.importedAt||'')||0),0);
  if(!latest)return;
  return new Date(latest).toLocaleString('zh-CN',{
    month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,
  });
}

const marks:[RegExp,typeof ShoppingCart,string][]=[
  [/鲜花|花店/,Flower2,'pink'],[/鞋履|运动鞋|鞋类|鞋垫|女鞋/,Footprints,'sky'],[/水晶|珠宝|首饰/,Gem,'lilac'],
  [/通信|电话/,PhoneCall,'mint'],[/刀具/,PocketKnife,'gold'],[/铁路/,TrainFront,'sky'],[/酒店|度假/,Hotel,'sky'],
  [/超市|百货|杂货/,ShoppingCart,'sky'],[/咖啡|茶饮/,Coffee,'mint'],[/外送|外卖/,Bike,'coral'],
  [/加油|出行|汽车/,Fuel,'gold'],[/旅行|住宿|酒店/,BedDouble,'lilac'],[/运动|服饰|购物/,ShoppingBag,'sky'],
  [/音乐|娱乐|订阅/,Headphones,'mint'],[/餐|美食/,Utensils,'coral'],
];
function MerchantMark({category=''}:{category?:string}){
  const [,Icon,tone]=marks.find(([pattern])=>pattern.test(category))??[null,TicketPercent,'sky'];
  return <span className="wo-mark" data-tone={tone} aria-hidden="true"><Icon/></span>;
}
function StateTag({state}:{state:State}){
  return <span className="wo-tag" data-state={state}>{labels[state]}</span>;
}
function Deadline({offer,today}:{offer:CardOffer;today:string}){
  const soon=validity(offer,today);
  return <span className="wo-date" data-soon={!!soon}>
    {offer.end?<time dateTime={offer.end} title={dateLabel(offer.end,true)}>{dateLabel(offer.end)}</time>:'未注明'}
    {soon&&<small>{soon}</small>}
  </span>;
}
function Spend({value,onChange,label,optional}:{value:string;onChange:(s:string)=>void;label:string;optional?:boolean}){
  const invalid=!!value&&!parseSpend(value);
  return <label className="wo-field">
    <span>{label}</span>
    <span className="wo-box"><span aria-hidden="true">$</span>
      <input inputMode="decimal" aria-label={label+'（美元）'} autoComplete="off"
        placeholder={optional?'可留空':'0.00'} value={value} maxLength={10} aria-invalid={invalid}
        onChange={e=>onChange(e.target.value.trim())}/>
    </span>
  </label>;
}
function OfferDetail({offer,today,disabled,onAction,amount,setAmount,back,pos,total,move,expanded,expand}:Pick<Props,'today'|'disabled'|'onAction'>&{
  offer:CardOffer;amount:string;setAmount:(n:string)=>void;key?:string;back:()=>void;pos:number;total:number;move:(step:number)=>void;expanded:boolean;expand:()=>void;
}){
  const state=offerState(offer,today);
  const progress=offerProgress(offer,today);
  const {reviewReason}=offerReview(offer,today,progress);
  const name=merchantDisplay(offer);
  const soon=validity(offer,today);
  const summary=summaryOf(offer);
  const spend=parseSpend(amount);
  const quote=spend?quoteOffer(offer,spend,today):undefined;
  const benefit=offer.rateBps!=null?offer.rateBps/100+'%':
    offer.rewardCents!=null?dollars(offer.rewardCents,true):undefined;
  const minimum=offer.minCents;
  const canUse=!offer.archived&&!progress.exhausted;
  const canQuote=benefit&&!reviewReason&&!['archived','used','received','expired'].includes(state);
  const conditions=[
    offer.channel&&channels[offer.channel],
    minimum!=null&&minimum>0&&'满 '+dollars(minimum,true),
    offer.capCents!=null&&'最高返 '+dollars(offer.capCents,true),
  ].filter(Boolean).join(' · ');
  const message=canUse&&(offer.status!=='enrolled'||state==='expired'||state==='upcoming')?
    '领取状态或日期不一致时仅登记本人已使用，不计奖励。':state==='enrolled'&&benefit?reviewReason:'';
  return <article className="wo-panel wo-detail" data-offer-detail={offer.id} aria-label="优惠详情">
    <button type="button" className="wo-back-list" onClick={back}><ArrowLeft size={16}/>返回优惠列表</button>
    <div className="wo-reading">
      <header className="wo-brand">
        <MerchantMark category={name.kind}/>
        <div className="wo-names">
          <div className="wo-name-line"><h3 dir="auto" translate="no">{name.en}</h3>
            <CopyText text={name.en} label={/[a-z]/i.test(name.en)?'复制英文名':'复制店名'} caption/>
          </div>
          {(name.zh||name.kind)&&<div className="wo-zh-line">{name.zh&&<>
            <span lang="zh-CN" translate="no">{name.zh}</span><CopyText text={name.zh} label="复制中文名"/></>}
            {name.kind&&<span className="wo-kind">{name.kind}</span>}
          </div>}
        </div>
        <div className="wo-controls">{state==='enrolled'&&progress.rows.length?<span className="wo-tag" data-state="enrolled">使用中</span>:<StateTag state={state}/>}
          <button type="button" className="wo-expand" aria-label={expanded?'恢复列表':'放大阅读'}
            title={expanded?'恢复列表':'放大阅读'} onClick={expand}>{expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button>
        </div>
      </header>
      <div className="wo-ticket">
        <p className="wo-summary">{summary||(!benefit?'优惠条款':offerRule(offer))}</p>
        <div className="wo-until" data-soon={!!soon}><span><CalendarDays size={17}/>{soon||'有效期至'}</span>
          <strong>{offer.end?dateLabel(offer.end,true):'未注明'}</strong></div>
      </div>
      {(!summary||offer.corrected)&&offer.title!==offer.merchant&&offer.title!==offer.merchant+' 优惠'&&offer.title!==offer.terms&&
        <p className="wo-title">{offer.title}</p>}
      <div className="wo-use-line">
        <ProgressView p={progress}/>
        {canUse&&<button type="button" className="wo-btn wo-soft" disabled={disabled}
          onClick={()=>onAction('use',offer)}><Check size={17}/>
          {state==='expired'?'补记使用':'使用'}</button>}
      </div>
      {!summary&&conditions&&<p className="wo-conditions">{conditions}</p>}
      <ParallelTerms offer={offer}/>
      <div className="wo-bottom">
        {offer.channel?<div className="wo-info"><Store size={19}/>适用渠道 <strong>{channels[offer.channel]}</strong>
          {offer.channelOrigin&&<span> · {{dot:'Dot 核对',api:'API 核对',rule:'原文规则'}[offer.channelOrigin]}</span>}
        </div>:<span/>}
        <div className="wo-pager">
          <button type="button" aria-label="上一条优惠" disabled={pos<=0} onClick={()=>move(-1)}><ChevronLeft size={19}/></button>
          <span>{pos+1} / {total}</span>
          <button type="button" aria-label="下一条优惠" disabled={pos>=total-1} onClick={()=>move(1)}><ChevronRight size={19}/></button>
        </div>
      </div>
      {message&&<p className="wo-message">{message}</p>}
      {offer.start&&<p className="wo-message">开始日期　{dateLabel(offer.start,true)}</p>}
      <UseHistory o={offer} disabled={disabled} open={id=>onAction('use',offer,id)}/>
    </div>
    {canQuote&&<div className="wo-calc">
      <Spend label="计划消费" value={amount} onChange={setAmount}/>
      <ArrowRight aria-hidden="true" size={21}/>
      <div>{state==='enrolled'?'预计返现':'满足条件后预计返现'}
        <output aria-live="polite">{quote==null?'—':dollars(quote)}</output>
      </div>
      {!!amount&&!spend&&<p className="wo-error">请输入大于零的金额，最多两位小数。</p>}
      {spend!=null&&minimum!=null&&spend<minimum&&<p>还差 {dollars(minimum-spend)} 达到消费门槛</p>}
      {spend!=null&&quote==null&&<p>优惠条件不完整，暂不能试算。</p>}
    </div>}
    <div className="wo-actions wo-flex">
      {state==='archived'?<button type="button" className="wo-btn wo-soft" disabled={disabled}
        onClick={()=>onAction('restore',offer)}><ArchiveRestore size={17}/>恢复优惠</button>:<>
        <button type="button" disabled={disabled}
          onClick={()=>onAction('edit',offer)}><Pencil size={16}/>编辑</button>
        <button type="button" disabled={disabled} onClick={()=>onAction('archive',offer)}><Archive size={16}/>归档</button>

      </>}
    </div>
  </article>;
}

function visibleFor(o:CardOffer,filter:Filter,today:string){
  const state=offerState(o,today);
  if(filter==='used')return state!=='archived'&&!!offerUses(o).length;
  if(filter==='expired'||filter==='archived')return state===filter;
  if(filter==='all')return state!=='expired'&&state!=='archived';
  return state===filter;
}
function filterFor(offer:CardOffer|undefined,today:string):Filter{
  const state=offer&&offerState(offer,today);
  return state==='expired'||state==='archived'?state:'all';
}
function OfferBrowser({user,node,today,disabled,compare,onCard,onCompare,initialId,onAction}:Props){
  const offers=getOffers(user,node.id);
  const initial=offers.find(o=>o.id===initialId);
  const [selected,pick]=useState(initialId);
  const [filter,setFilter]=useState<Filter>(()=>filterFor(initial,today));
  const [query,setQuery]=useState('');
  const [source,setSource]=useState('all');
  const [vertical,setVertical]=useState(false);
  const [level,setLevel]=useState(1);
  const [expanded,setExpanded]=useState(false);
  const [sort,setSort]=useState<OfferSort>('amount');
  const [firstType,setFirstType]=useState('');
  const [drill,setDrill]=useState(!!initial);
  const [amount,setAmount]=useState('100.00');
  const board=useRef<HTMLDivElement>(null);
  const term=query.trim().toLowerCase();
  const imported=lastImport(offers);
  const history=filter==='archived'||filter==='expired';
  const matches=offers.filter(o=>(source==='all'||machineType(o)===source)&&(!term||[merchantDisplay(o).zh,merchantDisplay(o).kind,...merchantTypes(o),o.merchant,o.title,o.terms,o.translationZh,o.category,displayRule(o),o.channel?channels[o.channel]:'未注明',labels[offerState(o,today)]]
    .some(value=>value?.toLowerCase().includes(term))));
  const count=(name:Filter)=>matches.filter(o=>visibleFor(o,name,today)).length;
  const subset=matches.filter(o=>visibleFor(o,filter,today));
  const typeOptions=merchantTypeOptions(subset);
  if(firstType&&!typeOptions.some(v=>v.name===firstType))typeOptions.unshift({name:firstType,count:0});
  const rows=orderOffers(subset,today,firstType,sort);
  const reorder=(type:string,by:OfferSort)=>{
    setFirstType(type);setSort(by);pick(undefined);setDrill(false);
    requestAnimationFrame(()=>board.current?.querySelector('.wo-row')?.scrollIntoView({block:'nearest'}));
  };
  const current=rows.find(o=>o.id===selected)??rows[0];
  const showDetail=!!(drill&&current&&current.id===selected);
  const pos=rows.indexOf(current);
  function navigate(step:number){
    const next=rows[pos+step];
    if(!next)return;
    pick(next.id);setDrill(true);
    requestAnimationFrame(()=>{
      const el=board.current;
      const back=el?.querySelector<HTMLButtonElement>('.wo-back-list');
      if(expanded||back?.getClientRects().length)el?.scrollIntoView({block:'start'});
      else el?.querySelector('[data-offer-id][aria-pressed=true]')?.scrollIntoView({block:'nearest'});
    });
  }
  function expand(){
    setExpanded(!expanded);setDrill(true);pick(current.id);
    requestAnimationFrame(()=>{
      const el=board.current;
      if(!expanded)el?.scrollIntoView({block:'start'});
      else el?.querySelector('[data-offer-id][aria-pressed=true]')?.scrollIntoView({block:'nearest'});
      el?.querySelector<HTMLButtonElement>('.wo-expand')?.focus({preventScroll:true});
    });
  }
  function detail(on:boolean,id?:string){
    setExpanded(false);
    if(on)pick(id);
    setDrill(on);
    requestAnimationFrame(()=>{
      const button=board.current?.querySelector<HTMLButtonElement>(on?'.wo-back-list':'[data-offer-id][aria-pressed=true]');
      if(button?.getClientRects().length){
        button.focus({preventScroll:true});
        button.scrollIntoView({block:on?'start':'nearest'});
      }
    });
  }
  function changeFilter(next:Filter){
    setExpanded(false);setFilter(next);
    setDrill(false);
    if(history||next==='archived'||next==='expired'){
      setQuery('');
      requestAnimationFrame(()=>board.current?.scrollIntoView({block:'start'}));
    }
  }
  if(compare)return <CompareCards user={user} today={today} onCompare={onCompare}
    onCard={(target,id)=>{
      // The same card may already have been opened from a previous comparison.
      if(target===node.id&&id){
        setExpanded(false);setSource('all');setQuery('');setFilter(filterFor(offers.find(o=>o.id===id),today));pick(id);setDrill(true);
      }
      onCard(target,id);
    }}
    initial={current} amount={amount} setAmount={setAmount}/>;
  return <div className="wo" ref={board} data-drill={showDetail} data-expanded={expanded&&showDetail}
    data-stack={vertical} style={{'--wo-zoom':zoomLevels[level]} as React.CSSProperties} onKeyDown={e=>{
    if(e.nativeEvent.isComposing)return;
    if(e.key==='Escape'&&expanded&&showDetail){e.preventDefault();e.stopPropagation();expand();return;}
    if(!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!(e.target instanceof HTMLInputElement)&&
      (e.key==='ArrowLeft'||e.key==='ArrowRight')&&current&&window.getSelection()?.isCollapsed&&
      (e.target as HTMLElement).closest('.wo-dual')&&board.current?.querySelector('.wo-detail')?.getClientRects().length){
      e.stopPropagation();e.preventDefault();navigate(e.key==='ArrowLeft'?-1:1);return;
    }
    if(e.key==='Escape'&&!e.nativeEvent.isComposing&&showDetail&&
      board.current?.querySelector('.wo-back-list')?.getClientRects().length){
      e.preventDefault();e.stopPropagation();detail(false);
    }
  }}>
    <div className="wo-flex wo-toolbar">
      <label className="wo-box wo-search">
        <Search size={18} aria-hidden="true"/><input type="search" aria-label="搜索商家或优惠"
          autoComplete="off" placeholder="搜索中英文店名或优惠" value={query}
          onChange={e=>{setQuery(e.target.value);setExpanded(false);setDrill(false);}}/>
      </label>
      {history?<div className="wo-flex wo-history">
        <button type="button" className="wo-btn" onClick={()=>changeFilter('all')}><ArrowLeft size={16}/>返回全部</button>
        <h3>{labels[filter]}优惠 {rows.length}</h3>
      </div>:<div className="wo-flex wo-switch" role="group" aria-label="筛选优惠">
        {filters.map(f=><button key={f} type="button" data-offers-filter={f} aria-pressed={filter===f}
          onClick={()=>changeFilter(f)}>{f==='all'?'全部':labels[f]} {count(f)}</button>)}
      </div>}
      {!history&&<div className="wo-flex wo-create">
        {imported&&<span className="wo-import-time">最近导入 {imported}</span>}
        {offers.some(o=>o.source&&!o.archived&&!o.corrected&&(!o.translationZh||o.translationOrigin==='chrome')&&o.terms&&canTranslateTerms(o.terms))&&
          <button type="button" className="wo-btn" disabled={disabled} onClick={()=>onAction('translate')}>
            <Languages size={17}/>{offers.some(o=>o.translationOrigin==='chrome'&&!o.archived&&!o.corrected)?'核对译文':'补译中文'}</button>}
        <button type="button" className="wo-btn" disabled={disabled} onClick={()=>onAction('import')}>
          <Download size={17}/>导入优惠</button>
        <button type="button" className="wo-btn" disabled={disabled} onClick={()=>onAction('new')}>
          <Plus size={17}/>手动添加</button>
      </div>}
    </div>
    {!!offers.length&&<div className="wo-flex wo-options">
      <div className="wo-switch wo-flex wo-sources" role="group" aria-label="译文来源">
        {(['all','dot','machine','other'] as const).map(v=><button key={v} type="button" aria-pressed={source===v}
          onClick={()=>{setSource(v);setExpanded(false);setDrill(false);}}>
          {{all:'全部来源',dot:'Dot 核译',machine:'机翻',other:'仅原文'}[v]}</button>)}
      </div>
      <ReadingTools {...{vertical,setVertical,level,setLevel}}/>
    </div>}
    {!current?<div className="wo-panel wo-empty"  role="status">
      <TicketPercent size={30} aria-hidden="true"/>
      {query||source!=='all'||filter!=='all'&&!history?<><h3>没有符合条件的优惠</h3>
        <button type="button" className="wo-btn" onClick={()=>{setSource('all');setQuery('');if(!history)changeFilter('all');}}>清除筛选</button>
      </>:history?<h3>暂无{labels[filter]}的优惠</h3>:<>
        <h3>这张卡还没有专属优惠</h3><p>可导入银行优惠，或手动添加一条。</p>
      </>}
    </div>:<div className="wo-dual">
      <section className="wo-panel wo-list" aria-label="专属优惠列表">
        <OfferOrder options={typeOptions} first={firstType} sort={sort}
          chooseType={v=>reorder(v,sort)} chooseSort={v=>reorder(firstType,v)}/>
        {rows.map(o=>{
          const name=merchantDisplay(o),state=offerState(o,today),p=offerProgress(o,today);
          return <div role="button" tabIndex={0} key={o.id} className="wo-line wo-row" data-offer-id={o.id} data-first={!!firstType&&merchantTypes(o).includes(firstType)}
            aria-pressed={current.id===o.id}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();detail(true,o.id);}}}
            onClick={e=>{const sel=window.getSelection();if(sel&&!sel.isCollapsed&&e.currentTarget.contains(sel.anchorNode))return;detail(true,o.id);}}>
            <span className="wo-flex wo-merchant"><MerchantMark category={name.kind}/>
              <span><b dir="auto" translate="no">{name.en}</b>
                {user.language==='en'?<small>{o.category||name.kind}</small>:
                  name.zh?<small translate="no">{name.zh}</small>:name.kind&&<small>{name.kind}</small>}</span>
            </span>
            <span className="wo-rule"><b>{displayRule(o)}</b>{!!p.rows.length&&<small>{progressText(p)}</small>}{state!=='enrolled'&&<StateTag state={state}/>}</span>
            <Deadline offer={o} today={today}/>
          </div>;
        })}
      </section>
      <OfferDetail key={current.id} offer={current} today={today} disabled={disabled} onAction={(action,item,useId)=>{if(action==='use')pick(current.id);onAction(action,item,useId);}}
        pos={pos} total={rows.length} move={navigate} expanded={expanded} expand={expand}
        amount={amount} setAmount={setAmount} back={()=>detail(false)}/>
    </div>}
    <footer className="wo-foot wo-flex">
      <span className="wo-flex"><Info size={16}/>金额按单次返现或剩余返现上限排序，积分单独显示。</span>
      {imported&&<span className="wo-compact-time">最近导入 {imported}</span>}
      {filter!=='expired'&&<button type="button" data-offers-filter="expired"
        onClick={()=>changeFilter('expired')}>查看已过期优惠<ChevronRight size={15}/></button>}
      {filter!=='archived'&&<button type="button" data-offers-filter="archived"
        onClick={()=>changeFilter('archived')}>已归档<ChevronRight size={15}/></button>}
    </footer>
  </div>;
}

// Switching cards or profiles must never carry a search, trial amount or selection across accounts.
export function WalletOffers(props:Props){
  return <OfferBrowser key={JSON.stringify([props.user.id,props.node.id,props.initialId])} {...props}/>;
}

function CardFace({user,node}:{user:User;node:FlowNode}){
  const product=walletProduct(node,profileOf(user,node.id));
  return <span className="wo-face" aria-hidden="true">
    <WalletArt product={product?.key} name={node.name} credit/>
  </span>;
}
type ComparisonProps=Pick<Props,'user'|'today'|'onCard'|'onCompare'>
export function BestCardView(props:ComparisonProps & {key?:string}){
  const [amount,setAmount]=useState('')
  return <div className="wallet-detail best-card-view">
    <CompareCards {...props} standalone amount={amount} setAmount={setAmount}/>
  </div>
}

function CompareCards({user,today,onCard,onCompare,initial,amount,setAmount,standalone}:ComparisonProps & {
  initial?:CardOffer;amount:string;setAmount:(value:string)=>void;standalone?:boolean;
}){
  const [merchant,setMerchant]=useState(initial?.merchant??'');
  const [channel,setChannel]=useState<Channel>();
  const [submitted,submit]=useState(false);
  const listId=useId();
  const suggestions=offerMerchants(user);
  const [allMerchants,setAllMerchants]=useState(false);
  const cents=parseSpend(amount);
  const valid=!!merchant.trim()&&(!amount||!!cents);
  const browse=!channel||!cents;
  const matches=valid&&submitted?compareOffers(user,merchant.trim(),cents,channel,today):[];
  const cardCount=new Set(matches.map(m=>m.node.id)).size;
  const first=matches[0];
  const best=first?.eligible?first.savingsCents:undefined;
  const second=matches[1]?.savingsCents;
  const equal=best!=null&&best===second;
  return <section className="wo wo-compare" aria-label="最佳用卡" onKeyDown={e=>{
    if(e.key==='Escape'&&!e.nativeEvent.isComposing&&!(e.target instanceof HTMLInputElement)){
      e.preventDefault();e.stopPropagation();onCompare(false);
    }
  }}>
    <header className="wo-flex">
      <span className="wo-mark" data-tone="mint" aria-hidden="true"><Layers/></span>
      <h2>最佳用卡</h2>
      {standalone ? <p className="wo-scope">查询信用卡商家优惠</p> :
        <button type="button" className="wo-btn wo-soft" onClick={()=>onCompare(false)}>
          <ArrowLeft size={16}/>返回专属优惠
        </button>}
    </header>
    <form className="wo-look wo-panel" onSubmit={e=>{e.preventDefault();submit(true);}}>
      <label className="wo-field wo-shop">
        <span>消费商家</span>
        <span className="wo-box"><Search size={19} aria-hidden="true"/>
          <input type="text" autoComplete="off" aria-label="消费商家" list={listId} value={merchant}
            placeholder="输入商家名称" maxLength={80}
            onChange={e=>{setMerchant(e.target.value);submit(false);}}/>
        </span>
        <datalist id={listId}>{suggestions.map(s=><option key={s} value={s}/>)}</datalist>
      </label>
      <Spend optional label="预计消费" value={amount} onChange={s=>{setAmount(s);submit(false);}}/>
      <div className="wo-field" role="group" aria-label="消费方式">
        <span>消费方式</span>
        <div className="wo-flex wo-channel">
          {([undefined,'store','online'] as const).map(c=><button type="button" key={c??'all'} aria-pressed={c===channel}
            onClick={()=>{if(c!==channel){setChannel(c);submit(false);}}}>
            {c?channels[c]:'不限'}
          </button>)}
        </div>
      </div>
      <button type="submit" className="wo-btn wo-submit" disabled={!valid}><Search size={18}/>查全部卡片</button>
      {!!amount&&!cents&&<p className="wo-error">请输入大于零的金额，最多两位小数。</p>}
    </form>
    {standalone&&!!suggestions.length&&<div className="wo-picks" role="group" aria-label="优惠商家">
      <span>优惠商家</span>
      {(allMerchants?suggestions:suggestions.slice(0,10)).map(name=><button type="button" key={name} aria-pressed={merchant===name}
        onClick={()=>{setMerchant(name);submit(false)}}>{name}</button>)}
      {suggestions.length>10&&<button type="button" aria-expanded={allMerchants} onClick={()=>setAllMerchants(!allMerchants)}>
        {allMerchants?'收起商家':'全部 '+suggestions.length+' 家'}
      </button>}
    </div>}
    <div role="status">
      {submitted&&browse&&matches.length>0?<p className="wo-candidates">{matches.some(m=>m.offer)?
        offerCandidateNotice:'无匹配优惠'}</p>:best!=null&&first.offer&&channel?<div className="wo-winner" data-offer-winner={first.node.id}>
        <CardFace user={user} node={first.node}/>
        <div className="wo-rec">
          <span className="wo-flex"><CircleCheck size={19}/>{equal?'预计返现并列最高':'这笔消费优先用'}</span>
          <h3>{first.node.name}</h3>
          <p>{channels[channel]} · {offerRule(first.offer)}，优惠已领取。
            {second!=null&&!equal&&<>比 {matches[1].node.name} 多返 <b>{dollars(best-second)}</b>。</>}
          </p>
        </div>
        <div className="wo-pay">预计返现<strong>{dollars(best)}</strong></div>
        <div className="wo-due">返现后相当于<strong>{dollars(cents!-best)}</strong></div>
      </div>:<div className="wo-panel wo-empty">
        <Layers size={29} aria-hidden="true"/>
        {!submitted?<><h3>{standalone?'这次消费用哪张卡？':'按本次消费比较信用卡'}</h3>
          <p>{suggestions.length?'输入商家名称即可查看优惠，金额和消费方式均可留空。':'暂无可比较的商家，请先为信用卡添加专属优惠。'}</p>
        </>:!matches.length?<h3>没有可比较的信用卡</h3>:<>
          <h3>暂无符合条件的已领取优惠</h3><p>请核对商家名称、消费渠道和下方各卡的优惠条件。</p>
        </>}
      </div>}
    </div>
    {!!matches.length&&<>
      <div className="wo-flex wo-comparison">
        <h3>{browse?'候选优惠':'逐卡比较'}</h3><span>{cardCount} 张信用卡</span>
        {!browse&&<span className="wo-flex">按预计返现 <ArrowDownWideNarrow size={17}/></span>}
      </div>
      <div className="wo-panel wo-matrix">
        <div className="wo-match wo-head">
          <span>信用卡</span><span>{browse?'优惠条件':channels[channel]+'优惠'}</span><span>状态</span><span>到期日</span><span>{browse?'适用渠道':'预计返现'}</span>
        </div>
        {matches.map(({node,offer,savingsCents,eligible,reason,needsReview})=>{
          const content=<>
            <span className="wo-flex wo-card"><CardFace user={user} node={node}/><b>{node.name}</b></span>
            <span className="wo-rule">
              <b>{offer?displayRule(offer):reason}</b>
              <small>{!offer?'仅比较商家专属优惠':eligible?ruleNotes(offer,today):browse&&!needsReview?
                (offer.capCents!=null?ruleNotes(offer,today):offer.title):reason}</small>
            </span>
            {offer?<StateTag state={!browse&&needsReview?'unknown':offerState(offer,today)}/>:<span className="wo-tag">—</span>}
            {offer?<Deadline offer={offer} today={today}/>:<span className="wo-date">—</span>}
            <span className="wo-refund" data-best={eligible&&savingsCents===best}>
              {browse&&offer?(offer.channel?channels[offer.channel]:'未注明'):eligible&&savingsCents!=null?dollars(savingsCents):'—'}
            </span>
            {offer&&<ChevronRight size={18} aria-hidden="true"/>}
          </>;
          return offer?<button type="button" className="wo-match" key={JSON.stringify([node.id,offer.id])} data-offer-card={node.id}
            onClick={()=>onCard(node.id,offer.id)}>{content}</button>:
            <div className="wo-match" key={node.id} data-offer-card={node.id}>{content}</div>;
        })}
      </div>
    </>}
    <footer className="wo-foot wo-flex">
      <Info size={16}/>{browse||standalone?'预计返现不含常规返现与积分。':'仅比较已领取且满足条件的专属优惠，不叠加常规返现或积分。'}
    </footer>
  </section>;
}
