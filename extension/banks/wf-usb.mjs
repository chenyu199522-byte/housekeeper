export const wfUsbBanks = {
  wells: {
    name: 'Wells Fargo',
    hosts: ['web.secure.wellsfargo.com'],
    url: 'https://www.wellsfargo.com/help/checking-savings/debit-card-faqs/',
    hint: '进入 My Wells Fargo Deals 完整列表。点选优惠会激活并打开条款，请先核对适用卡。'
  },
  usbank: {
    name: 'U.S. Bank',
    hosts: ['onlinebanking.usbank.com'],
    url: 'https://www.usbank.com/customer-service/knowledge-base/KB0199274.html',
    hint: '进入 Rewards → Cash-back deals → View all deals，核对适用卡。已领项目可在 Activated 重读。'
  }
};

// Standalone chrome.scripting entry point. The bank hubs can be profile-wide.
// Keep the current selector (if present) local and never return account data.
export async function wfUsbPage(request) {
  const slot = Symbol.for('housekeeper.offers.session.v1');
  const previous = globalThis[slot];
  const scan = request?.action === 'scan';
  const issuer = request?.issuer;
  const wells = issuer === 'wells';
  const stale = '当前页面、适用卡或优惠已变化，请重新读取。';
  const unknown = '没有核实该商家的激活结果，已停止。请在银行的 Activated 列表核对，避免重复领取。';
  const blocked = '请先在银行完成验证或关闭弹窗，返回优惠列表后重新读取。';
  let sent = false;
  const fail = reason => scan ? {ok:false,reason} : {ok:false,reason,stop:true,...(!sent && {notSent:true})};
  const random = () => crypto.randomUUID().replaceAll('-','');
  const clean = text => (text || '').replace(/\s+/gu,' ').trim();
  const all = (root,css) => [...root.querySelectorAll(css)];
  const visible = el => !!el?.isConnected && !el.closest('[hidden],[inert],[aria-hidden=true]') &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const shown = (root,css) => all(root,css).filter(visible);
  const labels = el => [el.innerText,el.getAttribute('aria-label'),el.getAttribute('title')].map(clean).filter(Boolean);
  const privateArea = 'input,select,textarea,iframe,form,[contenteditable=true],[autocomplete],[data-card-id],[data-account-id],[data-testid*="account" i],[data-testid*="card-number" i]';
  const unsafe = text => /(?:\d[\s-]?){7,}|(?:x{3,}|[•*·]{2,}|ending(?:\s+in)?|last\s*(?:four|4)|尾号)\s*[-:#]?\s*\d|@|sk-[\w-]{10,}|https?:\/\/|(?:account|card)\s*(?:number|no\.|#|ending|[:·-]?\s*\d{4})|\b(?:passcode|password|otp|cvv2?|cvc2?|captcha|secret|bearer|token|api key|security code|verification code)\b|验证码|密码|卡号|账号|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i
    .test(text.normalize('NFKC').replace(/\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'[date]'));
  const blockers = '[role=alertdialog],input[type=password],input[autocomplete=one-time-code],iframe[title*="captcha" i],[id*="captcha" i],[data-testid*="challenge" i],input[name*="otp" i],input[name*="passcode" i],[data-testid="error-banner-container"]';
  const cardSelector = '[data-card-selected=true],[data-testid*="account-selector" i],[data-testid*="card-selector" i],[role=combobox][aria-label*="card" i],select[aria-label*="card" i],select[aria-label*="account" i]';
  const dialogs = 'dialog[open],[aria-modal=true],[role=dialog],[data-testid="modal-lightbox"]';
  const tiles = wells ? '[data-testid="deal-tile"],[class*="AvailableDealTile2__container___"]' :
    '[data-testid="offer-tile"],[data-testid="offer-card"],.cdlx-rs-offer,.cdlx-rs-offer-tile,.cdlx-rs-offer-card';
  const mark = wells ? '[class*="AvailableDealTile2__activation-status___"]' : '[data-testid="activate-offer"]';
  const close = wells ? '[data-testid="modal-lightbox-close-icon"],[class*="AvailableDeal__termsCloseButton___"]' : '#close-action';
  const active = /^(?:(?:deal|offer) )?(?:successfully )?(?:activated|added to (?:your )?card)[.!]?$/i;
  const negative = /\b(?:not (?:yet )?activated|unsuccessful|activation pending|failed|unable to activate|try again|could not activate)\b/i;
  const activate = /^(?:[+＋]\s*)?(?:activate|add)(?: (?:this )?(?:deal|offer))?(?: to (?:your )?card)?$|^[+＋]$/i;
  const amount = /(?:\d+(?:\.\d+)?\s*%|\$\s*\d+(?:\.\d{1,2})?)/;
  const restricted = 'a,[href],form,[role=link],[form],[formaction],[popovertarget],[data-url],[data-href],[aria-haspopup],[aria-disabled=true],[aria-pressed=true],[aria-busy=true],[contenteditable=true],:disabled';
  const controls = 'button,[role=button]';
  const onPage = () => {
    if (window.top !== window || (document.visibilityState !== 'visible' && !(!scan && globalThis[slot]?.allowHidden===true)) || shown(document,blockers).length) return false;
    if (wells) return location.origin === 'https://web.secure.wellsfargo.com' &&
      /^\/auth\/deals-portal\/?$/.test(location.pathname);
    const clients = new URLSearchParams(location.search).getAll('client');
    return issuer === 'usbank' && location.origin === 'https://onlinebanking.usbank.com' &&
      /^\/digital\/servicing\/dominjection\/standalonedist\/?$/.test(location.pathname) &&
      clients.length === 1 && clients[0] === 'cardlytics_offer_hub';
  };
  const outer = css => shown(document,css).filter(el => !el.parentElement?.closest(css));
  function selection() {
    const cards = outer(cardSelector);
    if (cards.length>1 || cards[0]?.matches('[aria-expanded=true],[aria-busy=true],select[multiple]')) return false;
    return cards[0] || null;
  }
  function clickable(el) {
    return visible(el) && !el.closest(restricted) && !el.querySelector('a,form,input,button,[href],[role=link]') &&
      getComputedStyle(el).pointerEvents !== 'none' && !labels(el).some(unsafe);
  }
  function success(root) {
    return !negative.test(root.innerText) && shown(root,'[role=status],span,button,p,div,strong,'+mark).some(el =>
      el.childElementCount < 3 && labels(el).some(label => active.test(label)));
  }
  // Never treat the Favorites heart, a merchant URL or a generic Activate
  // button elsewhere in the account as a bank offer action.
  function actionFor(row) {
    const markers = shown(row,mark);
    if (markers.length>1) return null;
    const target = markers[0];
    if (target) {
      const children = shown(target,controls);
      if (children.length>1) return null;
      const button = target.closest(controls) || children[0];
      const action = button && button !== row && row.contains(button) ? button : target;
      if (!clickable(action) || (action!==children[0] && !clickable(target))) return null;
      const words = [...labels(action),...labels(target)];
      if (!words.every(label => activate.test(label))) return null;
      if (words.length || (!wells && action.matches(controls) && action.querySelector('svg'))) return action;
      return null;
    }
    if (wells && row.matches('[data-testid="deal-tile"]')) {
      const buttons=shown(row,controls);
      if (buttons.length===1 && clickable(buttons[0]) && labels(buttons[0]).length &&
          labels(buttons[0]).every(label=>activate.test(label))) return buttons[0];
      if (clickable(row) && !row.querySelector(controls) &&
          shown(row,'span,p,div').some(el=>activate.test(clean(el.innerText))) &&
          !/\b(?:pay|buy|shop now|transfer|redeem|subscribe|apply|continue|visit|send)\b/i.test(labels(row).join(' '))) return row;
    }
    if (!wells) {
      const plus = shown(row,'.cdlx-rs-offer-info > div > span').filter(el =>
        clickable(el) && labels(el).length && labels(el).every(label=>activate.test(label)));
      if (plus.length===1) return plus[0];
    }
    return null;
  }
  function rowData(row) {
    if (!visible(row) || row.closest('nav,aside,footer,form,[data-card-id],[data-account-id],'+dialogs+','+cardSelector) ||
        row.querySelector(privateArea+','+tiles) || row.querySelectorAll(mark).length>1 ||
        row.querySelectorAll('h2,h3,h4,h5,[role=heading]').length>1 || unsafe(clean(row.innerText)) || negative.test(row.innerText)) return null;
    const enrolled = success(row);
    const action = actionFor(row);
    if (enrolled && action) return null;
    const parts = [];
    const walker = document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
    for (let node=walker.nextNode();node;node=walker.nextNode()) {
      const el=node.parentElement;
      const excluded = el.closest('script,style,template,svg,noscript,a,button,[role=button],[role=link],[role=status],'+mark);
      if ((excluded && excluded!==row) || !visible(el)) continue;
      const part=clean(node.data);
      if (!part || active.test(part) || activate.test(part) || /^(?:details|view details|favorite)$/i.test(part)) continue;
      parts.push(part);
    }
    const heading = shown(row,'h2,h3,h4,h5,[role=heading],[data-testid="merchant-name"],.cdlx-rs-merchant-name')[0];
    const logos = shown(row,'img[alt]').map(img=>clean(img.alt).replace(/\s+logo$/i,'')).filter(Boolean);
    const merchant = clean(heading?.innerText) || (logos.length===1 ? logos[0] : parts[0]);
    if (!merchant || merchant.length>100 || !/\p{L}/u.test(merchant) || amount.test(merchant) ||
        /^(?:deal|offer|expires?|cash back|logo|redeemed|expired)\b/i.test(merchant)) return null;
    const terms = parts.filter(part=>part!==merchant).join(' ');
    const raw = merchant+'\n'+terms;
    const reward = terms.match(amount)?.[0].replace(/\s/g,'');
    if (unsafe(raw) || !reward || raw.length>800 || /\b(?:redeemed|expired|no longer available)\b/i.test(terms)) return null;
    return {row,merchant,raw,reward,action,status:enrolled?'enrolled':'available'};
  }
  function rows() {
    const list = new Set(shown(document,tiles));
    // Older Cardlytics hubs have no named tile container. Stay within an
    // individual offer and never choose a parent containing other actions.
    for (const el of shown(document,wells?mark:mark+',.cdlx-rs-offer-info')) {
      if (el.closest(tiles+','+dialogs)) continue;
      let row = el.parentElement;
      for (let n=0; row && n<5 && !row.matches('main,nav,body,section,[role=list]'); n++,row=row.parentElement) {
        if (row.querySelectorAll(mark).length>1 || row.querySelectorAll('.cdlx-rs-offer-info').length>1 || row.querySelector(tiles)) break;
        if (rowData(row)) {list.add(row);break}
        if (row.matches('li,article,[role=listitem]')) break;
      }
    }
    return [...list];
  }
  function receiptMatches(dialog,item) {
    if (dialog.querySelector(privateArea+','+tiles) || negative.test(dialog.innerText)) return false;
    // Both the merchant and the first reward must match. In particular "5%"
    // must not be accepted as a substring of "15%".
    const title = shown(dialog,'h1,h2,h3,h4,[role=heading]')[0];
    if (title && clean(title.innerText)!==item.merchant &&
        !/^(?:(?:offer|deal) (?:details|terms)|(?:about )?this (?:offer|deal))$/i.test(clean(title.innerText))) return false;
    const merchant = shown(dialog,'h1,h2,h3,h4,[role=heading],strong,span,p,div,img[alt]').some(node =>
      clean(node.alt || node.innerText).replace(/\s+logo$/i,'') === item.merchant);
    return merchant && dialog.innerText.match(amount)?.[0].replace(/\s/g,'') === item.reward;
  }
  function closeButton(dialog) {
    const icons = all(dialog,close);
    if (icons.length!==1) return null;
    const button = icons[0].closest(controls) || icons[0];
    if (!dialog.contains(button) || !clickable(button) ||
        labels(button).some(t=>!/^(?:close(?: (?:dialog|modal|details|offer|deal))?|back|dismiss|[×x])$/i.test(t))) return null;
    return button;
  }
  let session;
  try {
    if (previous?.busy) return fail('上一个优惠仍在核对中。');
    if (scan) previous?.close();
    else if (request?.action!=='add' || !previous || previous.issuer!==issuer || previous.id!==request.session) return fail(stale);
    if (!onPage() || selection()===false || outer(dialogs).length || shown(document,close).length) {
      previous?.close();
      return fail(blocked);
    }
    if (scan) {
      const list = rows();
      const groups = new Map();
      for (const row of list) {
        const data = rowData(row);
        if (!data) continue;
        const id = data.raw.toLowerCase();
        groups.set(id,groups.has(id)?null:data);
      }
      const items = [], byKey = new Map();
      for (const data of groups.values()) {
        if (!data) continue;
        const key = random().slice(0,20);
        const {raw,status,action}=data;
        if (action) byKey.set(key,data);
        items.push({key,raw,status,...(!action && status==='available' && {readOnly:true})});
      }
      if (!items.length) return fail('未找到能唯一识别的商家和返现金额，请打开银行完整优惠列表再读取。');
      const events = new AbortController();
      const card = selection();
      const invalidate = () => {
        if (globalThis[slot]===session) delete globalThis[slot];
        events.abort();
        observer.disconnect();
        clearTimeout(session.timer);
        byKey.clear();
      };
      const observer = new MutationObserver(invalidate);
      session = {id:random(),issuer,card,index:card?.selectedIndex,byKey,close:invalidate,busy:false,url:location.href,entry:globalThis.navigation?.currentEntry};
      globalThis[slot]=session;
      session.timer = setTimeout(invalidate,15*60*1000);
      if (card) observer.observe(card,{attributes:true,childList:true,characterData:true,subtree:true});
      for (const {row} of byKey.values()) observer.observe(row,{attributes:true,attributeFilter:['id','data-offer-id','data-deal-id','href']});
      const listen = (root,name,fn=invalidate) => root?.addEventListener(name,fn,{capture:true,signal:events.signal});
      for (const name of ['pagehide','popstate','hashchange']) listen(window,name);
      listen(globalThis.navigation,'currententrychange');
      listen(document,'visibilitychange',()=>{if(!session.allowHidden)session.close()});
      for (const name of ['click','input','change']) listen(document,name,e=>{
        if (e.target?.closest?.(cardSelector)) invalidate();
      });
      return {ok:true,items,session:session.id,listed:list.length};
    }
    session=previous;
    const valid = () => globalThis[slot]===session && session.url===location.href &&
      globalThis.navigation?.currentEntry===session.entry && onPage() && selection()===session.card &&
      session.card?.selectedIndex===session.index;
    const item = session.byKey.get(request.key);
    const before = item && rowData(item.row);
    if (!valid() || !before || before.status!=='available' || before.raw!==item.raw || before.action!==item.action) {
      session.close();
      return fail(stale);
    }
    session.byKey.delete(request.key);
    session.busy=true;
    const list=item.row.parentElement;
    sent=true;
    item.action.click();
    let detail, confirmed=false, dismissed=false, receipt=false, stable=0, activateSince=0;
    const deadline=performance.now()+6500;
    while (performance.now()<deadline) {
      await new Promise(resolve=>setTimeout(resolve,100));
      if (!valid()) break;
      let next = rowData(item.row);
      // Some views replace the entire tile on activation. Only accept an
      // exact, unique receipt within the same list. Never click a replacement.
      if (!item.row.isConnected && list.isConnected) {
        const matches=shown(list,tiles).map(rowData).filter(data=>data?.raw===item.raw);
        if (matches.length>1) break;
        next=matches[0];
      }
      if (next && next.raw!==item.raw) break;
      const done = next?.status==='enrolled';
      const opened = outer(dialogs);
      if (opened.length) {
        stable=0;
        const dialog=opened[0];
        if (opened.length!==1 || (detail && dialog!==detail)) break;
        detail=dialog;
        if (!receiptMatches(dialog,item)) {activateSince=0;continue}
        if (done || success(dialog)) {
          receipt=true;
          if (!dismissed) {
            const button = closeButton(dialog);
            if (button) {dismissed=true;button.click()}
          }
        } else if (!wells && !confirmed && !receipt) {
          // U.S. Bank can require a second explicit activation in the sheet.
          const actions=shown(dialog,'#activate-offer');
          const button=actions[0];
          if (actions.length===1 && button.matches(controls) && clickable(button) &&
              labels(button).length && labels(button).every(t=>/^activate(?: (?:this )?(?:deal|offer))?$/i.test(t))) {
            activateSince ||= performance.now();
            if (performance.now()-activateSince<350) continue;
            confirmed=true;
            button.click();
          } else activateSince=0;
        }
        continue;
      }
      if (shown(document,close).length || (!done && !(receipt && dismissed && !next))) {stable=0;continue}
      stable ||= performance.now();
      if (performance.now()-stable>=450) {
        session.busy=false;
        return {ok:true,status:'enrolled'};
      }
    }
    session.close();
    return fail(unknown);
  } catch {
    (session || previous)?.close();
    return fail(sent?unknown:'无法安全读取当前优惠，请返回银行列表重新扫描。');
  }
}
