import {offerRule, safeText, statuses, validDate} from './core.mjs';
import {parseTile} from './batch.mjs';
import {readState} from './store.mjs';

// Suggestions, never grants. A subscription names ONE exact HTTPS host and
// ONE merchant. No suffix matching, web searches, affiliate redirects or beacons.
const suggestions = [
  ['www.amazon.com','Amazon','亚马逊'],['www.walmart.com','Walmart','沃尔玛'],
  ['www.target.com','Target'],['www.ebay.com','eBay'],['www.bestbuy.com','Best Buy'],
  ['www.costco.com','Costco','好市多'],['www.samsclub.com',"Sam's Club"],
  ['www.macys.com',"Macy's"],['www.nordstrom.com','Nordstrom'],['www.kohls.com',"Kohl's"],
  ['www.sephora.com','Sephora','丝芙兰'],['www.ulta.com','Ulta','Ulta Beauty'],
  ['www.nike.com','Nike','耐克'],['www.adidas.com','Adidas','阿迪达斯'],
  ['shop.lululemon.com','lululemon'],['www.gap.com','Gap'],['oldnavy.gap.com','Old Navy'],
  ['www.levi.com',"Levi's"],['www.dickssportinggoods.com',"Dick's Sporting Goods"],
  ['www.rei.com','REI'],['www.homedepot.com','The Home Depot','Home Depot','家得宝'],
  ['www.lowes.com',"Lowe's"],['www.ikea.com','IKEA','宜家'],['www.wayfair.com','Wayfair'],
  ['www.apple.com','Apple','苹果'],['www.dell.com','Dell'],['www.hp.com','HP'],
  ['www.samsung.com','Samsung'],['www.netflix.com','Netflix','奈飞'],
  ['www.disneyplus.com','Disney+','Disney Plus'],['www.spotify.com','Spotify'],
  ['www.doordash.com','DoorDash'],['www.ubereats.com','Uber Eats','优步外卖'],
  ['www.uber.com','Uber','优步'],['www.lyft.com','Lyft'],
  ['www.grubhub.com','Grubhub'],['www.instacart.com','Instacart'],
  ['www.starbucks.com','Starbucks','星巴克'],['www.mcdonalds.com',"McDonald's",'麦当劳'],
  ['www.chipotle.com','Chipotle'],['www.dominos.com',"Domino's"],['www.pizzahut.com','Pizza Hut'],
  ['www.kroger.com','Kroger'],['www.safeway.com','Safeway'],
  ['www.wholefoodsmarket.com','Whole Foods Market','Whole Foods'],['www.heb.com','H-E-B'],
  ['www.airbnb.com','Airbnb'],['www.booking.com','Booking.com'],['www.expedia.com','Expedia'],
  ['www.hotels.com','Hotels.com'],['www.marriott.com','Marriott','Marriott Bonvoy','万豪'],
  ['www.hilton.com','Hilton','希尔顿'],['www.hyatt.com','Hyatt','凯悦'],
  ['www.ihg.com','IHG'],['www.delta.com','Delta Air Lines','Delta','达美航空'],
  ['www.united.com','United Airlines','United','联合航空'],['www.aa.com','American Airlines','美国航空'],
  ['www.southwest.com','Southwest Airlines','Southwest'],['www.jetblue.com','JetBlue'],
  ['www.hertz.com','Hertz'],['www.enterprise.com','Enterprise Rent-A-Car'],
  ['www.avis.com','Avis'],['www.chewy.com','Chewy'],['www.petsmart.com','PetSmart'],
  ['www.petco.com','Petco'],['www.etsy.com','Etsy'],['www.vrbo.com','Vrbo'],
  ['www.tripadvisor.com','Tripadvisor'],['www.viator.com','Viator'],['www.turo.com','Turo']
];
const alias = name => name.replace(/[®™]/g,'').normalize('NFKC').toLowerCase().replace(/[’']/g,'').replace(/\s+/g,' ').trim();
const known = new Map();
for (const [host,...names] of suggestions) {
  for (const value of [...names,host,host.replace(/^www\./,'')]) known.set(alias(value),host);
}
const identity = name => known.get(alias(name)) || alias(name);
const settingsKey = 'merchantRemindersV1';
const pattern = host => 'https://'+host+'/*';
const sensitive = /bank|banc|card|credit|fund|pay|money|loan|cash|wallet|insurance|health|clinic|medical|pharma|invest|broker|capitalone|wellsfargo|citigroup|citi$|amex|americanexpress|chase|discover|barclays|fidelity|vanguard|schwab|venmo|affirm|klarna|rewards|mortgage|union|fcu$|login|secure|account|password|auth|mail|cloud|^(?:boa|bofa|pnc|td|truist|ally|varo|chime|sofi|usaa|google|microsoft|live|facebook|github|reddit|youtube|linkedin|stripe|square|synchrony|zelle|visa|irs|ssa|cvs|walgreens|robinhood|optum|kaiserpermanente|mychart|bnymellon|marcus|goldmansachs|etrade|etrust|hsbc|capital1|bmo|santander|dcu|navyfederal|c1|synchronyfinancial)$/i;
const blockedPath = /(?:^|[^a-z])(?:login|log-in|sign[-_]?in|sign[-_]?up|accounts?|myaccount|register|auth|oauth2?|authorize|verification|identity|security|password|billing|wallet|pay(?:ment)?s?|checkout|check-out|orders?|purchase|profile|personal|settings|banking|sso|otp|token|passwordreset|captcha|admin|session|passcode|creditcard|giftcard|health|pharmacy)(?:[^a-z]|$)/i;

// Keep manual bindings as narrow as a prefilled one. For an unlisted store,
// require the exact store name (with spaces/punctuation folded) as its label.
export function reminderHost(input, merchant) {
  if (typeof input!=='string' || typeof merchant!=='string' || !merchant.trim() || merchant.length>80) return;
  if (!/^[a-z0-9:/.-]+$/i.test(input.trim())) return;
  const host=input.trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'');
  const parts=/^(?:(www|shop|store)\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(com|us|net|shop|store|co)$/.exec(host);
  const preset=known.get(alias(merchant));
  if (preset && host===preset) return host;
  if (!parts || parts[2].startsWith('xn--') || sensitive.test(parts[2].replaceAll('-',''))) return;
  if (preset) return preset==='www.'+host ? host : undefined;
  if (known.has(host) || known.has(host.replace(/^www\./,''))) return;
  const slug=alias(merchant).replace(/^www\./,'').replace(/\.(?:com|us|net|shop|store|co)$/,'').replace(/[\s.]/g,'');
  if (slug.length>=3 && slug===parts[2] && /[a-z]/.test(slug)) return host;
}
export function reminderSite(url) {
  try {
    const u=new URL(url);
    if (u.protocol!=='https:' || u.username || u.password || u.port || u.hostname.endsWith('.')) return;
    if (!known.has(u.hostname) && sensitive.test(u.hostname.split('.').at(-2)?.replaceAll('-','')||'')) return;
    const path=decodeURIComponent(u.pathname+u.search+u.hash);
    if (blockedPath.test(path) || /%[a-f0-9]{2}/i.test(path)) return;
    return u.hostname;
  } catch {return}
}
function localDay() {
  const now=new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}

// Only a compact display summary crosses into the isolated world. Never send
// a card's reference, terms, receipt contents, entire history or card number.
export function reminderGroups(state, day=localDay()) {
  const groups=new Map();
  for (const card of state.cards) {
    if (card.demo || !Array.isArray(card.offers) || typeof card.label!=='string' ||
        card.label.length>80 || /\d{4}/.test(card.label.normalize('NFKC'))) continue;
    const seen=new Set();
    const add = (o,receipt=false) => {
      if (o.demo || !o.merchant || o.merchant.length>80 || o.channel==='store' ||
          !Object.hasOwn(statuses,o.status) || (o.end && (!validDate(o.end)||o.end<day)) ||
          (o.start && (!validDate(o.start)||o.start>day))) return;
      const merchant=safeText(o.merchant);
      const id=identity(merchant);
      if (!id || !merchant) return;
      if (!groups.has(id)) groups.set(id,{merchant,host:known.get(alias(merchant)),offers:[]});
      groups.get(id).offers.push({
        card:safeText(card.label),rule:receipt?'条款待核对':offerRule(o),status:statuses[o.status],
        end:o.end||'',start:o.start||'',channel:receipt||!['online','both'].includes(o.channel)?'渠道待核对':''
      });
    };
    for (const o of card.offers) {
      if (o.terms) seen.add(o.terms);
      try {add(o)} catch { /* Do not surface malformed local records. */ }
    }
    for (const row of card.inbox||[]) {
      if (!row.confirmed || row.pending!==false || seen.has(row.raw)) continue;
      try {
        const {fields}=parseTile(row.raw);
        add({...fields,status:'enrolled'},true);
        seen.add(row.raw);
      } catch { /* An incomplete receipt must not suppress verified offers. */ }
    }
  }
  return groups;
}
async function bindings() {
  const rows=(await chrome.storage.local.get(settingsKey))[settingsKey];
  return Array.isArray(rows) ? rows.filter(row=>row?.host && reminderHost(row.host,row.merchant)===row.host) : [];
}
async function saveBinding(host,merchant) {
  return navigator.locks.request(settingsKey,async()=>{
    const rows=(await bindings()).filter(row=>row.host!==host);
    if (merchant) rows.push({host,merchant});
    await chrome.storage.local.set({[settingsKey]:rows});
  });
}
async function disable(host) {
  if (!(await bindings()).some(row=>row.host===host)) return;
  await saveBinding(host);
  const origin=pattern(host);
  try {
    const open=await chrome.tabs.query({url:origin});
    await Promise.allSettled(open.map(tab=>chrome.tabs.sendMessage(tab.id,{action:'removeMerchantReminder',host},{frameId:0})));
  } finally {
    if ((await chrome.permissions.getAll()).origins?.includes(origin)) await chrome.permissions.remove({origins:[origin]});
  }
}

// Self-contained injection. It does not read the merchant's page, install
// analytics or open links. Closed shadow DOM keeps the text out of page DOM.
function showBanner(url,merchant,offers) {
  if (window.top!==window || location.href!==url || !document.body ||
      document.querySelector('input[type=password],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]')) return;
  const slot=Symbol.for('housekeeper.reminder.v1');
  if (globalThis[slot]?.url===url) return;
  globalThis[slot]?.clear();
  const host=location.hostname;
  const panel=document.createElement('div');
  const shadow=panel.attachShadow({mode:'closed'});
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(':host{all:initial!important;position:fixed!important;right:14px!important;top:14px!important;z-index:2147483646!important;color-scheme:dark!important;display:block!important}'+
    'section{width:min(338px,calc(100vw - 28px));box-sizing:border-box;max-height:min(62vh,440px);overflow:auto;border:1px solid #43645d;border-radius:16px;box-shadow:0 10px 36px #0004;background:#141d29;color:#eff5fe;font:14px/1.45 system-ui,"Microsoft YaHei",sans-serif;padding:12px 15px;overflow-wrap:anywhere}'+
    'header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px}header{color:#87e3c0;font-weight:600}button{color:#c5d7ec;background:transparent;border:0;border-radius:6px;cursor:pointer;font:inherit;font-size:13px;padding:6px 8px}button:hover{background:#324352}button:focus-visible{outline:2px solid #92efd5}header button{font-size:21px;line-height:1}'+
    'h2{font-size:17px;line-height:1.4;margin:3px 0 7px}article{border-top:1px solid #324455;padding:9px 0}strong{display:block;color:#8ce8c6;font-weight:650}small{display:block;color:#b0c2dc;margin-top:4px;font-size:12px}footer{border-top:1px solid #324455;padding-top:5px}summary{cursor:pointer;color:#a4cbff;padding:6px 0}footer button{color:#a4cbff}');
  shadow.adoptedStyleSheets=[sheet];
  const put=(parent,tag,value)=>{
    const node=document.createElement(tag);
    if (value) node.textContent=value;
    parent.appendChild(node);
    return node;
  };
  const root=put(shadow,'section');
  root.setAttribute('aria-label','Card Offers 商户优惠');
  const header=put(root,'header','Card Offers · '+offers.length+' 项优惠');
  const dismiss=put(header,'button','×');
  dismiss.setAttribute('aria-label','关闭本次提醒');
  put(root,'h2',merchant);
  let extra;
  for (const [i,o] of offers.entries()) {
    if (i===1) {
      extra=put(root,'details');
      put(extra,'summary','查看其他 '+(offers.length-1)+' 项');
    }
    const line=put(extra||root,'article');
    put(line,'strong',o.rule);
    put(line,'div',o.card+' · '+o.status);
    const date=o.end?(o.start?o.start+' 至 '+o.end:o.end+' 到期'):'到期日待核对';
    put(line,'small',date+(o.channel?' · '+o.channel:''));
  }
  const footer=put(root,'footer');
  put(footer,'small','请核对银行条款');
  const off=put(footer,'button','停用本站提醒');
  const message=data=>{if (data?.action==='removeMerchantReminder' && data.host===host) clear()};
  function clear() {
    panel.remove();
    if (globalThis[slot]?.clear===clear) delete globalThis[slot];
    globalThis.navigation?.removeEventListener('currententrychange',clear);
    window.removeEventListener('pagehide',clear);
    chrome.runtime.onMessage.removeListener(message);
  }
  globalThis[slot]={url,clear};
  dismiss.onclick=clear;
  off.onclick=async event=>{
    if (!event.isTrusted) return;
    off.disabled=true;
    try {
      const reply=await chrome.runtime.sendMessage({action:'disableMerchantReminder'});
      if (reply?.disabled) {clear();return}
    } catch {}
    off.textContent='请从侧栏停用';
  };
  globalThis.navigation?.addEventListener('currententrychange',clear);
  window.addEventListener('pagehide',clear);
  chrome.runtime.onMessage.addListener(message);
  document.documentElement.appendChild(panel);
}
async function remind(id,tab) {
  if (!tab?.url || tab.incognito || !Number.isInteger(id)) return;
  const host=reminderSite(tab.url);
  if (!host) return;
  const rule=(await bindings()).find(row=>row.host===host);
  if (!rule || !(await chrome.permissions.getAll()).origins?.includes(pattern(host))) return;
  const group=reminderGroups(await readState()).get(identity(rule.merchant));
  if (!group?.offers.length || (await chrome.tabs.get(id)).url!==tab.url) return;
  await chrome.scripting.executeScript({target:{tabId:id,frameIds:[0]},world:'ISOLATED',
    func:showBanner,args:[tab.url,group.merchant,group.offers]});
}
export function registerReminders() {
  chrome.tabs.onUpdated.addListener((id,delta,tab)=>{
    if (delta.status==='complete' || (delta.url && tab.status==='complete')) void remind(id,tab).catch(()=>{});
  });
  chrome.permissions.onRemoved.addListener(change=>{
    if (!change.origins?.length) return;
    void bindings().then(rows=>Promise.all(rows.filter(row=>change.origins.includes(pattern(row.host))).map(row=>saveBinding(row.host)))).catch(()=>{});
  });
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if (msg?.action!=='disableMerchantReminder' || sender.id!==chrome.runtime.id ||
        sender.frameId!==0 || !sender.tab || sender.tab.incognito || !sender.url) return;
    const host=reminderSite(sender.url);
    if (!host) return;
    disable(host).then(()=>respond({disabled:true}),()=>respond({disabled:false}));
    return true;
  });
}

export async function openReminders({show,modal,notice}) {
  const groups=[...reminderGroups(await readState()).values()].sort((a,b)=>a.merchant.localeCompare(b.merchant));
  const rows=await bindings();
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  const here=tab?.url && !tab.incognito ? reminderSite(tab.url) : '';
  show('商户网站提醒',
    '<p>仅在你授权的具体网站显示已保存的优惠。不会读取购物记录或自动领取。仅门店、未开始和已过期的优惠不提醒。</p>'+
    (groups.length?'<label>商家<select id="reminder-store"></select></label>'+
      '<label>网站域名<input id="reminder-host" maxlength="100" placeholder="例如 www.target.com" spellcheck="false" required></label>'+
      '<small id="reminder-hint"></small>':'<p>暂时没有可提醒的线上优惠。请先保存优惠或同步领取回执。</p>')+
    '<h3>已启用的网站 · '+rows.length+'</h3><div id="reminder-list"></div>',
    '<button type="button" class="secondary" id="reminder-done">完成</button>'+
    (groups.length?'<button type="submit" class="primary" id="reminder-enable">授权并启用</button>':''),
    async()=>{
      const group=groups[Number(store.value)];
      const host=reminderHost(address.value,group.merchant);
      if (!host) throw Error('请核实商家和完整官网域名。自定义商家须与域名同名，不支持通配、登录、支付或金融网站。');
      const existing=rows.find(r=>r.host===host);
      if (existing && identity(existing.merchant)!==identity(group.merchant)) throw Error('本站已关联其他商家，请先停用。');
      enable.disabled=true;
      try {
        const granted=await chrome.permissions.request({origins:[pattern(host)]});
        if (!granted) throw Error('未获得该网站权限，提醒没有开启。');
        await saveBinding(host,group.merchant);
        modal.close();
        notice('已启用 '+host+' 的优惠提醒。');
        if (host===here) void remind(tab.id,tab).catch(()=>{});
      } finally {enable.disabled=false}
    });
  modal.querySelector('#reminder-done').onclick=()=>modal.close();
  const list=modal.querySelector('#reminder-list');
  for (const row of rows) {
    const entry=document.createElement('div');
    entry.className='draft';
    const text=document.createElement('span');
    const host=document.createElement('strong');
    host.textContent=row.host;
    text.append(host,row.merchant);
    const off=document.createElement('button');
    off.type='button';off.className='link remove';off.textContent='停用';
    off.onclick=async()=>{
      off.disabled=true;
      try {
        await disable(row.host);
        if (list.isConnected && modal.open) await openReminders({show,modal,notice});
      } catch {
        off.disabled=false;
        off.textContent='重试';
      }
    };
    entry.append(text,off);
    list.appendChild(entry);
  }
  if (!groups.length) return;
  const store=modal.querySelector('#reminder-store');
  const address=modal.querySelector('#reminder-host');
  const enable=modal.querySelector('#reminder-enable');
  const hint=modal.querySelector('#reminder-hint');
  for (const [i,g] of groups.entries()) store.add(new Option(g.merchant+' · '+g.offers.length+' 项',String(i)));
  const current=groups.findIndex(group=>here && reminderHost(here,group.merchant));
  if (current>=0) store.selectedIndex=current;
  const validate=()=>{
    const merchant=groups[store.selectedIndex].merchant;
    const host=reminderHost(address.value,merchant);
    const active=host && rows.some(row=>row.host===host);
    hint.textContent=active?'此域名已启用。':host?'仅授权 https://'+host+'，不包含其他子域。':'填写与商家同名的完整域名，确认无误后再授权。';
    enable.disabled=!!active || !host;
  };
  store.onchange=()=>{
    const item=groups[store.selectedIndex];
    address.value=reminderHost(here,item.merchant)||item.host||'';
    validate();
  };
  address.oninput=validate;
  store.onchange();
}
