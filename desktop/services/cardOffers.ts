import type {User} from '../types';
import {cardFlowStateOf,flowNodes,type FlowNode} from './cardFlowModel';
import {profileOf,setWalletProfile,walletProduct,walletQueue,type WalletProfile} from './walletBenefits';
import {offerProgress,offerUses,validateOfferUses,type OfferUse,type OfferProgress} from './offerUsage';
import type {OfferUsageRule} from './offerUsageRule';
import {localDateKey,validDate} from './localDate';

export type OfferChannel='store'|'online'|'both';
export type CardOffer={
  id:string; title:string; merchant?:string; merchantZh?:string; category?:string; start?:string; end?:string;
  channel?:OfferChannel; channelOrigin?:'dot'|'api'|'rule'; channelEvidence?:string; rateBps?:number; rewardCents?:number; minCents?:number; capCents?:number;
  terms?:string; translationZh?:string; translationOrigin?:'chrome'|'api'|'dot'; status?:'available'|'enrolled'|'unknown'; usedOn?:string; receivedOn?:string;
  uses?:OfferUse[]; usageRule?:OfferUsageRule;
  receivedCents?:number; archived?:boolean; importedAt?:string; corrected?:boolean;
  source?:{card:string;offer:string;at:string};
};
export const getOffers=(user:User,id:string):CardOffer[]=>profileOf(user,id)?.offers??[];
export function offerState(offer:CardOffer,today:string,progress?:OfferProgress){
  if(offer.archived)return 'archived';
  if(offer.uses?.length||offer.usedOn){
    const p=progress??offerProgress(offer,today);
    if(p.exhausted||p.rule.mode==='unknown'&&p.used>0)return p.pending?'used':'received';
  }
  if(offer.end&&offer.end<today)return 'expired';
  if(offer.start&&offer.start>today)return 'upcoming';
  return offer.status??'unknown';
}
const dollars=(n:number)=>'$'+(n/100).toLocaleString('en-US',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2});
export function offerRule(o:CardOffer){
  const reward=o.rateBps?o.rateBps/100+'%':o.rewardCents?dollars(o.rewardCents):'';
  return reward?(o.minCents?'满 '+dollars(o.minCents)+' ':'')+'返 '+reward:'条件待核实';
}
export const validCents=(n:unknown,zero=false):n is number=>Number.isSafeInteger(n)&&Number(n)>=(zero?0:1)&&Number(n)<=999999999;
// Quoting raw terms and recommending a payment method have different requirements.
// In particular, a missing channel is not permission to pay either way. Keep the
// original receipt and usage history untouched until the missing facts are verified.
export function offerReview(o:CardOffer,today:string,p:OfferProgress=offerProgress(o,today)){
  const channel:OfferChannel|'unknown'=o.channel==='both'||o.channel==='online'||o.channel==='store'?o.channel:'unknown';
  const {rule,remainingUses}=p;
  const unknownUsage=p.unverified>0||p.rows.some(row=>row.receivedOn?!validCents(row.receivedCents,true):
    (rule.rateBps||rule.cumulativeSpend)&&!validCents(row.spendCents));
  const remainingCents=unknownUsage?undefined:p.remainingCents;
  function reason(){
    if(o.status!=='enrolled'&&o.status!=='available')return '领取状态待核实';
    if(channel==='unknown')return '适用渠道待核实';
    if(!validCents(o.minCents,true))return '消费门槛待核实';
    if(!!o.rewardCents===!!o.rateBps||o.rewardCents!==undefined&&!validCents(o.rewardCents)||
      o.rateBps!==undefined&&(!validCents(o.rateBps)||o.rateBps>10000)||
      rule.minCents!==o.minCents||rule.rateBps!==o.rateBps||rule.rewardCents!==o.rewardCents)return '条件待核实';
    if(rule.mode==='repeat'&&!validCents(remainingUses,true)||rule.mode==='unknown'&&p.used>0&&!p.exhausted)
      return '剩余次数待核实';
    if(unknownUsage||(o.rateBps!==undefined||o.capCents!==undefined)&&!validCents(remainingCents,true)||
      o.capCents!==undefined&&o.capCents!==rule.capCents)return '剩余返现待核实';
  }
  return {channel,remainingCents,remainingUses:unknownUsage?undefined:remainingUses,reviewReason:reason()};
}
export function quoteOffer(o:CardOffer,amountCents:number,today=localDateKey(),progress?:OfferProgress){
  if(!validCents(amountCents,true)||!!o.rateBps===!!o.rewardCents)return;
  const p=progress??offerProgress(o,today);
  if(p.unverified>0)return;
  if(p.exhausted)return 0;
  if(p.rule.cumulativeSpend)amountCents+=p.qualifyingCents;
  if(amountCents<(o.minCents??0))return 0;
  const amount=o.rateBps?Math.round(amountCents*o.rateBps/10000):o.rewardCents!;
  return Math.min(amount,p.remainingCents??amount);
}
const key=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function cards(user:User){
  const state=cardFlowStateOf(user);
  const skip=new Set([...(state.libraryDeletedIds??[]),...(state.libraryArchivedIds??[]),
    ...walletQueue(user).pending.map(n=>n.id),...(state.archivedNodes??[]).map(n=>n.id)]);
  return flowNodes(user,state).filter(n=>n.active&&!skip.has(n.id)&&n.inLibrary!==false&&n.cardType==='信用卡');
}
export function offerMerchants(user:User){
  const names=new Map<string,string>();
  for(const card of cards(user))for(const o of getOffers(user,card.id))if(o.merchant&&!o.archived)names.set(key(o.merchant),o.merchant);
  return [...names.values()].sort((a,b)=>a.localeCompare(b));
}
export type OfferMatch={node:FlowNode;offer?:CardOffer;savingsCents?:number;reason:string;eligible:boolean;needsReview?:boolean};
export const offerCandidateNotice='以下为全部候选，实际优惠以条款为准。';
type PurchaseChannel='store'|'online';
function candidate(node:FlowNode,o:CardOffer,amount:number|undefined,channel:PurchaseChannel|undefined,today:string):OfferMatch{
  const p=offerProgress(o,today);
  const state=offerState(o,today,p);
  const {reviewReason}=offerReview(o,today,p);
  const value=!reviewReason&&amount!==undefined&&channel?quoteOffer(o,amount,today,p):undefined;
  const reason=state==='expired'?'已过期':state==='upcoming'?'尚未开始':
    p.exhausted&&!p.unverified?'已使用':
    reviewReason?reviewReason:
    channel&&o.channel!=='both'&&o.channel!==channel?(o.channel==='store'?'仅门店':'仅线上'):
    !channel||amount===undefined?(state==='available'?'需先领取':'候选优惠'):
    value===undefined?'条件待核实':!value&&amount<(o.minCents??0)?'未达门槛':
    state==='available'?'需先领取':state!=='enrolled'?'领取状态待核实':value===0?'预计无返现':'';
  return reason?{node,offer:o,eligible:false,reason,needsReview:reason===reviewReason}:
    {node,offer:o,eligible:true,savingsCents:value,reason:'已领取'};
}
// Browsing shows every matching offer, including ones whose conditions need
// review. Only rank a single best offer per card for a concrete purchase.
export function offerGroups(user:User,merchant:string,amountCents:number|undefined,channel:PurchaseChannel|undefined,today:string):OfferMatch[][]{
  if(!validDate(today)||amountCents!==undefined&&!validCents(amountCents)||!merchant.trim()||merchant.trim().length>80||
      channel!==undefined&&!['store','online'].includes(channel))return [];
  const browse=amountCents===undefined||channel===undefined;
  const target=key(merchant);
  const rank=(m:OfferMatch)=>m.eligible?m.savingsCents!:m.reason==='需先领取'?0:m.offer?-1:-2;
  const order=(a:OfferMatch,b:OfferMatch)=>rank(b)-rank(a)||(a.offer?.end??'9999').localeCompare(b.offer?.end??'9999');
  const groups=cards(user).map((node):OfferMatch[]=>{
    const matches=getOffers(user,node.id).filter(o=>!o.archived&&o.merchant&&key(o.merchant)===target)
      .map(o=>candidate(node,o,amountCents,channel,today));
    if(!matches.length)return [{node,eligible:false,reason:'无匹配优惠'}];
    return browse?matches:[matches.sort(order)[0]];
  });
  return groups.sort(([a],[b])=>browse?Number(!!b.offer)-Number(!!a.offer):order(a,b));
}
export function compareOffers(user:User,merchant:string,amountCents:number|undefined,channel:PurchaseChannel|undefined,today:string){
  return offerGroups(user,merchant,amountCents,channel,today).flat();
}

// Same calendar-year convention as the existing benefit records. The wallet is
// a reporting view, never an additional source of income transactions.
export function annualValue(profile:WalletProfile|undefined,year:string,fee:string){
  const credits=profile?.usage?.filter(u=>u.date.slice(0,4)===year&&validCents(u.amountCents,true))??[];
  const settled=profile?.offers?.flatMap(offerUses).filter(o=>o.usedOn&&o.receivedOn?.slice(0,4)===year&&validCents(o.receivedCents,true))??[];
  const benefits=credits.reduce((n,u)=>n+u.amountCents!,0);
  const offers=settled.reduce((n,o)=>n+o.receivedCents!,0);
  const total=benefits+offers;
  const feeCents=fee==='无'?0:/^\$\d+(\.\d{1,2})?$/.test(fee)?Math.round(Number(fee.slice(1))*100):undefined;
  return {benefits,offers,total,hasBenefits:!!credits.length,hasOffers:!!settled.length,
    feeCents,net:feeCents===undefined?undefined:total-feeCents};
}

function check(ok:unknown,msg:string):asserts ok {if(!ok)throw Error(msg);}
export function validateOffer(o:CardOffer, fromPacket=false){
  const str=(s:unknown,n:number)=>typeof s==='string'&&!!s.trim()&&s.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);
  check(str(o.title,100)&&str(o.merchant,80),'请填写商家和优惠名称。');
  check(!/(?:\d[ -]?){13,19}|sk-[a-zA-Z0-9_-]{12,}/.test([o.title,o.category,o.merchant,o.terms].join('\n')),'请勿填写完整卡号或密钥。');
  check((o.category===undefined||str(o.category,40))&&(o.terms===undefined||str(o.terms,800)),'请检查分类和条款长度。');
  const legacyFact=!fromPacket&&o.status===undefined&&o.uses?.length&&o.uses.every(u=>u.factOnly===true);
  check((o.channel===undefined||['store','online','both'].includes(o.channel))&&
    (legacyFact||['available','enrolled','unknown'].includes(o.status!)),'请检查领取状态和渠道。');
  check((o.start===undefined||validDate(o.start))&&(o.end===undefined||validDate(o.end))&&!(o.start&&o.end&&o.end<o.start),'请核对优惠起止日期。');
  check(o.rateBps===undefined||validCents(o.rateBps)&&o.rateBps<=10000,'返现比例应在 0.01% 到 100% 之间。');
  check(o.rewardCents===undefined||validCents(o.rewardCents),'固定返现金额不正确。');
  check(o.rateBps===undefined||o.rewardCents===undefined,'固定返现和比例返现只能选择一种。');
  check((o.minCents===undefined||validCents(o.minCents,true))&&(o.capCents===undefined||validCents(o.capCents)),'请检查消费门槛和返现上限。');
}
export function saveOffer(user:User,id:string,offer:CardOffer,expected:number,today:string){
  const profile=profileOf(user,id);
  const before=getOffers(user,id);
  check(offer.id&&validDate(today),'请核对优惠记录。');
  const old=before.find(o=>o.id===offer.id);
  check(!old?.archived,'请先恢复这条优惠。');
  validateOffer(offer);validateOfferUses(offer,today,profile?.opened);
  const next={...offer};
  // The localized label is display-only and bound to the exact imported merchant.
  if(old?.merchantZh&&old.merchant===offer.merchant)next.merchantZh=old.merchantZh;
  else delete next.merchantZh;
  if(old?.source){
    next.source=old.source;
    const fields=(o:CardOffer)=>[o.merchant,o.title,o.terms,o.category,o.start,o.end,o.channel,o.status,o.rateBps,o.rewardCents,o.minCents,o.capCents];
    if(old.corrected||JSON.stringify(fields(old))!==JSON.stringify(fields(offer)))next.corrected=true;
    else delete next.corrected;
    if(old.terms===offer.terms&&old.channel===offer.channel&&old.channelOrigin){
      next.channelOrigin=old.channelOrigin;next.channelEvidence=old.channelEvidence;
    }else {delete next.channelOrigin;delete next.channelEvidence;}
    if(old.terms===offer.terms&&old.translationZh){next.translationZh=old.translationZh;next.translationOrigin=old.translationOrigin;}
    else {delete next.translationZh;delete next.translationOrigin;}
  }
  setWalletProfile(user,id,{offers:old?before.map(o=>o.id===old.id?next:o):[...before,next]},expected);
}
export function archiveOffer(user:User,id:string,offerId:string,archived:boolean,expected:number){
  const offers=getOffers(user,id);
  check(offers.some(o=>o.id===offerId),'找不到该优惠。');
  setWalletProfile(user,id,{offers:offers.map(o=>o.id===offerId?{...o,archived}:o)},expected);
}

