import {isValidMerchantTranslation,isValidOfferTranslation} from './offerTranslation';
import {inferOfferChannel,verifiedChannel} from './offerChannel';
import {offerSummary} from './offerSummary';
import type {User} from '../types';
import {cardFlowStateOf,flowNodes} from './cardFlowModel';
import {profileOf,setWalletProfile,walletProduct} from './walletBenefits';
import {type CardOffer,type OfferChannel,getOffers,validateOffer} from './cardOffers';

type ExchangeOffer=Omit<CardOffer,'uses'|'usageRule'|'usedOn'|'receivedOn'|'receivedCents'|'archived'|'corrected'|'source'|'importedAt'>;
export type OfferPacket={format:'housekeeper.card-offers';version:1;generatedAt:string;
  skippedTranslations?:number;skippedMerchantTranslations?:number;
  card:{ref:string;label:string;product:string};offers:ExchangeOffer[]};
type ObjectRow=Record<string,unknown>;
function requireKeys(o:unknown,fields:string[]):asserts o is ObjectRow {
  if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!fields.includes(k)))
    throw Error('文件含不支持的字段。请仅导入 Card Offers 导出的优惠文件。');
}
const isRef=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s);
export function parsePacket(text:string):OfferPacket{
  if(text.length>1024*1024)throw Error('文件过大，请分批导入。');
  let data:unknown;
  try{data=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('请粘贴完整的优惠数据或选择 JSON 文件。');}
  requireKeys(data,['format','version','generatedAt','card','offers']);
  requireKeys(data.card,['ref','label','product']);
  const {ref,label,product}=data.card;
  if(data.format!=='housekeeper.card-offers'||data.version!==1||!isRef(ref)||typeof label!=='string'||
    !label.trim()||label.length>80||typeof product!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(product)||
    typeof data.generatedAt!=='string'||!Number.isFinite(Date.parse(data.generatedAt))||
    new Date(data.generatedAt).toISOString()!==data.generatedAt||Date.parse(data.generatedAt)>Date.now()+300000||
    !Array.isArray(data.offers)||!data.offers.length||data.offers.length>500)
    throw Error('文件格式、时间或优惠数量有误。每次可导入一张卡的 1 至 500 项。');
  let skippedTranslations=0,skippedMerchantTranslations=0;
  const ids=new Set<string>();
  for(const o of data.offers){
    requireKeys(o,['id','title','merchant','merchantZh','category','start','end','channel','rateBps','rewardCents','minCents','capCents','terms','chromeZh','status']);
    if(typeof o.id!=='string'||!isRef(o.id)||ids.has(o.id))throw Error('优惠编号无效或重复。');
    ids.add(o.id);
    if(o.channel==='unknown')delete o.channel;
    if(typeof o.category==='string'&&!o.category.trim())delete o.category;
    validateOffer(o as CardOffer,true);
    if(o.merchantZh!==undefined){
      if(typeof o.merchantZh!=='string'||o.merchantZh.length>160)throw Error('插件商家译名格式错误。');
      if(typeof o.merchant==='string'&&isValidMerchantTranslation(o.merchant,o.merchantZh))o.merchantZh=o.merchantZh.trim();
      else {delete o.merchantZh;skippedMerchantTranslations++;}
    }
    if(o.chromeZh!==undefined){
      if(typeof o.chromeZh!=='string'||o.chromeZh.length>1600)throw Error('插件译文格式错误。');
      if(typeof o.terms==='string'&&isValidOfferTranslation(o.terms,o.chromeZh)){
        o.translationZh=o.chromeZh;o.translationOrigin='chrome';
      }else skippedTranslations++;
      delete o.chromeZh;
    }
    if(o.channel===undefined){
      const channel=inferOfferChannel(o as CardOffer);
      if(channel){o.channel=channel;o.channelOrigin='rule';}
    }
  }
  if(/(?:\d[ -]?){13,19}|sk-[a-zA-Z0-9_-]{12,}/.test([label,...data.offers.flatMap(o=>[o.merchant,o.category,o.title,o.terms])].join('\n')))
    throw Error('疑似包含完整卡号或密钥，请移除敏感信息后重试。');
  return {...data,skippedTranslations,skippedMerchantTranslations} as unknown as OfferPacket;
}
function signature(o:CardOffer){
  return JSON.stringify([o.merchant?.trim().toLowerCase(),o.start,o.end,o.channel,o.minCents||0,o.rateBps,o.rewardCents,o.capCents, o.channel&&(o.rateBps||o.rewardCents)?null:o.terms?.trim().replace(/\s+/g,' ')]);
}
// Keep the coarse signature for duplicate detection. An explicit zero minimum
// can complete previously missing terms, but missing data cannot erase it.
const same=(a:CardOffer,b:CardOffer)=>signature(a)===signature(b)&&a.minCents===b.minCents&&a.status===b.status&&
  a.title===b.title&&a.terms===b.terms&&a.category===b.category;
export function previewImport(user:User,id:string,text:string){
  const packet=parsePacket(text);
  const state=cardFlowStateOf(user);
  const found=flowNodes(user,state).filter(n=>n.id===id&&n.active&&n.inLibrary!==false);
  if(found.length!==1||state.libraryArchivedIds?.includes(id)||state.libraryDeletedIds?.includes(id))throw Error('请先打开正在使用的卡片。');
  const profile=profileOf(user,id);
  const product=walletProduct(found[0],profile)?.key;
  const {card,generatedAt}=packet;
  if(card.product!=='other'&&product!==card.product)throw Error('卡片产品不匹配。请打开对应的卡片或先确认卡片产品。');
  const existing=getOffers(user,id);
  const linked=state.walletProfiles?.filter(p=>p.offers?.some(o=>o.source?.card===card.ref))??[];
  if(linked.some(p=>p.nodeId!==id)||existing.some(o=>o.source&&o.source.card!==card.ref))
    throw Error('此插件卡片与现有配对不符。不能将两张卡的优惠合并。');
  // Compare identities first. Validate candidate collisions against the final
  // batch, never against a partially mutated array (A→B, B→C must be atomic).
  const next=[...existing];
  const seen=existing.reduce((latest,o)=>o.source&&o.source.at>latest?o.source.at:latest,'');
  const fresh=generatedAt>seen;
  const updates=new Map<string,CardOffer>();
  const byId=new Map<string,CardOffer>();
  for(const o of existing)if(o.source){
    if(byId.has(o.source.offer))throw Error('已有优惠的来源编号重复，请先核对卡片记录。');
    byId.set(o.source.offer,o);
  }
  const locked=(o:CardOffer,incoming:ExchangeOffer)=>o.corrected||o.archived||o.usageRule||o.uses?.length||o.usedOn||o.receivedOn||
    (o.status==='enrolled'&&incoming.status!=='enrolled')||!!(o.channel&&!incoming.channel)||
    (o.minCents!==undefined&&incoming.minCents===undefined);
  for(const incoming of packet.offers){
    const old=byId.get(incoming.id);
    if(old?.category&&!incoming.category&&old.merchant===incoming.merchant)incoming.category=old.category;
    if(old?.channel&&old.channelOrigin&&old.terms===incoming.terms&&(!incoming.channel||incoming.channel===old.channel)){
      incoming.channel=old.channel;incoming.channelOrigin=old.channelOrigin;incoming.channelEvidence=old.channelEvidence;
    }
    if(old&&locked(old,incoming))continue;
    // An identical snapshot (even an older export) may only fill missing
    // translations. Bind each field to its own source, preserving Dot/API work.
    if(old&&same(old,incoming)){
      const addName=!old.merchantZh&&old.merchant===incoming.merchant&&incoming.merchantZh;
      const addTerms=!old.translationZh&&incoming.translationZh;
      if(addName||addTerms)updates.set(incoming.id,{...old,
        ...(addName?{merchantZh:addName}:{}),
        ...(addTerms?{translationZh:addTerms,translationOrigin:'chrome' as const}:{})});
      continue;
    }
    if(!fresh)continue;
    updates.set(incoming.id,{...incoming,
      ...(old?.merchantZh&&old.merchant===incoming.merchant?{merchantZh:old.merchantZh}:{}),
      ...(old?.translationZh&&old.terms===incoming.terms?{translationZh:old.translationZh,translationOrigin:old.translationOrigin}:{}),id:old?.id??'import-'+card.ref+'-'+incoming.id,
      importedAt:generatedAt,source:{card:card.ref,offer:incoming.id,at:generatedAt}});
  }
  // If any collision is protected, keep its previous signature reserved too.
  const reserved=new Set(existing.filter(o=>!o.source||!updates.has(o.source.offer)).map(signature));
  const duplicates=new Set<string>();
  for(const o of updates.values()){
    const k=signature(o);
    if(duplicates.has(k))throw Error('文件中存在相同的优惠，请在插件中核对后重试。');
    duplicates.add(k);
  }
  let retry=true;
  while(retry){
    retry=false;
    for(const [key,o] of updates)if(reserved.has(signature(o))){
      updates.delete(key);
      const old=byId.get(key);
      if(old){reserved.add(signature(old));retry=true;}
    }
  }
  let added=0,updated=0,skipped=0,protectedCount=0;
  const rows=packet.offers.map(incoming=>{
    const old=byId.get(incoming.id);
    const offer=updates.get(incoming.id);
    const shown=offer??(old&&same(old,incoming)?old:undefined);
    const result=(change:string)=>({merchant:incoming.merchant!,merchantZh:shown?.merchant===incoming.merchant?shown?.merchantZh:undefined,
      title:incoming.title,terms:incoming.terms,summary:offerSummary(incoming),
      channel:incoming.channel,change,recordId:offer?.id,translationZh:shown?.translationZh,origin:shown?.translationOrigin});
    if(!offer){
      if(old&&same(old,incoming)){skipped++;return result('不变');}
      protectedCount++;return result(!fresh?'保留较新记录':old&&locked(old,incoming)?'保留本地记录':'相似优惠待核实');
    }
    if(old){next[next.indexOf(old)]=offer;updated++;return result('更新');}
    added++;next.push(offer);return result('新增');
  });
  const advance=fresh&&!!seen;
  if(advance)for(let i=0;i<next.length;i++){
    const o=next[i];
    if(o.source&&o.source.at<generatedAt)next[i]={...o,source:{...o.source,at:generatedAt}};
  }
  const targets=Array.from(updates.values());
  // Filling display text alone never re-submits an unchanged offer to the API.
  const reviewTargets=targets.filter(o=>!o.channel&&o.terms!==byId.get(o.source!.offer)?.terms);
  return {next,rows,skippedTranslations:packet.skippedTranslations??0,skippedMerchantTranslations:packet.skippedMerchantTranslations??0,
    targets,reviewTargets,advance,added,updated,skipped,protectedCount,reviewCount:reviewTargets.length,label:card.label,paired:linked.length>0,revision:profile?.revision??0};
}
// Chinese is a reading aid only. Bind every translation to the exact reviewed text.
export type OfferTranslations=ReadonlyMap<string,{terms:string;zh:string}>;
function translated(offers:CardOffer[],allowed:CardOffer[],translations?:OfferTranslations){
  if(!translations?.size)return offers;
  const editable=new Set(allowed.map(o=>o.id));
  let applied=0;
  const next=offers.map(o=>{
    const row=translations.get(o.id);
    if(!row)return o;
    if(!editable.has(o.id)||!o.source||o.archived||(o.translationZh&&o.translationOrigin!=='chrome')||!row.terms||row.terms!==o.terms||
      !row.zh?.trim()||row.zh.length>2400)throw Error('优惠内容已变化，请重新预览。');
    applied++;
    return {...o,translationZh:row.zh,translationOrigin:'api' as const};
  });
  if(applied!==translations.size)throw Error('对应优惠已变化，请重新预览。');
  return next;
}
export function saveTranslations(user:User,id:string,translations:OfferTranslations,expected:number){
  const current=getOffers(user,id);
  if(!translations.size)return;
  setWalletProfile(user,id,{offers:translated(current,current.filter(o=>!o.corrected),translations)},expected);
}
export function commitImport(user:User,id:string,text:string,expected:number,translations?:OfferTranslations){
  const plan=previewImport(user,id,text);
  if(plan.revision!==expected)throw Error('卡片已更新，请重新预览。');
  plan.next=translated(plan.next,plan.targets,translations);
  if(plan.added||plan.updated||plan.advance)setWalletProfile(user,id,{offers:plan.next},expected);
  return plan;
}

export function applyOfferReview(user:User,nodeId:string,rows:{id:string;terms:string;zh?:string;channel?:OfferChannel;evidence?:string}[],expected:number,by:'dot'|'api'):number{
  if(!Array.isArray(rows)||!rows.length||rows.length>500||!['dot','api'].includes(by)||
    !Number.isSafeInteger(expected)||expected<0)throw Error('请检查翻译批次和卡片版本。');
  const current=getOffers(user,nodeId),profile=profileOf(user,nodeId);
  const ids=new Set<string>();
  let changed=0;
  const next=[...current];
  for(const row of rows){
    if(!row||typeof row.id!=='string'||!row.id||ids.has(row.id)||
       typeof row.terms!=='string'||(!row.zh&&!row.channel)||(row.channel===undefined)!==(row.evidence===undefined)||
       (row.zh!==undefined&&!isValidOfferTranslation(row.terms,row.zh)))
      throw Error('优惠译文不完整、重复或数字与来源不符。');
    ids.add(row.id);
    const matches=current.filter(o=>o.id===row.id);
    const old=matches[0];
    if(matches.length!==1||!old.source||old.archived||old.corrected||old.terms!==row.terms||
      (by==='api'&&row.zh!==undefined&&old.translationOrigin==='dot'))throw Error('该优惠已变化或受到保护，请重新查询。');
    if(row.channel!==undefined&&(!verifiedChannel(old,row.channel,row.evidence)||(old.channel&&old.channel!==row.channel)))
      throw Error('渠道缺少明确原文依据或与已保存的渠道冲突。');
    const update={...old};
    if(row.zh!==undefined&&(old.translationZh!==row.zh||old.translationOrigin!==by)){
      update.translationZh=row.zh;update.translationOrigin=by;
    }
    if(row.channel!==undefined&&!old.channel){
      update.channel=row.channel;update.channelOrigin=by;update.channelEvidence=row.evidence;
    }
    if(update.channel===old.channel&&update.translationZh===old.translationZh&&update.translationOrigin===old.translationOrigin)continue;
    next[current.indexOf(old)]=update;
    changed++;
  }
  if(changed){
    if(profile?.revision!==expected)throw Error('卡片版本已更新，请重新查询。');
    setWalletProfile(user,nodeId,{offers:next},expected);
  }
  return changed;
}
