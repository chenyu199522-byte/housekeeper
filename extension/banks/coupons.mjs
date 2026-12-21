// Digital coupons belong to the store's loyalty account. A discount is
// neither a payment nor an issuer-funded statement credit.
export const couponBanks = {
  kroger: {
    name:'Kroger', hosts:['www.kroger.com'], url:'https://www.kroger.com/savings/cl/coupons/',
    hint:'登录 Kroger，进入 Digital Coupons。向下滚动加载后读取，仅勾选需要的 Clip 券。'
  },
  heb: {
    name:'H-E-B', hosts:['www.heb.com'], url:'https://www.heb.com/digital-coupon/coupon-selection/all-coupons',
    hint:'登录 H-E-B，打开 All coupons。仅领取当前页优惠券，翻页后请重新读取。'
  },
  safeway: {
    name:'Safeway', hosts:['www.safeway.com'], url:'https://www.safeway.com/loyalty/coupons-deals',
    hint:'登录 Safeway，打开 Deals+，按需加载更多。只领取明确标为 Clip 的优惠券，不加入购物车。'
  }
};

// Injected into the isolated world of the selected tab. Only use displayed
// store coupon controls and confirm against the same coupon, never a cart count.
export async function couponPage(request) {
  const slot = Symbol.for('housekeeper.offers.session.v1');
  const old = globalThis[slot];
  const issuer = request?.issuer;
  const scan = request?.action === 'scan';
  const shops = {
    kroger:{
      origin:'https://www.kroger.com', path:/^\/savings\/cl\/coupons\/?$/,
      cards:'.CouponCard-wrapper,.CouponCard,[data-testid^="CouponCard-"],.kds-Card,article',
      buttons:'button[data-testid*="CouponActionButton"]'
    },
    heb:{
      origin:'https://www.heb.com', path:/^\/digital-coupon\/coupon-selection\/[\w-]+\/?$/,
      cards:'[data-qe-id="couponCard"]',buttons:'button'
    },
    safeway:{
      origin:'https://www.safeway.com', path:/^\/(?:foru|loyalty)\/coupons-deals(?:\.html)?\/?$/,
      cards:'loyalty-card,loyalty-offer-card,.loyalty-card-al-v1,.grid-coupon,.coupon-card,[data-qa="coupon-card"],article',
      buttons:'loyalty-card-action-buttons button'
    }
  };
  const shop = Object.hasOwn(shops,issuer) && shops[issuer];
  const stale = '超市页面、会员或优惠券已变化，请重新读取。';
  const unknown = '未看到该券已领取的标记，已停止。请先核对超市的已领优惠券列表。';
  const blocked = '请本人登录超市并关闭弹窗，返回优惠券列表后再试。';
  let sent = false;
  const fail = reason => scan ? {ok:false,reason} : {ok:false,stop:true,reason,...(!sent && {notSent:true})};
  const random = () => crypto.randomUUID().replaceAll('-','');
  const clean = s => (s || '').replace(/\s+/gu,' ').trim();
  const visible = el => !!el?.isConnected && !el.closest('[hidden],[inert],[aria-hidden=true]') &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const shown = (root,css) => Array.from(root.querySelectorAll(css)).filter(visible);
  const blockers = 'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],input[type=password],input[autocomplete=one-time-code],iframe[title*="captcha" i],[id*="captcha" i],[data-testid*="challenge" i]';
  const restricted = 'a,form,[href],[form],[formaction],[data-href],[data-url],[role=link],[aria-haspopup],[aria-busy=true],:disabled,[aria-disabled=true],[contenteditable=true],[popovertarget],[type=submit],[type=reset]';
  const picker = '[data-testid=account-selector],[data-testid=store-selector],[data-qe-id=accountMenu],[data-qe-id=storeSelector],[data-testid=WelcomeMessage],[aria-label*="your account" i],[aria-label*="change store" i]';
  const onSite = () => shop && location.origin === shop.origin && shop.path.test(location.pathname) &&
    !location.hash.match(/(?:checkout|cart|payment|order|signin)/i) && window.top === window && (document.visibilityState === 'visible' || (!scan && globalThis[slot]?.allowHidden===true));
  const interrupted = () => shown(document,blockers).length || shown(document,'[role=alert],[aria-live=assertive]').some(el =>
    /(?:sign in|log in|maximum number|limit reached|reached (?:the|your) limit|error|try again|unable to clip|could not clip|failed to clip)/i.test(el.innerText));
  const risk = /(?:\d[\s-]?){7,}|(?:x{3,}|[•*·]{2,}|ending(?:\s+in)?|last\s*(?:four|4)|尾号)\s*[-:#]?\s*\d|@|sk-[\w-]{10,}|https?:\/\/|(?:account|card)\s*(?:number|no\.|#|ending|[:·-]?\s*\d{4})|\b(?:passcode|password|otp|cvv2?|cvc2?|captcha|secret|bearer|token|api key|security code|verification code)\b|验证码|密码|卡号|账号|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i;
  const unsafe = s => risk.test(s.normalize('NFKC').replace(/\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'[date]'));
  const clip = /^clip(?: (?:coupon|deal|offer))?$/i;
  const done = /^(?:(?:coupon|deal|offer) )?clipped[.!]?$|^unclip(?: (?:coupon|deal|offer))?$/i;
  const label = /^(unclip|clip|clipped)(?: (?:for )?(?:coupon|deal|offer))?(?:$|[:,-]\s*.+| for .+)$/i;
  const purchase = /\b(?:add to (?:my |your )?(?:list|bag|cart|basket)|cart|checkout|unclip|pay now|place order|subscribe|sign up|join now|sign in|log in|purchase now|shop now|buy now|redeem points|spend points|claim reward|start trial|start membership)\b/i;
  const offer = /(?:\$\s*\d|\d+(?:\.\d+)?\s*(?:%|¢)|\bbogo\b|\b(?:get|save|free|off)\b)/i;
  const actionId = b => [b.id,b.getAttribute('data-testid'),b.getAttribute('data-qe-id'),b.getAttribute('data-qa')].join('|');
  function action(button) {
    const text = clean(button.innerText);
    const attrs = [button.getAttribute('aria-label'),button.title].map(clean).filter(Boolean);
    if (attrs.some(unsafe)) return;
    const verbs = attrs.map(a => a.match(label)?.[1]?.toLowerCase() || (done.test(a) && 'clipped'));
    if (done.test(text) && verbs.every(v => v === 'clipped' || v === 'unclip')) return 'enrolled';
    if (!clip.test(text) || verbs.some(v => v !== 'clip') || attrs.some(a=>purchase.test(a)) ||
        /unclip|clipped|add[-_]?to[-_]?cart|checkout|subscribe|purchase|remove[-_]?coupon/i.test(actionId(button)) ||
        button.closest(restricted) || button.querySelector('a,button,input,[href],[role=link]') ||
        button.matches('[aria-pressed=true]') || getComputedStyle(button).pointerEvents === 'none') return;
    return 'available';
  }
  const nameNode = '[data-qe-id=couponDescription],[data-qe-id=couponTitle],.CouponCard-description,.CouponCard-brand,[data-testid*="coupon-description" i],.coupon-description,.product-name,h2,h3,h4,[role=heading]';
  const ignore = /^(?:clip(?:ping)?(?: coupon| deal| offer)?[.!…]*|(?:coupon|deal|offer) clipped|unclip(?: coupon| deal| offer)?|clipped[.!]?|view (?:coupon )?details|details|see details|add to (?:cart|list)|shop (?:all |qualifying )?(?:products|items)|digital coupon|combo loco|manufacturer(?:'s)? coupon)$/i;
  function details(row,button) {
    const lines = row.innerText.split('\n').map(clean).filter(line=>line&&!ignore.test(line));
    if (!lines.some(line=>offer.test(line)) || lines.some(unsafe)) return;
    const aria = clean(button.getAttribute('aria-label')).replace(/^(?:un)?clip(?:ped)? (?:for )?coupon[: ]+(?:for )?/i,'').replace(/\s+coupon$/i,'');
    const candidate = [...shown(row,nameNode).map(el=>clean(el.innerText)),...lines,aria].filter(Boolean);
    const names = candidate.map(s=>s.replace(/^(?:save\s+)?(?:\$\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*[%¢])(?:\s+off)?\s*(?:on\s+)?/i,'')
      .replace(/^(?:any\s+)?(?:one|two|three)\s+/i,'').trim());
    const title = names.find(s=>s.length>1 && /[a-z]{2}/i.test(s) && !ignore.test(s) &&
      !/^(?:exp(?:ires|iration)?[ .:]|valid\b|limit\b|save\b|clip\b|unclip\b|off\b|must\b|buy \d.*get \d.*free$|per\b|free$|when\b|with\b|on$|use\b|in-store|online\b|details\b|view\b|redeem\b|see\b)/i.test(s));
    if (!title) return;
    const name = title.length>80 ? title.slice(0,79).trimEnd()+'…' : title;
    const body = lines.filter(l=>l!==name || offer.test(l));
    const raw = [name,...body].join('\n');
    if (body.length && raw.length<=800 && !unsafe(raw)) return raw;
  }
  function rowData(row) {
    if (!visible(row) || row.querySelector('input,form,select,textarea,iframe,[contenteditable=true]')) return;
    const actions = shown(row,shop.buttons).map(button=>({button,status:action(button)})).filter(x=>x.status);
    if (actions.length!==1) return;
    const {button,status} = actions[0];
    const raw = details(row,button);
    if (!raw) return;
    const id = [row.id,row.getAttribute('data-coupon-id'),row.getAttribute('data-offer-id'),row.getAttribute('data-testid')].join('|');
    return {row,id,button,buttonId:actionId(button),raw,status};
  }
  const tileRows = () => Array.from(new Set(shown(document,shop.buttons).map(b=>b.closest(shop.cards)).filter(Boolean)));
  const identity = el=>[el.innerText,el.getAttribute('aria-label'),el.value].map(clean).join('|');
  if (old?.busy) return fail('正在确认上一张优惠券，请稍等。');
  if (scan) old?.close();
  else if (request?.action!=='add'||!old||old.issuer!==issuer||old.id!==request.session) return fail(stale);
  let session=old;
  try {
    if (!onSite()||interrupted()) { old?.close(); return fail(!onSite()?'请打开对应超市的优惠券列表。':blocked); }
    if (scan) {
      const items=[],byKey=new Map(),seen=new Map();
      const rows=tileRows();
      let merged=0;
      for (const row of rows) {
        const data=rowData(row);
        if (!data) continue;
        const signature=clean(data.raw).toLowerCase();
        const prev=seen.get(signature);
        if (prev) {
          merged++;
          prev.readOnly=true;
          prev.status='available';
          byKey.delete(prev.key);
          continue;
        }
        const key=random();
        const item={key,raw:data.raw,status:data.status};
        items.push(item);
        seen.set(signature,item);
        if (item.status==='available') byKey.set(key,data);
      }
      if (!items.length) return fail('没有找到明确可领或已领取的优惠券。请登录并等待商品和 Clip 按钮加载后重读。');
      const events=new AbortController();
      const close=()=>{
        if (globalThis[slot]===session) delete globalThis[slot];
        events.abort();
        clearTimeout(session.timer);
        byKey.clear();
      };
      const members=shown(document,picker).map(el=>({el,text:identity(el)}));
      session={issuer,id:random(),byKey,members,close,href:location.href,entry:globalThis.navigation?.currentEntry};
      globalThis[slot]=session;
      session.timer=setTimeout(close,15*60*1000);
      const bind=(el,ev,handler=close)=>el?.addEventListener(ev,handler,{capture:true,signal:events.signal});
      for(const ev of ['click','input','change'])bind(document,ev,e=>{if(e.target?.closest?.(picker)) close()});
      for(const ev of ['pagehide','popstate','hashchange'])bind(window,ev);
      bind(document,'visibilitychange',()=>{if(!session.allowHidden)session.close()});
      bind(globalThis.navigation,'currententrychange');
      return {ok:true,session:session.id,items,listed:rows.length,merged};
    }
    function unchanged() {
      if (globalThis[slot]!==session||session.entry!==globalThis.navigation?.currentEntry||
          session.href!==location.href||!onSite()||interrupted()) return false;
      const members=shown(document,picker);
      return members.length===session.members.length && session.members.every(({el,text},i)=>el===members[i]&&text===identity(el));
    }
    const saved=session.byKey.get(request.key);
    const now=saved && rowData(saved.row);
    if (!unchanged()||!now||now.status!=='available'||now.raw!==saved.raw||now.id!==saved.id||
        now.button!==saved.button||now.buttonId!==saved.buttonId||!saved.row.matches(shop.cards)) {
      session.close();
      return fail(stale);
    }
    session.busy=true;
    session.byKey.delete(request.key);
    sent=true;
    saved.button.click();
    let since=0;
    const until=performance.now()+5000;
    while (performance.now()<until) {
      await new Promise(resolve=>setTimeout(resolve,100));
      if (!unchanged()||!visible(saved.row)) break;
      const after=rowData(saved.row);
      if (!after || after.status!=='enrolled') {since=0;continue}
      if (after.raw!==saved.raw||after.id!==saved.id) break;
      since ||= performance.now();
      if (performance.now()-since<450) continue;
      session.busy=false;
      return {ok:true,status:'enrolled'};
    }
    session.close();
    return fail(unknown);
  } catch {
    session?.close();
    return fail(sent ? unknown : stale);
  }
}
