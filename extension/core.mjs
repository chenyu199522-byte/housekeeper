export const products = Object.freeze({
  sapphire: 'Chase Sapphire Preferred',
  amex: 'American Express Gold',
  chase: 'Chase · 其他卡',
  'amex-us': 'American Express · 其他美区卡',
  boa: 'Bank of America · BankAmeriDeals',
  citi: 'Citi · Merchant Offers',
  wells: 'Wells Fargo · My Wells Fargo Deals',
  usbank: 'U.S. Bank · Cash-back Deals',
  paypal:'PayPal Offers',
  capitalone:'Capital One Offers',
  shopping:'Capital One Shopping',
  heb:'H-E-B · 优惠券',
  kroger:'Kroger · 优惠券',
  safeway:'Safeway · 优惠券',
  apple: 'Apple Card',
  other: '其他卡片'
});
export const channels = Object.freeze({store:'仅门店', online:'仅线上', both:'门店和线上'});
export const statuses = Object.freeze({unknown:'待核实', available:'待领取', enrolled:'已领取'});

const refPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const privateText = /(?:\d[ -]?){13,19}|sk-[a-zA-Z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.\w+|(?:CVV2?|CVC2?|验证码|安全码|密码|卡号|password|passcode|account number|card number|security code)\s*[:：#]?\s*\S+/i;
function check(ok, message) {
  if (!ok) throw Error(message);
}
export function safeText(raw) {
  const value = String(raw ?? '').trim();
  check(!control.test(value) && !privateText.test(value.normalize('NFKC')),
    '请移除卡号、邮箱、验证码、密钥等敏感内容或特殊控制字符。');
  return value;
}
function field(raw, max, name, required = false) {
  const value = safeText(raw);
  check(!required || value, '请填写' + name + '。');
  check(value.length <= max, name + '不能超过 ' + max + ' 个字符。');
  return value || undefined;
}
export function makeCard({label,product}, ref = crypto.randomUUID()) {
  check(refPattern.test(ref) && Object.hasOwn(products,product), '请选择卡片产品。');
  const alias = field(label,80,'卡片别名',true);
  check(!/\d{4}/.test(alias.normalize('NFKC')), '只填写卡片别名，请勿填写卡号或尾号。');
  return {ref, label:alias, product};
}
export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
function hundredths(raw, name, required = false, allowZero = false, max = 999999999) {
  const text = String(raw ?? '').trim();
  if (!required && !text) return undefined;
  check(/^\d{1,7}(?:\.\d{1,2})?$/.test(text), '请填写' + name + '，最多两位小数。');
  const [whole, fraction = ''] = text.split('.');
  const units = Number(whole)*100 + Number(fraction.padEnd(2, '0'));
  check(units <= max && (units > 0 || allowZero), name + '超出范围。');
  return units;
}
export function makeOffer(input, id = crypto.randomUUID()) {
  check(refPattern.test(id), '优惠编号无效。');
  const merchant = field(input.merchant,80,'商家',true);
  const {status, kind} = input;
  const channel = optionalChannel(input.channel);
  check(typeof status==='string' && Object.hasOwn(statuses,status), '请核实领取状态。');
  const start = input.start || undefined, end = input.end || undefined;
  check((!start || validDate(start)) && (!end || validDate(end)) && !(start && end && start > end), '请核对优惠起止日期。');
  check(['fixed','rate','points'].includes(kind), '请核实返现类型。');
  if(kind==='points') check(!input.reward && !input.cap && !!input.terms?.trim(), '积分请保留奖励条款，不填写现金返还和上限。');
  const reward = kind === 'points' ? {} : kind === 'rate'
    ? {rateBps: hundredths(input.reward, '返现比例', true, false, 10000)}
    : {rewardCents: hundredths(input.reward, '返现金额', true)};
  const title = field(input.title,100,'优惠名称') || merchant + (kind==='points'?' · 积分奖励':' 优惠');
  const category = field(input.category,40,'分类');
  const terms = field(input.terms,800,'条款');
  const minCents = hundredths(input.min, '消费门槛', false, true);
  const capCents = hundredths(input.cap, '返现上限');
  return Object.fromEntries(Object.entries({
    id, title, merchant, category, start, end, channel, ...reward, minCents, capCents, terms, status
  }).filter(([,value]) => value !== undefined));
}
// The desktop v1 packet represents an unverified channel by omitting it.
// Never turn a blank value into permission to use the offer in both places.
function optionalChannel(value) {
  if(value == null || value==='unknown' || (typeof value==='string'&&!value.trim()))return undefined;
  check(typeof value==='string' && Object.hasOwn(channels,value), '请核实适用渠道。');
  return value;
}
const decimal = value => value == null ? '' : String(value / 100);
export function formValues(offer) {
  return {
    ...offer, kind:offer.rateBps != null ? 'rate' : offer.rewardCents != null ? 'fixed' : 'points',
    reward:decimal(offer.rateBps ?? offer.rewardCents),
    min:decimal(offer.minCents), cap:decimal(offer.capCents)
  };
}
export function offerRule(o) {
  if(o.rewardCents==null && o.rateBps==null)return '积分或里程 · 见条款';
  const money = n => '$' + (n/100).toLocaleString('en-US',{minimumFractionDigits:n%100 ? 2 : 0});
  return (o.minCents ? '满 ' + money(o.minCents) + ' ' : '') +
    '返 ' + (o.rateBps ? decimal(o.rateBps) + '%' : money(o.rewardCents)) +
    (o.capCents ? ' · 最高 ' + money(o.capCents) : '');
}
export function sameOffer(a,b) {
  const key = v => v.merchant.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  // Points have no fixed cash amount. Their actual reward lives in the terms.
  if(a.rateBps==null && a.rewardCents==null && b.rateBps==null && b.rewardCents==null){
    const terms=o=>String(o.terms||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    if(terms(a)!==terms(b))return false;
  }
  return key(a) === key(b) && (a.minCents || 0) === (b.minCents || 0) &&
    ['start','end','channel','rateBps','rewardCents','capCents'].every(k => a[k] === b[k]);
}
// Unverified terms never imply a channel or an earned reward.
export function receiptOffer({raw, exportId, confirmed, pending}, {fields,needsChannelOnly}) {
  check(confirmed===true && pending===false && refPattern.test(exportId),'该优惠还没有领取回执。');
  const terms=field(raw,800,'原文',true);
  const merchant=field((fields.merchant||terms.split('\n')[0]).slice(0,80),80,'商家',true);
  const points=/(?:points?\b|miles?\b|积分|里程)/i.test(terms);
  const receipt={id:exportId,merchant,status:'enrolled',terms,title:merchant+(points?' · 积分奖励':' 优惠')};
  if(validDate(fields.end))receipt.end=fields.end;
  if(validDate(fields.start)&&(!receipt.end||fields.start<=receipt.end))receipt.start=fields.start;
  if(needsChannelOnly&&!points){
    try {
      const rate=fields.kind==='rate';
      const amount=hundredths(fields.reward,'返现',true,false,rate?10000:999999999);
      const minCents=hundredths(fields.min,'门槛',false,true);
      const capCents=hundredths(fields.cap,'上限');
      Object.assign(receipt,{[rate?'rateBps':'rewardCents']:amount,minCents,capCents});
    } catch { /* Preserve just the original conditions. */ }
  }
  return receipt;
}
export function serializePacket(card, receipts=[]) {
  check(!card.demo && refPattern.test(card.ref), '演示卡不可导出。');
  check(card.offers.length + receipts.length > 0 && card.offers.length + receipts.length <= 500, '每张卡可导出 1 至 500 条优惠。');
  const ids = new Set();
  const offers = card.offers.map(o => {
    check(!o.demo && refPattern.test(o.id) && !ids.has(o.id), '优惠编号无效或重复。');
    ids.add(o.id);
    return makeOffer(formValues(o),o.id);
  });
  for(const o of receipts) {
    check(o.status==='enrolled' && !optionalChannel(o.channel) && !!o.terms && refPattern.test(o.id) && !ids.has(o.id),'请核对领取回执。');
    ids.add(o.id);offers.push({...o,channel:undefined,category:field(o.category,40,'分类')});
  }
  const identity=makeCard(card,card.ref);
  // The v1 importer expects an exact wallet product, not an issuer name.
  if(!['sapphire','amex','apple'].includes(identity.product))identity.product='other';
  const text = JSON.stringify({format:'housekeeper.card-offers', version:1,
    generatedAt:new Date().toISOString(), card:identity, offers},null,2);
  check(new TextEncoder().encode(text).length <= 1024*1024, '优惠文件过大，请精简条款后导出。');
  return text;
}

// Only unambiguous fragments can populate the form. This never saves a record.
export function extractDraft(raw) {
  const text = field(raw,800,'优惠原文',true);
  const s = text.normalize('NFKC').replace(/(\d),(?=\d{3}\b)/g,'$1');
  const number = String.raw`(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d|\s*%)`;
  const find = prefix => s.match(new RegExp(prefix + '\\s*\\$?\\s*' + number, 'i'))?.[1];
  const min = find('(?:\\bspend(?:ing)?(?: at least)?|\\bpurchases? of|满|消费(?:满)?|门槛[: ]?)');
  const cap = find('(?:up to|max(?:imum)?(?: (?:of|cash back))?|最高(?:返现|返|可返)?|上限[: ]?)');
  const rate = s.match(/(\d+(?:\.\d{1,2})?)\s*%/)?.[1];
  const fixed = find('(?:\\bget(?: a)?|\\bearn|(?<!最高)返(?:现)?|减)') ||
    s.match(/\$\s*(\d+(?:\.\d{1,2})?)\s*(?:cash\s*back|back|statement credit)/i)?.[1];
  const first = s.split(/[\n|:：]/)[0].split(/\s+(?:[-–—]|spend|get|earn|online|in[- ]?store|\d+(?:\.\d+)?%)|门店|线上|满\s*\$?\d|消费|返\s*\$?\d/i)[0].trim();
  const merchant = s.match(/(?:商家|merchant)\s*:\s*([^\n,;|]+)/i)?.[1]?.trim() ||
    (/^(?:spend|get|earn|up to|满|消费|返|商家|\$|\d)/i.test(first) ? undefined : first);
  const online = /online|线上|网购/i.test(s);
  const store = /in[- ]?store|门店|店内/i.test(s);
  const dates = [...s.matchAll(/\b(?:(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))\b/g)]
    .map(([,y,m,d,mm,dd,yyyy]) => [y||yyyy,(m||mm).padStart(2,'0'),(d||dd).padStart(2,'0')].join('-'))
    .filter(validDate);
  const endOnly = dates.length === 1 && /until|through|expir|有效期至|截至|截止/i.test(s);
  return {
    merchant:merchant?.length <= 80 ? merchant : '', terms:text, status:'unknown',
    min:min || '', cap:cap || '', kind:rate ? 'rate' : 'fixed', reward:rate || fixed || '',
    channel:online && store ? 'both' : online ? 'online' : store ? 'store' : '',
    start:dates.length === 2 ? dates[0] : '', end:dates.length === 2 ? dates[1] : endOnly ? dates[0] : ''
  };
}
