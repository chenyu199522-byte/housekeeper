export const boaCitiBanks = {
  boa: {
    name: 'Bank of America',
    hosts: ['deals.merchant-rewards.com'],
    url: 'https://promotions.bankofamerica.com/en/deals',
    hint: '从 Bank of America 打开 Deals 的完整列表。激活对当前账户的适用卡生效。Shop 需自行购物，限时 Daily Essentials 请手动选择。'
  },
  citi: {
    name: 'Citi',
    hosts: ['online.citi.com'],
    url: 'https://online.citi.com/US/nga/products-offers/merchantoffers',
    hint: '在 Citi Merchant Offers 选好一张卡，打开 All，向下滚动加载优惠。已领取的项目可在 Enrolled 重新读取。'
  }
};

// Self-contained MV3 isolated-world function. No requests, credentials, or page
// state outside the rendered UI. Only the sanitized offer text leaves the tab.
export async function boaCitiPage(request) {
  const slot = Symbol.for('housekeeper.offers.session.v1');
  const old = globalThis[slot];
  const issuer = request?.issuer;
  const boa = issuer === 'boa';
  const scan = request?.action === 'scan';
  const random = () => crypto.randomUUID().replaceAll('-', '');
  const stale = '网页、选卡或优惠已变化，请重新读取。';
  const unknown = '未能确认当前优惠已领取，已停止。请在银行页面核对，避免重复领取。';
  const blocked = '请先在银行网页完成本人验证或关闭弹窗，再读取优惠列表。';
  let sent = false;
  const fail = reason => scan ? {ok:false,reason} : {ok:false,reason,stop:true,...(!sent && {notSent:true})};
  const clean = s => (s || '').replace(/\s+/gu,' ').trim();
  const lower = s => clean(s).toLowerCase();
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
  const all = (scope,css) => Array.from(scope.querySelectorAll(css));
  const rendered = el => !!el?.isConnected && !el.closest('[hidden],[inert]') &&
    (!el.checkVisibility || el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const visible = el => rendered(el) && !el.closest('[aria-hidden=true]');
  const shown = (root,css) => all(root,css).filter(visible);
  const single = nodes => nodes.length === 1 ? nodes[0] : null;
  const labels = node => [node.getAttribute('aria-label'),node.getAttribute('title')].map(clean).filter(Boolean);
  const risk = /(?:\d[\s-]?){7,}|(?:x{3,}|[•*·]{2,}|ending(?:\s+in)?|last\s*(?:four|4)|尾号)\s*[-:#]?\s*\d|@|sk-[\w-]{10,}|https?:\/\/|(?:account|card)\s*(?:number|no\.|#|ending|[:·-]?\s*\d{4})|\b(?:passcode|password|otp|cvv2?|cvc2?|captcha|secret|bearer|token|api key|security code|verification code)\b|验证码|密码|卡号|账号|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i;
  const unsafe = s => risk.test(s.normalize('NFKC').replace(/\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'[date]'));
  const amount = /(?:\d+(?:\.\d+)?\s*%|\$\s*\d|\d[\d,]*\s+(?:points|miles)\b)/i;
  const dialogs = 'dialog[open],[role=dialog],[aria-modal=true],app-offer-modal';
  const blockers = '[role=alertdialog],input[type=password],input[autocomplete=one-time-code],input[name*="otp" i],input[name*="passcode" i],iframe[title*="captcha" i],[id*="captcha" i],[data-testid*="challenge" i],[role=listbox]';
  const restricted = 'form,[formaction],[form],[data-url],[data-href],[aria-disabled=true],[aria-busy=true],[aria-haspopup],[popovertarget],:disabled,[contenteditable=true]';
  const buttonSafe = el => visible(el) && !el.closest(restricted+',a,[href],[role=link]') &&
    !el.querySelector('button,a,input,[role=link]') && getComputedStyle(el).pointerEvents !== 'none';
  const selector = '[data-card-selected=true],[role=combobox][aria-label*="card" i],select[aria-label*="card" i],select[aria-label*="account" i]';
  const citiPicker = '#card-selector-cds-dropdown .cds-dd2-text-nowrap,#cds-dropdown .cds-dd2-text-nowrap';
  const tiles = boa ? 'a[data-testid^="offerTile-"],a[data-testid^="sideBySideTile-"]' : 'app-mo-offer-tile';
  const onSite = () => window.top === window && (document.visibilityState === 'visible' || (!scan && globalThis[slot]?.allowHidden===true)) &&
    (boa ? location.origin === 'https://deals.merchant-rewards.com' :
      issuer === 'citi' && location.origin === 'https://online.citi.com' &&
      /^\/US\/nga\/products-offers\/merchantoffers\/?$/i.test(location.pathname));
  const listPage = () => onSite() && (!boa || /^\/(?:(?:deals|categories(?:\/[\w-]+)?|featured|search|my-activated-offers)\/?)?$/.test(location.pathname));
  const cardMark = card => card && [card.innerText,card.value,...labels(card)].map(clean).join('|');
  function screen() {
    if (!listPage() || shown(document,blockers+','+dialogs).length) return;
    const scope = boa ? document : single(shown(document,'.tab-bar-panel-active'));
    if (!scope) return;
    let cards = boa ? [] : shown(document,citiPicker);
    if (!boa && !cards.length) cards = shown(document,'.cds-dd2-text-nowrap');
    if (!cards.length) cards = shown(document,selector);
    if (cards.length > 1 || cards[0]?.closest('[aria-expanded=true],[aria-busy=true],select[multiple]')) return;
    const card = cards[0] || null;
    return {card, mark:cardMark(card), scope};
  }

  // Bank of America uses a profile-level list. Only ordinary same-site
  // offer links with an explicit Activate badge may be opened. Never touch
  // shopping buttons, external merchants, or limited Daily Essentials.
  const badgeCss = '[class*="_activateBadge_"],[class*="_activatedBadge_"],[class*="_autoEnrolledBadge_"],[class*="_shopBadge_"]';
  function badge(root) {
    const tag = single(shown(root,badgeCss));
    if (!tag) return;
    const text = clean(tag.innerText);
    const valid = re => !text || re.test(text);
    if (tag.matches('[class*="_activatedBadge_"]') && valid(/^Activated$/i)) return 'enrolled';
    if (tag.matches('[class*="_autoEnrolledBadge_"]') && valid(/^Active$/i)) return 'enrolled';
    if (tag.matches('[class*="_activateBadge_"]') && valid(/^Activate$/i)) return 'available';
    if (tag.matches('[class*="_shopBadge_"]') && valid(/^Shop$/i)) return 'shop';
  }
  function boaTile(row) {
    const id = row.getAttribute('data-testid')?.match(/^(?:offerTile|sideBySideTile)-([\w-]+)$/)?.[1];
    if (!id || row.id !== row.getAttribute('data-testid') || row.matches('[download],[target],[ping]') ||
        row.closest(restricted) || row.querySelector('button,a,input,[role=button]')) return;
    const path = row.getAttribute('href');
    if (!/^\/offers\/[\w-]+(?:\?base_offer_id=[\w-]+)?$/.test(path) ||
        row.origin !== location.origin || row.pathname !== '/offers/'+id) return;
    const state = badge(row);
    const name = single(shown(row,'[class*="_merchantName_"]'));
    const headline = single(shown(row,'[class*="_headlineText_"]'));
    if (!state || !name || !headline) return;
    // Screen-reader prefixes ("with …", "available …") and spoken
    // percentages are duplicates. Use the visible copy without the address.
    const text = el => clean([...el.childNodes].filter(n => n.nodeType === 3 ||
      (n.nodeType === 1 && !n.matches('.sr-only') && rendered(n))).map(n => n.innerText ?? n.textContent).join(' '));
    const merchant = text(name);
    const reward = text(headline);
    const channel = shown(row,'[class*="_offerMode_"],[class*="_locationInfo_"]').map(text)
      .find(s => /^(?:online|in[- ]store)(?: and (?:online|in[- ]store)| only)?$/i.test(s));
    const raw = [merchant,reward,channel].filter(Boolean).join('\n');
    if (!merchant || !amount.test(reward)) return;
    const readOnly = state === 'shop' || /must use link|shop now|daily essentials|activate and shop/i.test(row.innerText) ||
      getComputedStyle(row).pointerEvents === 'none' || /(?:…|\.{3})$/.test(merchant);
    return {merchant, reward, raw, id, url:row.href, readOnly, status:state === 'enrolled' ? state : 'available', button:row};
  }

  // The Citi one-click action names the merchant even on logo-only tiles.
  const enroll = /^Enroll in Offer for\s+(.+)$/i;
  const enrolled = /^(?:Offer )?(?:Successfully )?Enrolled[.!]?$/i;
  function citiTile(row) {
    const targets = shown(row,'button').filter(b => labels(b).some(l => enroll.test(l)));
    const button = single(targets);
    const lines = row.innerText.split('\n').map(clean).filter(Boolean);
    const active = lines.some(l => enrolled.test(l)) || shown(row,'[aria-label],[title]').some(el => labels(el).some(l => enrolled.test(l)));
    if (active === !!targets.length || targets.length > 1) return;
    const title = single(shown(row,'h2,h3,h4,h5,[role=heading],.merchant-name,.merchantName'));
    const names = button && labels(button).map(label => label.match(enroll)?.[1]);
    if (button && (!names[0] || names.some(name => lower(name) !== lower(names[0])) ||
        !buttonSafe(button) || (!/^(?:enroll(?: in offer)?|[+＋])?$/i.test(clean(button.innerText)) &&
        lower(clean(button.innerText).match(enroll)?.[1]) !== lower(names[0])))) return;
    const logo = single(shown(row,'img[alt]'));
    const merchant = clean(names?.[0] || title?.innerText || logo?.alt?.replace(/\s+logo$/i,'') || lines[0]);
    if (!merchant || amount.test(merchant) || (title && !amount.test(title.innerText) && lower(title.innerText) !== lower(merchant))) return;
    const details = lines.filter(l => lower(l) !== lower(merchant) && !enrolled.test(l) && !enroll.test(l) &&
      !/^(?:enroll(?: in offer)?|[+＋]|see details|view details|offer details)$/i.test(l));
    if (!details.some(l => amount.test(l))) return;
    return {merchant,raw:[merchant,...details].join('\n'),id:button?.id,status:active?'enrolled':'available',button};
  }
  function rowData(row) {
    if (!visible(row) || !row.matches(tiles) || row.querySelector('input,textarea,select,iframe,form,[contenteditable=true]')) return;
    const data = boa ? boaTile(row) : citiTile(row);
    if (!data || data.raw.length > 800 || data.merchant.length > 80 || unsafe(data.raw)) return;
    return data;
  }

  if (old?.busy) return fail('上一条优惠仍在核对，请稍等。');
  if (scan) old?.close();
  else if (request?.action !== 'add' || !old || old.issuer !== issuer || old.id !== request.session) return fail(stale);
  let session = old;
  try {
    const screenNow = screen();
    if (!screenNow) { old?.close(); return fail(!listPage() ? '请打开对应银行的商家优惠列表。' : blocked); }
    if (scan) {
      const {card,mark,scope} = screenNow;
      const rows = shown(scope,tiles);
      const byKey = new Map(), seen = new Map(), items = [];
      let merged = 0;
      for (const row of rows) {
        const data = rowData(row);
        if (!data) continue;
        const signature = lower(data.raw);
        const previous = seen.get(signature);
        if (previous) {
          merged++;
          if (previous.id !== data.id || previous.item.status !== data.status || data.readOnly) {
            byKey.delete(previous.item.key);
            previous.item.readOnly = true;
          }
          continue;
        }
        const key = random();
        const item = {key, raw:data.raw, status:data.status};
        if (data.status === 'available') {
          if (data.readOnly || (!boa && (!card || !mark.replaceAll('|','')))) item.readOnly = true;
          else byKey.set(key,{...data,row});
        }
        items.push(item);
        seen.set(signature,{id:data.id,item});
      }
      if (!items.length) return fail(boa ? '未找到可核实的 Deals。请在美国银行打开完整优惠列表，等待商家与奖励加载。' :
        '未找到可核实的 Citi 优惠。请选好一张卡，打开 All 或 Enrolled 后重新读取。');
      const events = new AbortController();
      const observer = new MutationObserver(() => close());
      const close = () => {
        if (globalThis[slot] === session) delete globalThis[slot];
        clearTimeout(session.timer);
        events.abort();
        observer.disconnect();
        byKey.clear();
      };
      session = {id:random(),issuer,byKey,card,mark,scope,original:location.href,entry:globalThis.navigation?.currentEntry,close};
      globalThis[slot] = session;
      session.timer = setTimeout(close,15 * 60 * 1000);
      if (card) observer.observe(card,{attributes:true,childList:true,subtree:true,characterData:true});
      const listen = (el,event,fn=close) => el?.addEventListener(event,fn,{signal:events.signal,capture:true});
      listen(window,'pagehide');
      listen(document,'visibilitychange',()=>{if(!session.allowHidden)session.close()});
      for (const event of ['click','change','input']) listen(document,event,e => {
        if (e.composedPath().includes(card) || e.target?.closest?.(selector+',#card-selector-cds-dropdown,#cds-dropdown')) close();
      });
      const navigate = () => {
        const trip = session.trip;
        if (trip && (location.href === trip.url || (trip.returning && location.href === session.original))) return;
        close();
      };
      for (const event of ['popstate','hashchange']) listen(window,event,navigate);
      listen(globalThis.navigation,'currententrychange',navigate);
      return {ok:true,items,session:session.id,listed:rows.length,merged};
    }
    const valid = () => globalThis[slot] === session && location.href === session.original &&
      globalThis.navigation?.currentEntry === session.entry;
    const same = state => !!state && state.scope === session.scope && state.card === session.card && state.mark === session.mark;
    const item = session.byKey.get(request.key);
    if (!item || !valid() || !same(screenNow)) { session.close(); return fail(stale); }
    session.busy = true;
    session.byKey.delete(request.key);
    // Only relocate an offer after the expected details trip; insist on the
    // same ID, local path, merchant, terms, and activation status.
    if (boa && session.returned) {
      const until = performance.now()+4500;
      while (performance.now() < until && valid() && same(screen())) {
        const matches = shown(document,tiles).filter(row => row.href === item.url && rowData(row)?.raw === item.raw);
        if (matches.length) {
          if (matches.some(row=>rowData(row)?.status!=='available'||rowData(row)?.readOnly)) break;
          item.row = item.button = matches[0];
          break;
        }
        await wait(120);
      }
    }
    const current = rowData(item.row);
    if (!valid() || !same(screen()) || !session.scope.contains(item.row) || current?.raw !== item.raw ||
        current.id !== item.id || current.url !== item.url || current.readOnly || current.button !== item.button ||
        current.status !== 'available') {
      session.close();
      return fail(stale);
    }
    if (boa) session.trip = {url:item.url};
    sent = true;
    item.button.click();
    const until = performance.now()+8000;
    let confirmed = false, dismissed = false, since = 0;
    while (performance.now() < until && globalThis[slot] === session) {
      await wait(100);
      if (globalThis[slot] !== session || !onSite() || shown(document,blockers).length) break;
      if (boa) {
        if (shown(document,dialogs).length) break;
        if (location.href === item.url && !dismissed) {
          const title = single(shown(document,'h1[data-testid=offerTitle]'));
          if (!title) continue;
          const name = single(shown(title,'[data-testid=merchantName]'));
          const reward = single(shown(title,'[class*="_headlineText_"]'));
          if (lower(name?.innerText) !== lower(item.merchant) || lower(reward?.innerText) !== lower(item.reward)) break;
          const state = badge(title.parentElement);
          confirmed = state === 'enrolled';
          const manual = state === 'available' && shown(document,'[data-testid=activation-button]')
            .some(el => /^activate (?:&|and) shop$/i.test(clean(el.innerText)));
          if (!confirmed && !manual) continue;
          const back = single(shown(document,'button[data-testid=offer-details-close]'));
          const nav = globalThis.navigation;
          const prior = nav?.entries()[nav.currentEntry.index-1];
          if (!prior || prior !== session.entry || prior.url !== session.original) break;
          session.trip.returning = dismissed = true;
          if (back && buttonSafe(back) && /^close$/i.test(clean(back.innerText))) back.click();
          else nav.back().finished.catch(() => {});
          continue;
        }
        if (location.href !== session.original && location.href !== item.url) break;
        if (!dismissed || !valid() || !same(screen()) || !shown(document,tiles).length) continue;
        session.trip = null;
        session.returned = true;
        session.busy = false;
        return confirmed ? {ok:true,status:'enrolled'} :
          {ok:false,notSent:true,manual:true,stop:false,reason:'该优惠需要通过银行链接购物，已跳过。'};
      }
      if (!valid() || !session.card.isConnected || cardMark(session.card) !== session.mark) break;
      const modals = shown(document,dialogs);
      const after = session.scope.contains(item.row) && rowData(item.row);
      const rowConfirmed = after?.status === 'enrolled' && after.raw === item.raw;
      if (modals.length) {
        const modal = single(all(document,'app-offer-modal').filter(el => modals.some(m => el.contains(m) || m.contains(el))));
        if (!modal || modals.some(m => !modal.contains(m) && !m.contains(modal))) break;
        if (dismissed) continue;
        const lines = modal.innerText.split('\n').map(clean);
        if (!lines.some(l => /^(?:offer )?successfully enrolled[.!]?$/i.test(l))) continue;
        const named = lines.some(l => lower(l) === lower(item.merchant)) ||
          shown(modal,'img[alt]').some(img => lower(img.alt).replace(/ logo$/,'') === lower(item.merchant));
        // Only a generic receipt with no other identifying text may rely on
        // an independently confirmed tile. Never close another merchant's modal.
        const generic = lines.every(l => !l || /^(?:(?:offer )?successfully enrolled[.!]?|close|[x×])$/i.test(l));
        if (!named && !generic) break;
        if (!named && !rowConfirmed) continue;
        const close = single(shown(modal,'button').filter(el => labels(el).length && labels(el).every(l => /^close$/i.test(l))));
        if (!buttonSafe(close) || !/^(?:close|[x×])?$/i.test(clean(close.innerText))) break;
        dismissed = confirmed = true;
        close.click();
        continue;
      }
      if (!same(screen())) break;
      if (!confirmed && !rowConfirmed) { since=0; continue; }
      since ||= performance.now();
      if (performance.now()-since < 500) continue;
      session.busy = false;
      return {ok:true,status:'enrolled'};
    }
    session.close();
    return fail(unknown);
  } catch {
    session?.close();
    return fail(sent ? unknown : stale);
  }
}
