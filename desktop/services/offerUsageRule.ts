import type {CardOffer} from './cardOffers';

export type OfferUsageRule={
  mode:'single'|'repeat'|'ongoing'|'unknown';
  maxUses?:number;
  pointsPerDollar?:number;
  pointsCap?:number;
  fixedPoints?:number;
  rateBps?:number;
  rewardCents?:number;
  minCents?:number;
  capCents?:number;
  period?:'year';
  cumulativeSpend?:boolean;
};

const normalize=(s:string)=>s.replace(/，/g,', ').replace(/[®™]/g,'').normalize('NFKC').toLowerCase()
  .replace(/\s+/g,' ').trim().replace(/\b\d{1,3}(?:,\d{3})+\b/g,n=>n.replaceAll(',',''))
  .replace(/(\d+(?:\.\d+)?) *(?:美元|美金|usd\b)/g,(_,n)=>'$'+n)
  .replace(/\b(?:us *\$|usd) *(?=\d)/g,'$').replace(/\$ +/g,'$');

// Terms and a distinct reward title are evidence. Ignore the copied merchant
// heading, generated titles, categories, translations and any existing usage.
function original(o:CardOffer){
  const merchant=normalize(o.merchant??'');
  const lines=(o.terms??'').split(/\r?\n/).map(normalize).filter(Boolean);
  if(merchant&&lines[0]===merchant)lines.shift();
  const terms=lines.join(' '),title=normalize(o.title??'');
  if(!title||terms.includes(title)||title===merchant||title===merchant+' 优惠'||title===merchant+' · 积分奖励')return terms;
  if(terms&&/[$%]|\b(?:points?|pts)\b|积分/.test(terms))return terms;
  return (title+' '+terms).trim();
}

const cashKeys=['rateBps','rewardCents','minCents','capCents'] as const;
function recorded(o:CardOffer){
  const rule:OfferUsageRule={mode:'unknown'};
  for(const k of cashKeys)if(o[k]!=null)rule[k]=o[k];
  return rule;
}

// Read one unambiguous set of values only. Consume each field once, rejecting
// leftover monetary units, points and limits instead of picking one tier.
export function offerUsageRule(o:CardOffer):OfferUsageRule{
  if(o.usageRule)return o.usageRule;
  const known=recorded(o),text=original(o);
  if(!text||text.length>1000||
    /[€£¥]|\b(?:cad|aud|eur|gbp|miles?|instead of|not eligible|not valid on a single|not (?:get|earn|receive))\b|加元|欧元|人民币|澳元|英镑|里程|不(?:可|得|享受)|不适用/.test(text)||
    /\d[.,]\d{3,}|\d,\d|\d\.\d+\.\d|[-−] *(?:\$|\d+(?:\.\d+)?%)|(?<!\d)\.\d+%|\bor (?!(?:more|online|in[- ](?:store|person)|via (?:the )?app)\b)/.test(text)||
    /每个?(?:月|季度|周|日(?!历年))|\b(?:per|each|every) (?:calendar )?(?:month|week|quarter|day)\b/.test(text)||
    /\b(?:spend|on|purchases? of) up to\b|\$\d+(?:\.\d+)? (?:in |of )?(?:total |eligible |qualifying |cumulative )*(?:purchases|spend(?:ing)?)\b|(?:消费金额|消费|购物)上限/.test(text))return known;
  let body=text,invalid=false;
  const rule:OfferUsageRule={mode:'unknown'};
  function take(pattern:RegExp){
    const match=body.match(pattern);
    if(match)body=body.replace(match[0],' ');
    return match?.[1];
  }
  const integer=(value:string,limit=999999999)=>{
    const n=Number(value);
    if(!Number.isSafeInteger(n)||n<=0||n>limit)invalid=true;
    return n;
  };
  const hundredths=(value:string,limit=999999999)=>{
    const [whole,fraction='']=value.split('.');
    return integer(whole+fraction.padEnd(2,'0'),limit);
  };
  const times=take(/\b(?:up to|limit(?:ed to| of)?|maximum of) (\d{1,3}) (?:times?|uses?|statement credits?)\b/) ??
    take(/(?:最多|至多|上限|限)可?(?:使用|用|享|领取|获得)? *(\d{1,3}) *次/);
  const limit=times?integer(times,999):undefined;
  const once=/\b(?:one[- ]time|single[- ]use|once only|only once|once per card|limit(?:ed to| of)? (?:one|1)(?!\d)|valid once)\b|仅限(?:使用)? *[一1单]次|一次性|限用一次/.test(text);
  const single=/\b(?:a |one )?single (?:eligible |qualifying )?(?:purchase|transaction)\b|单笔(?:消费|交易)?/.test(text);
  const cumulative=/\b(?:one or more|multiple|combined|cumulative) (?:eligible |qualifying )?(?:purchases|transactions)\b|\bcumulative spend(?:ing)?\b|(?:累计|合计|累积)消费|(?:多笔|一笔或多笔)(?:消费|交易)|可累计/.test(text);
  if(once&&limit&&limit>1||single&&cumulative)return known;
  if(/\b(?:per|each|every) (?:calendar )?year\b|每(?:个)?(?:自然|日历)?年/.test(text))rule.period='year';

  const min=take(/\b(?:spend(?:ing)? (?:at least |a minimum of |a total of )?|minimum (?:spend|purchase) (?:of )?|purchases? (?:of|totaling) (?:at least )?)\$(\d{1,7}(?:\.\d{1,2})?)\b/) ??
    take(/(?<!每)(?:消费(?:金额)? *(?:满|达到|至少|不低于)?|满|门槛) *\$(\d{1,7}(?:\.\d{1,2})?)\b/);
  if(min)rule.minCents=hundredths(min);

  if(/\b(?:points?|pts)\b|积分/.test(body)){
    const cap=take(/\b(?:up to|maximum of|total of) (?:a total of )?(\d{1,9}) (?:bonus )?(?:membership rewards )?(?:points?|pts)\b/) ??
      take(/(?:最多|上限|最高|合计) *(\d{1,9}) *(?:会员(?:奖励)?)?积分/);
    if(cap)rule.pointsCap=integer(cap);
    const perDollar=take(/(\b(?:per|for (?:every|each)) (?:eligible )?(?:dollar|one dollar|\$1)\b(?!\.\d)|每(?:消费|支付)? *(?:美元|美金|\$1\b(?!\.\d)))/);
    if(/\b(?:per|for each|for every) (?!(?:year|calendar year|(?:enrolled )?card|account)\b)/.test(body))return known;
    const reward=take(/\b(?:get|earn|receive) (?:an? )?(?:one[- ]time )?(?:\+ *|extra |additional |bonus )?(\d{1,9}) (?:bonus |extra )?(?:membership rewards )?(?:points?|pts)\b/) ??
      take(/(?:获得|可获|获赠|奖励|额外|送|赠|可得) *\+? *(\d{1,9}) *(?:会员(?:奖励)?)?积分/);
    if(!reward||known.rateBps||known.rewardCents||known.capCents)return known;
    if(perDollar)rule.pointsPerDollar=integer(reward);
    else rule.fixedPoints=integer(reward);
  }else{
    const cap=take(/\b(?:up to (?:a total of |a )?|total of |maximum (?:of |cash back of )?)\$(\d{1,7}(?:\.\d{1,2})?)\b/) ??
      take(/\$(\d{1,7}(?:\.\d{1,2})?) (?:cash ?back |statement credit )?(?:maximum|limit|cap|total)\b/) ??
      take(/(?:合计最高|最高|上限|最多|合计|总计) *\$(\d{1,7}(?:\.\d{1,2})?)\b/);
    if(cap&&/\bper (?:eligible |qualifying )?(?:transaction|purchase)\b|每(?:笔|次)(?:消费)?(?:最多|最高|上限)/.test(text))return known;
    if(cap)rule.capCents=hundredths(cap);
    const reward=take(/\$(\d{1,7}(?:\.\d{1,2})?) *(?:cash ?back|back|(?:in |as a )?statement credits?)\b/) ??
      take(/(?:返现?|返还|奖励金) *\$(\d{1,7}(?:\.\d{1,2})?)\b/) ??
      take(/\$(\d{1,7}(?:\.\d{1,2})?) *(?:返现|账单抵扣)/);
    const rate=take(/\b(\d{1,3}(?:\.\d{1,2})?)% *(?:cash ?back|back|(?:in |as a )?statement credits?)\b/) ??
      take(/(?:返现?|返还) *(\d{1,3}(?:\.\d{1,2})?) *%/) ??
      take(/(\d{1,3}(?:\.\d{1,2})?) *% *(?:返现|返利)/);
    if(reward&&rate||reward&&known.rateBps||rate&&known.rewardCents)return known;
    if(reward)rule.rewardCents=hundredths(reward);
    if(rate)rule.rateBps=hundredths(rate,10000);
    if(!reward&&!rate&&cap&&!known.rateBps&&!known.rewardCents)return known;
  }
  if(invalid||/[$%]|\b(?:points?|pts|up to|times)\b|积分|次(?:数)?上限/.test(body)||
    cashKeys.some(k=>known[k]!=null&&rule[k]!=null&&known[k]!==rule[k]))return known;
  // Manual corrections may have intentionally cleared an inferred field.
  for(const k of cashKeys){
    if(known[k]!=null)rule[k]=known[k];
    else if(o.corrected)delete rule[k];
  }
  if(cumulative&&rule.minCents)rule.cumulativeSpend=true;
  const every=/\b(?:unlimited uses|(?:each|every) (?:eligible |qualifying )?(?:purchase|transaction))\b|不限次数|每(?:笔|次)消费/.test(text);
  if(limit&&limit>1){rule.mode='repeat';rule.maxUses=limit;}
  else if(once||single||limit===1){rule.mode='single';rule.maxUses=1;}
  else if(every||rule.pointsPerDollar||rule.rateBps&&!rule.cumulativeSpend&&/\bpurchases\b|消费返/.test(text)){
    rule.mode='ongoing';
  }
  return rule;
}
