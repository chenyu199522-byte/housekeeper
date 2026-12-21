import React,{useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Check,Globe,LoaderCircle,Pencil,ShieldCheck,Sparkles,Trash2,X} from 'lucide-react'
import type {User} from '../types'
import type {FlowNode} from '../services/cardFlowModel'
import {accessFor} from '../services/aiAutomation'
import {cardIssuerDomains,publicProduct,readResearch,researchCard,ResearchError,storeResearch,
  type CardPreview,type CardResearch,type Issue} from '../services/cardResearch'

type Props={user:User;node:FlowNode;tab:'info'|'benefits';today:string;disabled:boolean}
const copy={
  zh:{
    info:'消费奖励',benefits:'卡片福利',title:'查找官方卡片资料',local:'本机参考资料',
    search:'AI 查资料',refresh:'重新查询',send:'确认联网查询',cancel:'取消',stop:'停止查询',
    description:'从美国发卡行公开条款中查找消费奖励与福利，核对后可保存到这张卡。',
    rules:'仅供查阅，不影响余额、积分、已用福利或专属优惠。',
    label:'发卡行及公开产品全名',hint:'例如 Chase Freedom Flex',
    privacy:'仅发送这里填写的公开名称给联网助手。请勿输入姓名、卡号、尾号或个人备注。查询可能产生 API 费用。',
    issuers:'支持的发行方网站',checking:'正在核对发行方来源…',review:'核对查询结果',
    empty:'未找到此类可核对的条款。',open:'查看原文',quote:'原文摘录',edit:'编辑',remove:'移除',deleteRow:'删除此项',
    confirm:'我已逐项核对发卡行原文和适用条件',save:'保存到本机',removeConfirm:'移除本卡的本机参考资料？这不会删除卡片。',
    saved:'已保存到本机',removed:'资料已移除',field:'项目',value:'倍率或权益',detail:'条件与限制',
    name:'请填写支持的发卡行和公开产品全名，勿含个人资料。',access:'请在 AI 助手中开启联网检索授权后重新发起。',
    key:'请先在设置中配置 AI 密钥。',source:'缺少可核对的发行方出处或资料不完整。请核对产品名称及内容。',
    changed:'资料或卡片已变更，请重新打开。',request:'查询未完成，请检查网络与 AI 设置。',storage:'本机资料读写失败，请重新打开后重试。'
  },
  en:{
    info:'Purchase rewards',benefits:'Card benefits',title:'Look up official terms',local:'Local reference',
    search:'Research with AI',refresh:'Search again',send:'Confirm web search',cancel:'Cancel',stop:'Stop search',
    description:'Find rewards and benefits in the US issuer’s published terms. Review before saving to this card.',
    rules:'Reference only. Balances, points, redemptions and personal offers stay unchanged.',
    label:'Issuer and full public product name',hint:'e.g. Chase Freedom Flex',
    privacy:'Only the public name entered here goes to the web assistant. Leave out personal names, card numbers, last digits and notes. API fees may apply.',
    issuers:'Supported issuer sites',checking:'Checking issuer sources…',review:'Review results',
    empty:'No verifiable terms in this section.',open:'View source',quote:'Source excerpt',edit:'Edit',remove:'Remove',deleteRow:'Remove item',
    confirm:'I checked each item and its conditions against the issuer’s terms',save:'Save locally',removeConfirm:'Remove the local reference for this card? The card will stay in your wallet.',
    saved:'Saved locally',removed:'Reference removed',field:'Item',value:'Rate or benefit',detail:'Conditions and limits',
    name:'Use a supported issuer and full public product name without personal data.',access:'Enable web search in AI Assistant, then start again.',
    key:'Set up the AI key in Settings first.',source:'No verifiable issuer source or incomplete details. Check the product name and terms.',
    changed:'The card or details changed. Reopen this view.',request:'Search did not finish. Check your connection and AI settings.',storage:'Could not read or save this reference. Reopen the card and try again.'
  },
}

const wrap:React.CSSProperties={display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}
const line:React.CSSProperties={...wrap,justifyContent:'space-between'}
const field:React.CSSProperties={minWidth:0,maxWidth:'100%',padding:'9px 11px',borderRadius:9,border:'1px solid #a8c7f22e',background:'#0c16267a',color:'inherit'}
const panel:React.CSSProperties={padding:'15px 17px',background:'linear-gradient(110deg,#55d7b610,#8daff409)',border:'1px solid #7bd8c12e',borderRadius:15}
const muted:React.CSSProperties={color:'var(--dim,#b0bed2)',fontSize:13}
const primary:React.CSSProperties={background:'var(--mint,#86e1c1)',color:'#0d2522',fontWeight:650}
const danger:React.CSSProperties={background:'#ff718f15',color:'#ff98af'}

export function WalletResearch(props:Props){
  if(props.node.cardType!=='信用卡')return null
  return <ResearchPanel key={JSON.stringify([props.user.id,props.node.id,props.node.name])} {...props}/>
}

function ResearchPanel({user,node,today,tab,disabled}:Props&{key?:string}) {
  const c=/^en(?:$|[-_])/i.test(user.language||'')?copy.en:copy.zh
  const [initial]=useState(()=>{try{return {sheet:readResearch(user,node)}}catch{return {sheet:null,failed:true}}})
  const [saved,setSaved]=useState(initial.sheet)
  const [preview,setPreview]=useState<CardPreview>()
  const [draft,setDraft]=useState<CardResearch>()
  const [name,setName]=useState(saved?.name??'')
  const [mode,setMode]=useState<'view'|'search'|'loading'|'edit'|'remove'>('view')
  const [issue,setIssue]=useState<Issue|undefined>(initial.failed?'storage':undefined)
  const [notice,setNotice]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [saving,setSaving]=useState(false)
  const request=useRef<AbortController|null>(null)
  useEffect(()=>()=>{request.current?.abort();request.current=null},[])
  const locked=disabled||saving
  function reset(){
    request.current?.abort()
    request.current=null
    setMode('view');setIssue(undefined);setNotice('');setDraft(undefined);setPreview(undefined);setConfirmed(false)
  }
  function edit(sheet:CardResearch,data?:CardPreview){
    setDraft(sheet);setPreview(data);setIssue(undefined);setNotice('');setConfirmed(false);setMode('edit')
  }
  async function lookup(){
    if(request.current||locked)return
    const ctrl=new AbortController()
    request.current=ctrl
    setIssue(undefined);setMode('loading')
    try{
      const result=await researchCard(user,node,name,today,ctrl.signal,true)
      if(!ctrl.signal.aborted)edit(result.sheet,result)
    }catch(error){
      if(!ctrl.signal.aborted){setIssue(error instanceof ResearchError?error.code:'request');setMode('search')}
    }finally{if(request.current===ctrl)request.current=null}
  }
  async function commit(){
    if(locked||!(mode==='remove'||mode==='edit'&&confirmed&&draft))return
    setSaving(true)
    try{
      const next=await storeResearch(user,node,saved,mode==='remove'?null:draft!,preview)
      setSaved(next);setName(next?.name??'');reset();setNotice(next?c.saved:c.removed)
    }catch(error){setIssue(error instanceof ResearchError?error.code:'storage')}
    finally{setSaving(false)}
  }
  const shown=draft??saved
  const searching=mode==='search'
  const available=!!accessFor(user.id)?.web
  let domain=''
  try{domain=publicProduct(name).domain}catch{/* The input is incomplete. */}
  const action=(label:string,fn:()=>void,icon?:React.ReactNode,style?:React.CSSProperties,off=false)=>
    <button className="wallet-return" type="button" disabled={locked||off} onClick={fn} style={style}>{icon}{label}</button>
  const sections:Props['tab'][]=draft?['info','benefits']:[tab]
  return <section style={{display:'grid',gap:14,minWidth:0}} aria-label={c.title}>
    <div style={panel}>
      <div style={line}>
        <div style={{...wrap,flex:'1 1 270px',flexWrap:'nowrap'}}>
          <span className="badge"><Sparkles size={19}/></span>
          <div><h3 style={{fontSize:16}}>{draft?c.review:saved?saved.name:c.title}</h3>
            <p style={muted}>{shown?c.local+' · '+shown.date:c.description}</p></div>
        </div>
        {mode==='view'&&!initial.failed&&<div style={wrap}>
          {saved&&action(c.edit,()=>edit(saved),<Pencil size={15}/>)}
          {action(saved?c.refresh:c.search,()=>{reset();setMode('search')},<Globe size={15}/>,primary)}
          {saved&&action(c.remove,()=>{reset();setMode('remove')},<Trash2 size={15}/>,danger)}
        </div>}
      </div>
      {searching&&<div style={{display:'grid',gap:10,marginTop:14}}>
        <label style={{display:'grid',gap:6}}>{c.label}
          <input style={field} autoComplete="off" maxLength={72} placeholder={c.hint} value={name} onChange={e=>{setName(e.target.value);setIssue(undefined)}}/>
        </label>
        <details style={muted}><summary>{c.issuers}</summary>{cardIssuerDomains.join(' · ')}</details>
        <p style={muted}>{c.privacy}</p>
        {name&&!domain&&<span style={{color:'#ffcf80'}}>{c.name}</span>}
        {!available&&<span style={{color:'#ffcf80'}}>{c.access}</span>}
        <div style={line}><span style={{...wrap,color:'var(--mint)'}}>{domain&&<><ShieldCheck size={16}/>{domain}</>}</span>
          <div style={wrap}>{action(c.cancel,reset)}{action(c.send,lookup,<Globe size={15}/>,primary,!domain||!available)}</div>
        </div>
      </div>}
      {mode==='loading'&&<div style={{...line,marginTop:12}}><span role="status" style={wrap}><LoaderCircle size={16}/>{c.checking}</span>
        <button className="wallet-return" type="button" onClick={reset}><X size={16}/>{c.stop}</button></div>}
      {mode==='remove'&&<div style={{...line,marginTop:12}}><span>{c.removeConfirm}</span><div style={wrap}>{action(c.cancel,reset)}{action(c.remove,commit,<Trash2 size={15}/>,danger)}</div></div>}
      <p style={{...muted,marginTop:10}}>{c.rules}</p>
      {notice&&<p role="status" style={{color:'var(--mint)'}}>{notice}</p>}
      {issue&&<p role="alert" style={{color:'#ffacbb'}}>{c[issue]}</p>}
    </div>
    {shown&&sections.map(k=><div key={k}>
      {draft&&<h4 style={{marginBottom:8}}>{c[k]} · {draft.name}</h4>}
      {!shown[k].length&&<p style={muted}>{c.empty}</p>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,310px),1fr))',gap:11}}>
        {shown[k].map((item,i)=>{
          const change=(key?:'title'|'value'|'detail',value='')=>{
            if(!draft)return
            const rows=draft[k].slice()
            if(key)rows[i]={...rows[i],[key]:value}
            else rows.splice(i,1)
            setDraft({...draft,[k]:rows});setConfirmed(false);setIssue(undefined)
          }
          return <article key={i} style={{...panel,display:'grid',gap:8,alignContent:'start'}}>
            {draft?<><div style={line}>
              <input aria-label={c.field} style={{...field,flex:'1 1 150px'}} maxLength={64} value={item.title} onChange={e=>change('title',e.target.value)}/>
              <input aria-label={c.value} style={{...field,width:110,color:'var(--mint)'}} maxLength={42} value={item.value} onChange={e=>change('value',e.target.value)}/>
            </div>
              <textarea aria-label={c.detail} rows={3} style={{...field,resize:'vertical'}} maxLength={280} value={item.detail} onChange={e=>change('detail',e.target.value.replace(/[\r\n]+/g,' '))}/>
            </>:<><div style={line}><strong>{item.title}</strong><b style={{color:'var(--mint)',fontSize:18}}>{item.value}</b></div>
              <p>{item.detail}</p></>}
            <div style={muted}>{c.quote} · “{item.quote}”</div>
            <div style={line}><a style={{...wrap,color:'var(--blue)'}} href={item.source} target="_blank" rel="noopener noreferrer">{c.open} · {new URL(item.source).hostname}<ArrowUpRight size={15}/></a>
              {draft&&action(c.deleteRow,()=>change(),<Trash2 size={14}/>,danger)}
            </div>
          </article>
        })}
      </div>
    </div>)}
    {draft&&<div style={{...panel,...line}}>
      <label style={wrap}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{c.confirm}</label>
      <div style={wrap}>{action(c.cancel,reset)}{action(c.save,commit,<Check size={16}/>,primary,!confirmed||!draft.info.length&&!draft.benefits.length)}</div>
    </div>}
  </section>
}