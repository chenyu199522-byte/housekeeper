import type {CardOffer} from './cardOffers';

// Display only. This deliberately does not populate offer fields, eligibility or earnings.
const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits:2});
const fraction = new Intl.NumberFormat('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
const usd = (n:number) => '$'+(Number.isInteger(n)?fmt:fraction).format(n);
const join = (...parts:(string|undefined|false)[]) => parts.filter(Boolean).join(' · ');
const clean = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[®™]/g,'')
  .replace(/\s+/g,' ').replace(/\b\d{1,3}(?:,\d{3})+\b/g,n=>n.replaceAll(',','')).trim();

function restrictions(text:string){
  const prepaid = /\bpre[- ]?paid hotel (?:purchases?|bookings?|reservations?|stays?)\b/.test(text)
    && !/\b(?:not|excluding|excludes?|except|non[- ]?)\s*(?:on |for )?pre[- ]?paid\b/.test(text);
  const select = /\b(?:participating|select(?:ed)?) (?:locations|stores)\b/.test(text)
    && !/\b(?:except|excluding|excludes?|not at) (?:participating|select(?:ed)?)\b/.test(text);
  const noGift = /\b(?:(?:excludes?|excluding|except|not valid (?:on|for)) (?:purchases? of )?gift cards?|gift cards?(?: purchases?)? (?:are |is )?(?:excluded|ineligible|not (?:eligible|included)))\b/.test(text);
  return join(prepaid&&'预付酒店订单',select&&'限指定门店',noGift&&'不含礼品卡');
}

function points(text:string,minimum:number|undefined){
  const cap = text.match(/\bup to (?:a total of )?(\d{1,9}) (?:membership rewards )?points?\b/);
  const body = cap ? text.replace(cap[0],'') : text;
  const match = body.match(/\b(?:get|earn|receive) (?:an? )?(\+|extra |additional |bonus )?(\d{1,9})(x)? (bonus |extra )?(membership rewards )?points?\b/);
  if(!match || !Number(match[2]) || /\bpoints?\b|[$%]/.test(body.replace(match[0],'')))return;
  const [,prefix,n,multiplier,bonus,member] = match;
  const perDollar = /\b(?:per |for (?:each |every ))(?:eligible )?(?:dollar|one dollar)\b/.test(body);
  if(!perDollar && /\b(?:per|for (?:each|every))\b/.test(body))return;
  const extra = !!(prefix||bonus);
  if(multiplier && (extra||perDollar))return;
  const amount = fmt.format(Number(n))+(multiplier?' 倍':' ')+(member?'会员积分':'积分');
  const main = (minimum?'满 '+usd(minimum)+' ':'')+(perDollar?'每消费 $1 ':'')+
    (extra?'额外 ':minimum&&!perDollar?'可获 ':'')+amount;
  return join(main,cap&&'最多 '+fmt.format(Number(cap[1]))+' 积分');
}

function cashback(min:number|undefined,rate:number|undefined,fixed:number|undefined,cap:number|undefined,times?:number){
  if(!!rate===!!fixed || (rate&&rate>100))return;
  return join((min?'满 '+usd(min)+' ':'')+'返 '+(rate?fmt.format(rate)+'%':usd(fixed!)),
    times?'最多 '+times+' 次':undefined,cap?(times?'合计最高 ':'最高 ')+usd(cap):undefined);
}

function english(text:string,o:CardOffer){
  // Do not pick one tier, currency, redemption option or negated reward out of a longer rule.
  if(/[€£¥]|\b(?:cad|aud|miles?|instead of|does not earn|not eligible (?:for|to)|(?:do |will )?not (?:earn|get|receive))\b|\d[,.]\d{3,}|\d,\d|\bor (?!more\b)/.test(text))return;
  const threshold=text.match(/\b(?:spend(?:ing)? (?:at least |a minimum of )?|minimum (?:spend|purchase) (?:of )?|purchases? of (?:at least )?)\$(\d{1,7}(?:\.\d{1,2})?)\b/);
  let body=threshold?text.replace(threshold[0],''):text;
  const minimum=o.minCents!=null?o.minCents/100:threshold?Number(threshold[1]):undefined;
  if(/\bpoints?\b/.test(body)){
    return points(body.replace(/\b(?:per|for every|for each) (?:eligible )?\$1\b(?!\.\d)/,'per dollar'),minimum);
  }
  if(o.corrected||/积分|里程/.test(o.category??''))return;
  const repeat=body.match(/\bup to (\d{1,3}) times?\b/);
  // A limit on qualifying spend is not a cap on the reward.
  if(/\b(?:spend|on|purchases? of) up to\b|\$\d+(?:\.\d+)? (?:in |of )?(?:eligible )?(?:purchases?|spend(?:ing)?)\b/.test(body))return;
  const cap=body.match(/\b(?:up to (?:a total of |a )?|total of |maximum (?:of |cash back of )?)\$(\d{1,7}(?:\.\d{1,2})?)\b/)
    ?? body.match(/\$(\d{1,7}(?:\.\d{1,2})?) (?:cash ?back |statement credit )?(?:maximum|limit|cap)\b/);
  if(cap)body=body.replace(cap[0],'');
  const reward=body.match(/(?:\$(\d{1,7}(?:\.\d{1,2})?)\b|\b(\d{1,3}(?:\.\d{1,2})?)%) *(?:cash ?back|back|(?:in |as a )?statement credits?)\b/)
    ?? body.match(/\bcash ?back: *\$(\d{1,7}(?:\.\d{1,2})?)\b/);
  if(!reward || /[$%]|\bup to\b/.test(body.replace(reward[0],'').replace(repeat?.[0]??'','')))return;
  if(o.rateBps||o.rewardCents){
    if(Number(reward[2]||0)!==(o.rateBps??0)/100 || Number(reward[1]||0)!==(o.rewardCents??0)/100)return;
  }
  return cashback(minimum,Number(reward[2])||undefined,Number(reward[1])||undefined,
    o.capCents!=null?o.capCents/100:cap?Number(cap[1]):undefined,repeat?Number(repeat[1]):undefined);
}

export function offerSummary(o:CardOffer):string|undefined {
  if(!o.corrected&&o.terms&&/[\u3400-\u9fff]{2,}/.test(o.terms)){
    const lines=o.terms.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&line!==o.merchant&&!/^(?:有效期至|到期日|截止日期|已领取)/.test(line));
    const text=lines.join(' ');
    if(text.length<=180&&/(?:消费|返现|积分|可享|可获|返利)/.test(text))return text;
  }
  const title=clean(o.title), terms=clean(o.terms??'');
  const text=terms.includes(title)?terms:clean(title+' '+terms);
  // A matching English clause may add a repetition count. Never resurrect a
  // discarded amount, minimum or cap after the user has edited the record.
  const known=o.rateBps||o.rewardCents;
  const numeric=known?cashback((o.minCents??0)/100,(o.rateBps??0)/100,(o.rewardCents??0)/100,(o.capCents??0)/100):undefined;
  const reward=known&&(o.corrected||/\bpoints?\b/.test(text)) ? numeric : english(text,o)??numeric;
  return reward?join(reward,restrictions(text)):undefined;
}
