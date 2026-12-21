import WheelInput from '../date/WheelInput';
import React,{useState,useMemo,useRef,useEffect} from 'react'
import {Plus,ArrowUpRight,Scale,Plane,Hotel,ChevronRight,Search,History,Check,Landmark,Link2,Pencil,Trash2,CalendarClock,UserRound,FileSearch,Clock3} from 'lucide-react'
import type {User,Transaction} from '../../types'
import type {BankSpendingRow} from '../../services/financeBankSpending'
import {db} from '../../services/db'
import {rewardBook,rewardRows,rewardTotals,type RewardBook} from '../../services/rewardAssets'
import {groups,catalog,pointAccounts,editMember,linkChoices,changePoints,roundPoints,type PointAccount,type MemberInput} from '../../services/pointsCenter'
import {Modal,Thumb,num,Saving} from './ui'
import {MemberForm} from './MemberForm'
import {PartnerRewards} from './PartnerRewards'
import {isPartnerLinked} from '../../services/uberPartners'
import './points.css'

type Props={
 user:User;transactions:Transaction[];bankSpending?:readonly BankSpendingRow[]
 today:string;hidden:boolean;focusId?:string;onSelect:(accountId:string)=>void
}
type Popup={kind:'add'|'edit'|'adjust'|'earn'|'redeem'|'remove'|'partners';group?:string;entryId?:string;snapshot:string}
const labels={earn:'补录',redeem:'兑换',adjust:'校准'}
const kinds={earn:'获得',redeem:'兑换',adjust:'校准'}
const pretty=(n:number,u:string)=>num(n)+' '+u

const date=(v:string)=>v?.replaceAll('-','/')

const tone=(r:any)=>({'--pc':r.color||({hotel:'#acb4fc',bank:'#72c6f5',air:'#70d8cc'}[r.group])} as React.CSSProperties)

function Etch({group,index}:any){
 const series=Array.from({length:24},(_,i)=>i)
 return <svg viewBox="0 0 200 130" aria-hidden="true" className="rp-etch" fill="none" stroke="currentColor">
 {group==='bank'?<g strokeWidth=".85" transform={'translate('+(index%2?-14:0)+' 0)'}>
 {series.map(i=><path key={i} d={'M'+(i*5-5)+' 151 Q '+(100+i*2)+' '+(130-i*3)+' '+(88+i*3.5)+' 60 T '+(181+i*6)+' -13'}/>)}
 </g>:group==='hotel'?<g strokeWidth="1">
 <path d="M31 131V97l19-8v42M50 89l10 5V131M116 132V27l25-12 22 14v103M141 15v117M170 133V66l17-8 10 6v68M187 58v72M65 132V64l23-12 21 10v70M88 53v77M122 24V15l18-8 15 10v6M132 11V7l7-4 9 6v3"/>
 {series.slice(0,14).map(i=><path key={i} transform={'translate(0 '+(7*i)+')'} d={'M120 36l17 -8m8 0 14 9'+(i<9?'M69 70l15-8m8 1 12 6':'')}/>)}
 <path d="M72 61v-9l14-6 14 6v6M84 46V32M136 8V0"/>
 </g>:<g strokeWidth=".88">
 {series.slice(0,9).map(i=><path key={i} d={'M'+(-10+i*23)+' 147Q '+(73+i*12)+' 67 172 62'}/>)}
 <path d="M25 146 A122 102 0 0 1 223 87M40 147A130 112 0 0 1 214 80M64 148A129 120 0 0 1 212 79M60 80L136 128M37 104L113 149M96 66L166 124M136 62L193 119"/>
 <path d="M5 97 Q71 33 139 37" strokeDasharray="4 5" strokeWidth="2"/>
 <path fill="currentColor" stroke="none" d="M180 31q7 1 6 4t-7 3h-10l-13 17-6 1 7-18-12-1-6 6-4-1 4-8-4-9 4-1 6 7 12-1-7-18 6 1 13 17z" transform="rotate(-8 154 33)"/>
 </g>}
 </svg>
}


export function PointsCenter({user,transactions,bankSpending,today,hidden,focusId,onSelect:openCard}:Props){
 const book=rewardBook(user)
 const original=useMemo(()=>rewardRows(user,transactions,'1900-01-01',today,today,bankSpending),[user,transactions,bankSpending,today])
 const rows=useMemo(()=>pointAccounts(user,original),[user,original])
 const month=today.slice(0,7)
 const until=(v:string)=>v?Math.floor((Date.parse(v)-Date.parse(today))/86400000):Infinity
const deadline=(r:any)=>until(r.expires)<0?'已到期':until(r.expires)===0?'今天到期':until(r.expires)<=90?'还剩 '+until(r.expires)+' 天':''

 const [selected,pick]=useState(focusId||''),[scope,choose]=useState('all'),[query,search]=useState('')
 const [overlay,show]=useState<Popup|null>(null),[error,fail]=useState(''),[filter,setFilter]=useState('all')
 const [redeemAmount,setRedeemAmount]=useState(0)
 const [narrow,setNarrow]=useState(false),[inspecting,inspect]=useState(!!focusId)
 const [limit,more]=useState(50)
 const host=useRef<HTMLDivElement>(null),pending=useRef(false),[busy,setBusy]=useState(false)
 useEffect(()=>{if(!host.current||typeof ResizeObserver==='undefined')return
   const obs=new ResizeObserver(([e])=>{if(e.contentRect.width>0)setNarrow(e.contentRect.width<966)})
   obs.observe(host.current)
   return()=>obs.disconnect()
 },[])
 useEffect(()=>{pick(focusId||'');choose('all');search('');inspect(!!focusId);setFilter('all')},[focusId,user.id])
 useEffect(()=>{if(hidden){show(null);fail('');search('')}},[hidden])
 useEffect(()=>{more(50)},[selected,scope,query,filter])
 const labelsByScope={all:'全部',card:'关联卡片',solo:'独立账户',soon:'到期提醒'}
 const matches=(r,k)=>k==='all'||(k==='card'&&r.links.length)||(k==='solo'&&!r.links.length)||(k==='soon'&&deadline(r))
 const find=(r:any)=>[r.title,r.unit,r.brand,r.alias,r.code,hidden?'':r.last4,r.tier,groups[r.group],...r.links.map(c=>c.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
 const list=rows.filter(r=>matches(r,scope)&&find(r))
 const ordered=['bank','hotel','air'].flatMap(k=>list.filter(x=>x.group===k))
 const r=ordered.find(x=>x.id===selected||x.links.some((c:any)=>c.id===selected))||ordered[0]
 
 const known=r?.points!=null
 const val=(n:number|null,u=r?.unit)=>hidden?'••••':n==null?'待校准':pretty(n,u)
 const hasHolds=!!r&&!hidden&&bankSpending?.some(x=>x.userId===user.id&&x.bankSpendingStatus==='pending'&&
   r.links.some(c=>c.row.auto&&c.id===x.assetAccountId))
 const events=r?.source.events??[]
 const monthly=rewardTotals(events.filter(e=>e.date.startsWith(month)))
 const logs=events.map(x=>({...x,posting:x.kind==='spend'&&!x.entryId,kind:x.kind==='calibrate'?'adjust':x.kind==='redeem'?'redeem':'earn'}))
 const table=logs.filter(x=>filter==='all'||x.kind===filter)
 function select(id:string){pick(id);setFilter('all');inspect(true)}
 function snapshot(kind:Popup['kind'],owner=user){
   if(kind==='partners')return JSON.stringify([owner.id,rewardBook(owner),today])
   return JSON.stringify([user.id,book,r?.id,r?.source.balance,r?.source.estimated,r?.unit,today])
 }
 function modal(kind:Popup['kind']|'',group?:string,entryId?:string){
   if(pending.current)return
   setRedeemAmount(0)
   fail('');show(kind?{kind,group,entryId,snapshot:snapshot(kind)}:null)
 }
 const close=()=>modal('')
 async function save(change:(b:RewardBook)=>void,after?:()=>void){
   if(pending.current||!overlay||hidden)return
   pending.current=true;setBusy(true);fail('')
   try{
     if(snapshot(overlay.kind)!==overlay.snapshot)throw Error('资料已变化，请重新打开后核对。')
     const saved=await db.profile.updateSettings(user.id,previous=>{
       const current=rewardBook(previous)
       if(JSON.stringify(current)!==JSON.stringify(book))throw Error('积分资料已变化，请重新打开后核对。')
       change(current)
       return {rewardAssets:current}
     })
     window.dispatchEvent(new Event('katanos:profile-changed'))
     show(overlay.kind==='partners'?{...overlay,snapshot:snapshot('partners',saved)}:null);after?.()
   }catch(e){fail(e instanceof Error?e.message:'保存失败，请重试。')}
   finally{pending.current=false;setBusy(false)}
 }
 const editor=overlay?.kind
 const editEntry=overlay?.entryId?book.changes.find(x=>x.accountId===r?.id&&x.id===overlay.entryId):undefined
 // This form can record a redemption already completed at the issuer. Do not
 // imply that the estimated share is available to spend at the issuer.
 const recordedDebit=editEntry?.amount<0?Math.abs(editEntry.amount):0
 const outsideEstimate=(n:number)=>editor==='redeem'&&r?.source.estimated>0&&
   roundPoints(n-recordedDebit)>Math.max(0,roundPoints(r.source.balance-r.source.estimated))
 const changeName=editEntry?'修改记录':labels[editor]
 function submit(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault()
   if(editor!=='adjust'&&editor!=='earn'&&editor!=='redeem')return
   const data=new FormData(e.currentTarget)
   const str=(key:string)=>String(data.get(key)??'').trim()
   const change={kind:editor,id:crypto.randomUUID(),amount:Number(str('amount')),date:str('date')||today,
     note:str('note'),entryId:overlay.entryId,estimated:!!str('estimate'),spend:!!str('spend')} as const
   if(outsideEstimate(change.amount)&&!str('checkedRedemption')){fail('请先和发卡行的兑换记录核对。');return}
   void save(b=>changePoints(b,r,change,today),()=>setFilter('all'))
 }
 function saveMember(data:MemberInput){
   const create=editor==='add',id=create?'program:'+crypto.randomUUID():r.id
   const input=create?data:{name:r.title,unit:r.unit,code:r.code,group:r.group,...data}
   void save(b=>editMember(b,id,input,today,create),()=>{select(id);search('');choose('all')})
 }
 function remove(){
   if(r.links.length||!r.manual||!r.id.startsWith('program:'))return
   void save(b=>{
     if(isPartnerLinked(b,r.id))throw Error('这个账户仍有平台奖励关联，请先在「平台奖励」中核对。')
     b.accounts=b.accounts.filter(a=>a.accountId!==r.id)
     b.changes=b.changes.filter(a=>a.accountId!==r.id)
   },()=>{pick('');inspect(false);setFilter('all')})
 }
 const standalone=(x:any)=>x.links.length===0
 function card(x:PointAccount,i:number){
  return <button key={x.id} className="rp-tile" style={tone(x)} title={x.title} aria-pressed={r===x} onClick={()=>select(x.id)}>
    <Etch group={x.group} index={i}/>
    <div className="rp-tile-head"><span className="rp-sign">{x.mark||x.title.slice(0,2)}</span>
    <span><b>{x.alias||x.title}</b><small>{x.alias?x.title:x.brand||groups[x.group]}{x.last4&&!hidden?' · •• '+x.last4:''}</small></span>
    {r===x&&<Check className="rp-picked"/>}</div>
    <div className="rp-tile-end"><strong>{hidden?'••••':x.points==null?'待校准':(x.source.estimated?'≈ ':'')+num(x.points)}{x.points!=null&&!hidden&&<small>{x.unit}</small>}</strong>
    {deadline(x)?<span className="gold"><Clock3/>{deadline(x)}</span>:<span>{standalone(x)?<UserRound/>:<Link2/>}{standalone(x)?'独立账户':x.links.length>1?x.links.length+' 张卡共享':'已关联'}</span>}</div>
  </button>
 }
 function group(k:string){
   const a=list.filter(x=>x.group===k)
   if(!a.length&&(query.trim()||scope!=='all'))return null
   const Icon={bank:Landmark,air:Plane,hotel:Hotel}[k]
   return <section key={k} className={'rp-section rp-'+k}><div className="rp-head"><h3><Icon/>{groups[k]}</h3><small>{a.length} 个账户</small><i/>
   {!!a.length&&<button className="link" disabled={hidden} onClick={()=>modal('add',k)} aria-label={'添加'+groups[k]}><Plus/>添加</button>}</div>
   {a.length?<div className="rp-gallery">{a.map(card)}</div>:<button className="rp-empty" disabled={hidden} onClick={()=>modal('add',k)}><span><Plus/>添加{groups[k]}账户</span><small>{catalog.filter(p=>p.group===k).map(p=>p.brand).join('　·　')}</small></button>}</section>
 }
 function details(){
   return <section style={tone(r)} className="rp-details">
     <div className="rp-info">
       <div className="rp-head"><span className="rp-sign">{r.mark||r.title.slice(0,2)}</span><div className="rp-id"><h3>{r.alias||r.title}</h3><small>{r.alias?r.title:r.brand||groups[r.group]}{r.last4&&!hidden?' · •••• '+r.last4:''}{r.tier?' · '+r.tier:''}</small></div><i/>
       <button disabled={hidden} className="icon" title="编辑账户资料" aria-label="编辑账户资料" onClick={()=>modal('edit')}><Pencil/></button>
       {r.manual&&!r.links.length&&(isPartnerLinked(book,r.id)
         ?<button disabled={hidden} className="icon" aria-label="管理平台奖励关联" title="有关联的平台奖励，暂不可移除" onClick={()=>modal('partners')}><Link2/></button>
         :<button disabled={hidden} className="icon" aria-label="移除独立账户" title="移除独立账户" onClick={()=>modal('remove')}><Trash2/></button>)}</div>
       <div className="rp-amounts"><div><small>{!hidden&&r.source.estimated?'预计余额':'当前余额'}</small><strong>{val(r.points)}</strong></div><div><small>本月获得</small><b className="mint">{val(monthly.added)}</b></div><div><small>本月兑换</small><b>{val(monthly.redeemed)}</b></div></div>
       {r.expires&&<div className={'rp-due '+(deadline(r)?'gold':'muted')}><CalendarClock/>到期日　{date(r.expires)}　{deadline(r)}</div>}
       {!!r.links.length&&<div className="rp-links"><small>{r.links.length>1?'共享余额 · 仅计一次':'关联卡片'}</small>{r.links.map((c:any)=><button key={c.id} className="link" onClick={()=>openCard(c.id)}><Thumb card={c}/>{c.name}{c.closed?' · 已关卡':''}<ChevronRight/></button>)}</div>}
       {r.source.estimated!==0&&!hidden&&<small className="rp-estimate">含预估 {val(r.source.estimated)}，以实际到账为准。</small>}
       {hasHolds&&<small className="rp-estimate">待入账消费暂不计分，入账后自动计入符合条件的积分。</small>}
       <div className="rp-actions">
       <button className="btn primary" disabled={hidden} onClick={()=>modal(known?'earn':'adjust')}>{known?<Plus/>:<Scale/>}{known?'补录':'校准余额'}</button>
       {known&&<><button className="btn" disabled={hidden||r.points<=0} onClick={()=>modal('redeem')}><ArrowUpRight/>兑换</button>
       <button className="btn" disabled={hidden} onClick={()=>modal('adjust')}><Scale/>校准余额</button></>}
       </div>
     </div>
     <div className="rp-records">
      <div className="rp-head"><h3><History/>变动明细</h3><i/><div className="seg slim">{Object.entries({all:'全部',...kinds}).map(([key,label])=><button key={key} className={filter===key?'on':''} onClick={()=>setFilter(key)}>{label}</button>)}</div></div>
      <div className="rp-log rp-legend"><span>日期与说明</span><span>状态</span><span>数量</span></div>

      {table.slice(0,limit).map(x=>{
       const inner=<><div><b>{x.entryId&&!hidden?x.note||x.name:x.name}</b><small>{date(x.date)} · {x.posting?(x.amount<0?'退款冲回':'消费已入账'):kinds[x.kind]}{x.kind==='adjust'?'至':''}</small></div>
       <span className={x.estimated?'gold':'muted'}>{x.estimated?'预估':x.kind==='adjust'?'余额':'已确认'}</span>
       <b className={x.kind==='adjust'?'blue':x.amount<0?'red':'mint'}>{hidden||x.kind==='adjust'?'':x.amount>0?'+':x.amount<0?'−':''}{val(Math.abs(x.amount))}</b></>
       return x.entryId&&!hidden?<button className="rp-log" title="修改这条记录" key={x.id} onClick={()=>modal(x.kind as Popup['kind'],undefined,x.entryId)}>{inner}</button>:<div className="rp-log" key={x.id}>{inner}</div>
      })}
      {limit<table.length&&<button className="link" onClick={()=>more(limit+50)}>加载更多</button>}
      {!table.length&&<p className="rp-blank">{known?'暂无相关变动':'先校准余额，再补录或兑换。'}</p>}
     </div>
   </section>
 }
 return <Saving.Provider value={{busy,error}}><div ref={host} className="hk-pts rp-page" data-narrow={narrow||undefined}>
  <div className="rp-toolbar">
   <div className="rp-head"><h2>积分与里程</h2>
    <div className="seg rp-scopes">{Object.entries(labelsByScope).map(([k,title])=><button className={scope===k?'on':''} key={k} onClick={()=>{choose(k);search('');setFilter('all')}}>{title}<small>{rows.filter(x=>matches(x,k)).length}</small></button>)}</div>
   </div>
   <div className="row"><label className="find"><Search/><input type="search" aria-label="搜索奖励账户" placeholder="搜索计划、卡名或会员尾号" value={query} onChange={e=>{search(e.target.value);setFilter('all')}}/></label>
    <button className="btn primary" disabled={hidden} onClick={()=>modal('add','hotel')}><Plus/>添加账户</button></div>
  </div>
  <PartnerRewards user={user} book={book} accounts={rows} transactions={transactions} bankSpending={bankSpending}
    today={today} hidden={hidden} open={editor==='partners'} onOpen={()=>modal('partners')} onClose={close}
    clearError={()=>fail('')} save={save}/>
  <div className="rp-layout"><div className="rp-collection">
  {['bank','hotel','air'].map(group)}
  {!list.length&&(scope!=='all'||query.trim())?<div className="rp-null"><FileSearch/>{query.trim()?'没有匹配的奖励账户':scope==='soon'?'暂无已到期或 90 天内到期的记录':'暂无此类账户'}<button className="link" onClick={()=>{search('');choose('all')}}>查看全部</button></div>:null}
  </div>
  {!narrow&&r&&<aside className="panel rp-aside">{details()}</aside>}
  {narrow&&r&&inspecting&&!editor&&<Modal title="账户详情" width={620} onClose={()=>inspect(false)}>{details()}</Modal>}
  </div>

  {(editor==='add'||editor==='edit'&&r)&&<MemberForm rows={rows} row={editor==='edit'?r:undefined} initialGroup={overlay.group}
    options={r?.manual?linkChoices(user,original,r):[]} onClose={close} onSave={saveMember}/>}
  {editor==='remove'&&r&&<Modal title="移除独立账户" width={420} onClose={close}><p>移除「{r.title}」及其积分余额和变动记录？此操作无法撤销。</p><div className="actions"><button className="btn" onClick={close}>取消</button><button className="btn red" onClick={remove}>确认移除</button></div></Modal>}
  {labels[editor]&&r&&<Modal title={changeName+' · '+r.title} onClose={close} width={440}>
   <form onSubmit={submit} className="rp-form">
    <p>{r.source.estimated?'预计余额':'当前余额'}　{val(r.points)}{r.links.length>1?' · '+r.links.length+' 张卡共享此余额':''}</p>
    <label className="field">{editor==='adjust'?'校准后的余额':labels[editor]+'数量'}（{r.unit}）
     <input required type="number" name="amount" min={editor==='adjust'?0:0.01} step="0.01" max="999999999999" placeholder="0" defaultValue={editEntry?Math.abs(editEntry.amount):undefined}
       onChange={editor==='redeem'?e=>{setRedeemAmount(e.target.valueAsNumber);fail('')}:undefined}/>
    </label>
    {outsideEstimate(redeemAmount)&&<div key={redeemAmount}>
      <small className="gold">余额含预估 {val(r.source.estimated)}。这里只登记已实际发生的兑换。</small>
      <label className="row"><input required type="checkbox" name="checkedRedemption"/>已核对发卡行的兑换记录</label>
    </div>}
    {editor!=='adjust'&&<label className="field">发生日期<WheelInput type="date" name="date" required min="1900-01-01" max={today} defaultValue={editEntry?.date||today}/></label>}
    {editor==='earn'&&<div className="row"><label><input type="checkbox" name="spend" defaultChecked={editEntry?.kind==='spend'}/> 消费积分</label><label><input type="checkbox" name="estimate" defaultChecked={editEntry?.estimated}/> 预估</label></div>}
    {editor!=='adjust'&&<label className="field">备注<input name="note" maxLength={120} placeholder="选填" defaultValue={editEntry?.note}/></label>}
    {editor==='adjust'&&<small>按当前余额计算差额，校准不计入本月获得或兑换。</small>}
    <div className="actions"><button className="btn" type="button" onClick={close}>取消</button><button type="submit" className="btn primary"><Check/>保存</button></div>
   </form></Modal>}
 </div></Saving.Provider>
}
