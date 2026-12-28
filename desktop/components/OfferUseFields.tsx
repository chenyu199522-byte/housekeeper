import WheelInput from './date/WheelInput';
import React,{useState} from 'react';
import type {CardOffer} from '../services/cardOffers';
import {offerUsageRule,type OfferUsageRule} from '../services/offerUsageRule';
import {merchantDisplay} from '../services/offerReading';
import {addOfferUse,editOfferUse,needsSpend,offerProgress,offerHistory,pointsRule,possibleRepeat,useReviewReason} from '../services/offerUsage';
import {progressText} from './OfferProgress';

const amount=(n?:number)=>n==null?'':String(n/100);
const count=(s:string)=>{
  if(!/^\d{1,9}$/.test(s))throw Error('请填写整数。');
  return Number(s);
};
export function decimal(value:string,required=false){
  if(!value&&!required)return undefined;
  if(!/^\d{1,7}(\.\d{1,2})?$/.test(value))throw Error('请填写非负数字，最多两位小数。');
  return Math.round(Number(value)*100);
}
type Field=(key:string)=>string;
export function confirmUse(o:CardOffer,useId:string|undefined,v:Field,today:string){
  if(useId&&v('phase')==='clear')return editOfferUse(o,useId,undefined,today);
  const spendCents=decimal(v('spendCents'));
  const usedOn=v('usedOn');
  const factOnly=v('phase')!=='received'&&useReviewReason(o,usedOn,spendCents,useId)?true:undefined;
  if(!useId){
    if(possibleRepeat(o,usedOn,spendCents)&&v('repeatConfirmed')!=='yes')
      throw Error('同日已有可能重复的使用记录，请先核对。');
    return addOfferUse(o,{id:crypto.randomUUID(),usedOn,spendCents,factOnly},today);
  }
  if(v('phase')==='received'&&o.uses?.some(u=>u.id===useId&&u.factOnly))
    throw Error('请先核实使用记录和优惠条款，再登记到账。');
  const settlement=v('phase')==='received'?{receivedOn:v('receivedOn'),
    ...(pointsRule(offerUsageRule(o))?{receivedPoints:count(v('actual'))}:{receivedCents:decimal(v('actual'),true)})}:{};
  return editOfferUse(o,useId,{id:useId,usedOn,spendCents,...(factOnly?{factOnly}:{}),...settlement},today);
}
export function RecordFields({o,today,useId}:{o:CardOffer;today:string;useId?:string}){
  const current=useId?offerHistory(o).find(x=>x.id===useId):undefined;
  const [phase,setPhase]=useState(current?.qualified?'received':'used');
  const [spend,setSpend]=useState(amount(current?.spendCents));
  const [date,setDate]=useState(current?.usedOn??today);
  const r=offerUsageRule(o);
  const isPoints=pointsRule(r);
  const required=phase==='received'&&needsSpend(r)&&useId!=='legacy';
  const name=merchantDisplay(o);
  const cash=(n:number)=>'$'+(n/100).toLocaleString('en-US',{maximumFractionDigits:2});
  const pts=(n:number)=>n.toLocaleString('en-US')+' 分';
  const rule=[
    r.minCents?(r.cumulativeSpend?'累计满 ':'单笔满 ')+cash(r.minCents):'',
    r.pointsPerDollar?'每 $1 额外 '+pts(r.pointsPerDollar):r.fixedPoints?'奖励 '+pts(r.fixedPoints):
      r.rateBps?'返 '+r.rateBps/100+'%':r.rewardCents?'返 '+cash(r.rewardCents):'',
    r.pointsCap?'上限 '+pts(r.pointsCap):r.capCents?'上限 '+cash(r.capCents):'',
    r.mode==='repeat'?'限 '+r.maxUses+' 次':modes[r.mode],r.period==='year'?'每自然年重置':''
  ].filter(Boolean).join(' · ');
  const [actual,setActual]=useState(isPoints?String(current?.receivedPoints??''):amount(current?.receivedCents));
  const [received,setReceived]=useState(current?.receivedOn??today);
  const before=offerProgress(o,date||today);
  const preview=()=>{
    if(!date||!spend&&required&&phase!=='clear')return;
    try{
      const id=useId??'preview';
      const cents=decimal(spend);
      const reason=phase==='used'?useReviewReason(o,date,cents,useId):'';
      const repeat=!useId&&possibleRepeat(o,date,cents);
      const fields:Record<string,string>={usedOn:date,spendCents:spend,phase,actual,receivedOn:received};
      const sample=useId?phase==='received'&&!actual?
        editOfferUse(o,id,{id,usedOn:date,spendCents:decimal(spend)},today):
        confirmUse(o,id,key=>fields[key],today):
        addOfferUse(o,{id,usedOn:date,spendCents:cents,factOnly:reason?true:undefined},today);
      const p=offerProgress(sample,date);
      const row=p.rows.find(x=>x.id===id);
      const earned=row&&(row.points?pts(row.points):row.cashCents?cash(row.cashCents):'');
      return {p,earned,reason,repeat};
    }catch(e){return {error:(e as Error).message};}
  };
  const estimate=preview();
  const p=estimate?.p??before;
  const limit=r.mode==='single'?1:r.maxUses;
  const ratio=r.pointsCap?p.points/r.pointsCap:r.capCents?p.cashCents/r.capCents:limit?p.used/limit:
    r.cumulativeSpend&&r.minCents?p.qualifyingCents/r.minCents:undefined;
  const progress=[
    limit?'已用 '+p.used+' / '+limit+' 次':p.used?'已用 '+p.used+' 次':'',
    r.pointsCap?pts(p.points)+' / '+pts(r.pointsCap):r.capCents?cash(p.cashCents)+' / '+cash(r.capCents):'',
    p.remainingUses!=null&&p.remainingUses>0&&(r.pointsCap||r.capCents)?'剩余 '+p.remainingUses+' 次':'',
    p.exhausted||p.remainingPoints!=null||p.remainingCents!=null||p.remainingUses!=null||p.qualifyingCents?progressText(p):''
  ].filter(Boolean).join(' · ');
  return <>
    <div className="oe-full oe-tip"><strong translate="no">{[name.zh,name.en].filter(Boolean).join(' · ')}</strong>
      <div>{rule}</div>
    </div>
    {current&&<label className="oe-full">这笔记录<select name="phase" value={phase} onChange={e=>setPhase(e.target.value)}>
      {current.qualified&&<option value="received">确认实际到账</option>}
      <option value="used">{current.receivedOn?'撤回到账并保留使用':'修改消费记录'}</option>
      <option value="clear">撤销这一笔使用（含退款）</option>
    </select></label>}
    {phase!=='clear'&&<>
      <label>消费金额 ($){!required&&' · 选填'}<input inputMode="decimal" name="spendCents"
        autoFocus={required&&!current} value={spend} required={required} placeholder="本笔实际消费" onChange={e=>setSpend(e.target.value)}/></label>
      <label>使用日期<WheelInput type="date" name="usedOn" required max={today}
        value={date} onChange={e=>setDate(e.target.value)}/></label>
    </>}
    {estimate?.repeat&&<label className="oe-full" key={date+'_'+spend}>
      <input type="checkbox" required name="repeatConfirmed" value="yes"/>
      我已核对同日记录，确认这是另一次使用
    </label>}
    {current&&phase==='received'&&<>
      <label>实际到账{isPoints?'积分':'金额 ($)'}<input name="actual" required inputMode={isPoints?'numeric':'decimal'}
        value={actual} onChange={e=>setActual(e.target.value)} placeholder="以银行为准"/></label>
      <label>到账日期<WheelInput name="receivedOn" type="date" required min={date} max={today} value={received} onChange={e=>setReceived(e.target.value)}/></label>
    </>}
    <div className="oe-full aw-offer-estimate" role="status">
      {estimate?.error?<b>{estimate.error}</b>:estimate?.reason?
        <strong>{estimate.reason}。仅登记已用，不估算奖励。</strong>:estimate?.earned?
        <strong>{phase==='received'&&actual?'本笔到账 ':'本笔预计 '}{estimate.earned}</strong>:null}
      {progress&&!p.unverified&&<div>{estimate?.p?(phase==='clear'?'撤销后':'登记后'):'当前进度'} · {progress}</div>}
      {!p.unverified&&ratio!=null&&<progress value={Math.min(1,ratio)} max={1} aria-label="奖励额度使用进度"/>}
    </div>
    <div className="oe-full oe-note">{phase==='clear'?'仅撤销这一笔及对应到账，剩余额度会重新计算。':
      phase==='received'?isPoints?'积分单独累计，不折算成现金。':'按实际到账年份计入该卡收益，不另记收入。':
      '只更新优惠进度，不重复记账。预计奖励以银行实际到账为准。'}</div>
  </>;
}
const modes={single:'单次',repeat:'限次数',ongoing:'长期累计',unknown:'次数未注明'};
export function UsageSettings({o}:{o?:CardOffer}){
  const inferred=o?offerUsageRule({...o,usageRule:undefined}):undefined;
  const r=o?.usageRule??inferred;
  const [mode,setMode]=useState<string>(o?.usageRule?.mode??'auto');
  return <>
    <label>使用方式<select name="mode" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="auto">自动识别{inferred?' · '+modes[inferred.mode]:''}</option>
      <option value="single">单次</option><option value="repeat">限次数</option><option value="ongoing">长期累计</option>
    </select></label>
    {mode==='repeat'&&<label>最多使用次数<input name="maxUses" type="number" min="1" max="999" required defaultValue={r?.maxUses}/></label>}
    {mode!=='auto'&&<>
      <label>累计周期<select name="period" defaultValue={r?.period??'all'}><option value="all">整个有效期</option><option value="year">每自然年</option></select></label>
      <label>门槛计算<select name="threshold" defaultValue={r?.cumulativeSpend?'combined':'each'}><option value="each">每笔单独计算</option><option value="combined">允许多笔凑满</option></select></label>
      <label>积分方式<select name="pointMode" defaultValue={r?.pointsPerDollar?'perDollar':r?.fixedPoints?'fixed':'none'}>
        <option value="none">无积分</option><option value="perDollar">每 $1 获得积分</option><option value="fixed">固定积分</option>
      </select></label>
      <label>奖励积分<input name="points" inputMode="numeric" defaultValue={r?.pointsPerDollar??r?.fixedPoints}/></label>
      <label>总积分上限<input name="pointsCap" inputMode="numeric" defaultValue={r?.pointsCap}/></label>
    </>}
  </>;
}
export function usageSettings(o:CardOffer,v:Field):OfferUsageRule|undefined{
  if(v('mode')==='auto')return;
  const mode=v('mode') as OfferUsageRule['mode'];
  const rule=offerUsageRule({...o,usageRule:undefined});
  const point=v('pointMode');
  return {mode,maxUses:mode==='repeat'?count(v('maxUses')):mode==='single'?1:undefined,
    period:v('period')==='year'?'year':undefined,cumulativeSpend:v('threshold')==='combined'||undefined,
    minCents:o.minCents??rule.minCents,rateBps:o.rateBps??rule.rateBps,
    rewardCents:o.rewardCents??rule.rewardCents,capCents:o.capCents??rule.capCents,
    pointsPerDollar:point==='perDollar'?count(v('points')):undefined,
    fixedPoints:point==='fixed'?count(v('points')):undefined,pointsCap:point!=='none'&&v('pointsCap')?count(v('pointsCap')):undefined};
}
