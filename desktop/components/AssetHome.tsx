import React,{useMemo,useState} from 'react'
import {ArrowLeft,ArrowRightLeft,CalendarDays,ChevronRight,BookOpenText,Palette as PaletteIcon,Coins,CreditCard,Eye,EyeOff,Landmark,Layers,Plus,ReceiptText,Search,Ticket,Wallet} from 'lucide-react'
import type {User,Transaction} from '../types'
import {formatReward,type RewardBook,type Certificate,type RewardRow} from '../services/rewardAssets'
import {overviewCard,overviewTotals,postedMovements,type AssetCard,type CardState} from '../services/assetOverview'
import {RewardFace,rewardVisual,sortRewards} from './RewardVisual'
import {profileNodeId} from '../services/cardFlowModel'
import {profileOf} from '../services/walletBenefits'
import {FinanceArtwork} from './FinanceArtwork'
import {WalletArt} from './WalletArt'
import {CardName,SyncDot,Sync,syncTitle,PaintButton,Palette,useFaces} from './asset-metal/Face'
import {baseColor,surface} from './asset-metal/Finishes'
import {useDebit,DebitArea,DebitAside,DebitFace} from './asset-metal/Debit'
import {CreditArea} from './asset-metal/CardOrder'
import {CardLast4,accountLast4} from './asset-metal/CardLast4'
import {Metal} from './asset-metal/Metal'
import {preferenceKey,standalone,type BoardCard,type StandaloneCard} from './asset-metal/BoardCard'
import {walletPictureFor} from './FinanceWalletPicture'
import {bankMark} from './FinanceCardMark'
import {Gift,Pencil,Settings2} from 'lucide-react'
import type {FlowNode} from '../services/cardFlowModel'
import {WalletProfileDialog} from './WalletProfile'
import {isCashUnit,linkedPointRows} from '../services/pointsCenter'
import type {Editor} from './RewardAssets'
import HotelVoucher from './HotelVoucher'
import './asset-home.css'
import './asset-metal/metal.css'
import './asset-metal/credit.css'
import './asset-metal/debit.css'
import './asset-metal/distribution.css'
import './asset-metal/editor.css'

export type AssetTools={
 integrated?:{
  closed:Set<string>; walletNodes?:readonly FlowNode[]; hiddenCards?:ReadonlySet<string>; side:React.ReactNode
  standaloneCards?:StandaloneCard[]; openStandalone?:(nodeId:string)=>void
  open:(id:string)=>boolean; points:(id?:string)=>void; cashback:(id:string)=>void
 }
 cards:CardState[];money:(n:number)=>string;hidden:boolean;onHide:(value:boolean)=>void
 onManage:(id:string)=>void;onTransfer:(id:string)=>void;onBalances:()=>void;onAdd:()=>void;toolbar:React.ReactNode
}
type Props=AssetTools & {focusId?:string;user:User;transactions:Transaction[];today:string;start:string;end:string;rows:RewardRow[];
 book:RewardBook;vouchers:Certificate[];open:(e:Editor)=>void;toggle:(v:Certificate)=>void;busy:boolean;failure:string;onSelect:(id:string)=>void;children:React.ReactNode}
const groupNames:Record<string,string>={all:'全部权益',bank:'银行积分',air:'旅行里程',hotel:'酒店积分',cash:'现金返还'}
const eventNames:Record<string,string>={all:'全部变动',spend:'消费奖励',extra:'额外奖励',redeem:'兑换扣除',calibrate:'余额校准'}
const short=(d:string)=>d.slice(5).replace('-','/')
const dash='待补'
function pref(key:string,values:string[]){
 try{const v=localStorage.getItem(key);if(v&&values.includes(v))return v}catch{}
 return values[0]
}
function remember(key:string,value:string){try{localStorage.setItem(key,value)}catch{}}
function useCardColumns(key:string,label:string){
 const [cols,setCols]=useState(()=>pref(key,['mixed','four','five']))
 const picker=<select aria-label={label+'排列方式'} value={cols} onChange={e=>{setCols(e.target.value);remember(key,e.target.value)}}>
   <option value="mixed">{label} · 自动</option><option value="four">{label} · 四列</option><option value="five">{label} · 五列</option>
 </select>
 return {cols,picker}
}
const display=(r:RewardRow)=>r.unit&&(r.known||r.balance)?(r.known?'':'约 ')+formatReward(r.balance,r.unit):'待校准'
function Artwork({card:c,image,name,tone,picture}:{card:BoardCard,image?:string,name?:string,tone?:ReturnType<typeof baseColor>,picture?:string}){
 if(image)return <img className="rv-face cm-original" src={image} alt=""/>
 if(c.credit){
   if(picture)return <FinanceArtwork slot={'card.'+picture} className="rv-face cm-original"><Metal name={name||c.name} theme={tone||baseColor(c)} credit/></FinanceArtwork>
   if(standalone(c)&&c.product)return <WalletArt product={c.product.key} name={c.name} credit small/>
   if(c.reward&&(c.reward.auto||window.katanos?.demoMode||c.reward.manual))return <RewardFace row={c.reward} small accountType="credit"/>
   if(standalone(c)||c.account.originalWalletCardId||!walletPictureFor(bankMark(c.name).key,'credit'))
     return <Metal name={name||c.name} theme={tone||baseColor(c)} credit/>
 }
 return <WalletArt name={c.name} credit={c.credit} small/>
}
function schedule(c:StandaloneCard){
 return [c.billDay&&('每月 '+c.billDay+' 日出账'),c.dueDay&&(c.billDay?c.dueDay+' 日还款':'每月 '+c.dueDay+' 日还款')].filter(Boolean).join(' · ')||'账单日期待补'
}
export function AssetHome(p:Props){
 const {cards,money,hidden,onHide,onSelect,onManage,onTransfer,onBalances,onAdd,toolbar,focusId,user,transactions,today,start,end,rows,book,vouchers,open}=p
 const key='hk.asset.layout.'+(window.katanos?.demoMode?'preview.':'')+user.id
 const [editNode,setEditNode]=useState<string>()
 const [skin,setSkin]=useState(()=>pref(key,['float','art']))
 const creditLayout=useCardColumns(key+'.cols','信用卡')
 const debitLayout=useCardColumns(key+'.debit.cols','借记卡')
 const initialAccount=focusId?.startsWith('fund:')?focusId.slice(5):''
 const [page,go]=useState(initialAccount?'detail':focusId==='__pins__'?'settings':focusId?'journal':'home')
 const [account,pick]=useState(initialAccount)
 const [scope,show]=useState('all'),[group,setGroup]=useState('all')
 const [query,search]=useState(''),[kind,filter]=useState('all'),[needle,find]=useState('')
 const [target,choose]=useState(focusId||''),[limit,more]=useState(60)
 const [cashOnly,filterCash]=useState(false)
 const data=useMemo(()=>{
   const map=postedMovements(user,transactions,today)
   const rewards=new Map((p.integrated?linkedPointRows(user,rows):rows).map(r=>[r.accountId,r]))
   return cards.map(c=>overviewCard(c,rewards.get(c.account.id),today,map.get(c.account.id)))
 },[cards,rows,transactions,user,today,!!p.integrated])
 // Only account-backed cards contribute to money and repayment totals.
 const {cash,debt,bill,net}=overviewTotals(data)
 const wall:BoardCard[]=p.integrated?.standaloneCards?.length?[...data,...p.integrated.standaloneCards]:data
 const metadata=new Map(book.accounts.map(a=>[a.accountId,a]))
 const visual=(r:RewardRow)=>rewardVisual(r,metadata.get(r.accountId))
 const fmt=(n:number|null|undefined)=>hidden?'••••':n==null?dash:(user.currency||'USD')==='USD'?formatReward(n/100,'USD'):money(n)
 const faces=useFaces(key)
 const picture=(c:BoardCard)=>{
   if(standalone(c))return c.identity.artwork
   const product=profileOf(user,profileNodeId(c.id))?.product
   const name=c.account.name
   return walletPictureFor(bankMark(name).key,c.credit?'credit':'debit',name,product)
     || walletPictureFor(bankMark(c.name).key,c.credit?'credit':'debit',c.name)
 }
 const last4=(c:BoardCard)=>hidden?undefined:standalone(c)?c.identity.last4:accountLast4(user,c.id)
 const view=useDebit(wall,hidden,key+'.debit',faces,fmt)
 const editing=wall.find(c=>preferenceKey(c)===faces.active?.id)
 const rewardText=(r:RewardRow)=>hidden?'••••':display(r)
 const live=vouchers.filter(v=>!v.used&&v.expires>=today)
 const current=data.find(a=>a.id===account)
 function detail(id:string,onlyCash=false){
   if(p.integrated&&onlyCash)return p.integrated.cashback(id)
   if(p.integrated?.open(id))return
   pick(id);filterCash(onlyCash);go('detail')
 }
 function openCard(c:BoardCard){
   if(standalone(c))return p.integrated?.openStandalone?.(c.node.id)
   detail(c.id)
 }
 function journal(id=''){
   if(p.integrated){
     const row=rows.find(r=>r.accountId===id)
     if(id&&row&&isCashUnit(row.unit))return p.integrated.cashback(id)
     return p.integrated.points(id)
   }
   choose(id);find('');filter('all');go('journal')
 }
 React.useLayoutEffect(()=>{document.querySelector('.af-workspace .af-rewards')?.scrollTo(0,0);more(60)},[page,account])
 React.useEffect(()=>{more(60)},[start,end,needle,target,kind,cashOnly])
 const back=<button onClick={()=>go('home')}><ArrowLeft/>{p.integrated?'返回卡夹':'返回资产总览'}</button>
 const privacy=<button className="ah-light" aria-pressed={hidden} onClick={()=>onHide(!hidden)}>{hidden?<EyeOff/>:<Eye/>}{hidden?'显示金额':'隐藏金额'}</button>
 const create=<button className="ah-main" onClick={()=>open({kind:'setup'})}><Plus/>添加奖励账户</button>
 const settings=<button onClick={()=>go('settings')}>奖励账户管理</button>
 const ticketButton=<button onClick={()=>go('tickets')}><Ticket/>酒店房券 <b>{live.length} 张可用</b></button>
 const controls=(r:RewardRow)=><div className="ah-tools">
   {r.unit&&<><button onClick={()=>open({kind:'sync',row:r})}>校准余额</button>
   <button onClick={()=>open({kind:'entry',row:r,debit:true})}>兑换</button>
   <button className="ah-main" onClick={()=>open({kind:'entry',row:r})}><Plus/>补录</button></>}
   <button onClick={()=>open({kind:'setup',row:r})}>{r.unit?'账户设置':'登记奖励'}</button></div>
 if(page==='settings')return <><div className="hk-assets ah-top">{back}<button onClick={()=>journal()}>积分与里程明细</button></div>{toolbar}{p.children}</>
 const tickets=<section className="ah-panel ah-tickets">
   <header><Ticket/><h3>酒店房券</h3><small>{live.length} 张可用</small><i/><button onClick={()=>open({kind:'voucher'})}><Plus/>新增房券</button></header>
   {vouchers.length?<div className="ah-ticket-grid">{vouchers.map(v=><HotelVoucher key={v.id} voucher={v}
     today={today} busy={p.busy} onOpen={()=>open({kind:'voucher',voucher:v})} onToggle={()=>p.toggle(v)}/>)}</div>
     :<button type="button" className="ah-ticket-empty" onClick={()=>open({kind:'voucher'})}><Plus/>添加第一张房券</button>}
      {p.failure&&<p role="alert">{p.failure}</p>}
 </section>
 if(page==='tickets')return <div className="hk-assets"><div className="ah-top">{back}{settings}</div>{tickets}</div>
 if(page==='journal'){
   const ordered=sortRewards(rows,book.accounts)
   const selected=rows.find(r=>r.accountId===target)
   const entries=ordered.filter(r=>!selected||r===selected).flatMap(r=>r.events.map(e=>({r,e})))
     .filter(({r,e})=>(kind==='all'||kind===e.kind)&&[r.name,r.unit,e.name,e.note].join(' ').toLowerCase().includes(needle.trim().toLowerCase()))
     .sort((a,b)=>b.e.date.localeCompare(a.e.date))
   return <><div className="hk-assets ah-top">{back}{privacy}<i/>{ticketButton}{settings}{create}</div>{toolbar}
    <div className="hk-assets ah-journal"><aside className="ah-panel">
     <button onClick={()=>choose('')} aria-pressed={!selected}><Layers/>全部账户<i/>{rows.length}</button>
     {ordered.map(r=><button key={r.accountId} onClick={()=>choose(r.accountId)} aria-pressed={r===selected}>
       <RewardFace row={r} small/><span>{r.name}<small>{r.unit?rewardText(r):'未登记奖励'}</small></span></button>)}
    </aside><div className="ah-panel">
     {selected&&<header><h3>{selected.name}</h3><strong>{rewardText(selected)}</strong>
        <small>{!!selected.estimated&&!hidden?'含预估 '+formatReward(selected.estimated,selected.unit):''}</small><i/>{controls(selected)}</header>}
     <header><div className="ah-switch">{Object.entries(eventNames).map(([k,v])=><button key={k} onClick={()=>filter(k)} aria-pressed={kind===k}>{v}</button>)}</div>
      <i/><input type="search" placeholder="搜索账户或明细" value={needle} onChange={e=>find(e.target.value)}/></header>
     {entries.slice(0,limit).map(({r,e})=>{
       const entry=e.entryId&&book.changes.find(x=>x.id===e.entryId&&x.accountId===r.accountId)
       return <button className="ah-entry" key={JSON.stringify([r.accountId,e.id])} onClick={()=>entry?open({kind:'entry',row:r,entry}):choose(r.accountId)}>
         <time>{e.date}</time><span><b>{e.name}</b><small>{hidden?'':e.note}</small></span><span>{r.name}</span>
         <span>{eventNames[e.kind]}</span><small className={e.estimated?'ah-yellow':''}>{e.estimated?'预估':'已确认'}</small>
         <b className={e.amount<0?'ah-red':'ah-mint'}>{hidden?'••••':(e.kind==='calibrate'?'校准至 ':e.amount>0?'+':'')+formatReward(e.amount,r.unit)}</b></button>
     })}
     {!entries.length&&<p>所选期间暂无符合条件的奖励变动。</p>}
     {entries.length>limit&&<button onClick={()=>more(limit+60)}>加载更多</button>}
     <p>余额截至 {today}。所选周期仅影响变动明细，预估积分未计入现金收入。</p>
    </div></div></>
 }
 if(page==='detail'&&current){
   const a=current,r=a.reward
   const movements=a.movements.filter(m=>!cashOnly||m.cashback&&m.date.startsWith(today.slice(0,7))).sort((a,b)=>b.date.localeCompare(a.date))
   return <div className="hk-assets">
     <div className="ah-top">{back}{privacy}<i/>{r&&!r.unit&&<button onClick={()=>open({kind:'setup',row:r})}>登记奖励</button>}{r&&<button onClick={()=>onSelect(a.id)}>我的卡夹</button>}
      <button onClick={()=>onTransfer(a.id)}><ArrowRightLeft/>转账</button>
      <button className="ah-main" onClick={()=>onManage(a.id)}>编辑账户</button></div>
     <section className="ah-panel ah-dossier">
      <header>{a.credit?<span className="card-art-detail"><Artwork card={a} image={faces.style(a).custom} picture={picture(a)}/><CardLast4 value={last4(a)}/></span>:<div className="mt-thumb">
       <DebitFace card={a} view={view} label={fmt(a.amounts.balanceCents)} picture={picture(a)}/><CardLast4 value={last4(a)}/></div>}
       <h2>{a.name}</h2><i/>{a.sync.lastSuccessAt&&<small>上次同步 {a.sync.lastSuccessAt.slice(0,16).replace('T',' ')}</small>}</header>
      <div className="ah-stats">
       <div>{a.credit?'当前欠款':'当前余额'}<strong className={a.credit?'ah-red':'ah-mint'}>{fmt(a.credit?a.amounts.debtCents:a.amounts.balanceCents)}</strong><Sync sync={a.sync}/></div>
       <div>{a.credit?'可用额度':'可用金额'}<strong className={a.credit?'ah-yellow':''}>{fmt(a.amounts.availableCents)}</strong></div>
       <div>{a.credit?'账单剩余应还':'待处理'}<strong>{fmt(a.credit?a.due:a.pending)}</strong></div>
       {r?.unit&&<button onClick={()=>journal(a.id)}>积分与权益<ChevronRight/><strong>{rewardText(r)}</strong></button>}
      </div>
      {a.credit&&a.bank&&a.amounts.balanceCents!=null&&a.amounts.balanceCents<0&&<p>银行当前余额 {fmt(a.amounts.balanceCents)}</p>}
      {a.credit&&(a.bills.length?a.bills.map((b,i)=><p key={i}>{b.bill?.dueDate||'到期待补'}　{b.label}　{b.hasCredit?'银行原值':'应还'} {fmt(b.remaining)}
       {b.bill?.minimumDueCents!=null&&b.bill.minimumDueCents<0&&<>　最低还款额（银行原值） {fmt(b.bill.minimumDueCents)}</>}</p>):<p>{a.date} {a.billNote}</p>)}
     </section>
     <section className="ah-panel"><header><h3>账户流水</h3><small>{movements.length} 笔</small><i/>
      <div className="ah-switch"><button aria-pressed={!cashOnly} onClick={()=>filterCash(false)}>全部记录</button><button aria-pressed={cashOnly} onClick={()=>filterCash(true)}>本月返现</button></div></header>
      {movements.slice(0,limit).map((m,i)=><div key={i} className="ah-post"><time>{m.date}</time><span>{m.title}</span><b className={m.cents<0?'ah-red':'ah-mint'}>{fmt(m.cents)}</b></div>)}
      {movements.length>limit&&<button onClick={()=>more(limit+60)}>加载更多</button>}
      {!movements.length&&<p>暂无已记账的流水</p>}</section>
   </div>
 }

 const credit=data.filter(a=>a.credit),debit=data.filter(a=>!a.credit)
 const agenda=credit.filter(a=>a.due!==0&&(a.due!=null||a.date||a.account.repaymentDay))
   .sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'))
 const dueCount=agenda.filter(a=>a.due!=null).length
 const isClosed=(a:BoardCard)=>!standalone(a)&&!!p.integrated?.closed.has(a.id)
 const subset=(a:BoardCard,k:string)=>{
   if(k==='due')return !standalone(a)&&agenda.includes(a)
   if(p.integrated?.hiddenCards?.has(a.id))return false
   if(k==='closed')return isClosed(a)
   return !isClosed(a)&&(k==='all'||(k==='credit'?a.credit:k==='cash'&&!a.credit))
 }
 const term=query.trim().toLowerCase()
 const shown=wall.filter(a=>subset(a,scope)&&(group==='all'||(a.reward?.unit&&group===visual(a.reward).group)||group==='cash'&&!standalone(a)&&a.cashback)&&
   [a.name,faces.style(a).alias,a.reward?.unit,a.reward&&visual(a.reward).program,
     ...(standalone(a)?[a.node.cardType,a.product?.short,a.product?.name,a.product?.plan,a.identity.name]:[])].join(' ').toLowerCase().includes(term))
 const selectScope=(k:string)=>{show(k);setGroup('all');search('')}
 const categories=[['all','全部账户'],['tickets','酒店房券'],['cash','借记卡与钱包'],['credit','信用卡'],['due','待还款']]
 if(p.integrated)categories.push(['closed','已关卡'])
 const editable=p.integrated?.walletNodes?.filter(n=>n.inLibrary!==false&&!user.cardFlow?.libraryDeletedIds?.includes(n.id))
 const currentEdit=editNode&&editable?.find(n=>n.id===editNode)
 const editButton=p.integrated?(c:BoardCard)=>{
   const cards=editable?.filter(n=>n.accountId===c.id)
   const node=standalone(c)?c.node:cards?.length===1?cards[0]:undefined
   const label=node?'编辑这张卡':'账户设置'
   return <button type="button" className="cm-paint fm-edit" title={label} aria-label={label+' · '+(faces.style(c).alias||c.name)}
     aria-haspopup="dialog" onClick={()=>node?setEditNode(node.id):onManage(c.id)}>
     {node?<Pencil size={14}/>:<Settings2 size={14}/>}
   </button>
 }:undefined
 const creditTile=(c:BoardCard)=>{
   const r=c.reward,v=r&&visual(r)
   const title=v?.card||c.name
   const face=faces.style(c)
   const solo=standalone(c)
   const plan=solo?c.product?.plan:undefined
   return <article key={c.id} className={'ah-credit ah-'+skin} style={surface(view.tone(c),baseColor(c),!!face.custom)} data-cm-id={c.id}>
    {!solo&&<SyncDot sync={c.sync}/>}<PaintButton card={c} edit={faces.edit}/>
    <CardLast4 value={last4(c)}/>
    {!hidden&&editButton?.(c)}
    {p.integrated&&!hidden&&r&&<button type="button" className="cm-paint fm-setup" title="设置开卡奖励" aria-label={c.name+' 设置开卡奖励'} onClick={()=>open({kind:'setup',row:rows.find(x=>x.accountId===c.id)})}><Gift size={14}/></button>}
    <button className="ah-upper" onClick={()=>openCard(c)} title={c.name+' · '+(solo?'未关联记账账户':syncTitle(c.sync))}>
     <span className="ah-name"><CardName name={face.alias||title}/><small>{isClosed(c)?'已关卡':solo?'信用卡'+(plan?' · '+plan:''):skin==='art'?(c.name!==title?c.name:v?.program||'信用卡'):('信用卡'+(c.name!==title?' · '+c.name:r?.unit?' · '+v?.program:''))}</small>
      <span className="ah-face"><Artwork card={c} image={face.custom} name={face.alias} tone={view.tone(c)} picture={picture(c)}/></span></span>
     <span className="ah-pair"><span>当前欠款 <strong className="ah-red">{fmt(solo?null:c.amounts.debtCents)}</strong></span>
      <span>可用额度 <b className="ah-yellow">{fmt(solo?null:c.amounts.availableCents)}</b></span></span>
     {solo?<span className="ah-bill"><CalendarDays/>{schedule(c)}</span>:
     <span className="ah-bill"><CalendarDays/>{c.date&&c.due!==0?short(c.date)+' ':''}{c.due?'应还':c.billNote}{!!c.due&&<b className="ah-red">{fmt(c.due)}</b>}<i/>账单<ChevronRight/></span>}
    </button>
    {solo?<button type="button" className="ah-perk" onClick={()=>openCard(c)}>
      <CreditCard/><b>卡片资料</b><i/><small>未关联记账账户</small><ChevronRight/>
    </button>:<button className="ah-perk"  onClick={()=>r?.unit?journal(c.id):c.cashback?detail(c.id,true):r?open({kind:'setup',row:r}):detail(c.id)}>
     <Coins/><b>{r?.unit?rewardText(r):c.cashback?fmt(c.cashback):r?'登记奖励':'账户明细'}</b><i/>
     <small>{r?.unit?(r.added&&!hidden?start===end?(end===today?'今日 ':'当日 ')+(r.added>0?'+':'')+formatReward(r.added,r.unit):'本期 '+(r.added>0?'+':'')+formatReward(r.added,r.unit):'变动明细'):c.cashback?'本月返现':''}</small><ChevronRight/>
    </button>}
   </article>
 }
 const visibleCredit=shown.filter(a=>a.credit),visibleCash=shown.filter(a=>!a.credit)
 const size=creditLayout.cols==='mixed'?(visibleCredit.length>4?'five':'four'):creditLayout.cols
 const ticketsOnly=scope==='tickets'
 const extra=rows.filter(r=>!data.some(a=>a.id===r.accountId)&&r.unit)
 return <div className="hk-assets">
   <section className="ah-stats ah-panel">
    <button onClick={onBalances}><Wallet/>卡片净资产<strong className={net!=null&&net<0?'ah-red':'ah-mint'}>{fmt(net)}</strong>
     <small>{cash.missing+debt.missing?cash.missing+debt.missing+' 个账户金额待补':'现金资产 − 信用卡欠款'}</small></button>
    <button onClick={()=>selectScope('cash')}><Landmark/>{cash.missing?'已知现金资产':'现金总资产'}<strong>{fmt(cash.total)}</strong>
     <small>{debit.length} {wall.some(c=>standalone(c)&&!c.credit)?'个记账账户':'个账户'}{cash.missing?' · '+cash.missing+' 个待补':''}</small></button>
    <button onClick={()=>selectScope('credit')}><CreditCard/>{debt.missing?'已知信用卡欠款':'信用卡总欠款'}<strong className="ah-red">{fmt(debt.total)}</strong>
     <small>{credit.length} {wall.some(c=>standalone(c)&&c.credit)?'张已记账信用卡':'张信用卡'}{debt.missing?' · '+debt.missing+' 张待补':''}</small></button>
    <button onClick={()=>selectScope('due')}><CalendarDays/>账单剩余应还<strong className="ah-red">{fmt(bill.total)}</strong>
     <small>{dueCount} 张待还{bill.missing?' · '+bill.missing+' 张账单待补':''}</small></button>
   </section>
   <div className="ah-layout"><main className="ah-panel ah-board">
    <header className="ah-top"><h2>{p.integrated?'我的卡夹':'资产总览'}</h2><small>{today.replaceAll('-','/')}</small>{privacy}<i/>{!ticketsOnly&&shown.length>0&&<button onClick={()=>faces.edit(visibleCredit[0]||visibleCash[0])}><PaletteIcon/>卡面与配色</button>}
      {p.integrated?<button className="ah-main" onClick={onAdd}><Plus/>添加卡片</button>:<><button onClick={()=>journal()}><ReceiptText/>积分与里程明细</button>{create}</>}</header>
    <div className="ah-tools">
     <div className="ah-switch">{categories.map(([k,v])=><button key={k} aria-pressed={scope===k} onClick={()=>selectScope(k)}>{v} <small>{k==='tickets'?live.length:wall.filter(a=>subset(a,k)).length}</small></button>)}</div>
     {!ticketsOnly&&<><i/><div className="ah-switch">{[['float','实卡聚焦'],['art','全景卡面']].map(([k,v])=><button key={k} aria-pressed={skin===k} onClick={()=>{setSkin(k);remember(key,k)}}>
       {k==='float'?<CreditCard/>:<Layers/>}{v}</button>)}</div>
     <label><Search/><input type="search" placeholder="搜索账户或积分" value={query} onChange={e=>search(e.target.value)}/></label>
     <select value={group} aria-label="权益类型" onChange={e=>setGroup(e.target.value)}>{Object.entries(groupNames).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
     </>}
    </div>
    {ticketsOnly?tickets:<>
    {editing&&<Palette key={editing.id} card={editing} faces={faces} cards={wall}/>}
    {visibleCredit.length>0&&<CreditArea key={key} storageKey={key+'.credit'} today={today}
      accounts={wall.filter(a=>a.credit)} visible={visibleCredit} columns={size} columnPicker={creditLayout.picker}
      name={a=>faces.style(a).alias?.trim()||(a.reward&&visual(a.reward).card)||a.name} tile={creditTile}/>}
    {visibleCash.length>0&&<DebitArea view={view} visible={visibleCash} cols={debitLayout.cols} columnPicker={debitLayout.picker} detail={openCard} last4={last4} editButton={editButton} picture={picture}/>}
    {!shown.length&&<p>{scope==='all'&&wall.length>0&&wall.every(a=>p.integrated?.hiddenCards?.has(a.id))
      ?'卡片已收起，可在卡片管理中恢复。'
      :<>{wall.length?'没有符合条件的卡片或账户':'还没有卡片或账户'}　{wall.length>0&&<button onClick={()=>selectScope('all')}>清除筛选</button>}</>}</p>}
    {!p.integrated&&scope==='all'&&extra.length>0&&<section><header className="ah-heading"><Coins/><h3>其他奖励账户</h3><i/></header>
     <div className="ah-tools">{extra.filter(r=>(group==='all'||visual(r).group===group)&&[r.name,r.unit].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map(r=>
       <button key={r.accountId} onClick={()=>journal(r.accountId)}>{r.name}　{rewardText(r)} <ChevronRight/></button>)}</div></section>}
    </>}
    {!p.integrated&&<footer className="ah-tools"><small>奖励与资金余额分别统计。</small><i/>{settings}<button onClick={onAdd}><Plus/>添加卡片</button></footer>}
   </main><aside>
    <section className="ah-panel"><header><CalendarDays/><h3>还款日历</h3><i/><button className="ah-light" onClick={()=>selectScope('due')}>{agenda.length} 张<ChevronRight/></button></header>
     {agenda.map(a=><button key={a.id} className="ah-side" onClick={()=>detail(a.id)}>
       <time>{a.date?short(a.date):a.account.repaymentDay?a.account.repaymentDay+' 日':'待补'}</time><span>{a.reward?visual(a.reward).card:a.name}<small>{a.billNote}</small></span>
       <b className="ah-red">{fmt(a.due)}</b></button>)}
     {!agenda.length&&<p>{bill.missing?'暂无可用还款日期，账单待补。':'暂无待还账单'}</p>}
    </section>
    {!p.integrated&&!ticketsOnly&&scope!=='credit'&&scope!=='due'&&debit.length>0&&<DebitAside view={view} visible={visibleCash}/>}
    {p.integrated?p.integrated.side:<section className="ah-panel pv-asidebook">
     <header><BookOpenText/><h3>余额与负债</h3></header>
     <div className="pv-numbers"><span>{cash.missing?'已知余额':'当前余额'}<b className="ah-mint">{fmt(cash.total)}</b></span>
      <span>{debt.missing?'已知信用卡欠款':'信用卡欠款'}<b className="ah-red">{fmt(debt.total)}</b></span></div>
    </section>}
   </aside></div>
   {!hidden&&currentEdit&&<WalletProfileDialog key={currentEdit.id} user={user} node={currentEdit} onClose={()=>setEditNode(undefined)}/>}
 </div>
}

