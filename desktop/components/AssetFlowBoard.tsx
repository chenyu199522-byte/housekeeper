import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {ArrowDownLeft, ArrowUpRight, GitBranch, Banknote, ChevronDown, ChevronLeft, ChevronRight, Sparkle} from 'lucide-react';
import {groupAssetIncomeSources, type AssetExpenseItem, type buildAssetFlow, type ExpenseStatus} from '../services/assetFlow';
import {FinanceArtwork} from './FinanceArtwork';
import {bankMark} from './FinanceCardMark';
import FinanceWalletPicture, {walletFaceCaption, walletPictureFor} from './FinanceWalletPicture';
import {WalletArt} from './WalletArt';
import {earnedSources,indirectCashbackPath} from '../services/flowEarnings';
import {cardDisplayName} from '../services/cardFlowModel';
import './asset-flow.css';

type Model = ReturnType<typeof buildAssetFlow>;
type IncomeSource = ReturnType<typeof groupAssetIncomeSources>[number];
type Source = Pick<Model['expenses'][number],'brand'|'accountType'|'pointsProduct'|'accountId'>;
type DailyRoute = NonNullable<Model['dailyRoutes']>[number];
type Tone = 'income' | 'expense';
type Pin = {x:number;y:number};
type Wire = {from:string;to:string;tone:Tone;collect?:boolean;soft?:boolean;configured?:boolean;bypass?:boolean;route?:'payout-wire'|'outlet-in'|'outlet-link'|'outlet-out'};
type Stroke = {d:string;className:string};

function Face({name,accountType,small=false,platform=false,description,outlet=false}:{outlet?:boolean;name:string;accountType?:Source['accountType'];small?:boolean;platform?:boolean;description?:string}) {
  const isWallet=/^x\s*钱包$/i.test(name), mark=bankMark(isWallet?'X Money':name);
  const isPaper=/支票|check\b/i.test(name), isStore=/^(沃尔玛|walmart)$/i.test(name);
  const type=accountType || (/credit|信用|apple card/i.test(name)?'credit':'debit');
  const artwork=platform || isPaper || isStore ? undefined : walletPictureFor(mark.key,type,name);
  const label=name.replace(/^x\s*money$/i,'X Money').replace(/^(?:walmart\s*(?:money\s*)?card|wmc|沃尔玛借记卡)$/i,'Walmart Card');
  const caption=walletFaceCaption(artwork,label);
  const hasWordmark=caption!==label;
  if(small) return <span className={outlet?"af-channel-face af-outlet-face":"af-channel-face"} data-artwork={outlet?artwork:undefined} data-wordmark={hasWordmark || undefined} title={description?name+' · '+description:name}
    role="img" aria-label={name} aria-description={description}>
    {artwork?<i className="af-mini-art"><FinanceWalletPicture artwork={artwork}/></i>:isPaper?<Banknote className="af-check"/>:isStore?<Sparkle className="af-store"/>:null}
    {caption && <b>{caption}</b>}</span>;
  const initial=<span className="af-initial">{Array.from(label)[0]?.toUpperCase()}</span>;
  return <span className={'af-face'+(artwork?' af-art':'')} data-brand={platform?'platform':mark.key} aria-hidden="true">
    {artwork?<FinanceWalletPicture artwork={artwork}/>:platform && /^uber$/i.test(name.trim())
      ? <FinanceArtwork slot="income.uber" className="af-platform-logo">{initial}</FinanceArtwork>
      : initial}
  </span>;
}

function curve(from:Pin,to:Pin) {
  const dx=(to.x-from.x)*.52;
  return 'M'+from.x+' '+from.y+'C'+(from.x+dx)+' '+from.y+' '+(to.x-dx)+' '+to.y+' '+to.x+' '+to.y;
}

function FlowLines({wires}:{wires:Wire[]}) {
  const layer=useRef<SVGSVGElement>(null);
  const [strokes,setStrokes]=useState<Stroke[]>([]);
  // A retained tab keeps its last visible geometry. The first ResizeObserver
  // delivery and a return to an unchanged layout should not repaint the SVG.
  const last=useRef<{key:string;paths:Stroke[]}|null>(null);
  useLayoutEffect(()=>{
    const svg:SVGSVGElement|null=layer.current,host=svg?.parentElement;
    if(!svg||!host) return;
    const elements=Array.from(host.querySelectorAll<HTMLElement>('[data-af-node]'));
    const routes=JSON.stringify(wires);
    const paint=()=>{
      if(svg.checkVisibility?.()===false)return;
      const bounds=svg.getBoundingClientRect();
      const boxes=elements.map(el=>el.getBoundingClientRect());
      if(!boxes.some(box=>box.width||box.height))return;
      // Use relative positions so scrolling the whole chart is a cache hit.
      // Include viewport and local sizes to distinguish legacy zoom changes.
      const key=routes+JSON.stringify([bounds.width,bounds.height,svg.clientWidth,svg.clientHeight,
        ...boxes.map((box,i)=>[elements[i].dataset.afNode,box.left-bounds.left,box.right-bounds.left,
          box.top+box.height/2-bounds.top])]);
      if(last.current?.key===key)return;
      const transform=svg.getScreenCTM?.()?.inverse();
      if(!transform)return;
      const localPoint=(x:number,y:number):Pin=>({
        x:transform.a*x+transform.c*y+transform.e,
        y:transform.b*x+transform.d*y+transform.f
      });
      const nodes=new Map<string,{left:Pin;right:Pin}>();
      boxes.forEach((rect,i)=>{
        const y=rect.top+rect.height/2;
        nodes.set(elements[i].dataset.afNode!,{left:localPoint(rect.left,y),right:localPoint(rect.right,y)});
      });
      const bypassLimits=new Map<string,number>();
      for(const branch of wires){
        if(branch.bypass || (branch.route!=='payout-wire' && branch.route!=='outlet-in'))continue;
        const left=nodes.get(branch.to)?.left.x;
        if(left!==undefined)bypassLimits.set(branch.from,Math.min(bypassLimits.get(branch.from)??Infinity,left));
      }
      const drawn:Stroke[]=[];
      const collections=new Map<string,{to:Pin;starts:Pin[];tone:Tone}>();
      for(const wire of wires){
        const a=nodes.get(wire.from),b=nodes.get(wire.to);
        if(!a||!b||b.left.x<=a.right.x)continue;
        const gap=b.left.x-a.right.x;
        const from={x:a.right.x+Math.min(2,gap/5),y:a.right.y};
        const to={x:b.left.x-Math.min(4,gap/5),y:b.left.y};
        if(wire.collect){
          const batch=collections.get(wire.to) || {to,starts:[],tone:wire.tone};
          batch.starts.push(from);collections.set(wire.to,batch);
        } else {
          // Finish the turn beside the source so direct income misses the intervening outlet cards.
          const end=wire.bypass?{
            x:Math.max(from.x,Math.min(from.x+(to.x-from.x)*.28,(bypassLimits.get(wire.from)??to.x)-3)),y:to.y
          }:to;
          const d=curve(from,end)+(wire.bypass?'H'+to.x:'');
          const className=[wire.tone,wire.route&&'af-'+wire.route,wire.soft&&'af-soft',wire.configured&&'af-configured'].filter(Boolean).join(' ');
          drawn.push({d,className});
        }
      }
      for(const {to,starts,tone} of collections.values()){
        starts.sort((a,b)=>a.y-b.y);
        if(starts.length===1 || (tone==='income' && starts.length===2)){
          for(const start of starts)drawn.push({d:curve(start,to),className:tone});
          continue;
        }
        const first=starts[0],last=starts[starts.length-1];
        const spine=first.x+(to.x-first.x)*.53;
        const radius=Math.min(12,(to.x-first.x)*.18,(last.y-first.y)/6);
        const middle=Math.min(last.y-radius,Math.max(first.y+radius,to.y));
        const path='M'+first.x+' '+first.y+'H'+(spine-radius)+'Q'+spine+' '+first.y+' '+spine+' '+(first.y+radius)+
          'V'+(last.y-radius)+'Q'+spine+' '+last.y+' '+(spine-radius)+' '+last.y+'H'+last.x;
        drawn.push({d:path,className:tone});
        for(const f of starts.slice(1,-1)) drawn.push({d:'M'+f.x+' '+f.y+'H'+spine,className:tone});
        drawn.push({d:curve({x:spine,y:middle},to),className:tone});
      }
      const previous=last.current?.paths;
      last.current={key,paths:drawn};
      if(previous?.length===drawn.length && drawn.every((p,i)=>
        p.d===previous[i].d && p.className===previous[i].className))return;
      setStrokes(drawn);
    };
    let frame=0;
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(paint);};
    paint();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(schedule);
    observer?.observe(host);
    for(const el of elements)observer?.observe(el);
    document.fonts?.addEventListener?.('loadingdone',schedule);
    return ()=>{
      observer?.disconnect();
      document.fonts?.removeEventListener?.('loadingdone',schedule);
      cancelAnimationFrame(frame);
    };
  },[wires]);
  return <svg ref={layer} className="af-wires" aria-hidden="true">{strokes.map((stroke,i)=><path key={i} {...stroke}/>)}</svg>;
}

const states:Record<ExpenseStatus,string>={posted:'已记账',pending:'银行暂计','posted-review':'待核对',refund:'退款',scheduled:'应计'};

function expenseStatusLabel(item:AssetExpenseItem,money:(v:number)=>string) {
  if(item.status==='posted') return null;
  if(item.status!=='mixed') return <small>{states[item.status]}</small>;
  const parts=(Object.keys(states) as ExpenseStatus[]).filter(key=>item.amountsByStatus?.[key]!==undefined);
  const details=parts.map(key=>states[key]+' '+money(Math.abs(item.amountsByStatus![key]!))).join(' · ');
  return <small title={details} aria-label={details}>{parts.map(key=>states[key]).join(' · ')}</small>;
}

type PointEstimate=NonNullable<AssetExpenseItem['points']>;
const programName={UR:'Chase Ultimate Rewards',MR:'American Express Membership Rewards'};
function Points({value,total=false}:{value:PointEstimate;total?:boolean}){
  const amount=value.estimated.toLocaleString('en-US')+' '+value.program;
  const label=total?(value.partial?'部分预估 ':'预估 ')+amount:'约 '+amount+(value.partial?'（部分）':'');
  const description=label+'（'+programName[value.program]+'）'+(value.partial?'，仅计可识别的已入账部分':'')+'，实际积分以发卡方为准。';
  return total?<span className="p-total" role="note" title={description} aria-label={description}>{label}</span>:
    <small className="p-row" role="note" title={description} aria-label={description}>{label}</small>;
}
function kindLabel({kind,points}:AssetExpenseItem) {
  if(points?.multiplier==null)return kind;
  const text=(points.partial?'仅可识别的已入账部分，':'')+'每消费 1 美元预估获得 '+points.multiplier+' '+points.program+'（'+programName[points.program]+'）。';
  return <>{kind}<span className="p-mult" role="note" aria-label={text} title={text}>{points.multiplier}×</span></>;
}

// Called once for each payment account. Never merge a category across cards,
// even when their public names happen to be identical.
export function groupExpenseItems(items:readonly AssetExpenseItem[]) {
  const categories=new Map<string,AssetExpenseItem[]>();
  for(const item of items){
    const group=categories.get(item.kind);
    if(group)group.push(item);
    else categories.set(item.kind,[item]);
  }
  return [...categories.values()].map(parts=>{
    const first=parts[0];
    if(parts.length===1)return {item:first,parts};
    const amounts:Partial<Record<ExpenseStatus,number>>={};
    let cents=0,count=0;
    for(const part of parts){
      cents+=part.cents;
      count+=part.count;
      const values=part.amountsByStatus??{[part.status]:part.cents};
      for(const status of Object.keys(states) as ExpenseStatus[]){
        if(values[status]!=null)amounts[status]=(amounts[status]??0)+values[status]!;
      }
    }
    const statuses=Object.keys(amounts) as ExpenseStatus[];
    const item:AssetExpenseItem={kind:first.kind,merchant:'',count,cents,
      status:statuses.length===1?statuses[0]:'mixed',amountsByStatus:amounts};
    // Per-merchant estimates are rounded separately. Do not sum those rounded
    // values or imply the same multiplier applies to all merchants.
    return {item,parts};
  });
}

export default function AssetFlowBoard({model,label,money,expenseBreakdown,renderCard,cardName}:{key?:string;model:Model;label:string;money:(v:number)=>string;expenseBreakdown?:React.ReactNode;renderCard?:(id:string)=>React.ReactNode;cardName?:(id:string)=>string|undefined}) {
  const boardId=useId();
  const [outletPages,setOutletPages]=useState<Record<string,number>>({});
  const [limits,setLimits]=useState({income:12,expense:12});
  const [overrides,setOverrides]=useState<Record<string,boolean>>({});
  const wires:Wire[]=[];
  const wire=(from:string,to:string,tone:Tone,collect=false,soft=false)=>wires.push({from,to,tone,collect,soft});
  const signed=(cents:number)=>(cents>0?'+':cents<0?'−':'')+money(Math.abs(cents));
  const categoryCounts=new Map(model.expenses.map(row=>[row.id,new Set(row.items.map(i=>i.kind)).size]));
  const expenseBranches=[...categoryCounts.values()].reduce((sum,n)=>sum+n,0);
  const expensesMany=expenseBranches>15 || model.expenses.length>5;
  const incomeSources=earnedSources(model.incomes);
  const dailyRoutes=(model.dailyRoutes||[]).map(route=>({
    ...route,paths:route.paths.filter(path=>!indirectCashbackPath(path))
  })).filter(route=>route.paths.length);
  const dailyBySource=new Map(dailyRoutes.map(route=>[route.id,route]));
  const incomeIds=new Set(incomeSources.map(group=>group.id));
  const channelOnly=dailyRoutes.filter(route=>!incomeIds.has(route.id));
  function source(row:Source,key:string,expanded:boolean,canExpand:boolean,tone:Tone,platform=false) {
    const name=cardDisplayName((row.accountId&&cardName?.(row.accountId))||row.brand).replace(/^x\s*(?:钱包|money)$/i,'X Money')||'银行卡';
    const art=(row.accountId&&renderCard?.(row.accountId))||(tone==='expense'&&row.pointsProduct&&<WalletArt small product={row.pointsProduct}/>);
    const face=<>{art?
      <span className="af-face af-points-art" aria-hidden="true">{art}</span>:
      <Face name={row.brand} accountType={row.accountType} platform={platform}/>}
      <span className="af-source-name" title={name}>{name}</span></>;
    return canExpand?<button type="button" className="af-source af-source-button" data-af-node={key} aria-expanded={expanded}
      aria-label={name+'，'+(expanded?'收起':'展开')+(tone==='income'?'渠道':'支出明细')} onClick={()=>setOverrides(prev=>({...prev,[key]:!expanded}))}>
      {face}<i aria-hidden="true">{expanded?<ChevronDown/>:<ChevronRight/>}</i></button>:
      <div className="af-source" data-af-node={key}>{face}</div>;
  }
  function pathNodes(rows:DailyRoute['paths'],key:string,sourceKey:string,kind?:string) {
    return <div className="af-paths">{rows.map(({via,channels,configured},i)=>{
      const stop=key+'/via/'+i,start=via?stop:sourceKey;
      const pageId=JSON.stringify([key,via]),pages=Math.ceil(channels.length/6);
      const page=Math.min(outletPages[pageId]??0,Math.max(0,pages-1));
      const visible=channels.slice(page*6,(page+1)*6);
      const columns=visible.length<=3?visible.length:Math.ceil(visible.length/2);
      const outletRows=visible.length>columns?[visible.slice(0,columns),visible.slice(columns)]:[visible];
      if(via)wires.push({from:sourceKey,to:stop,tone:'income',configured,route:'payout-wire'});
      if(kind && !channels.length)wires.push({from:start,to:kind,tone:'income',configured});
      return <div key={stop} className={'af-path'+(pages>1?' af-paged-path':'')} data-configured={configured || undefined}>
        {via&&<div className="af-via"><span data-af-node={stop}><Face name={via} small description={configured?'已设置的返现路径':undefined}/></span></div>}
        {!!visible.length&&<div className="af-exits">
          {outletRows.map((outletRow,rowIndex)=>{
            const rowStart=page*6+rowIndex*columns;
            return <div className="af-outlet-row" key={rowStart}>{outletRow.map((name,columnIndex)=>{
              const index=rowStart+columnIndex;
              const exit=stop+'/exit/'+index;
              const first=columnIndex===0;
              wires.push({from:first?start:stop+'/exit/'+(index-1),to:exit,tone:'income',configured,route:first?'outlet-in':'outlet-link'});
              if(kind && columnIndex===outletRow.length-1)wires.push({from:exit,to:kind,tone:'income',configured,route:'outlet-out'});
              return <span key={exit} data-af-node={exit} className="af-outlet">
                <Face name={name} small outlet description={configured?'已设置的收款渠道':undefined}/>
              </span>;
            })}</div>;
          })}
        </div>}
        {pages>1&&<div className="af-outlet-pages" role="group" aria-label={(via||'当前渠道')+'收款卡分页'}>
          <button type="button" aria-label="上一组收款卡" disabled={page===0}
            onClick={()=>setOutletPages(prev=>({...prev,[pageId]:page-1}))}><ChevronLeft/></button>
          <span aria-live="polite">{page+1} / {pages}</span>
          <button type="button" aria-label="下一组收款卡" disabled={page===pages-1}
            onClick={()=>setOutletPages(prev=>({...prev,[pageId]:page+1}))}><ChevronRight/></button>
        </div>}
      </div>;
    })}</div>;
  }
  function incomeBranch(row:Model['incomes'][number],sourceKey:string,expanded:boolean,payoutLane:boolean) {
    const key='income-branch:'+row.id,kind=key+'/kind',amount=key+'/amount',shown=expanded?row.paths:[];
    if(!shown.length)wires.push({from:sourceKey,to:kind,tone:'income',bypass:payoutLane,route:payoutLane?'payout-wire':undefined});
    wire(kind,amount,'income',false,true);
    wire(amount,'income-total','income',true);
    return <div className="af-income-branch" role="group" aria-label={row.kind} key={key}>
      {!!shown.length&&pathNodes(shown,key,sourceKey,kind)}
      {payoutLane?<div className="af-income-value">
        <span className="af-kind" data-af-node={kind}>{row.kind}</span>
        <strong className="af-amount" data-af-node={amount}>{signed(row.cents)}</strong>
      </div>:<>
        <span className={'af-kind'+(!shown.length?' af-direct':'')} data-af-node={kind}>{row.kind}</span>
        <strong className="af-amount" data-af-node={amount}>{signed(row.cents)}</strong>
      </>}
    </div>;
  }
  function routeBranch(route:DailyRoute,sourceKey:string,expanded:boolean) {
    return <div className="af-income-branch" role="group" aria-label="当日收款渠道">
      {expanded && pathNodes(route.paths,'daily-route:'+route.id,sourceKey)}
      <span className="af-kind">收款渠道</span>
    </div>;
  }
  function earnings(group:IncomeSource) {
    const key='income:'+group.id;
    const daily=dailyBySource.get(group.id);
    const expandable=!!daily || group.items.some(row=>row.paths.length>0);
    const expanded=overrides[key]??true;
    const payoutLane=expanded && (!!daily?.paths.some(p=>p.channels.length) || group.items.some(row=>row.paths.some(p=>p.channels.length)));
    const platform=!group.accountId&&group.items.some(row=>row.kind==='工作收入');
    return <div className={payoutLane?"af-lane af-payout-lane":"af-lane"} key={key}>
      {source(group,key,expanded,expandable,'income',platform)}
      <div className="af-income-branches">{group.items.map(row=>incomeBranch(row,key,expanded,payoutLane))}{daily && routeBranch(daily,key,expanded)}</div>
    </div>;
  }
  function spending(row:Model['expenses'][number]) {
    const key='expense:'+row.id,items=row.items,categories=categoryCounts.get(row.id)??0,expandable=categories>1;
    const expanded=overrides[key]??(!expensesMany&&categories<=4);
    const count=items.reduce((n,i)=>n+i.count,0);
    const collapsed=expandable&&!expanded;
    const shown:AssetExpenseItem[]=collapsed?[{merchant:count+' 笔',kind:'小计',count:1,cents:items.reduce((n,i)=>n+i.cents,0),status:'posted'}]:items;
    return <div className="af-lane" key={key}>
      {source(row,key,expanded,expandable,'expense')}
      <div className="af-items">{groupExpenseItems(shown).map(({item,parts})=>{
        const id=JSON.stringify([key,collapsed,item.kind]),amount=id+'/amount',kind=id+'/kind';
        const categoryId=boardId+'-'+encodeURIComponent(kind);
        const open=!collapsed&&!!overrides[id];
        const toggle=()=>setOverrides(prev=>({...prev,[id]:!open}));
        const merchant=item.merchant&&item.merchant!==row.brand&&item.merchant!==item.kind?item.merchant:'';
        const label=parts.length>1?item.count+' 笔':merchant+(item.count>1?(merchant?' ×':'')+item.count+(merchant?'':' 笔'):'');
        if(label){
          wire(key,id,'expense');wire(id,kind,'expense',false,true);
        } else wire(key,kind,'expense');
        wire(kind,amount,'expense',false,true);wire(amount,'expense-total','expense',true);
        return <React.Fragment key={id}>
          <div className="af-item" role="group" aria-describedby={categoryId}>
            {label&&<span className="af-merchant" data-af-node={id}>{label}
              {collapsed&&row.points&&<Points value={row.points} total/>}</span>}
            {collapsed?<span className="af-kind" id={categoryId} data-af-node={kind}>{item.kind}</span>:
              <button type="button" className={'af-kind af-category'+(!label?' af-direct':'')} id={categoryId}
                data-af-node={kind} onClick={toggle} aria-expanded={open}
                aria-label={row.brand+' · '+item.kind+' · '+item.count+' 笔，'+(open?'收起':'展开')+'明细'}>
                {kindLabel(item)}{open?<ChevronDown/>:<ChevronRight/>}
              </button>}
            <div className="af-item-value">
              <strong className={'af-amount'+(item.cents<0?' af-refund':'')} data-af-node={amount}>{signed(-item.cents)}</strong>
              {expenseStatusLabel(item,money)}
              {!collapsed&&item.points&&<Points value={item.points}/>}
            </div>
          </div>
          {open&&<div className="af-postings" role="group" aria-labelledby={categoryId}>
            {parts.map((part,i)=><div key={i}>
              {(part.details?.length?part.details:[{...part,day:''}]).map((detail,j)=>
                <div key={j} className="af-posting">
                  <span>{detail.day}</span>
                  <b>{detail.merchant||part.kind}{detail.count>1?' ×'+detail.count:''}</b>
                  <span>{detail.status==='mixed'?expenseStatusLabel(part,money):states[detail.status]}</span>
                  <strong className={detail.cents<0?'af-refund':''}>{signed(-detail.cents)}</strong>
                </div>)}
              {parts.length>1&&part.points&&<div className="af-merchant-points">
                {part.points.multiplier!=null&&<span>{part.points.multiplier}× </span>}
                <Points value={part.points}/>
              </div>}
            </div>)}
          </div>}
        </React.Fragment>;
      })}</div>
    </div>;
  }
  function section(tone:Tone){
    const inc=tone==='income',rows=inc?incomeSources:model.expenses;
    if(!rows.length)return null;
    const limit=limits[tone],rest=rows.length-limit,subtotal=inc?model.incomeTotal:model.expenseTotal;
    const restAmount=rest>0?(inc?incomeSources.slice(limit).reduce((n,r)=>n+r.cents,0):model.expenses.slice(limit).reduce((n,r)=>n+r.items.reduce((s,i)=>s+i.cents,0),0)):0;
    if(rest>0)wire(tone+'/more',tone+'-total',tone,true);
    wire(tone+'-total','net',tone);
    return <section className={'af-section af-'+tone} aria-label={inc?'收入':'支出'}>
      <h3>{inc?<ArrowDownLeft/>:<ArrowUpRight/>}{inc?'收入':'支出'}<small>{inc?incomeSources.reduce((count,source)=>count+source.items.length,0)+' 项':model.expenseCount+' 笔'}</small></h3>
      <div className="af-branch"><div className="af-lanes">
        {inc?incomeSources.slice(0,limit).map(earnings):model.expenses.slice(0,limit).map(spending)}
        {rest>0&&<div className="af-more"><button type="button" onClick={()=>setLimits(prev=>({...prev,[tone]:prev[tone]+(inc?6:4)}))}>
          展开其余 {rest} 个{inc?'来源':'账户'} <ChevronRight size={13}/></button><strong data-af-node={tone+'/more'}>{signed(inc?restAmount:-restAmount)}</strong></div>}
      </div><div className="af-subtotal" data-af-node={tone+'-total'}><span>{label}{inc?'收入':'支出'}</span><strong>{money(subtotal)}</strong></div></div>
    </section>;
  }
  const sparse=model.incomes.length+model.expenses.length+channelOnly.length<=4 && model.expenseCount<=5;
  const income=section('income'),expense=section('expense');
  const channels=channelOnly.length>0 && <section className="af-section af-route-section" aria-label="当日收款渠道">
    <h3><GitBranch/>收款渠道</h3>
    <div className="af-branch"><div className="af-lanes">{channelOnly.map(route=>{
      const key='daily-source:'+route.id,expanded=overrides[key]??true;
      return <div className="af-lane af-payout-lane" key={key}>
        {source(route,key,expanded,true,'income')}
        <div className="af-income-branches">{expanded && <div className="af-income-branch">{pathNodes(route.paths,key+'/paths',key)}</div>}</div>
      </div>;
    })}</div></div>
  </section>;
  return <div className="af-board">
    <div className={'af-canvas'+(sparse?' af-sparse':'')}>
      <FlowLines wires={wires}/>
      {expenseBreakdown}
      <div className="af-sections">{income}{channels}{expense}{!income&&!expense&&!channels&&<p className="af-empty">所选期间暂无收支记录</p>}</div>
      <div className="af-net" data-af-node="net"><span>{label}结余</span><strong className={model.net<0?'af-negative':''}>{money(model.net)}</strong></div>
    </div>
    {model.excludedCurrencyCount>0&&<p className="af-footnote">另有 {model.excludedCurrencyCount} 条其他币种记录。</p>}
    {model.possibleOverlapCount>0&&<p className="af-footnote">有 {model.possibleOverlapCount} 项疑似重复收入，暂计一笔，请在税表管理中心核对。</p>}
  </div>;
}
