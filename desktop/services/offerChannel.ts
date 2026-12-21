import type {CardOffer,OfferChannel} from './cardOffers';

const clean=(s:string)=>s.normalize('NFKC').toLowerCase()
  .replace(/[\u200b\ufeff]/g,'').replace(/[‐‑‒–—]/g,'-').replace(/\s+/g,' ').trim();
const exclusion=/\b(?:not|no|neither|nor|never|non|without|unless|except(?:ions?|ing)?|exclud(?:e[ds]?|ing)|exclusions?|ineligible|unavailable|restrictions?|select(?:ed)?|participating|may|might|cannot)\b|n['’]t\b|\?|不|排除|例外|除.{0,80}外|除非|部分|指定门店|可能|待核实|尚未|无限|禁止/;
// An instruction to activate or collect an order does not specify where to pay.
const otherAction=/\b(?:pick[ -]?up|delivery|returns?|activat(?:e|ion)|enroll(?:ment)?|sign[ -]?up|register|registration|(?:add|added|adding)(?: the| this)? offer|offer (?:must be )?added|(?:discount|promo|coupon) codes?|view|browse|read|learn|see details|check (?:your |the )?(?:balance|terms|details))\b|自提|取货|退货|激活|领取|报名|注册|查看|查询|查阅|了解|添加优惠|优惠码/;
const alternatives=/\b(?:optionally|alternatively|also valid|notwithstanding|app|by mail|phone|telephone|call cent(?:er|re)|over the counter|offer (?:codes?|details)|terms (?:available|provided))\b|电话|邮购|柜台|另可|亦可|也可|也适用/;
const channelWords=/\b(?:online|in[ -](?:stores?|person)|at (?:a |the |our )?stores?|(?:physical|retail) (?:stores?|locations?))\b|线上|网上|在线|网购|线下\s*(?:实体门店|实体店|门店)?|实体门店|实体店|门店|店内/g;
const isWeb=(s:string)=>/^(?:online|线上|网上|在线|网购)$/.test(s);
const beforeOnly=/(?:\b(?:only|exclusively)(?: (?:valid|available|eligible))?(?: (?:for|on|at|in))?(?: (?:purchases?|orders?|transactions?)(?: (?:made|placed|completed))?)? |(?:仅|只|限)(?:限|适用|支持|供|可|能|允许)?(?:在|于)?\s*)$/;
const afterOnly=/^(?:(?: (?:purchases?|transactions?|orders?|shopping))?[ -]only\b|\s*(?:消费|购买|交易|订单)?(?:限定|专享|专属))/;
const pair=/^(?:(?:purchases?|transactions?|orders?) )?(?:and|or|and\/or|&|\/|和|与|及|或|、)$/;

// A booking link or a merchant such as “Online Only” is not a channel restriction.
function sourceText(offer:CardOffer,terms:string){
  const merchant=clean(offer.merchant??'');
  const lines=terms.trim().split(/\r\n?|\n|\u2028|\u2029/).map(clean);
  const heading=lines[0].replace(/^(?:merchant|商家|商户)\s*:\s*/,'');
  if(heading===merchant || (!merchant && heading===clean(offer.title??'')))lines.shift();
  // Standalone link labels are not clauses. Never remove the same words
  // inside a sentence such as “view details online only”.
  const raw=lines.filter(s=>!/^(?:view details|see details|view terms|learn more|查看详情|查看条款)$/.test(s))
    .join(' ').replace(/(?:https?:\/\/|www\.|\b[a-z0-9-]+\.[a-z]{2,}\b)[^\s,，。]*/g,' ');
  const text=clean(merchant.match(channelWords)?raw.replaceAll(merchant,' '):raw)
    .replace(/\bmay (?=(?:[12]?\d|3[01])(?:st|nd|rd|th)?\b)/g,'');
  if(exclusion.test(text)||otherAction.test(text)||alternatives.test(text))return;
  return text;
}

export function inferOfferChannel(offer:CardOffer):OfferChannel|undefined {
  if(offer.channel!==undefined || !offer.terms?.trim())return;
  const text=sourceText(offer,offer.terms);
  return text?directChannel(text):undefined;
}

function directChannel(text:string):OfferChannel|undefined{
  const matches=Array.from(text.matchAll(channelWords));
  if(matches.length!==1 && matches.length!==2)return;
  const [first,last]=matches;
  const before=text.slice(0,first.index);
  const end=first.index!+first[0].length;
  if(last){
    // Two isolated mentions may describe different restrictions, not a joint offer.
    const middle=text.slice(end,last.index).trim();
    if(isWeb(first[0])!==isWeb(last[0]) && pair.test(middle))return 'both';
    return;
  }
  if(!beforeOnly.test(before) && !afterOnly.test(text.slice(end)))return;
  if(/\bor (?!more\b)|或/.test(text))return;
  if(!isWeb(first[0])&&/\b(?:website|app)\b|官网/.test(text))return;
  return isWeb(first[0])?'online':'store';
}

// A reviewer can identify an obligation in prose. The source and quote must agree.
// Neither a merchant URL, an enrolment instruction nor an AI guess is sufficient.
function supportedBy(offer:CardOffer,terms:string):OfferChannel|undefined{
  const plain=sourceText(offer,terms);
  if(!plain)return;
  const direct=directChannel(plain);
  if(direct)return direct;
  // A threshold such as “spend $50 or more and earn $5” is not an
  // alternative channel. Check the obligation and opposing venues separately.
  if(/\b(?:or (?!more\b)|app\b|phone\b|either\b)|或/.test(plain))return;
  if(/\b(?:online|in[ -]store) (?:purchases?|orders?|transactions?) must\b|(?:线上|网上|门店|线下)(?:消费|交易|订单)(?:必)?须/.test(plain))return;
  const obligation=plain.replace(/\bonly (?:valid|eligible|available) for (purchases?|orders?|transactions?) (made|placed|completed) /g,'$1 must be $2 ');
  const web=/\b(?:purchases?|orders?|transactions?) must be (?:made|placed|completed) (?:(?:exclusively|directly|only) )?(?:online|(?:through|via|on|at) (?:the )?(?:merchant(?:'s|’s)? |retailer['’]s |official |our )?website)\b|(?:消费|交易|订单|购买)(?:必)?须(?:通过官网|在官网|在线|线上)(?:完成|下单|支付|购买)/.test(obligation);
  const store=/\b(?:purchases?|orders?|transactions?) must be (?:made|placed|completed) (?:(?:exclusively|directly|only) )?(?:in[ -](?:stores?|person)|(?:at|in) (?:a |the )?(?:merchant['’]s |retailer['’]s )?(?:physical|retail) (?:stores?|locations?))\b|(?:消费|交易|订单|购买)(?:必)?须在(?:门店|实体店|店内)(?:完成|支付|购买)/.test(obligation);
  if(web===store)return;
  const mentions=Array.from(plain.matchAll(channelWords));
  if(web&&mentions.every(m=>isWeb(m[0])))return 'online';
  if(store&&mentions.every(m=>!isWeb(m[0]))&&!/\bwebsite\b|官网/.test(plain))return 'store';
}
export function verifiedChannel(offer:CardOffer,channel:unknown,evidence:unknown):boolean{
  const terms=offer.terms;
  if(!terms||typeof evidence!=='string'||!evidence.trim()||evidence.length>500||
    !terms.includes(evidence)||typeof channel!=='string'||!['online','store','both'].includes(channel)||
    (offer.channel!==undefined&&offer.channel!==channel))return false;
  return supportedBy(offer,terms)===channel&&supportedBy(offer,evidence)===channel;
}
