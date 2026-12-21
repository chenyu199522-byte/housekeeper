import WheelInput from './date/WheelInput';
import React,{useMemo,useState,useRef} from 'react'
import {ArrowUpRight,Check,ChevronDown,Coins,Gift,Hotel,Plane,Plus,Search,Settings2,X} from 'lucide-react'
import {db} from '../services/db'
import type {User,Transaction} from '../types'
import type {AssetFlowMode} from '../services/assetFlow'
import type {BankSpendingRow} from '../services/financeBankSpending'
import {validDate} from '../services/localDate'
import {assertCardNamePrivate} from '../services/cardDisplayName'
import {formatReward,rewardBook,rewardRows,type RewardBook,type RewardRow,type Certificate,type Adjustment} from '../services/rewardAssets'
import ModalPortal from './ModalPortal'
import {WalletArt} from './WalletArt'
import './reward-assets.css'
import {AssetHome,type AssetTools} from './AssetHome'
import {RewardDashboard} from './RewardDashboard'

type Props=AssetTools & {key?:number;focusId?:string;user:User;transactions:Transaction[];bankSpending?:readonly BankSpendingRow[];start:string;end:string;today:string;mode:AssetFlowMode;onSelect:(id:string)=>void}
export type Editor={kind:'sync';row:RewardRow}|{kind:'setup';row?:RewardRow}|{kind:'entry';debit?:boolean;row:RewardRow;entry?:Adjustment}|{kind:'voucher';voucher?:Certificate}
const periods={day:'今日',week:'本周',month:'本月',year:'本年'}
const money=(n:number)=>formatReward(n/100,'USD')
const label=(r:RewardRow)=>r.unit==='USD'?'现金奖励':r.unit||'未登记'
const signed=(n:number,u:string)=>(n>0?'+':'')+formatReward(n,u)
function numValue(value:string){
 const result=Number(value)
 if(!value.trim()||!Number.isFinite(result)||result<0||result>9999999999||Math.abs(result*100-Math.round(result*100))>0.0001)throw Error('请填写非负数，最多保留两位小数。')
 return result
}
export function RewardAssets({focusId,user,transactions,bankSpending,start,end,today,mode,onSelect,...tools}:Props){
 const rows=useMemo(()=>rewardRows(user,transactions,start,end,today,bankSpending),[user,transactions,start,end,today,bankSpending])
 const term=start<=today&&end>=today?periods[mode]:{day:'当日',week:'该周',month:'该月',year:'该年'}[mode]
 const [summary,setSummary]=useState(false)
 const [editor,edit]=useState<Editor>()
 const [search,find]=useState('')
 const [filter,setFilter]=useState('全部')
 const [failure,notice]=useState('')
 const [busy,setBusy]=useState(false)
 const pending=useRef(false)
 const book=rewardBook(user)
 const choices=['全部','积分','里程','现金奖励','未登记']
 const shown=rows.filter(r=>(filter==='全部'||(r.unit&&r.unit!=='USD'&&!/里程|miles/i.test(r.unit)?'积分':/里程|miles/i.test(r.unit)?'里程':label(r))===filter)&&
   (r.name+' '+label(r)).toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>Number(!!b.unit)-Number(!!a.unit))
 const vouchers=[...book.vouchers].sort((a,b)=>Number(!!a.used||a.expires<today)-Number(!!b.used||b.expires<today)||a.expires.localeCompare(b.expires))
 const open=(e:Editor)=>{notice('');edit(e)}
 const close=()=>{if(!pending.current){edit(undefined);notice('')}}
 const save=async(change:(b:RewardBook)=>void)=>{
   if(pending.current)return
   pending.current=true;setBusy(true);notice('')
   try{
     await db.profile.updateSettings(user.id,previous=>{
       const current=rewardBook(previous)
       if(JSON.stringify(current)!==JSON.stringify(book))throw Error('奖励资料已变更，请关闭后重试。')
       change(current)
       return {rewardAssets:current}
     })
     window.dispatchEvent(new Event('katanos:profile-changed'))
     edit(undefined)
   }catch(e){notice(e instanceof Error?e.message:'未能保存，请重试。')}
   finally{pending.current=false;setBusy(false)}
 }
 function submit(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault()
   if(!editor)return
   const data=new FormData(e.currentTarget)
   const get=(name:string)=>String(data.get(name)??'').trim()
   const amount=(name:string)=>numValue(get(name))
   const date=(name:string)=>{
     const v=get(name);if(!validDate(v))throw Error('请检查日期。');return v
   }
   void save(b=>{
     if(editor.kind==='sync'){
       const r=editor.row
       const balance=amount('balance')
       const delta=Math.round((balance-r.balance)*100)/100
       let a=b.accounts.find(x=>x.accountId===r.accountId)
       if(!a){a={accountId:r.accountId,unit:r.unit};b.accounts.push(a)}
       a.corrections=[...(a.corrections??[]),{date:today,delta,balance}]
     }else if(editor.kind==='voucher'){
       const name=get('name'),expires=date('expires')
       if(!name)throw Error('请填写房券名称。')
       assertCardNamePrivate(name)
       const id=editor.voucher?.id??crypto.randomUUID()
       b.vouchers=b.vouchers.filter(v=>v.id!==id)
       b.vouchers.push({name,expires,id,used:editor.voucher?.used})
     }else if(editor.kind==='entry'){
       const id=editor.entry?.id??crypto.randomUUID(),accountId=editor.row.accountId
       const n=amount('amount'),on=date('date')
       if(!n||on>today)throw Error('请填写实际发生的日期和大于零的数额。')
       b.changes=b.changes.filter(x=>x.id!==id)
       b.changes.push({id,accountId,date:on,amount:get('type')==='debit'?-n:n,note:get('note'),kind:get('type')==='spend'?'spend':'extra',estimated:get('type')!=='debit'&&!!get('estimate')})
     }else{
       const r=editor.row
       const accountId=r?.accountId??'program:'+crypto.randomUUID()
       const unit=get('unit'),name=get('name')
       if(!unit||((!r||r.manual)&&!name))throw Error('请填写名称和奖励单位。')
       assertCardNamePrivate(name+' '+unit)
       const old=b.accounts.find(a=>a.accountId===accountId)
       const program=get('program'),title=get('title')
       if(program)assertCardNamePrivate(program)
       if(title)assertCardNamePrivate(title)
       if(r?.unit&&unit!==r.unit&&(old?.corrections?.length||old?.calibrations?.length||old?.opening))throw Error('已有余额记录，请保持原单位或另建奖励账户。')
       if(r?.unit&&unit!==r.unit&&b.changes.some(x=>x.accountId===accountId))throw Error('已有补录记录，请保持原单位或另建奖励账户。')
       const opening=get('amount')?{amount:amount('amount'),date:date('date')}:undefined
       if(opening&&opening.date>today)throw Error('期初日期不能晚于今天。')
       const target=get('track')?{start:date('start'),deadline:date('deadline'),goalCents:Math.round(amount('goal')*100),priorCents:Math.round(amount('prior')*100),reward:get('reward'),received:!!get('received')}:undefined
       if(target&&(!target.goalCents||target.start>target.deadline))throw Error('请检查目标金额和开卡奖励的起止日期。')
       const calibrations=old?.opening&&(old.opening.amount!==opening?.amount||old.opening.date!==opening?.date)
         ?[...(old.calibrations??[]),old.opening]:old?.calibrations
       const next={...old,accountId,unit,opening,target,program,title,calibrations,
          group:(get('group')||undefined) as NonNullable<typeof old>['group'],...(!r||r.manual?{label:name}:{})}
       if(old)Object.assign(old,next)
       else b.accounts.push(next)
     }
   })
 }
 return <>
 <AssetHome {...tools} busy={busy} failure={editor?'':failure}
   toggle={v=>void save(b=>{b.vouchers=b.vouchers.map(x=>x.id===v.id?{...x,used:v.used?undefined:today}:x)})} focusId={focusId} user={user} transactions={transactions} today={today} start={start} end={end} rows={rows} book={book} vouchers={vouchers} open={open} onSelect={onSelect}>
 {summary?<div className="ra-panel">
   <section className="ra-main">
    <header><div><h2><Coins/>积分与里程</h2><p>余额截至 {today}{start!==today||end!==today?' · 变动 '+start+(end!==start?' 至 '+end:''):''}</p></div>
     <button onClick={()=>setSummary(false)}>返回卡片视图</button><button className="ra-primary" onClick={()=>open({kind:'setup'})}><Plus/>添加奖励账户</button></header>
    <div className="ra-tools">
     <div role="group" aria-label="奖励类型">{choices.map(c=><button key={c} aria-pressed={c===filter} onClick={()=>setFilter(c)}>{c}</button>)}</div>
     <label><Search/><input type="search" aria-label="搜索奖励账户" placeholder="搜卡名或奖励单位" value={search} onChange={e=>find(e.target.value)}/></label>
    </div>
    <div className="ra-head ra-grid"><span>卡片与奖励账户</span><span>当前余额</span><span>{term}新增</span><span>{term}兑换</span><span>管理</span></div>
    {shown.map(r=><article className="ra-grid" key={r.accountId} data-unit={r.unit}>
     <button className="ra-identity" onClick={()=>r.manual?open({kind:'setup',row:r}):onSelect(r.accountId)}>
      {r.manual?<span className="ra-emblem">{/里程|miles/i.test(r.unit)?<Plane/>:<Gift/>}</span>:<WalletArt small name={r.name} credit={user.financeAccounts?.find(a=>a.id===r.accountId)?.accountType==='credit'} product={r.auto==='MR'?'amex':r.auto==='UR'?'sapphire':undefined}/>}
      <span><b>{r.name} <ArrowUpRight/></b><small>{r.auto?'消费自动估算':r.unit?'手动登记':'设置奖励单位和起始余额'}</small></span>
     </button>
     <div className="ra-value" data-caption="当前余额"><b>{r.known||r.balance?formatReward(r.balance,r.unit):'—'}</b>
       {r.estimated!==0?<small>{r.known?'含估算 ':'估算 '}{formatReward(r.estimated,r.unit)}</small>:!r.known&&r.unit?<small>未设期初余额</small>:null}</div>
     <div className="ra-plus" data-caption="新增">{r.unit?signed(r.added,r.unit):'—'}</div>
     <div data-caption="兑换">{r.unit?formatReward(r.redeemed,r.unit):'—'}</div>
     <div className="ra-controls">
       {r.unit&&<button onClick={()=>open({kind:'entry',row:r})}>补录</button>}
       <button aria-label={r.name+' 设置'} title="余额与开卡奖励" onClick={()=>open({kind:'setup',row:r})}><Settings2/>{!r.unit&&'设置'}</button>
     </div>
    </article>)}
    {!shown.length&&<p className="ra-empty">{rows.length?'没有匹配的奖励账户。':'添加奖励账户，或在收支流向里添加卡片。'}</p>}
    <p className="ra-hint">各账户分别计量。消费估算随账本更新，未识别的消费不计分。补录、兑换和房券均不改变现金收支。</p>
   </section>
   <aside>
    <section><header><h2><Hotel/>房券</h2><button onClick={()=>open({kind:'voucher'})}><Plus/>添加房券</button></header>
     {!vouchers.length&&<p className="ra-empty">登记可用房券和到期日。</p>}
     {vouchers.map(v=><div className="ra-ticket" key={v.id} data-out={!!v.used||v.expires<today}>
      <button className="ra-ticket-name" onClick={()=>open({kind:'voucher',voucher:v})}><b>{v.name}</b><small>{v.used?'已使用 · '+v.used:v.expires+(v.expires<today?' 已过期':' 到期')}</small></button>
      {(v.used||v.expires>=today)&&<button disabled={busy} onClick={()=>void save(b=>{b.vouchers=b.vouchers.map(x=>x.id===v.id?{...x,used:v.used?undefined:today}:x)})}>{v.used?'撤销使用':'标记使用'}</button>}
     </div>)}
    </section>
    <section><header><h2><Gift/>补录与兑换</h2><small>所选周期</small></header>
     {book.changes.filter(x=>x.date>=start&&x.date<=end&&rows.some(r=>r.accountId===x.accountId)).sort((a,b)=>b.date.localeCompare(a.date)).map(x=>{
       const r=rows.find(y=>y.accountId===x.accountId)!
       return <button className="ra-log" key={x.id} onClick={()=>open({kind:'entry',row:r,entry:x})}><span><b>{r.name}</b><small>{x.date} · {x.note||(x.amount<0?'兑换':'补录')}</small></span><strong data-minus={x.amount<0}>{signed(x.amount,r.unit)}</strong></button>
     })}
     {!book.changes.some(x=>x.date>=start&&x.date<=end&&rows.some(r=>r.accountId===x.accountId))&&<p className="ra-empty">本期暂无补录或兑换记录。</p>}
    </section>
    {!editor&&failure&&<p role="alert">{failure}</p>}
   </aside>
 </div>:<RewardDashboard rows={rows} focusId={focusId} book={book} term={term} vouchers={vouchers}
   start={start} end={end} today={today} open={open} save={save} busy={busy} onSelect={onSelect}
   summary={()=>setSummary(true)} failure={editor?'':failure}/>}
 </AssetHome>
   <ModalPortal onEscape={close}>{editor&&<div className="ra-shade"><form role="dialog" aria-modal="true" aria-labelledby="ra-title" className="ra-dialog" data-hk-modal-focus tabIndex={-1} onSubmit={submit}>
     <header><h2 id="ra-title">{editor.kind==='setup'?(editor.row?.name??'添加奖励账户'):editor.kind==='sync'?'校准余额':editor.kind==='entry'?editor.row.name+' · '+label(editor.row):'房券'}</h2><button type="button" aria-label="关闭" onClick={close}><X/></button></header>
     {editor.kind==='setup'?<Setup row={editor.row} today={today} book={book}/>:editor.kind==='sync'?<>
       <p>{editor.row.name}　当前余额 {formatReward(editor.row.balance,editor.row.unit)}</p>
       <label>实际余额（{editor.row.unit}）<input type="number" step="0.01" min="0" name="balance" required/></label>
       <p>按今天的实际余额校准，保留此前变动，不计入新增、兑换或现金收入。</p>
     </>:editor.kind==='entry'?<>
       <label>变动类型<select name="type" defaultValue={editor.debit||(editor.entry?.amount??0)<0?'debit':editor.entry?.kind==='spend'?'spend':'credit'}><option value="credit">额外获得</option><option value="spend">消费奖励</option><option value="debit">兑换或扣减</option></select></label>
       <div className="ra-pair"><label>数额<input name="amount" type="number" min="0.01" step="0.01" required defaultValue={editor.entry?Math.abs(editor.entry.amount):''}/></label>
       <label>发生日期<WheelInput name="date" type="date" required max={today} defaultValue={editor.entry?.date??today}/></label></div>
       <label>备注<input name="note" maxLength={100} defaultValue={editor.entry?.note} placeholder="例如，开卡奖励到账"/></label>
       {!editor.debit&&<label className="ra-track"><input name="estimate" type="checkbox" defaultChecked={editor.entry?.estimated}/>预估，尚未到账</label>}
       <p>已估算的消费无需重复补录。{editor.row.opening?'早于 '+editor.row.opening.date+' 的变动只计入历史。':''}</p>
     </>:<>
       <label>房券名称<input name="name" required maxLength={65} defaultValue={editor.voucher?.name} placeholder="酒店或会员计划"/></label>
       <label>有效期至<WheelInput name="expires" type="date" required defaultValue={editor.voucher?.expires}/></label>
     </>}
     {failure&&<p role="alert">{failure}</p>}
     <footer>
      {editor.kind==='entry'&&editor.entry&&<Remove disabled={busy} onRemove={()=>void save(b=>{b.changes=b.changes.filter(x=>x.id!==editor.entry!.id)})}/>}
      {editor.kind==='voucher'&&editor.voucher&&<Remove disabled={busy} onRemove={()=>void save(b=>{b.vouchers=b.vouchers.filter(x=>x.id!==editor.voucher!.id)})}/>}
      {editor.kind==='setup'&&editor.row?.manual&&<Remove disabled={busy} onRemove={()=>void save(b=>{b.accounts=b.accounts.filter(a=>a.accountId!==editor.row!.accountId);b.changes=b.changes.filter(x=>x.accountId!==editor.row!.accountId)})} extra="及其补录"/>}
      <button type="button" onClick={close} disabled={busy}>取消</button>
      <button className="ra-primary" disabled={busy}><Check/>保存</button>
     </footer>
   </form></div>}</ModalPortal>
 </>
}
function Remove({onRemove,disabled,extra=''}:{onRemove:()=>void;disabled:boolean;extra?:string}){
 const [confirm,ask]=useState(false)
 return <button type="button" className="ra-remove" disabled={disabled} onClick={()=>confirm?onRemove():ask(true)}>{confirm?'确认删除'+extra:'删除'}</button>
}
function Setup({row:r,today,book}:{row?:RewardRow;today:string;book:RewardBook}){
 const a=book.accounts.find(x=>x.accountId===r?.accountId)
 const t=r?.target
 const [track,show]=useState(!!t)
 return <>
   {(!r||r.manual)&&<label>奖励账户名称<input name="name" required maxLength={48} defaultValue={r?.name} placeholder="例如，航空会员账户"/></label>}
   {r&&!r.manual&&<label>显示名称<input name="title" defaultValue={a?.title} maxLength={48} placeholder={r.name}/></label>}
   <div className="ra-pair"><label>奖励类别<select name="group" defaultValue={a?.group||''}><option value="">自动识别</option><option value="bank">银行积分</option><option value="air">旅行里程</option><option value="hotel">酒店积分</option></select></label>
   <label>计划名称<input name="program" maxLength={55} defaultValue={a?.program} placeholder="选填"/></label></div>
   <label>奖励单位<input name="unit" list="ra-units" required maxLength={12} defaultValue={r?.unit||'积分'} placeholder="积分、里程、MR、UR、USD"/></label>
   <datalist id="ra-units">{['积分','里程','MR','UR','TY','USD'].map(u=><option key={u}>{u}</option>)}</datalist>
   <div className="ra-pair"><label>期初余额<input type="number" name="amount" min="0" step="0.01" defaultValue={r?.opening?.amount} placeholder="未登记"/></label>
   <label>期初日期<WheelInput type="date" name="date" max={today} defaultValue={r?.opening?.date??today}/></label></div>
   <p>填写这一天开始前的余额。当天起的补录和可识别的消费积分会继续累加。现金奖励请用 USD。{r?.auto?'此卡自动估算单位为 '+r.auto+'。':''}</p>
   {r&&!r.manual&&<><label className="ra-track"><input type="checkbox" name="track" checked={track} onChange={e=>show(e.target.checked)}/>跟踪开卡消费奖励<ChevronDown/></label>
    {track&&<>
     <div className="ra-pair"><label>从此日累计<WheelInput type="date" name="start" required defaultValue={t?.start??today}/></label>
     <label>截止日期<WheelInput type="date" name="deadline" required defaultValue={t?.deadline}/></label></div>
     <div className="ra-pair"><label>消费目标（$）<input type="number" name="goal" required min=".01" step=".01" defaultValue={t?t.goalCents/100:''}/></label>
     <label>此前合格消费（$）<input type="number" name="prior" required min="0" step=".01" defaultValue={(t?.priorCents??0)/100}/></label></div>
     <label>奖励内容<input name="reward" maxLength={55} defaultValue={t?.reward} placeholder="例如，60,000 MR"/></label>
     <label className="ra-track"><input type="checkbox" name="received" defaultChecked={t?.received}/>开卡奖励已到账</label>
     <p>{t?'已累计 '+money(r.spentCents)+(r.spentCents>=t.goalCents?' · 已达标':today>t.deadline?' · 已到期':'')+'。':''}按登记消费估算，起始日前已完成的部分可填在「此前合格消费」。达标后自动收起，奖励到账后再补录。</p>
    </>}</>}
 </>
}
