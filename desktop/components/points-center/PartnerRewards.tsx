import React,{useMemo,useState} from 'react'
import {ArrowLeft,Check,ChevronRight,Hotel,Link2,Plane,Power,ReceiptText,Settings2} from 'lucide-react'
import type {Transaction,User} from '../../types'
import type {BankSpendingRow} from '../../services/financeBankSpending'
import type {RewardBook} from '../../services/rewardAssets'
import type {PointAccount} from '../../services/pointsCenter'
import {
  currentRule, kinds, platforms, quotePartner, savePartnerReview, saveRule, uberPartnerLookup,
  type PartnerReview, type PartnerRule, type Platform, type RideKind, type UberAward,
} from '../../services/uberPartners'
import WheelInput from '../date/WheelInput'
import {Modal,num} from './ui'
import './partner-rewards.css'

type Save=(change:(book:RewardBook)=>void,after?:()=>void)=>Promise<void>
type Props={
  user:User; transactions:Transaction[]; bankSpending?:readonly BankSpendingRow[]
  book:RewardBook; accounts:PointAccount[]; today:string; hidden:boolean; open:boolean
  onOpen:()=>void; onClose:()=>void; clearError:()=>void; save:Save
}
const states={check:'待核对',pending:'待入账',estimate:'预估',credited:'已到账',excluded:'已排除'}
const price=(cents:number)=>'$'+(cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const name=(a:PointAccount)=>(a.alias||a.title)+(a.last4?' · '+a.last4:'')
const program=(id:string)=>id==='delta'?'达美航空':id==='marriott'?'万豪旅享家':''
function heading(rule:PartnerRule|undefined,accounts:PointAccount[]){
  if(!rule?.accountId)return '未启用'
  return program(rule.partner)||accounts.find(a=>a.id===rule.accountId)?.title||'请检查账户'
}

export function PartnerRewards(props:Props){
  const {book,today,user,transactions,bankSpending,hidden,open}=props
  const enabled=platforms.filter(p=>currentRule(book,p,today)?.accountId)
  const awards=useMemo(()=>hidden?[]:uberPartnerLookup(user,transactions,bankSpending??[],today).list,
    [hidden,user,transactions,bankSpending,today])
  const checks=awards.filter(a=>a.state==='check').length
  return <>
    <button className="pr-entry" type="button" disabled={hidden} onClick={props.onOpen} aria-label="平台奖励">
      <Link2/><strong>平台奖励</strong>
      <small>{hidden?'••••':enabled.length?enabled.join(' · '):'未启用'}</small>
      {!hidden&&checks>0&&<b>{checks} 笔待核对</b>}
      <span>{enabled.length?'管理':'设置'}<ChevronRight/></span>
    </button>
    {open&&!hidden&&<PartnerWindow {...props} awards={awards} checks={checks}/>}
  </>
}

function PartnerWindow({book,today,accounts,awards,checks,save,clearError,onClose}:Props&{awards:UberAward[];checks:number}){
  const [orders,setOrders]=useState(checks>0)
  const [platform,pick]=useState<Platform>('Uber')
  const [active,review]=useState<UberAward|null>(null)
  const [filter,setFilter]=useState<'all'|UberAward['state']>(checks?'check':'all')
  const [limit,more]=useState(30)
  const [notice,tell]=useState('')
  const filtered=awards.filter(a=>filter==='all'||a.state===filter)
  const current=currentRule(book,platform,today)
  function reset(){clearError();tell('')}
  function back(){reset();review(null)}
  return <Modal title="平台奖励" width={736} onClose={onClose}>
    <div className="pr-body">
      {active?<Review key={active.key} award={active} accounts={accounts}
        stale={!awards.some(a=>a.key===active.key&&JSON.stringify(a)===JSON.stringify(active))}
        back={back} submit={value=>void save(b=>savePartnerReview(b,active,value),()=>{
          review(null);tell(value?'已保存核对结果':'已撤销核对')
          if(filter!=='all'&&filtered.length===1)setFilter('all')
        })}/>:
      <>
        <div className="seg pr-tabs">
          <button type="button" className={!orders?'on':''} aria-pressed={!orders} onClick={()=>{reset();setOrders(false)}}><Settings2/>平台设置</button>
          <button type="button" className={orders?'on':''} aria-pressed={orders} onClick={()=>{reset();setOrders(true)}}><ReceiptText/>订单核对{checks>0&&<small className="gold">{checks}</small>}</button>
        </div>
        {notice&&<p role="status" className="mint pr-saved"><Check/>{notice}</p>}
        {!orders?<div className="pr-settings">
          <div className="pr-platforms" role="group" aria-label="选择平台">
            {platforms.map(p=>{
              const rule=currentRule(book,p,today)
              return <button type="button" key={p} onClick={()=>{reset();pick(p)}} aria-pressed={p===platform}>
                <span><b>{p}</b><small>{heading(rule,accounts)}</small></span>
                {rule?.accountId?<Check className="mint"/>:<ChevronRight/>}
              </button>
            })}
          </div>
          <RuleForm key={JSON.stringify([platform,current])} platform={platform} today={today} accounts={accounts}
            current={current} clear={reset} submit={rule=>void save(b=>saveRule(b,rule,accounts,today),()=>{
              tell(rule.accountId?platform+' 设置已保存，可在「订单核对」查看匹配结果':platform+' 已停止记录新订单')
              setFilter('all')
            })}/>
        </div>:<>
          <div className="pr-order-tools">
            <span>{filtered.length} 笔订单</span>
            <select aria-label="筛选核对状态" value={filter} onChange={e=>{reset();setFilter(e.target.value as typeof filter);more(30)}}>
              <option value="all">全部状态</option>
              {Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="pr-orders">
            {filtered.slice(0,limit).map(a=><button type="button" key={a.key} disabled={a.state==='pending'}
              className="pr-order" onClick={()=>{reset();review(a)}}>
              <span><b>{a.merchant||a.platform}</b><small>{a.date} · {a.options.map(o=>o.platform).join(' / ')||a.platform}</small></span>
              <span><b>{price(a.cents)}</b><small className={a.state==='check'?'gold':a.state==='credited'?'mint':''}>
                {states[a.state]}{a.amount!=null?' · '+num(a.amount)+' '+a.unit:''}
              </small></span>
              {a.state!=='pending'&&<ChevronRight/>}
            </button>)}
            {!filtered.length&&<p className="pr-note">{awards.length?'当前筛选下没有订单。':'暂无匹配订单。请检查平台设置和生效日期。'}</p>}
            {limit<filtered.length&&<button type="button" className="link" onClick={()=>more(limit+30)}>加载更多</button>}
          </div>
          <p className="pr-note">仅匹配生效日期起的订单。待入账订单暂不可核对，已补录的奖励可在核对时排除。</p>
        </>}
      </>}
    </div>
  </Modal>
}

type RuleProps={key?:string;platform:Platform;today:string;accounts:PointAccount[];current?:PartnerRule;clear:()=>void;submit:(r:PartnerRule)=>void}
function RuleForm({platform,today,accounts,current,clear,submit}:RuleProps){
  const uber=platform==='Uber'
  const [mode,setMode]=useState(current?.accountId?(uber?current.partner:current.rate?'rate':'actual'):'')
  const [selected,select]=useState(current?.accountId||'')
  const [from,setFrom]=useState(today)
  const [rate,setRate]=useState(String(current?.rate??''))
  const [verified,verify]=useState(false)
  const partner=uber?mode:'custom'
  const choices=accounts.filter(a=>!uber||a.code===partner)
  const create=uber&&!!mode&&!choices.length
  const accountId=!mode?'':create?'new':choices.find(a=>a.id===selected)?.id||(choices.length===1?choices[0].id:'')
  const modeChoices=uber?
    [{key:'delta',label:'达美航空',Icon:Plane},{key:'marriott',label:'万豪旅享家',Icon:Hotel}]:
    [{key:'actual',label:'仅凭实到',Icon:ReceiptText},{key:'rate',label:'按倍率预估',Icon:Settings2}]
  const active=!!mode
  return <form className="pr-form" onChange={clear} onSubmit={e=>{
    e.preventDefault()
    if(active&&(!verified||!accountId))return
    submit({platform,partner:partner||current?.partner||(uber?'delta':'custom'),accountId,from,
      ...(mode==='rate'?{rate:Number(rate)}:{})})
  }}>
    <div><h3>{uber?'Uber 美国奖励计划':platform+' 奖励规则'}</h3>
      <p className="pr-note">{uber?'请先在 Uber 中关联一项计划，按实际选择登记。':'仅在已确认平台提供此奖励时登记。'}这里的设置只保存在本机，不会替你绑定或解绑。</p>
    </div>
    <div className="pr-modes" role="group" aria-label="奖励方式">
      {[{key:'',label:'关闭',Icon:Power},...modeChoices].map(({key,label,Icon})=>
        <button type="button" key={key} aria-pressed={mode===key} onClick={()=>{clear();verify(false);setMode(key)}}>
          <Icon/>{label}
        </button>)}
    </div>
    {active&&(create?<p className="pr-create"><Link2/>保存时新增{partner==='delta'?' Delta SkyMiles 里程':' Marriott Bonvoy 积分'}账户</p>:
      !choices.length?<p className="gold">请先回到「积分与里程」添加账户。</p>:
      <label className="field">接收奖励的账户
        <select required value={accountId} onChange={e=>{verify(false);select(e.target.value)}}>
          <option disabled value="">选择已有账户</option>
          {choices.map(a=><option key={a.id} value={a.id}>{name(a)} · {a.unit}</option>)}
        </select>
      </label>)}
    {(active||current?.accountId)&&<>
      <div className="pr-fields">
        <label className="field">{active?'生效日期':'停止日期'}
          <WheelInput type="date" required min="1900-01-01" max={today} value={from} onChange={e=>setFrom(e.target.value)}/>
        </label>
        {mode==='rate'&&<label className="field">每消费 $1 获得的数量
          <input required type="number" min="0.01" step="0.01" placeholder="填写核实的倍率" value={rate}
            onChange={e=>{verify(false);setRate(e.target.value)}}/></label>}
      </div>
      <p className="pr-note">按交易日生效，已核对的订单沿用原规则。{current?.accountId?'当前规则自 '+current.from+' 生效。':''}</p>
      {active&&<label className="pr-check"><input type="checkbox" required checked={verified} onChange={e=>verify(e.target.checked)}/>
        {uber?'已在 Uber 核实关联计划和账户':'已核实平台奖励条件与接收账户'}</label>}
      <div className="actions"><button type="submit" className="btn primary" disabled={active&&(!verified||!accountId)}>
        <Check/>{active?'保存设置':'停止记录'}</button></div>
    </>}
  </form>
}

type ReviewProps={key?:string;award:UberAward;accounts:PointAccount[];stale:boolean;back:()=>void;submit:(review:PartnerReview|null)=>void}
function Review({award,accounts,back,submit,stale}:ReviewProps){
  const saved=award.review
  const [choice,choose]=useState(saved?award.options.findIndex(o=>JSON.stringify(o)===JSON.stringify(saved.rule)):award.options.length===1?0:-1)
  const rule=award.options[choice]
  const account=accounts.find(a=>a.id===rule?.accountId)
  const [kind,setKind]=useState<RideKind|''>(saved?.kind||(!saved&&rule&&rule.platform!=='Uber'?'custom':''))
  const [subtotal,setSubtotal]=useState(saved?.eligibleCents!=null?(saved.eligibleCents/100).toFixed(2):'')
  const [actual,setActual]=useState(String(saved?.actual??''))
  const [business,setBusiness]=useState(!!saved?.business)
  const [undo,setUndo]=useState(false)
  const uber=rule?.platform==='Uber',delta=rule?.partner==='delta',skip=kind==='skip'
  const unit=account?.unit||award.unit
  const refunded=!!award.refunded
  const mustCredit=refunded||!uber&&!rule?.rate
  const eligible=(Object.keys(kinds) as RideKind[]).filter(k=>k==='skip'||(uber?
    k!=='custom'&&(k!=='airport'||delta)&&(k!=='hotel'||!delta):k==='custom'))
  const review:PartnerReview|undefined=rule&&(kind||actual)?{
    rule,kind:kind||'other',
    ...(!skip&&subtotal&&!mustCredit?{eligibleCents:Math.round(Number(subtotal)*100)}:{}),
    ...(!skip&&actual?{actual:Number(actual)}:{}),
    ...(!skip&&business&&delta?{business:true}:{})
  }:undefined
  const result=review&&quotePartner(review)
  return <form className="pr-form" onSubmit={e=>{
    e.preventDefault()
    if(review&&result?.state!=='check'&&!stale&&account)submit(review)
  }}>
    <button type="button" className="link pr-back" onClick={back}><ArrowLeft/>返回订单</button>
    <div className="pr-summary">
      <div><h3>{award.merchant}</h3><small>{award.date} · {award.row.category}</small></div>
      <strong>{price(award.cents)}</strong>
    </div>
    {stale?<p role="alert" className="gold">订单或规则已变化，请返回列表重新核对。</p>:<>
      {award.options.length>1?<label className="field">奖励归属 · 每笔只计入一个计划
        <select value={choice} required onChange={e=>{
          const i=Number(e.target.value)
          choose(i);setKind(award.options[i].platform==='Uber'?'':'custom')
          setActual('');setSubtotal('');setBusiness(false);setUndo(false)
        }}>
          <option value={-1} disabled>请选择实际获得奖励的平台</option>
          {award.options.map((o,i)=><option key={i} value={i}>{o.platform} · {heading(o,accounts)} · {o.from} 起</option>)}
        </select>
      </label>:null}
      {rule&&<p className="pr-note">{rule.platform} → {account?name(account):'账户已不存在，请检查设置'}{!uber&&rule.rate?' · 每 $1 获得 '+num(rule.rate)+' '+unit:''}</p>}
      {rule&&account&&<>
        <label className="field">订单类型
          <select value={kind} onChange={e=>setKind(e.target.value as RideKind)}>
            <option value="" disabled>选择订单类型，或直接填实到数量</option>
            {eligible.map(k=><option key={k} value={k}>{kinds[k]}</option>)}
          </select>
        </label>
        {!skip&&<>
          {refunded&&<p className="gold">该订单有退款，请填写退款后实际保留的奖励数量。</p>}
          <div className="pr-fields">
            {!mustCredit&&<label className="field">合格金额（USD）
              <input type="number" min="0.01" step="0.01" placeholder="扣除税费、小费等" value={subtotal}
                onChange={e=>setSubtotal(e.target.value)}/>
            </label>}
            <label className="field">实到数量（{unit}）
              <input type="number" min="0" step="1" max="999999999999" placeholder={mustCredit?'填写实到数量':'选填，替代预估'} value={actual}
                onChange={e=>setActual(e.target.value)}/>
            </label>
          </div>
          {delta&&<label className="pr-check"><input type="checkbox" checked={business} onChange={e=>setBusiness(e.target.checked)}/>符合企业账户奖励条件</label>}
        </>}
        <div className="pr-quote" aria-live="polite">
          <span>{result?.note||(uber?'请按美国订单核对奖励条件':award.note)}</span>
          {result&&<strong className={result.state==='check'?'gold':'mint'}>{states[result.state]}{result.amount!=null?' '+num(result.amount)+' '+unit:''}</strong>}
        </div>
      </>}
      {undo?<div className="actions">
        <span>撤销后将重新等待核对。</span>
        <button type="button" className="btn" onClick={()=>setUndo(false)}>取消</button>
        <button type="button" className="btn red" onClick={()=>submit(null)}>确认撤销</button>
      </div>:<div className="actions">
        {saved&&<button type="button" className="btn red pr-undo" onClick={()=>setUndo(true)}>撤销核对</button>}
        <button type="button" className="btn" onClick={back}>取消</button>
        <button type="submit" className="btn primary" disabled={!account||!result||result.state==='check'}><Check/>保存核对</button>
      </div>}
    </>}
  </form>
}
