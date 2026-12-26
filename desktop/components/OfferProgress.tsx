import React from 'react';
import {offerHistory,pointsRule,type OfferProgress} from '../services/offerUsage';
import type {CardOffer} from '../services/cardOffers';

const num=(n:number)=>n.toLocaleString('en-US');
const cash=(n:number)=>'$'+(n/100).toLocaleString('en-US',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2});
const pts=(n:number)=>num(n)+' 分';
export function progressText(p:OfferProgress){
  const r=p.rule;
  if(p.unverified)return '已有 '+p.unverified+' 笔使用待核实';
  if(p.exhausted)return p.pending?'预计已用满':'已用满';
  if(p.qualifyingCents&&r.minCents)return '还差 '+cash(r.minCents-p.qualifyingCents)+' 达标';
  if(p.remainingPoints!=null)return '剩余 '+pts(p.remainingPoints);
  if(p.remainingUses!=null)return '剩余 '+p.remainingUses+' 次';
  if(p.remainingCents!=null)return '剩余 '+cash(p.remainingCents);
  return '已用 '+p.used+' 次';
}
export function ProgressView({p}:{p:OfferProgress}){
  const r=p.rule;
  const mode=r.mode==='repeat'?'限 '+r.maxUses+' 次':r.mode==='single'?'单次优惠':r.mode==='ongoing'?'持续累计':'次数未注明';
  const bar=r.pointsCap?p.points/r.pointsCap:r.capCents&&r.mode!=='single'?p.cashCents/r.capCents:r.maxUses?p.used/r.maxUses:undefined;
  const amount=pointsRule(r)?pts(p.points):cash(p.cashCents);
  const earned=p.points||p.cashCents||p.used&&(r.pointsPerDollar||r.rateBps||r.rewardCents||r.fixedPoints);
  const info=[r.period==='year'?'本年度':null,mode,r.cumulativeSpend&&'可多笔凑满',
    !!p.rows.length&&(p.used?'已用 '+p.used+' 次':'累计消费 '+cash(p.qualifyingCents)),
    !!earned&&!p.unverified&&(p.pending?'预计合计 ':'实际合计 ')+amount].filter(Boolean).join(' · ');
  return <div className="wo-progress">
    <div>{info}</div>
    {(p.unverified>0||p.exhausted||p.remainingPoints!=null||p.remainingCents!=null||p.remainingUses!=null||p.qualifyingCents>0)&&
      <strong>{progressText(p)}</strong>}
    {!p.unverified&&bar!=null&&!!p.rows.length&&<progress aria-label="本期优惠进度" value={Math.min(1,bar)} max={1}/>}
  </div>;
}
export function UseHistory({o,open,disabled}:{o:CardOffer;open:(id:string)=>void;disabled:boolean}){
  const entries=offerHistory(o);
  if(!entries.length)return null;
  return <section className="wo-use-history"><h4>使用记录 · {entries.length} 笔</h4>
    {entries.map(row=>{
      const value=row.receivedPoints!=null?pts(row.receivedPoints):row.receivedCents!=null?cash(row.receivedCents):
        row.points?pts(row.points):row.cashCents?cash(row.cashCents):'';
      return <div key={row.id}>
        <div><b>{row.usedOn}{row.spendCents!=null&&' · 消费 '+cash(row.spendCents)}</b>
          <div>{row.factOnly?'已用 · 奖励待核实':!row.qualified?'累计中':row.receivedOn?row.receivedOn+' 到账 '+value:value?'预计 '+value+' · 待到账':'待到账'}</div>
        </div>
        {!o.archived&&<button type="button" disabled={disabled} onClick={()=>open(row.id)}>
          {row.receivedOn||!row.qualified?'修改记录':'确认到账'}</button>}
      </div>;
    })}
  </section>;
}
