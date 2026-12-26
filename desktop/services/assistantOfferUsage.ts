import type {User} from '../types';
import {keyOf,merchantOf,reviewable} from './assistantOfferReview';
import {saveOffer,validCents,type CardOffer} from './cardOffers';
import {localDateKey,validDate} from './localDate';
import {merchantDisplay} from './offerReading';
import {addOfferUse,offerProgress,offerUses,possibleRepeat,useReviewReason} from './offerUsage';

const normalize=(s:string)=>s.replace(/[®™]/g,'').normalize('NFKC').toLowerCase().replace(/[\s'’.-]+/g,'');
const handle=(v:unknown)=>typeof v==='string'&&/^offer:[a-f0-9]{64}$/.test(v);
type Request={module:string;nodeId:string;id?:string;date?:string;query?:string;offset?:number;limit?:number};

// Use the same card/profile-bound references as the authorized review view.
// This query deliberately exposes neither original terms nor card pairing IDs.
function candidates(user:User,nodeId:string){
  const {offers,cardRevision}=reviewable(user,nodeId,true);
  return {cardRevision,offers:offers.filter(o=>!!merchantOf(o.merchant))};
}
function labels(o:CardOffer){
  const names=merchantDisplay(o);
  return {merchant:merchantOf(o.merchant)!,merchantZh:merchantOf(names.zh),title:merchantOf(o.title)};
}
function progress(o:CardOffer,day:string){
  const {rule,exhausted,used,remainingUses,points,remainingPoints,cashCents,remainingCents,spendCents,qualifyingCents,pending,unverified,rows}=offerProgress(o,day);
  const {mode,maxUses,pointsPerDollar,pointsCap,fixedPoints,rateBps,rewardCents,minCents,capCents,period,cumulativeSpend}=rule;
  // Do not forward malformed backup fields, even if the key itself is allowed.
  if(!['single','repeat','ongoing','unknown'].includes(mode)||period!==undefined&&period!=='year'||
    cumulativeSpend!==undefined&&typeof cumulativeSpend!=='boolean'||typeof exhausted!=='boolean'||
    [maxUses,pointsPerDollar,pointsCap,fixedPoints,rateBps,rewardCents,minCents,capCents,used,remainingUses,
      points,remainingPoints,cashCents,remainingCents,spendCents,qualifyingCents,pending,unverified]
      .some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<0)))throw Error('请先在卡夹核实优惠规则与使用记录。');
  return {rule:{mode,maxUses,pointsPerDollar,pointsCap,fixedPoints,rateBps,rewardCents,minCents,capCents,period,cumulativeSpend},
    exhausted,used,remainingUses,points,remainingPoints,cashCents,remainingCents,
    spendCents:rows.some(r=>r.factOnly&&r.spendCents===undefined)?undefined:spendCents,qualifyingCents,pending,unverified};
}

export async function queryOfferUsage(user:User,request:unknown):Promise<{
  userId:string;module:string;cardRevision:number;offset:number;limit:number;total:number;records:Record<string,unknown>[];
}>{
  const q=request as Request;
  if(!q||q.module!=='walletOfferUsage'||Object.keys(q).some(k=>!['module','nodeId','id','query','date','limit','offset'].includes(k))||
    q.date!==undefined&&!validDate(q.date)||q.id!==undefined&&!handle(q.id)||q.query!==undefined&&(typeof q.query!=='string'||q.query.length>80||!normalize(q.query)))
    throw Error('请提供准确卡片编号，可选商家名、优惠编号和分页。');
  const {nodeId,id,limit=25,offset=0}=q;
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)throw Error('优惠查询分页无效。');
  const {offers,cardRevision}=candidates(user,nodeId);
  const needle=q.query?normalize(q.query):'',day=q.date??localDateKey();
  const filtered=offers.filter(o=>{
    if(!needle)return true;
    const {merchant,merchantZh}=labels(o);
    const local=merchantDisplay({merchant});
    return [merchant,merchantZh,merchantOf(local.en),merchantOf(local.zh)].some(s=>s&&normalize(s).includes(needle));
  });
  const page=id?filtered:filtered.slice(offset,offset+limit);
  const keyed=await Promise.all(page.map(async o=>({o,id:await keyOf(user.id,nodeId,o.id)})));
  const matches=id?keyed.filter(r=>r.id===id):keyed;
  const records=(id?matches.slice(offset,offset+limit):matches).map(({o,id})=>({
    id,...labels(o),cardRevision,status:['enrolled','available'].includes(o.status!)?o.status:'unknown',
    start:validDate(o.start)?o.start:undefined,end:validDate(o.end)?o.end:undefined,progress:progress(o,day)
  }));
  return {userId:user.id,module:q.module,cardRevision,offset,limit,total:id?matches.length:filtered.length,records};
}

// Called only on the cloned preview/commit snapshot, inside the write queue.
// Refuse ambiguous duplicates even when another client uses a new batch ID.
export async function recordOfferUse(user:User,nodeId:string,input:Record<string,any>){
  const {cardOfferId,expectedRevision,usedOn,spendCents,ownerConfirmed}=input;
  const today=localDateKey();
  if(ownerConfirmed!==true||!handle(cardOfferId)||spendCents!==undefined&&!validCents(spendCents)||!validDate(usedOn)||usedOn>today)
    throw Error('请核实本人已使用的优惠和日期。消费金额如有填写，应为正整数美分。');
  const {offers,cardRevision}=candidates(user,nodeId);
  if(cardRevision!==expectedRevision)throw Error('卡片版本已变化，请重新查询 walletOfferUsage。');
  const keyed=await Promise.all(offers.map(async o=>({o,id:await keyOf(user.id,nodeId,o.id)})));
  const matches=keyed.filter(r=>r.id===cardOfferId);
  if(matches.length!==1)throw Error('这张卡中未找到唯一对应的优惠，请重新核对。');
  const o=matches[0].o;
  const opened=user.cardFlow?.walletProfiles?.find(p=>p.nodeId===nodeId)?.opened;
  if(opened&&opened>usedOn)throw Error('消费日不能早于开卡日。');
  const id='use:'+cardOfferId.slice(6)+':'+usedOn+':'+(spendCents??'unspecified');
  if(offerUses(o).some(r=>r.id===id)||possibleRepeat(o,usedOn,spendCents))
    throw Error('同一优惠当天已有可能重复的使用记录。若确实用了两次，请先核对并在卡片使用记录中补录。');
  const before={...labels(o),cardOfferId,revision:cardRevision,progress:progress(o,usedOn)};
  const reviewReason=useReviewReason(o,usedOn,spendCents);
  const fact=reviewReason?{factOnly:true as const,reviewReason}:{};
  const next=addOfferUse(o,{id,usedOn,spendCents,factOnly:fact.factOnly},today);
  saveOffer(user,nodeId,next,expectedRevision,today);
  const revision=user.cardFlow?.walletProfiles?.find(p=>p.nodeId===nodeId)?.revision;
  if(revision!==cardRevision+1)throw Error('未能核实卡片更新版本，请刷新。');
  return {before,after:{cardOfferId,usedOn,...(spendCents===undefined?{}:{spendCents}),...fact,revision,progress:progress(next,usedOn)}};
}
