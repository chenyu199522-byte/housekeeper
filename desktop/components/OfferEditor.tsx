import WheelInput from './date/WheelInput';
import React,{useRef,useState,useEffect,useMemo} from 'react';
import {FileUp,Languages} from 'lucide-react';
import type {User} from '../types';
import type {FlowNode} from '../services/cardFlowModel';
import {Modal} from './ub/UI';
import {changeWallet} from '../services/walletWrite';
import {getOffers,saveOffer,archiveOffer,type CardOffer} from '../services/cardOffers';
import {canTranslateTerms,translateTerms} from '../services/offerTranslation';
import {previewImport,commitImport,saveTranslations} from '../services/offerTransfer';
import {confirmUse,decimal,RecordFields,usageSettings,UsageSettings} from './OfferUseFields';
import {merchantDisplay} from '../services/offerReading';
import './offer-editor.css';

export type EditorAction='new'|'translate'|'import'|'edit'|'use'|'archive'|'restore';
export type OfferDraft={action:EditorAction;offer?:CardOffer;useId?:string;revision:number};
const titles={translate:'补译与核对本卡优惠',new:'添加专属优惠',edit:'编辑专属优惠',import:'导入专属优惠',use:'使用优惠',archive:'归档优惠',restore:'恢复优惠'};
const money=(c?:number)=>c===undefined?'':String(c/100);
const errorText=(e:unknown)=>e instanceof Error?e.message:'保存失败，请稍后重试。';
function OfferFields({o}:{o?:CardOffer}){
  const [rule,setRule]=useState(o?.rewardCents?'fixed':o&&!o.rateBps?'unknown':'rate');
  return <>
    <label>商家<input name="merchant" required maxLength={80} defaultValue={o?.merchant} placeholder="例如 Walmart"/></label>
    <label>分类<input name="category" maxLength={40} defaultValue={o?.category} placeholder="选填，如超市百货"/></label>
    <label className="oe-full">优惠名称<input name="title" maxLength={100} defaultValue={o?.title} placeholder="选填，默认使用商家名称"/></label>
    <label>领取状态<select name="status" defaultValue={o?.status??'unknown'}><option value="unknown">待核实</option><option value="available">待领取</option><option value="enrolled">已领取</option></select></label>
    {(!o?.source||o.channel)&&<label>适用渠道 · 选填<select name="channel" defaultValue={o?.channel??''}><option value="">未注明</option><option value="both">门店和线上</option><option value="store">仅门店</option><option value="online">仅线上</option></select></label>}
    <label>优惠方式<select name="rule" value={rule} onChange={e=>setRule(e.target.value)}>
      <option value="rate">按比例返现</option><option value="fixed">固定金额</option><option value="unknown">仅记录条款</option>
    </select></label>
    {rule!=='unknown'?<label>{rule==='rate'?'返现比例 (%)':'返现金额 ($)'}<input key={rule} name="value" inputMode="decimal" required defaultValue={money(rule==='rate'?o?.rateBps:o?.rewardCents)} placeholder="例如 10"/></label>:<span/>}
    <label>消费门槛 ($)<input name="minimum" inputMode="decimal" defaultValue={money(o?.minCents)} placeholder="不填则不设门槛"/></label>
    <label>返现上限 ($)<input name="cap" inputMode="decimal" defaultValue={money(o?.capCents)} placeholder="不填则不设上限"/></label>
    <label>开始日<WheelInput name="start" type="date" defaultValue={o?.start}/></label>
    <label>截止日<WheelInput name="end" type="date" defaultValue={o?.end}/></label>
    <label className="oe-full">{o?.source?'银行优惠原文':'使用条款'}<textarea name="terms" rows={o?.source?4:2} maxLength={800} defaultValue={o?.terms} placeholder="选填，如礼品卡不参加。请勿输入卡号。"/></label>
    <UsageSettings o={o}/>
    <div className="oe-full oe-note">默认按银行原文计算。条款不完整时可自行指定次数、累计周期或积分上限。</div>
  </>;
}
export function OfferEditor({draft,user,node,today,close,done}:{draft:OfferDraft;user:User;node:FlowNode;today:string;close:()=>void;done:(msg:string,id?:string)=>void}){
  const {offer:o,revision,action,useId}=draft;
  const busy=useRef(false);
  const [saving,setSaving]=useState(false),[error,setError]=useState(''),[text,setText]=useState('');
  const [plan,setPlan]=useState<ReturnType<typeof previewImport>&{text:string;nodeId:string}>();
  const reading=useRef(0);
  const isImport=action==='import';
  const supplement=action==='translate';
  const sources=useMemo(()=>{
    const items=supplement?getOffers(user,node.id):plan?.targets??[];
    return items.filter(o=>o.source&&!o.corrected&&!o.archived&&(!o.translationZh||o.translationOrigin==='chrome')&&o.terms&&canTranslateTerms(o.terms))
      .slice(0,500).map(o=>({id:o.id,merchant:o.merchant,terms:o.terms!,chrome:o.translationOrigin==='chrome'?o.translationZh:undefined}));
  },[supplement,user,node.id,plan]);
  const translating=useRef<AbortController|undefined>(undefined);
  const [active,setActive]=useState(false),[translations,setTranslations]=useState(new Map<string,{terms:string;zh:string}>());
  const [notice,setNotice]=useState('');
  const left=sources.length-translations.size;
  const cancelTranslation=()=>{translating.current?.abort();translating.current=undefined;};
  useEffect(()=>()=>cancelTranslation(),[user.id,node.id]);
  const exit=()=>{if(!busy.current){cancelTranslation();close();}};
  const translate=async()=>{
    if(busy.current||translating.current||!left)return;
    const controller=new AbortController();
    const todo=sources.filter(o=>!translations.has(o.id)).map(({id,terms})=>({id,terms}));
    translating.current=controller;setActive(true);setNotice('');setError('');
    const progress=(done:number,results:Map<string,string>)=>{
      if(translating.current!==controller)return;
      const next=new Map(translations);
      for(const o of todo){
        const zh=results.get(o.id);
        if(zh)next.set(o.id,{terms:o.terms,zh});
      }
      setTranslations(next);
      setNotice('已处理 '+(translations.size+done)+' / '+sources.length+' 项，已译 '+next.size+' 项');
    };
    try{
      const results=await translateTerms(user,todo,controller.signal,progress);
      if(translating.current!==controller)return;
      progress(todo.length,results);
      const missed=todo.length-results.size;
      setNotice(missed?'有 '+missed+' 项未通过校验，仍保留原文。':'译文仅供参考，确认后与原文一起保存。');
    }catch(e){
      if(translating.current===controller)setNotice(controller.signal.aborted?'已停止，已译内容仍在预览中。':errorText(e));
    }finally{
      if(translating.current===controller){translating.current=undefined;setActive(false);}
    }
  };
  const chromeCount=sources.filter(o=>o.chrome).length;
  const tool=sources.length>0?<section className="oe-full oe-translate">
    <div>
      <strong>{active?'正在翻译':translations.size?'已译 '+translations.size+' / '+sources.length+' 项':chromeCount?'已有机翻 '+chromeCount+' 项':'英文优惠 · '+sources.length+' 项'}</strong>
      {active?<button type="button" className="oe-link" onClick={()=>translating.current?.abort()}>停止翻译</button>:
        left>0&&<button data-translate-offers type="button" className="oe-link" onClick={()=>void translate()}>
          <Languages size={16}/>{translations.size?'继续翻译':chromeCount?'API 详细翻译':'翻译成中文'}</button>}
    </div>
    <p role="status">{notice||(chromeCount?'机翻可直接保存。点击后将 '+sources.length+' 条英文优惠原文发给 API，可能产生费用。确认时用通过校验的译文替换机翻。':'点击翻译后仅发送优惠原文给你的 API，可能产生费用。')}</p>
  </section>:null;
  const selectFile=async(file?:File)=>{
    if(!file)return;
    const ticket=++reading.current;
    setPlan(undefined);setError('');setText('');
    if(file.size>1024*1024){setError('文件超过 1 MB，请分批导入。');return;}
    try{
      const source=await file.text();if(reading.current!==ticket)return;
      setText(source);
      setPlan({...previewImport(user,node.id,source),text:source,nodeId:node.id});
    }catch(e){if(reading.current===ticket)setError(errorText(e));}
  };
  const submit=async(form:HTMLFormElement)=>{
    if(busy.current||translating.current)return;
    setError('');
    const data=new FormData(form);
    const v=(name:string)=>String(data.get(name)??'').trim();
    try{
      if(isImport&&!plan){reading.current++;setPlan({...previewImport(user,node.id,text),text,nodeId:node.id});return;}
      busy.current=true;setSaving(true);
      if(supplement){
        if(!translations.size)return;
        await changeWallet(user.id,next=>saveTranslations(next,node.id,translations,revision));
        done('已保存 '+translations.size+' 项中文译文，原文保留。');return;
      }
      if(isImport&&plan){
        await changeWallet(user.id,next=>{commitImport(next,plan.nodeId,plan.text,plan.revision,translations);});
        done('已导入，新增 '+plan.added+' 项，更新 '+plan.updated+' 项。');return;
      }
      if((action==='archive'||action==='restore')&&o){
        await changeWallet(user.id,next=>archiveOffer(next,node.id,o.id,action==='archive',revision));
        done(action==='archive'?'已归档，历史收益保留。':'已恢复优惠。');return;
      }
      let offer:CardOffer;
      if(action==='use'&&o){
        offer=confirmUse(o,useId,v,today);
      }else{
        const merchant=v('merchant');
        offer={...o,id:o?.id??crypto.randomUUID(),merchant,title:v('title')||merchant,category:v('category')||undefined,
          terms:v('terms')||undefined,start:v('start')||undefined,end:v('end')||undefined,
          status:v('status') as CardOffer['status'],channel:(v('channel')||undefined) as CardOffer['channel'],
          rateBps:v('rule')==='rate'?decimal(v('value'),true):undefined,
          rewardCents:v('rule')==='fixed'?decimal(v('value'),true):undefined,
          minCents:decimal(v('minimum')),capCents:decimal(v('cap'))};
        offer.usageRule=usageSettings(offer,v);
      }
      await changeWallet(user.id,next=>saveOffer(next,node.id,offer,revision,today));
      done(action==='use'?(v('phase')==='clear'?'已撤销这一笔使用。':v('phase')==='received'?'已确认实际到账。':'已更新使用进度。'):'已保存优惠。',offer.id);
    }catch(e){setError(errorText(e));if(isImport&&!translations.size)setPlan(undefined);}
    finally{busy.current=false;setSaving(false);}
  };
  const count=plan?plan.added+plan.updated:0;
  const confirmable=!!count||plan?.advance;
  const label=supplement?'保存译文':isImport?plan?count?'确认导入 '+count+' 项':'确认最新版本':'预览变化':action==='use'?useId?'保存记录':'确认使用':action==='archive'?'归档':action==='restore'?'恢复':'保存优惠';
  return <Modal title={useId?'使用记录':titles[action]} onClose={exit}>
    <form className="oe-form" autoComplete="off" onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
      <div className="oe-content"><fieldset disabled={saving}>
        {supplement?<>{tool}
          <div className="oe-full oe-list">{sources.map(o=><div key={o.id}><span>
            {o.merchant}<small>{o.terms}</small>
            {o.chrome&&<small>机翻 · {o.chrome}</small>}
            {translations.get(o.id)&&<small className="oe-zh">API · {translations.get(o.id)?.zh}</small>}</span></div>)}</div>
          {!sources.length&&<p className="oe-full oe-note">暂无可翻译的英文优惠。</p>}
        </>:isImport?<>
          <div className="oe-full oe-tip">导入到 · {node.name}</div>
          {plan?<>
            <div className="oe-full oe-note">{plan.label} · {plan.paired?'已匹配此卡':'首次导入，请确认卡片对应无误'}<br/>
            新增 {plan.added}　更新 {plan.updated}　不变 {plan.skipped}　保留 {plan.protectedCount}</div>
            {plan.skippedMerchantTranslations>0&&<div className="oe-full oe-note">有 {plan.skippedMerchantTranslations} 条商家译名未通过校验，已保留原名。</div>}
            {plan.skippedTranslations>0&&<div className="oe-full oe-note">有 {plan.skippedTranslations} 条机翻未通过校验，保留原文。</div>}
            {tool}
            <div className="oe-full oe-list">{plan.rows.map((r,i)=><div key={i}><div>{r.merchant} {merchantDisplay(r).zh&&<strong> · {merchantDisplay(r).zh}</strong>}<small>
              {r.summary||'复杂条款'}{r.channel&&' · '+(r.channel==='both'?'门店和线上':r.channel==='online'?'仅线上':'仅门店')}
            </small>{r.translationZh&&<small className="oe-zh">{r.origin==='chrome'?'机翻':r.origin==='dot'?'Dot 核译':'译文'} · {r.translationZh}</small>}
              {r.recordId&&translations.get(r.recordId)&&<small className="oe-zh">API · {translations.get(r.recordId)?.zh}</small>}
              {r.terms&&<div className="oe-raw">银行优惠原文<p dir="auto">{r.terms}</p></div>}
            </div><b>{r.change}</b></div>)}</div>
            {!count&&plan.advance&&<div className="oe-full oe-note">确认后仅记录新版文件时间，防止旧文件覆盖，不修改优惠内容。</div>}
            <button className="oe-link" type="button" disabled={active}
              onClick={()=>{setPlan(undefined);setTranslations(new Map());setNotice('');setError('');}}>重新选择</button>
          </>:<>
            <label className="oe-full"><span><FileUp size={17}/> 选择 Card Offers 文件</span>
              <input type="file" accept=".json,application/json" onChange={e=>void selectFile(e.target.files?.[0])}/></label>
            <label className="oe-full">或粘贴插件导出的优惠数据<textarea value={text} onChange={e=>{reading.current++;setText(e.target.value);}} rows={5} maxLength={1048576} required placeholder="仅接受优惠 JSON，无需登录信息。"/></label>
            <div className="oe-full oe-note">管家会根据条款识别使用次数和奖励上限。重复优惠、已使用记录和手动修改会保留，文件不能写入实际到账金额。</div>
          </>}
        </>:action==='use'&&o?<RecordFields o={o} today={today} useId={useId}/>:action==='archive'||action==='restore'?
          <div className="oe-full oe-tip">{o?.title} · {action==='archive'?'归档后不再参与推荐，历史收益仍会保留。':'恢复到本卡列表，原使用状态不变。'}</div>:<OfferFields o={o}/>}
      </fieldset></div>
      {error&&<div role="alert">{error}</div>}
      <div className="oe-actions">
        {plan&&confirmable&&<span className="oe-agree">导入到 {node.name}</span>}
        <button type="button" disabled={saving} onClick={exit}>{plan&&!confirmable?'完成':'取消'}</button>
        {(!plan||confirmable)&&<button type="submit" disabled={saving||active||supplement&&!translations.size}>{saving?'保存中…':label}</button>}</div>
    </form>
  </Modal>;
}

