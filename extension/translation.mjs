import {safeText} from './core.mjs';
import {translatePhrase} from './offer-phrases.mjs';

// Display only. This deliberately does not populate offer fields, eligibility or earnings.
const fmt = new Intl.NumberFormat('en-US', {maximumFractionDigits:2});
const fraction = new Intl.NumberFormat('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
const usd = (n) => '$'+(Number.isInteger(n)?fmt:fraction).format(n);
const join = (...parts) => parts.filter(Boolean).join(' · ');
const clean = (s) => s.normalize('NFKC').toLowerCase().replace(/[®™]/g,'')
  .replace(/\s+/g,' ').replace(/\b\d{1,3}(?:,\d{3})+\b/g,n=>n.replaceAll(',','')).trim();

function restrictions(text){
  const prepaid = /\bpre[- ]?paid hotel (?:purchases?|bookings?|reservations?|stays?)\b/.test(text)
    && !/\b(?:not|excluding|excludes?|except|non[- ]?)\s*(?:on |for )?pre[- ]?paid\b/.test(text);
  const select = /\b(?:participating|select(?:ed)?) (?:u\.?s\.? )?(?:locations|stores)\b/.test(text)
    && !/\b(?:except|excluding|excludes?|not at) (?:participating|select(?:ed)?)\b/.test(text);
  const noGift = /\b(?:(?:excludes?|excluding|except|not valid (?:on|for)) (?:purchases? of )?gift cards?|gift cards?(?: purchases?)? (?:are |is )?(?:excluded|ineligible|not (?:eligible|included)))\b/.test(text);
  const single = /\bin (?:a |one )(?:single )?(?:purchase|transaction)\b/.test(text)
    && !/\b(?:one or more|multiple) (?:purchases|transactions)\b/.test(text);
  const cumulative = /\bin one or more (?:purchases|transactions)\b/.test(text);
  const newOnly = /\b(?:new (?:customers|members|subscribers) only|only (?:available )?to new (?:customers|members|subscribers))\b/.test(text);
  const usOnly = /\b(?:at |in )(?:participating )?(?:the )?(?:u\.?s\.?|united states)(?: locations| stores)? only\b/.test(text);
  return join(prepaid&&'预付酒店订单',single&&'限单笔',cumulative&&'可累计',newOnly&&'限新用户',
    usOnly&&'限美国',select&&'限指定门店',noGift&&!/\bnot exclude\b/.test(text)&&'不含礼品卡');
}

function points(text,minimum){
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

function cashback(min,rate,fixed,cap,times){
  if(!!rate===!!fixed || (rate&&rate>100))return;
  return join((min?'满 '+usd(min)+' ':'')+'返 '+(rate?fmt.format(rate)+'%':usd(fixed)),
    times?'最多 '+times+' 次':undefined,cap?(times?'合计最高 ':'最高 ')+usd(cap):undefined);
}

function english(text,o){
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

// The user may already have translated the offer page in Chrome. Keep the
// displayed reward sentence literally, including the points label and units.
function chineseBody(terms){
  if(typeof terms!=='string'||terms.length>800)return;
  const lines=terms.split(/\r\n?|\n/).map(line=>line.trim()).filter(Boolean);
  const first=lines.findIndex(line=>/^(?:每消费|消费满|消费达到|消费至少|每笔消费|每次消费)/.test(line));
  if(first<0||first>1)return;
  const body=lines.slice(first).filter(line=>!/^(?:有效期至|到期日|截止日期|已添加至卡片|已领取)/.test(line)).join(' ');
  if(body.length<=180 && /(?:积分|返现|返利|奖励金)/.test(body)&&/\d/.test(body))return body;
}

export function localSummary(o) {
  if(!o || typeof o !== 'object') return;
  if([o.rateBps,o.rewardCents,o.minCents,o.capCents].some(n=>n!=null&&(!Number.isSafeInteger(n)||n<0||n>999999999)))return;
  if(o.rateBps>10000||o.rateBps&&o.rewardCents)return;
  const original=chineseBody(o.terms);
  if(original&&!o.corrected)return original;
  const title=clean(String(o.title??o.merchant??'').slice(0,120)), terms=clean(String(o.terms??'').slice(0,800));
  const text=terms.includes(title)?terms:clean(title+' '+terms);
  // A matching English clause may add a repetition count. Never resurrect a
  // discarded amount, minimum or cap after the user has edited the record.
  const known=o.rateBps||o.rewardCents;
  const numeric=known?cashback((o.minCents??0)/100,(o.rateBps??0)/100,(o.rewardCents??0)/100,(o.capCents??0)/100):undefined;
  const loyalty=/\b(?:points?|miles?)\b|积分|里程/i.test(text+' '+(o.category??''));
  const reward=loyalty ? english(text,o) : known&&o.corrected ? numeric : english(text,o)??numeric;
  return reward?join(reward,restrictions(text)):undefined;
}


const languages=Object.freeze({sourceLanguage:'en',targetLanguage:'zh'});

export async function chromeStatus(){
  try {
    const api=globalThis.Translator;
    if(typeof api?.create!=='function'||typeof api.availability!=='function')return 'unavailable';
    const status=await api.availability(languages);
    return ['available','downloadable','downloading'].includes(status)?status:'unavailable';
  } catch {return 'unavailable';}
}

// Normalize common localizations only. Keep the ordering and units of amounts,
// dates, rates, limits and point multipliers intact. Reject unfamiliar rewrites.
function normalizedReview(s){
  // Amex / Chase US offers use month/day/year. Normalize only complete,
  // valid dates. There is no fallback for changed days, years or ordering.
  const date=(raw,y,m,d)=>{
    const iso=(y.length===2?'20'+y:y)+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');
    const value=new Date(iso+'T12:00:00Z');
    return Number.isFinite(value.getTime())&&value.toISOString().slice(0,10)===iso?iso:raw;
  };
  return s.normalize('NFKC').replace(/\s+/g,' ')
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g,n=>n.replaceAll(',',''))
    .replace(/(\d+(?:\.\d+)?) *(?:美元|美金|USD\b)/gi,(_,n)=>'$'+n)
    .replace(/\b(?:USD|US\$) *(?=\d)/gi,'$').replace(/(\d+) *倍/g,'$1x')
    .replace(/(?<![\d/])(\d{1,2}) *\/ *(\d{1,2}) *\/ *(\d{4}|\d{2})(?![\d/])/g,(raw,m,d,y)=>date(raw,y,m,d))
    .replace(/(?<!\d)(\d{4}) *年 *(\d{1,2}) *月 *(\d{1,2}) *日/g,date);
}

function facts(text){
  return text.normalize('NFKC').match(
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? \d{1,2}(?:,? \d{4})?|[+-]?(?:US\$|[$€£¥]|USD|CAD|EUR|GBP)?\s*\d+(?:[.,:/-]\d+)*(?:\s*(?:%|USD|CAD|EUR|GBP|[xX]\b))?|[$€£¥%]/gi,
  )?.map(x=>x.replace(/\s/g,'').toLowerCase()).join('|')??'';
}

function linksMatch(raw,zh){
  const links=s=>(s.match(/(?:https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,})[a-z0-9./_?=:%#&+~-]*/ig)??[])
    .map(x=>x.replace(/\.$/,''));
  const source=links(raw);
  const value=zh.normalize('NFKC');
  if(/(?:https?:\/\/|www\.)(?![a-z0-9-]+\.[a-z]{2,})|(?:javascript|data|file|mailto|tel):|(?<!https?):\/\//i.test(value))return false;
  return links(value).every(x=>source.includes(x));
}

function safe(value){
  if(typeof value!=='string'||/[<>{}\p{Cf}\p{Cs}]/u.test(value.normalize('NFKC')))return;
  try{return safeText(value);}catch{return;}
}

// Both new and cached text must pass the same checks. A merchant translation
// is display-only and is never used to change the underlying issuer heading.
export function checked(terms,result,merchant=false){
  if(!safe(terms)||typeof result!=='string'||result.length>(merchant?160:1600))return;
  const zh=safe(result);
  if(!zh||!linksMatch(terms,zh))return;
  if(/\d\s*(?:元|人民币|日元|加元|澳元|英镑|欧元)/u.test(zh.normalize('NFKC'))||
     /\b(?:points?|miles?)\b/i.test(terms)&&/\d\s*现金/u.test(zh.normalize('NFKC')))return;
  if(merchant){
    if(!/[\u3400-\u9fff]/.test(zh)||/[\n\r\t\u2028\u2029]/.test(result))return;
  }else{
    if(!/[\u3400-\u9fff].*[\u3400-\u9fff]/s.test(zh))return;
    if(/\bpoints?\b/i.test(terms)&&!/(?:积分|积点|点数)/.test(zh))return;
    if(/\bmiles?\b/i.test(terms)&&!zh.includes('里程'))return;
  }
  if(facts(normalizedReview(terms))!==facts(normalizedReview(zh)))return;
  return zh;
}

const isEnglish=line=>/[a-z]{2,}/i.test(line)&&!/(消费|积分|有效期|返现|里程|已领取|已添加至卡片)/.test(line);
const heading=(lines,i,merchant)=>i===0&&lines.length>1&&typeof merchant==='string'&&lines[0].trim().normalize('NFKC')===merchant.trim().normalize('NFKC');

export function englishTerms({terms,merchant}){
  const lines=terms?.split(/\r\n?|\n/);
  return !!lines?.some((line,i)=>!heading(lines,i,merchant)&&isEnglish(line));
}

function splitOffer({merchant,terms}){
  const lines=terms.split(/\r\n?|\n/);
  return lines.map((line,i)=>{
    // The exact original merchant name and receipt numbers remain intact.
    if(heading(lines,i,merchant)||!isEnglish(line))return {line,zh:line};
    return {line,zh:translatePhrase(line)};
  });
}

export function localTranslation(item){
  if(!englishTerms(item))return;
  const parts=splitOffer(item);
  if(parts.some(p=>p.zh===undefined))return;
  return checked(item.terms,parts.map(p=>p.zh).join('\n'));
}

const cancelled=()=>new DOMException('已停止本机翻译。','AbortError');

// Call only from the side panel's explicit activation handler. Do not await a
// status check here: Chrome needs the original click to start a new download.
export async function openTranslator(signal,onProgress){
  if(signal?.aborted)throw cancelled();
  if(typeof globalThis.Translator?.create!=='function')throw Error('此浏览器不支持本机翻译，仍可查看原文和离线摘要。');
  if(globalThis.navigator?.userActivation?.isActive===false)throw Error('请点击开启本机翻译。');
  let native;
  let loading=true;
  try {
    native=await globalThis.Translator.create({...languages,signal,monitor(monitor){
      monitor.addEventListener('downloadprogress',event=>{
        if(!loading||signal?.aborted||!Number.isFinite(event.loaded))return;
        onProgress?.(Math.min(1,Math.max(0,event.loaded)));
      });
    }});
  } catch(error) {
    if(signal?.aborted||error?.name==='AbortError')throw cancelled();
    if(error?.name==='NetworkError')throw Error('Chrome 语言包未下载完成，请检查网络后重试。');
    if(error?.name==='NotAllowedError')throw Error('Chrome 未允许下载，请检查浏览器设置后再次点击。');
    throw Error('Chrome 本机翻译暂不可用，仍可查看原文和离线摘要。');
  } finally {loading=false;}
  let closed=false;
  function destroy(){
    if(closed)return;
    closed=true;
    signal?.removeEventListener('abort',destroy);
    try{native.destroy();}catch{/* Chrome also releases the model on abort. */}
  }
  if(signal?.aborted){destroy();throw cancelled();}
  signal?.addEventListener('abort',destroy,{once:true});
  async function request(text,merchant=false){
    if(signal?.aborted)throw cancelled();
    const raw=safe(text);
    if(closed||!raw||text.length>(merchant?80:800)||!/[a-z]/i.test(raw))return {error:'invalid'};
    let output;
    try{output=await native.translate(raw,{signal});}
    catch{
      if(signal?.aborted)throw cancelled();
      return {error:'failed'};
    }
    if(signal?.aborted)throw cancelled();
    if(closed)return {error:'failed'};
    if(merchant&&typeof output==='string'&&output.trim()===raw)return {error:'unchanged'};
    const zh=checked(raw,output,merchant);
    return zh?{zh}:{error:'invalid'};
  }
  async function offer(item){
    if(!safe(item.terms)||item.terms.length>800)return {error:'invalid'};
    const parts=splitOffer(item);
    for(const part of parts){
      if(part.zh!==undefined)continue;
      const result=await request(part.line);
      if(!result.zh)return result;
      part.zh=result.zh;
    }
    // Whole-offer validation also guards against a failed or incomplete merge.
    const zh=checked(item.terms,parts.map(p=>p.zh).join('\n'));
    return zh?{zh}:{error:'invalid'};
  }
  return {translate:async text=>(await request(text)).zh,merchant:name=>request(name,true),offer,destroy};
}
