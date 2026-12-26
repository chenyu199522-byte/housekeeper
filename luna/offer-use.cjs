'use strict';
const {createHash}=require('node:crypto');
const {argumentsOf,resolveDay,money}=require('./actions.cjs');
const normal=s=>s?.normalize('NFKC').toLowerCase().replace(/[®™\s'’.-]+/gu,'');
const dollars=cents=>'$'+(cents/100).toFixed(2).replace(/\.00$/,'');
function clarification(candidates,usedOn,batchId){
  const choices=candidates.map(({id,name,row})=>{
    const {rewardCents,rateBps,minCents}=row.progress.rule;
    return {cardId:id,cardName:name,cardOfferId:row.id,merchant:row.merchant,title:row.title,
      rewardCents,rateBps,minCents,end:row.end};
  });
  const byCard=new Map(choices.map(c=>[c.cardId,c.cardName]));
  const differentCards=byCard.size>1&&new Set(byCard.values()).size===byCard.size;
  const labels=differentCards?[...byCard.values()]:choices.map(c=>[
    byCard.size>1?c.cardName:undefined,
    c.rewardCents?'减 '+dollars(c.rewardCents):c.rateBps?(c.rateBps/100)+'% 返现':c.title||c.merchant,
    c.minCents?'满 '+dollars(c.minCents):undefined,c.end?c.end+' 到期':undefined,
  ].filter(Boolean).join(' '));
  const question=labels.length>5||new Set(labels).size!==labels.length?'有多张匹配的优惠券，这次用的是哪一张？'
    :'这次用的是'+labels.slice(0,-1).join('、')+'还是'+labels.at(-1)+'？';
  const error=new Error(question);
  error.clarification={needsClarification:true,question,choices,batchId,usedOn,applied:0};
  throw error;
}
async function useOffer(rt,argv,apply){
  const {take,done}=argumentsOf(argv);
  const source=take('source',true).trim(),card=take('card'),merchant=take('merchant')?.trim(),offer=take('offer');
  const day=take('date'),amount=take('amount'),discount=take('discount');
  done();
  if(source.length>256||/[\x00-\x1f\x7f]/.test(source))throw Error('来源 ID 无效。');
  if(!card&&!merchant&&!offer)throw Error('使用的是哪张优惠券？请指定商家、卡片或优惠编号。');
  const batchId='luna-'+createHash('sha256').update(source).digest('hex');
  let prior;
  try{prior=(await rt.send('result',{batchId})).batch?.targets?.[0];}
  catch(err){if(!err.message.includes('该资料没有此批次'))throw err;}
  const original=prior?.offerUse;
  const usedOn=day?resolveDay(day,{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})
    :original?.usedOn??(await rt.send('status')).localDate;
  const reward=discount===undefined?undefined:money(discount);
  const spendCents=amount===undefined?undefined:money(amount);
  if(prior&&(!original||card&&card!==prior.id||offer&&offer!==original.cardOfferId))
    throw Error('来源编号已对应其他操作，请核对原回执。');
  const nodeId=card??prior?.id;
  const nodes=await rt.query('walletCards',nodeId?{id:nodeId}:{});
  const candidates=[];
  for(const node of nodes){
    if(node.active===false||!node.offers?.length)continue;
    const rows=await rt.query('walletOfferUsage',{nodeId:node.id,date:usedOn,
      ...(merchant&&{query:merchant}),...((offer||original)&&{id:offer||original.cardOfferId})});
    for(const row of rows){
      // Only a known, different fixed value can rule a coupon out. A missing
      // value must not turn an ambiguous statement into an automatic choice.
      const nominal=row.progress.rule.rewardCents;
      if(reward!==undefined&&nominal!==undefined&&nominal!==reward)continue;
      if(!merchant||[row.merchant,row.merchantZh].some(n=>n&&normal(n)===normal(merchant)))
        candidates.push({id:node.id,name:node.name||node.productName,row});
    }
  }
  if(candidates.length>1)clarification(candidates,usedOn,batchId);
  if(!candidates.length)throw Error('没有找到对应的优惠，请核对商家、卡片或优惠编号。');
  const {id,row}=candidates[0];
  const data={cardOfferId:row.id,expectedRevision:original?.priorRevision??row.cardRevision,ownerConfirmed:true,usedOn,
    ...(spendCents!==undefined&&{spendCents})};
  const operations=[{module:'flowNodes',action:'recordOfferUse',id,data}];
  if(!apply)return rt.send('preview',{raw:{version:1,batchId,operations}});
  const result=await rt.post(batchId,operations);
  const actual=result.targets?.[0]?.offerUse;
  const [record]=await rt.query('walletOfferUsage',{nodeId:id,id:row.id,date:usedOn});
  if(!record||actual?.cardOfferId!==record.id||actual.usedOn!==usedOn||actual.spendCents!==spendCents||
    (result.applied>0&&actual.revision!==record.cardRevision))throw Error('使用记录未能核对，已回滚。');
  return {...result,usage:{...actual,merchant:record.merchant,progress:record.progress,createdTransaction:false,confirmedPayout:false}};
}
module.exports={useOffer};
