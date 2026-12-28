import {extractDraft, makeOffer, safeText, sameOffer, validDate} from './core.mjs';

// A paste is untrusted plain text. No DOM, bank requests or persistent state.
const maxRows = 100;
const maxTerms = 800;
const startsTerm = /^(?:spend(?:ing)?\b|get\b|earn\b|save\b|up to\b|max(?:imum)?\b|purchases?\b|expires?\b|expiration\b|ends?\b|valid\b|through\b|until\b|from\b|offer (?:ends|valid|terms|details)\b|add(?:ed)? to (?:your )?card\b|enrolled\b|online\b|in[- ]?store\b|exclu(?:des?|ding|sions?)\b|terms\b|only\b|[$%]|\d+[\d./-]*\s*(?:%|back|points?|年|$)|消费|满\s*[$\d]|返(?:现|利)?\s*[$\d]|减\s*[$\d]|仅限|线上|线下|网购|店内|门店|最高|上限|门槛|截至|截止|有效期|到期|已添加|已领取|添加到|领取优惠|适用|不适用|除外|条款)/i;
const rewardWord = /\b(?:get|earn|save|back|cashback|credit|points?|miles)\b|%|返|减\s*[$\d]|积分/i;
const obviousMerchant = /^(?:merchant|商家)\s*:/i;

const translatedTerm = /^(?:(?:单笔|每笔)?购物(?:可享|返现|返利|满|可获)|每消费|即可(?:获得|赚取)|最多(?:可)?返|[（(]?总计)/;
const isTerm = line => startsTerm.test(line) || translatedTerm.test(line);

// A translated use count (e.g. 返现 3 次) is neither a reward nor a USD cap.
const useLimit = /(?:最多|最高|上限|限)(?:可)?(?:返现|返利|使用|领取|享受)?\s*(?:\d+|[一二三四五六七八九十]+)\s*(?:次|笔)/g;
const number = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?)(?!\\d|[.,]\\d|\\s*%)';
const usd = '(?:\\$\\s*' + number + '(?:\\s*美元)?|' + number + '\\s*美元)';
function translatedDollars(text, prefix, suffix = '') {
  const clause = new RegExp(prefix + '\\s*' + usd + suffix, 'gi');
  return [...text.matchAll(clause)].map(match => (match[1] || match[2]).replaceAll(',',''));
}

// A blank line is an explicit separator. Within a block, attach only recognizable
// continuations. Unknown lines remain visible as independent drafts for review.
function segments(text) {
  const rows = [];
  let lines = [];
  function flush() {
    if (!lines.length) return;
    if (rows.length >= maxRows) throw Error('每次最多解析 100 条优惠，请分批粘贴。');
    const raw = lines.join('\n');
    if (raw.length > maxTerms) throw Error('单条优惠不能超过 800 个字符，请分段或精简条款。');
    rows.push(raw);
    lines = [];
  }
  for (const source of text.split(/\r\n?|\n|\u2028|\u2029/)) {
    const line = source.trim();
    if (!line) { flush(); continue; }
    const s = line.normalize('NFKC').replace(/^[•·–-]\s*/, '');
    if (obviousMerchant.test(s) || !isTerm(s)) flush();
    lines.push(line);
  }
  flush();
  return rows;
}

function draft(raw) {
  const fields = extractDraft(raw);
  const issues = [];
  const normalized = raw.normalize('NFKC').replace(/^[•·–-]\s*/, '');
  const first = normalized.split('\n')[0].replace(obviousMerchant,'').trim();
  // An issuer tile's stand-alone merchant heading is not an eligibility clause.
  // Keep single-line offers and headings containing the reward itself intact.
  const heading = normalized.includes('\n') && (!isTerm(first) || /^online\s+\w/i.test(first)) &&
    !/[$%]|\b(?:earn|get|spend|save)\s+[\d+]|满\s*\d|返(?:现)?\s*\d/i.test(first);
  const body = (heading ? normalized.slice(normalized.indexOf('\n') + 1) : normalized)
    .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,'');
  const text = body.replace(useLimit, ' ');
  if (text !== body) fields.reward = text.trim() ? extractDraft(text).reward : '';
  const rule = first.search(/\b(?:spend(?:ing)?|get|earn|save|expires?|online|in[- ]?store)\b|\$|\d+(?:\.\d+)?\s*%|仅限|线上|线下|网购|店内|门店|(?:单笔|每笔)?购物(?:可享|返现|返利|满|可获)|每?消费|满\s*[$\d]|返(?:现)?\s*[$\d]|减\s*[$\d]/i);
  const name = (rule >= 0 ? first.slice(0,rule) : first).replace(/[\s,;:|·–—-]+$/, '').trim();
  if (heading) fields.merchant = first.length <= 80 && rewardWord.test(text) ? first : '';
  else if (!name || isTerm(first) || name.length > 80 || !rewardWord.test(text)) fields.merchant = '';
  else if (rule >= 0 || !fields.merchant || obviousMerchant.test(text) || first !== raw.split('\n')[0]) fields.merchant = name;
  if (!fields.merchant) issues.push('请核对商家名称和分段。');

  // A restriction or exclusion is not proof of eligibility in that channel.
  const online = /\bonline\b|线上|网购/i.test(text);
  const store = /\bin[- ]?stores?\b|线下|门店|店内/i.test(text);
  const unclear = /\b(?:not|except|excluding|excludes?|excluded|ineligible|without|unavailable)\b|不适用|不含|除外|排除|不包[括含]|不支持|不可|不[限适]|[?？]/i.test(text);
  const conflicting = online && store && /\bonly\b|仅限|仅可/i.test(text) &&
    !/(?:online|in[- ]?store)\s*(?:and|or|&|\/)\s*(?:online|in[- ]?store)|(?:线上|线下|门店)\s*[和或及与、/]\s*(?:线上|线下|门店)/i.test(text);
  fields.channel = unclear || conflicting ? '' : online && store ? 'both' : online ? 'online' : store ? 'store' : '';
  if (!fields.channel) issues.push('适用渠道待核实，可留空。');

  const noCash = /\b(?:points?|pts|miles?|membership rewards|ultimate rewards)\b|\b\d+(?:\.\d+)?\s*x\b|积分|里程|奖励点数|\d\s*点会员/i.test(text);
  const rates = text.match(/\d+(?:\.\d+)?\s*%/g) || [];
  const amounts = text.match(/(?:\b(?:get|earn|save)(?: a)?\s*\$|(?<!最高)(?<!最高可)返(?:现)?\s*\$?\s*(?=\d+(?:\.\d+)?(?![\d.]|\s*%))|减\s*\$?)/gi) || [];
  const translated = translatedDollars(text, '(?:获得|赚取|可获|可享)', '\\s*(?:返现|返利|现金返还|cash\\s*back|back)');
  if (translated.length === 1) fields.reward = translated[0];
  if (!rates.length && !fields.reward) {
    fields.reward = text.match(/\b(?:save|cash\s*back|statement credit)\s*:?\s*\$\s*(\d+(?:\.\d{1,2})?)(?!\d|[.,]\d|\s*%)/i)?.[1] || '';
  }
  const fixedCount = amounts.length + translated.length;
  const varied = rates.length > 1 || fixedCount > 1 || (rates.length && fixedCount) ||
    /(?:up to|max(?:imum)?|最高(?:返现|可返|返)?|上限)\s*\d+(?:\.\d+)?\s*%|阶梯|分档|\btiered\b|(?:\bor|或)\s*\$\s*\d|\.\d{3,}\s*%/i.test(text) ||
    (!rates.length && !fixedCount && fields.cap && fields.cap === fields.reward);
  if (noCash || varied || /[€£¥]|人民币|欧元|英镑|\b(?:CAD|EUR|GBP|CNY)\b/i.test(text)) {
    fields.reward = '';
    issues.push(noCash ? '积分或里程不能按美元返现保存。' :
      varied ? '存在多档或不明确的奖励，请核实返现条件。' : '仅支持美元，请核对币种。');
  } else if (!fields.reward) {
    issues.push('未识别到明确返现，请核对原文。');
  }
  const repeated = text !== body || /\b(?:up to|max(?:imum)?(?: of)?)\s+\d+\s+(?:times|uses|transactions|purchases)\b/i.test(text);
  // Never convert a use count or a points ceiling into a dollar cap.
  if (repeated || noCash) fields.cap = '';
  const totals = [...text.matchAll(/\btotal\s+of\s+\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|[.,]\d|\s*%)/gi)];
  if (!noCash && totals.length === 1 && (repeated || /\bup to\s+(?:a\s+)?total\s+of\s+\$/i.test(text)))
    fields.cap = totals[0][1].replaceAll(',','');
  const caps = translatedDollars(text, '(?:最高可达|最高(?:返现|返利)(?:金额)?(?:为|可达)?|上限(?:为)?|总计)');
  if (noCash) {
    fields.min = fields.cap = '';
  } else if (caps.length === 1 && !totals.length) {
    fields.cap = caps[0];
  } else if (caps.length || /最高可达|最高(?:返现|返利)金额|总计/.test(text)) {
    fields.cap = '';
    issues.push('返现上限不明确，请核对。');
  }
  if (repeated || unclear ||
      /\b(?:per purchase|per transaction|select(?:ed)? (?:items|locations|stores)|restrictions apply)\b|仅限|仅适用|仅可|限于|限购|限制|部分|指定|特定|每笔|单笔/i.test(text))
    issues.push('存在适用限制，请核对条款。');
  if ((text.match(/\bspend(?:ing)?\s+(?:at least\s+)?\$?\s*\d|满\s*\$?\s*\d/gi) || []).length > 1) {
    fields.min = '';
    issues.push('存在多项消费门槛，请核对或分条录入。');
  }
  // Only expand the US issuer's explicitly labelled M/D/YY expiration.
  const dateText = text.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g,'$1年$2月$3日')
    .replace(/((?:\bexpires?(?:\s+on)?|有效期至|截止|截至)\s*:?\s*\d{1,2}\/\d{1,2}\/)(\d{2})\b/gi,
    (_,prefix,year)=>prefix+'20'+year);
  const dates = [...dateText.matchAll(/\b(?:(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))\b/g)]
    .map(([,y,m,d,mm,dd,yyyy]) => [y || yyyy, (m || mm).padStart(2,'0'), (d || dd).padStart(2,'0')].join('-'));
  const ends = /\b(?:expires?|expiration|through|until|ends?)\b|有效期至|到期|截止|截至/i.test(text);
  if (dates.length > 2 || dates.some(day=>!validDate(day)) || (dates.length === 2 && dates[0] > dates[1])) {
    fields.start = fields.end = '';
    issues.push('起止日期存在冲突或无效日期，请核对。');
  } else if (dates.length === 1 && ends && !/\b(?:starts?|from)\b|开始日期/i.test(text)) {
    fields.end = dates[0];
  } else if (dates.length === 1 || (ends && !fields.end)) {
    fields.end = '';
    issues.push('截止日期不明确，请核对年份和日期。');
  }
  if (/(?:\badded to (?:your )?card\b|\benrolled\b|已添加|已领取)/i.test(text))
    issues.push('原文含领取提示，请本人核实领取状态。');
  return {raw, fields, issues, needsChannelOnly: !fields.channel && !unclear && !conflicting && !!fields.end && issues.length===1};
}

function checkInput(raw) {
  if (typeof raw !== 'string') throw Error('请粘贴优惠文字。');
  if (raw.length > maxRows * maxTerms) throw Error('每批最多 80,000 个字符，请分批粘贴。');
  if (!raw.trim()) throw Error('请粘贴优惠文字。');
  // Bound individual scans before core's email and sensitive-content checks.
  const lines = raw.split(/\r\n?|\n|\u2028|\u2029/);
  for (const line of lines) {
    if (line.length > maxTerms) throw Error('单条优惠不能超过 800 个字符，请分段或精简条款。');
    safeText(line);
  }
  const s = raw.normalize('NFKC');
  if (/(?:\d[\s-]*){13}|(?:card ending(?: in)?|ending in|尾号|卡末四位|[*•]{3,})\s*[:#]?\s*\d{4}|\b(?:bearer|api[-_ ]?key|token|authorization|cookie)\s*[:= ]\s*\S|(?:\b(?:cvv2?|cvc2?|password|passcode|account number|card number|security code)\b|验证码|安全码|密码|卡号)\s*[:#]?\s*\S/i.test(s))
    throw Error('请移除卡号、尾号、密钥等敏感内容。');
}

export function parseBatch(raw) {
  checkInput(raw);
  return segments(raw).map(draft);
}

// Manual review only. Keep the bank capture path conservative: no automatic
// enrollment, cash value, channel or point valuation is inferred here.
export function manualDraft(row) {
  const text=row.raw.normalize('NFKC');
  const points=/(?:\b(?:earn|get|receive)\s+(?:an?\s+)?(?:additional\s+)?\+?\s*[\d,.]+\s*x?\s*(?:[\w®]+\s+){0,4}(?:points?|pts|miles?)\b|[\d,.]+\s*(?:倍|点)?\s*(?:会员奖励|奖励|会员)?(?:积分|里程))/i.test(text);
  const cash=/[%€£¥]|\b(?:cash\s*back|back|statement credit|(?:get|earn|receive|save)\s+\$)|返现|返利|现金|减\s*\$?/i.test(text);
  if(!points||cash||row.fields.reward)return row;
  return {...row,fields:{...row.fields,kind:'points',reward:'',cap:''}};
}

// The caller has already identified one offer. A wrapped description, line break
// or unrecognized heading inside it must never manufacture a second offer.
export function parseTile(raw) {
  checkInput(raw);
  const text = raw.replace(/\r\n?|\u2028|\u2029/g,'\n').trim();
  if (text.length > maxTerms) throw Error('单条优惠不能超过 800 个字符，请精简条款。');
  return draft(text);
}

// Review only current form values. Warnings describe the original paste and are
// acknowledged separately in the UI. Neither source rows nor the card are mutated.
export function reviewBatch(card, rows) {
  const existing = card?.offers ?? [];
  const accepted = [];
  return rows.map(row => {
    let error = '', duplicate = false;
    try {
      const item = makeOffer(row.fields);
      duplicate = existing.some(old => sameOffer(old,item)) ||
        (row.selected !== false && accepted.some(old => sameOffer(old,item)));
      if (!duplicate && row.selected !== false) {
        if (existing.length + accepted.length >= 500) error = '本卡最多保存 500 条优惠。';
        else accepted.push(item);
      }
    } catch (e) {
      error = e.message;
    }
    return {...row,error,duplicate};
  });
}
