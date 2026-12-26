import type {CardOffer} from './cardOffers';
import {validDate} from './localDate';
import {offerUsageRule,type OfferUsageRule} from './offerUsageRule';

export type OfferUse={
  id:string;usedOn:string;spendCents?:number;
  /** Owner attestation only. It cannot qualify spend or imply a settlement. */
  factOnly?:true;
  receivedOn?:string;receivedCents?:number;receivedPoints?:number;
};
export const pointsRule=(r:OfferUsageRule)=>!!(r.pointsPerDollar||r.fixedPoints||r.pointsCap);
export const needsSpend=(r:OfferUsageRule)=>!!(r.pointsPerDollar||r.rateBps||r.cumulativeSpend);
export const limitOf=(r:OfferUsageRule)=>r.mode==='single'?1:r.mode==='repeat'?r.maxUses:undefined;
export function offerUses(o:CardOffer):OfferUse[]{
  if(o.uses)return o.uses;
  return o.usedOn?[{id:'legacy',usedOn:o.usedOn,receivedOn:o.receivedOn,receivedCents:o.receivedCents}]:[];
}
export const possibleRepeat=(o:CardOffer,usedOn:string,spendCents?:number)=>
  offerUses(o).some(r=>r.usedOn===usedOn&&(spendCents===undefined||r.spendCents==null||r.spendCents===spendCents));
export function useReviewReason(o:CardOffer,usedOn:string,spendCents?:number,editingId?:string){
  const reasons:string[]=[];
  if(spendCents===undefined)reasons.push('消费金额未填');
  if(o.status!=='enrolled')reasons.push(o.status==='available'?'与当前未领取状态不符':'领取状态待核实');
  if(o.start&&o.start>usedOn||o.end&&o.end<usedOn)reasons.push('使用日与优惠有效期不符');
  else if(!o.end)reasons.push('优惠截止日待核实');
  if(!editingId&&offerProgress(o,usedOn).unverified)reasons.push('本期已有待核实的使用记录');
  return reasons.join('，');
}
const checkNumber=(n:number,allowZero=false)=>Number.isSafeInteger(n)&&n>=(allowZero?0:1)&&n<=999999999;
function check(ok:unknown,msg:string):asserts ok{if(!ok)throw Error(msg);}
function validateRule(r:OfferUsageRule){
  check(['single','repeat','ongoing','unknown'].includes(r.mode)&&(!r.period||r.period==='year'),'请选择使用方式。');
  check(r.mode!=='repeat'||checkNumber(r.maxUses!)&&r.maxUses!<=999,'请填写 1 至 999 的使用次数。');
  check([r.rewardCents,r.pointsCap,r.fixedPoints,r.pointsPerDollar,r.rateBps,r.capCents].every(n=>n===undefined||checkNumber(n))
    &&(r.minCents===undefined||checkNumber(r.minCents,true))&&(!r.rateBps||r.rateBps<=10000),'请核对奖励和上限。');
  check(!r.cumulativeSpend||!!r.minCents,'累计消费需要填写消费门槛。');
  check([r.pointsPerDollar,r.fixedPoints,r.rewardCents,r.rateBps].filter(Boolean).length<=1&&
    !(pointsRule(r)&&(r.rateBps||r.capCents||r.rewardCents)),'积分和返现不可混算。');
}

type CalculatedUse=OfferUse & {points:number;cashCents:number;qualified:boolean};
function tally(rule:OfferUsageRule,uses:OfferUse[],strict=false){
  const limit=limitOf(rule);
  let used=0,spendCents=0,qualifyingCents=0,points=0,cashCents=0,pending=0,unverified=0;
  const exhausted=()=>limit!=null&&used>=limit||rule.pointsCap!=null&&points>=rule.pointsCap||
    rule.capCents!=null&&cashCents>=rule.capCents;
  const rows:CalculatedUse[]=[];
  // Work from raw spends, so undoing or correcting a receipt never strands
  // a clipped estimate. Same-day uses retain their entry order.
  for(const u of [...uses].sort((a,b)=>a.usedOn.localeCompare(b.usedOn))){
    if(strict)check(!exhausted(),'已达到使用次数或奖励上限，请检查已有记录。');
    if(u.factOnly){
      // Keep the attested use visible, but do not feed it to a cumulative
      // threshold, estimate a fixed reward, or change an existing receipt.
      used++;pending++;unverified++;
      if(u.spendCents!=null)spendCents+=u.spendCents;
      rows.push({...u,qualified:false,points:0,cashCents:0});
      continue;
    }
    const spend=u.spendCents??0;
    spendCents+=spend;
    qualifyingCents+=spend;
    const qualified=!rule.cumulativeSpend||qualifyingCents>=(rule.minCents??0)||u.id==='legacy'&&u.spendCents==null;
    if(!qualified){
      if(strict)check(!u.receivedOn,'尚未达到累计消费门槛，请核对金额。');
      rows.push({...u,qualified,points:0,cashCents:0});
      continue;
    }
    if(strict&&u.spendCents!=null&&!rule.cumulativeSpend)check(spend>=(rule.minCents??0),'本笔消费未达到优惠门槛。');
    const grossPoints=rule.pointsPerDollar?Math.floor(qualifyingCents*rule.pointsPerDollar/100):rule.fixedPoints??0;
    const grossCash=rule.rateBps?Math.round(qualifyingCents*rule.rateBps/10000):rule.rewardCents??0;
    const pointRoom=rule.pointsCap==null?Infinity:Math.max(0,rule.pointsCap-points);
    const cashRoom=rule.capCents==null?Infinity:Math.max(0,rule.capCents-cashCents);
    if(strict)check((u.receivedPoints??0)<=pointRoom&&(u.receivedCents??0)<=cashRoom,'已超过奖励上限，请核对到账金额或积分。');
    const credited=u.receivedOn?u.receivedPoints??0:Math.min(grossPoints,pointRoom);
    const cashback=u.receivedOn?u.receivedCents??0:Math.min(grossCash,cashRoom);
    points+=credited;cashCents+=cashback;used++;
    if(!u.receivedOn)pending++;
    rows.push({...u,qualified,points:credited,cashCents:cashback});
    qualifyingCents=0;
  }
  return {rule,rows,used,points,cashCents,spendCents,qualifyingCents,pending,unverified,exhausted:exhausted(),
    remainingUses:limit==null?undefined:Math.max(0,limit-used),
    remainingPoints:unverified||rule.pointsCap==null?undefined:Math.max(0,rule.pointsCap-points),
    remainingCents:unverified||rule.capCents==null?undefined:Math.max(0,rule.capCents-cashCents)};
}
const period=(rule:OfferUsageRule,date:string)=>rule.period==='year'?date.slice(0,4):'all';
export function offerProgress(o:CardOffer,today:string){
  const rule=offerUsageRule(o);
  return tally(rule,offerUses(o).filter(u=>period(rule,u.usedOn)===period(rule,today)));
}
export type OfferProgress=ReturnType<typeof offerProgress>;
function periods(rule:OfferUsageRule,uses:OfferUse[]){
  const parts=new Map<string,OfferUse[]>();
  for(const u of uses){
    const key=period(rule,u.usedOn);
    if(!parts.has(key))parts.set(key,[]);
    parts.get(key)!.push(u);
  }
  return [...parts.values()];
}
export function offerHistory(o:CardOffer){
  const rule=offerUsageRule(o);
  return periods(rule,offerUses(o)).flatMap(list=>tally(rule,list).rows)
    .sort((a,b)=>a.usedOn.localeCompare(b.usedOn)).reverse();
}
export function validateOfferUses(o:CardOffer,today:string,opened?:string){
  const rule=offerUsageRule(o);
  if(o.usageRule)validateRule(rule);
  if(o.uses!=null)check(Array.isArray(o.uses)&&o.usedOn===undefined&&o.receivedOn===undefined&&o.receivedCents===undefined,'使用记录重复。');
  if(!o.usedOn)check(o.receivedOn===undefined&&o.receivedCents===undefined,'请先确认使用。');
  const ids=new Set<string>();
  const uses=offerUses(o);
  for(const u of uses){
    check(u.factOnly===undefined||u.factOnly===true,'请核对使用记录。');
    check(u.factOnly||o.status==='enrolled','请先领取优惠。');
    check(typeof u.id==='string'&&/^[a-zA-Z0-9:_-]{1,160}$/.test(u.id)&&!ids.has(u.id),'使用记录编号无效或重复。');
    ids.add(u.id);
    check(validDate(u.usedOn)&&u.usedOn<=today&&(u.factOnly||(!o.start||o.start<=u.usedOn)&&(!o.end||o.end>=u.usedOn))&&
      (!opened||opened<=u.usedOn),'使用日须在开卡后、优惠期内且不能晚于今天。');
    check(u.spendCents===undefined?u.factOnly||u.id==='legacy'||!needsSpend(rule):checkNumber(u.spendCents),'请填写本笔实际消费金额。');
    if(u.receivedOn!==undefined||u.receivedPoints!==undefined||u.receivedCents!==undefined){
      check(!u.factOnly,'请先核实使用记录和优惠条款，再登记到账。');
      check(validDate(u.receivedOn)&&u.receivedOn>=u.usedOn&&u.receivedOn<=today,'到账日不能早于使用日或晚于今天。');
      const amount=pointsRule(rule)&&!(u.id==='legacy'&&u.receivedCents!==undefined);
      check(amount?u.receivedCents===undefined&&checkNumber(u.receivedPoints!,true):
        u.receivedPoints===undefined&&checkNumber(u.receivedCents!,true),'请核对实际到账数值和单位。');
    }
  }
  for(const list of periods(rule,uses))tally(rule,list,true);
}
function withUses(o:CardOffer,uses:OfferUse[],today:string){
  const {usedOn,receivedOn,receivedCents,uses:previous,...base}=o;
  const next:CardOffer=uses.length?{...base,uses}:base;
  validateOfferUses(next,today);
  return next;
}
export function addOfferUse(o:CardOffer,input:Pick<OfferUse,'id'|'usedOn'|'spendCents'|'factOnly'>,today:string){
  check(!o.archived&&input.id!=='legacy'&&validDate(today),'请检查优惠和使用日期。');
  const uses=offerUses(o);
  const same=uses.find(u=>u.id===input.id);
  if(same){
    check(same.usedOn===input.usedOn&&same.spendCents===input.spendCents&&same.factOnly===input.factOnly,'这笔使用已经记录，金额、日期或核实状态不同。');
    return o;
  }
  const {id,usedOn,spendCents}=input;
  return withUses(o,[...uses,{id,usedOn,...(spendCents==null?{}:{spendCents}),...(input.factOnly?{factOnly:true}:{})}],today);
}
export function editOfferUse(o:CardOffer,id:string,update:OfferUse|undefined,today:string){
  check(!o.archived&&offerUses(o).some(u=>u.id===id)&&(!update||id===update.id),'找不到使用记录。');
  return withUses(o,offerUses(o).flatMap(u=>u.id!==id?[u]:update?[update]:[]),today);
}
