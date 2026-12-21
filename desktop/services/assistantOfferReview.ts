import type {User} from '../types';
import {offerLabel,redactAIText} from '../electron/backup-reading.mjs';
import {cardFlowStateOf,flowNodes,profileNodeId} from './cardFlowModel';
import {walletQueue} from './walletBenefits';
import {applyOfferReview} from './offerTransfer';
import {canReviewTerms,isValidOfferTranslation} from './offerTranslation';

type ReviewRow={id:string;terms:string;zh?:string;channel?:'store'|'online'|'both';evidence?:string};
type ReviewRequest={nodeId:string;id?:string;query?:string;needs?:'channel'|'translation'|'either';offset?:number;limit?:number};
const reviewKey=(s:unknown):s is string=>typeof s==='string'&&/^offer:[a-f0-9]{64}$/.test(s);
const clean=(s:string)=>redactAIText(s)===s&&
  !/(?:\p{Nd}[\s._–—-]*){9}|(?:[*•●x]{2,}|ending(?:\s+in)?|last\s*4)\s*\p{Nd}|\b(?:authorization|passphrase)\s*[:=]|安全码|口令|凭据/iu.test(s.normalize('NFKC'));
const safe=(s:unknown):s is string=>typeof s==='string'&&canReviewTerms(s)&&clean(s);
export const merchantOf=(s:unknown)=>safe(s)?offerLabel(s):undefined;
const normalize=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
const keys=['module','nodeId','id','query','needs','offset','limit'];

// Imported IDs contain the extension's card-pairing ID. Return only an opaque
// handle bound to the active profile, one wallet node and the exact local ID.
export async function keyOf(owner:string,node:string,id:string){
  const bytes=new TextEncoder().encode(JSON.stringify(['walletOfferReview/v1',owner,node,id]));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return 'offer:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
export function reviewable(user:User,nodeId:string,includeNoTerms=false){
  if(typeof nodeId!=='string'||!/^[\w:.-]{1,180}$/.test(nodeId))throw Error('请提供 walletCards 中单张卡片的准确 ID。');
  const state=cardFlowStateOf(user);
  const nodes=flowNodes(user,state).filter(n=>n.id===nodeId);
  const profiles=state.walletProfiles?.filter(p=>p.nodeId===nodeId)??[];
  const node=nodes[0];
  if(nodes.length!==1||!node.active||node.inLibrary===false||profiles.length>1||
    (node.accountId&&nodeId!==profileNodeId(node.accountId))||state.libraryDeletedIds?.includes(nodeId)||
    state.libraryArchivedIds?.includes(nodeId)||state.archivedNodes?.some(n=>n.id===nodeId)||
    walletQueue(user).pending.some(n=>n.id===nodeId))throw Error('请在当前卡夹核对卡片及其关联状态。');
  const cardRevision=profiles[0]?.revision??0,offers=profiles[0]?.offers??[];
  if(!Number.isSafeInteger(cardRevision)||cardRevision<0||new Set(offers.map(o=>o.id)).size!==offers.length)
    throw Error('优惠编号或卡片版本异常，请先核对卡片。');
  return {cardRevision,offers:offers.filter(o=>!o.archived&&typeof o.id==='string'&&o.id&&(safe(o.terms)||(includeNoTerms&&!o.terms)))};
}

export async function queryOfferReview(user:User,request:unknown):Promise<{
  userId:string;module:string;cardRevision:number;offset:number;limit:number;total:number;records:Record<string,unknown>[];
}> {
  const q=request as ReviewRequest;
  if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).some(k=>!keys.includes(k))||
      (q.id!==undefined&&!reviewKey(q.id))||(q.needs!==undefined&&!['channel','translation','either'].includes(q.needs))||
      (q.query!==undefined&&(typeof q.query!=='string'||!q.query.trim()||q.query.length>80)))
    throw Error('优惠核对仅支持单一卡片、商家、待补项目、优惠编号和分页。');
  const {nodeId,offset=0,limit=25}=q;
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)
    throw Error('每页可核对 1–100 项，offset 必须为非负整数。');
  const {cardRevision,offers}=reviewable(user,nodeId);
  const needle=q.query?normalize(q.query):'';
  const visible=offers.filter(o=>{
    if(needle&&!normalize(merchantOf(o.merchant)??'').includes(needle))return false;
    if(q.needs===undefined)return true;
    if(!o.source||o.corrected)return false;
    return (q.needs!=='translation'&&!o.channel)||(q.needs!=='channel'&&!o.translationZh);
  });
  const projected=await Promise.all((q.id?visible:visible.slice(offset,offset+limit)).map(async o=>{
    const id=await keyOf(user.id,nodeId,o.id);
    const merchant=merchantOf(o.merchant);
    // Keep bad-but-safe translations visible for correction. Never reveal a
    // credential, even when a longer translation passes the numeric validator.
    const translationZh=typeof o.translationZh==='string'&&clean(o.translationZh)&&
      (canReviewTerms(o.translationZh)||isValidOfferTranslation(o.terms!,o.translationZh))?o.translationZh:undefined;
    const origin=o.translationOrigin;
    const channel=['store','online','both'].includes(o.channel)?o.channel:undefined;
    const channelOrigin=['dot','api','rule'].includes(o.channelOrigin)?o.channelOrigin:undefined;
    const channelEvidence=safe(o.channelEvidence)&&o.terms!.includes(o.channelEvidence)?o.channelEvidence:undefined;
    return {id,terms:o.terms,editable:!!o.source&&!o.corrected,...(merchant&&{merchant}),
      ...(channel&&{channel,...(channelOrigin&&{channelOrigin}),...(channelEvidence&&{channelEvidence})}),
      ...(translationZh&&{translationZh,
      ...((origin==='dot'||origin==='api'||origin==='chrome')&&{translationOrigin:origin})})};
  }));
  const filtered=q.id?projected.filter(r=>r.id===q.id):projected;
  return {userId:user.id,module:'walletOfferReview',cardRevision,offset,limit,
    total:q.id?filtered.length:visible.length,records:q.id?filtered.slice(offset,offset+limit):filtered};
}

export async function updateOfferReview(user:User,nodeId:string,expectedRevision:number,rows:ReviewRow[]) {
  const {cardRevision,offers}=reviewable(user,nodeId);
  if(cardRevision!==expectedRevision)throw Error('卡片版本已变更，请重新查询 walletOfferReview。');
  const index=new Map(await Promise.all(offers.map(async o=>[await keyOf(user.id,nodeId,o.id),o] as const)));
  if(index.size!==offers.length)throw Error('无法唯一定位优惠。');
  const seen=new Set<string>();
  const updates=rows.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['id','terms','zh','channel','evidence'].includes(k))||
        !reviewKey(row.id)||seen.has(row.id))throw Error('请核对优惠编号和提交字段，编号不能重复。');
    seen.add(row.id);
    const offer=index.get(row.id);
    if(!offer||!safe(row.terms)||row.terms!==offer.terms)throw Error('优惠或原文已变化，请重新查询后核对。');
    if(row.zh!==undefined&&(!isValidOfferTranslation(row.terms,row.zh)||!clean(row.zh)))
      throw Error('请核对译文中的数字、单位与敏感信息。');
    if(row.zh===undefined&&row.channel===undefined)throw Error('请至少提供中文译文或有依据的渠道。');
    if((row.channel!==undefined||row.evidence!==undefined)&&
      (!['store','online','both'].includes(row.channel)||!safe(row.evidence)||row.evidence.length>500||!row.terms.includes(row.evidence)))
      throw Error('渠道与逐字引用的原文依据须同时填写。');
    return {id:offer.id,terms:row.terms,...(row.zh!==undefined&&{zh:row.zh}),
      ...(row.channel!==undefined&&{channel:row.channel,evidence:row.evidence})};
  });
  const changed=applyOfferReview(user,nodeId,updates,expectedRevision,'dot');
  const revision=user.cardFlow?.walletProfiles?.find(p=>p.nodeId===nodeId)?.revision;
  return {before:{revision:cardRevision},after:{revision,reviewed:rows.length,changed},changed};
}
