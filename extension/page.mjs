// Inject with chrome.scripting.executeScript in the top frame's ISOLATED world.
// Only inspect rendered offers, dispatch one verified add per selection and
// return from a matching Chase receipt. No background requests or DOM markers.
export async function offerPage(request) {
  const slot = Symbol.for('housekeeper.offers.session.v1');
  const old = globalThis[slot];
  const scan = request?.action === 'scan';
  const issuer = request?.issuer;
  const amex = issuer === 'amex';
  const fail = reason => scan ? { ok:false, reason } : { ok:false, reason, stop:true };
  const stale = '页面、卡片或优惠已变化，请重新扫描。';
  const unknown = '未看到该优惠的成功标记，已停止。请到银行页面核对，避免重复领取。';
  const detailUnknown = '大通打开了详情，尚未核实这笔领取。已停止后续操作，请关闭详情后重新读取已领列表。';
  const random = () => crypto.randomUUID().replaceAll('-', '');
  const all = (scope, selector) => Array.from(scope.querySelectorAll(selector));
  const clean = s => (s || '').replace(/\s+/gu, ' ').trim();
  const rendered = el => {
    if (!el?.isConnected || el.closest('[hidden],[inert]')) return false;
    if (el.checkVisibility && !el.checkVisibility({opacityProperty:true, visibilityProperty:true,
        checkOpacity:true, checkVisibilityCSS:true, contentVisibilityAuto:true})) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const visible = el => rendered(el) && !el.closest('[aria-hidden="true"]');
  const shown = (scope, selector) => all(scope, selector).filter(visible);
  const risk = /(?:\d[\s-]?){7,}|(?:x{3,}|[•*·]{2,}|ending(?:\s+in)?|last\s*(?:four|4)|尾号)\s*[-:#]?\s*\d|@|sk-[\w-]{10,}|https?:\/\/|(?:account|card)\s*(?:number|no\.|#|ending|[:·-]?\s*\d{4})|\b(?:passcode|password|otp|cvv2?|cvc2?|captcha|secret|bearer|token|api key|security code|verification code)\b|验证码|密码|卡号|账号|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i;
  const unsafe = text => risk.test(text.normalize('NFKC').replace(/\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'[date]'));
  const interrupted = '页面不可操作或需要本人确认，请先在银行页面检查。';
  const dialogs = 'dialog[open],[aria-modal=true],[role=dialog]';
  const blockers = '[role=alertdialog],input[type=password],input[autocomplete=one-time-code],iframe[title*="captcha" i],[id*="captcha" i],[data-testid*="challenge" i],[data-testid="error-banner-container"],[data-testid="account-selector-sheet"],#accountSelectorSheet,[data-testid="simple_switcher_listbox"],input[name*="otp" i],input[name*="passcode" i]';
  const cardSelector = amex
    ? '[data-testid="simple_switcher_combobox"]'
    : 'button[data-testid="account-selector-trigger"]';
  const cardMark = cardSelector + ',[data-card-selected=true],[role=combobox][aria-label*="card" i],select[aria-label*="card" i]';
  const tile = amex
    ? '[data-testid="merchantOfferListItem"],[data-testid="merchantOfferCard"]'
    : '[data-cy="commerce-tile"],[data-cy="offer"],[data-testid="offer"],[data-testid="added-offer-list-item-container"]';
  const success = amex
    ? '[data-testid="merchantOfferSuccessIcon"]'
    : '[data-testid="offer-tile-alert-container-success"],[data-testid="offer-accent-checkmark"]';
  const names = 'h2,h3,h4,h5,h6,[role=heading],.mds-body-small-heavier,.offerMerchantName,[data-testid="offer-merchant-name"],[data-testid="overflowTextContainer"]';
  const controls = 'button,[role=button]';
  const rowSelector = tile + ',[data-offer-id],article,li,[role=listitem]';
  const amexMark = 'button[data-testid="merchantOfferListAddButton"],' + success;
  const amexList = '[data-testid="listViewContainer"]';
  const details = 'button[data-testid="merchantOfferDetailsLink"]';
  const added = /^(?:success[ :,.!-]*)?added(?: to (?:your |my |this )?card)?[!.]?$/i;
  const action = /^add(?: (?:this )?offer)? to (?:your |my |this )?card$|^add (?:this )?offer$/i;
  const restricted = 'a,form,[role=link],[href],[formaction],[data-href],[data-url],[aria-haspopup],[popovertarget],[aria-disabled=true],:disabled,[contenteditable=true]';
  const gridButton = 'a[role=button][href="/#"][data-cy="commerce-tile"][data-testid="commerce-tile"]';
  const featuredButton = 'a[role=button][href="/#"][data-cy="offer"][data-testid="offer"]';
  const chaseButton = gridButton + ',' + featuredButton;
  const chaseDetail = () => !amex && location.origin==='https://secure.chase.com' &&
    /^\/web\/auth\/dashboard\/?$/.test(location.pathname) &&
    /^#\/dashboard\/merchantOffers\/offer-activated\/[^/?#]+\/?(?:\?|$)/.test(location.hash);
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  // Only the decorative glyph inside the visible, named button may be hidden
  // from screen readers. Never relax visibility for rows, text or controls.
  function chasePlus(el) {
    if (!visible(el)) return false;
    if (el.matches(gridButton)) return all(el,'svg[data-testid="commerce-tile-button"]').filter(rendered).length === 1;
    return el.matches(featuredButton) && shown(el,'[data-testid="offer-headline"]').length === 1 &&
      all(el,'[data-testid="offer-accent-add"] svg').filter(rendered).length === 1;
  }
  const privateArea = 'input,select,textarea,iframe,[contenteditable=true],[autocomplete],[data-card-id],[data-account-id],[data-testid*="account" i],[data-testid*="card-number" i],[data-testid*="switcher" i]';
  function onOfferPage() {
    if (window.top !== window || (document.visibilityState !== 'visible' && !(!scan && globalThis[slot]?.allowHidden===true))) return {error:interrupted};
    // Only compare route names. In particular do not inspect account parameters.
    const valid = location.protocol === 'https:' && (amex
      ? location.host === 'global.americanexpress.com' && /^\/offers(?:\/(?:eligible|enrolled))?\/?$/.test(location.pathname)
      : issuer === 'sapphire' && location.host === 'secure.chase.com' && /^\/web\/auth\/dashboard\/?$/.test(location.pathname) &&
        /^#\/dashboard\/merchantOffers\/offer-hub\/?(?:\?|$)/.test(location.hash));
    if (!valid) return {error:'请打开当前卡片的 Amex Offers 或 Chase Offers 列表。'};
    if (shown(document, blockers).length) return {error:interrupted};
    return {};
  }
  function screen() {
    const page = onOfferPage();
    if (page.error) return page;
    if (shown(document,dialogs).length) return {error:interrupted};
    const cards = shown(document,cardMark).filter(el => !el.parentElement?.closest(cardMark));
    if (cards.length !== 1 || cards[0].matches('[aria-expanded=true],[aria-busy=true],select[multiple]'))
      return {error:'请在银行优惠页选择并只显示一张卡，收起选择菜单后再扫描。'};
    const card = cards[0];
    const heading = shown(document,'h1,h2,[role=heading]').some(h =>
      !h.closest(cardMark + ',nav,aside,form,' + privateArea) &&
      (amex ? /^(?:Amex|American Express) Offers\b/i : /^Chase Offers\b/i).test(clean(h.innerText)));
    if (!heading && !(card.matches(cardSelector) && document.querySelector(amex
      ? '[data-testid="merchantOfferListAddButton"],[data-testid="merchantOfferSuccessIcon"]' : tile)))
      return {error:'未识别出银行的优惠列表。'};
    return {card};
  }
  // Chrome Translate changes both the tooltip and the amount text. Accept a
  // translated label only on Amex's own unambiguous, single-action list row.
  const nativeLabel = /^(?:add to list card|添加到列表卡片|添加到列表卡|添加至列表卡片|新增至清單卡片)$/i;
  const translated = () => amex && (!!document.querySelector('[data-testid="listViewContainer"] font font') ||
    document.documentElement.classList.contains('translated-ltr') || /^zh\b/i.test(document.documentElement.lang));
  function addButton(el, row) {
    // Chase renders a + in a button-role tile with a placeholder href. Never
    // follow a merchant link, a details CTA, or an unlabelled carousel tile.
    const grid = !amex && row === el && el.matches(chaseButton) &&
      !el.matches('[target],[download],[ping],[data-href],[data-url],[aria-haspopup],[aria-disabled=true]') &&
      !el.parentElement.closest(restricted) && chasePlus(el);
    if (!el.matches(controls) || (!grid && el.closest(restricted)) || el.matches('[aria-pressed=true],[aria-busy=true]') ||
        el.querySelector('a,form,input,button,[href]') || getComputedStyle(el).pointerEvents === 'none') return false;
    const aria = clean(el.getAttribute('aria-label'));
    const text = clean(el.innerText);
    const title = clean(el.getAttribute('title'));
    const plus = amex ? el.matches('button[data-testid="merchantOfferListAddButton"]')
      : el.matches('[data-testid="commerce-tile-button"]') && row.matches(tile);
    const labels = [aria,title,...(el === row ? [] : [text])].filter(Boolean);
    if (labels.some(x => unsafe(x) || /\b(?:pay|buy|shop|transfer|redeem|subscribe|checkout|apply|continue|visit|purchase|send)\b/i.test(x))) return false;
    if (el === row) return !amex && row.matches(tile) && /\badd offer$/i.test(aria) &&
      (!grid || /^\d+ of \d+ .+ add offer$/i.test(aria));
    // The Amex list uses an empty SVG button with title "add to list card".
    // Require the native row structure and markers, not just text or an icon.
    if (amex && plus && nativeLabel.test(title)) {
      return !!el.closest('[data-testid="listViewContainer"]') &&
        !!row.querySelector('h3') && row.querySelectorAll('h3').length===1 &&
        row.querySelectorAll('button[data-testid="merchantOfferDetailsLink"]').length===1 &&
        labels.every(x=>nativeLabel.test(x)||action.test(x)||/^[+＋]$/.test(x));
    }
    if (labels.some(x => !action.test(x) && !/^[+＋]$/.test(x))) return false;
    return labels.some(x => action.test(x)) || plus &&
      (labels.some(x => /^[+＋]$/.test(x)) || (!amex && /\badd offer$/i.test(clean(row.getAttribute('aria-label')))));
  }
  const hasAddedText = row => shown(row,'button,span,p,div,strong,[role=status]').some(el =>
    el.childElementCount < 3 && added.test(clean(el.innerText)));
  const marked = row => row.querySelector(amexMark) || hasAddedText(row);
  function singleOffer(row) {
    const nested = row.querySelector(rowSelector);
    if (!amex) return !nested;
    // Terms and badges may contain their own list items. Only relax the
    // structural rule for a single identifiable offer, including on readback.
    if (!nested && !row.closest(amexList)) return true;
    if (row.matches(amexList) || row.querySelectorAll(amexMark).length > 1 ||
        row.querySelectorAll('h3').length > 1 || row.querySelectorAll(details).length > 1) return false;
    if (!nested) return true;
    if (row.querySelector('[data-offer-id]') || !marked(row) || !row.querySelector('h3')) return false;
    // Never combine a merchant in one list entry with the CTA of another.
    return !all(row,rowSelector).some(child => child.querySelector('h3') && !marked(child));
  }
  function rowData(row) {
    if (!visible(row) || row.closest(cardMark) || row.closest('nav,footer,aside,form,[contenteditable=true],[data-card-id],[data-account-id]') ||
        !(row.matches(tile + ',[data-offer-id]') || row.closest('main,[role=main]') ||
          row.querySelector('button[data-testid="merchantOfferListAddButton"],' + success)) ||
        row.querySelector(privateArea) || row.querySelector(tile) || !singleOffer(row)) return null;
    const buttons = [row,...shown(row,controls)].filter(el => addButton(el,row));
    if (buttons.length > 1) return null;
    const ok = shown(row,success).length > 0 || (!amex && row.matches(tile) && (
      row.matches('[data-testid="added-offer-list-item-container"]') ||
      /(?:^added|\bsuccess\s+added)$/i.test(clean(row.getAttribute('aria-label'))))) ||
      hasAddedText(row);
    if (Boolean(buttons.length) === ok) return null;
    // Limit text extraction to visible, noninteractive descendants of one tile.
    const parts = [];
    const amexTitle=amex&&row.closest('[data-testid="listViewContainer"]')&&row.querySelector('h3');
    if(amexTitle && visible(amexTitle)){
      const merchant=clean(amexTitle.innerText);
      if(!merchant||unsafe(merchant))return null;
      parts.push(merchant);
    }
    const walker = document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      // On a successful Chase grid add the page inserts a new countdown. Its
      // relative duration is neither part of the original offer nor a date.
      if (!amex && row.matches(chaseButton) &&
          el.closest('[data-testid="days-left-banner"],[data-testid="tile-banner"],[data-testid="expiring-soon"]')) continue;
      if(amexTitle&&amexTitle.contains(el))continue;
      const exclude = el.closest('script,style,template,noscript,svg,button,[role=button],a,[role=link],[role=status],[role=alert],' + success);
      if ((exclude && exclude !== row) || !visible(el)) continue;
      // Translate may split "1 美元" with an invisible word break. Never
      // remove separators between digits or bypass the sensitive-text checks.
      const part = clean(amexTitle ? node.data.replace(/(\d)\u200b+(?=\s*(?:美元|美金|点|积分|%))/gu,'$1') : node.data);
      if (!part || (amexTitle && /^(?:NEW|新|新增|全新)$/.test(part)) || added.test(part) || action.test(part) || /^[+✔✓]$/.test(part)) continue;
      if (unsafe(part)) return null;
      parts.push(part);
    }
    const raw = parts.join('\n');
    if (!raw || raw.length > 800 || unsafe(raw) ||
        !/[\p{L}]/u.test(raw) || !/(?:\$\s*\d|\d\s*(?:%|％|美元|美金|点?(?:会员奖励)?积分|里程)|\d[\d,.]*\s*(?:x\b|(?:bonus |extra |additional )?points?\b|miles?\b)|\d[\d,.]*\s*membership rewards®?\s*points?\b)/i.test(raw)) return null;
    if (parts.length < 2 && !row.querySelector(names)) return null;
    return {raw, status:ok ? 'enrolled' : 'available', button:buttons[0]};
  }
  function rows() {
    const found = new Set(shown(document,rowSelector));
    // Amex also serves unlabelled div rows. Resolve only a local offer grouping
    // with one action marker, merchant heading and reward, never a page wrapper.
    if (amex) {
      for (const icon of shown(document,amexMark)) {
        if (icon.closest(rowSelector) && !icon.closest(amexList)) continue;
        let el = icon.parentElement;
        for (let n=0; el && n<7; n++,el=el.parentElement) {
          if (el.matches('main,nav,body,header,[role=main],' + amexList + ',' + cardMark) ||
              el.querySelectorAll(amexMark).length !== 1) break;
          const boundary = el.matches('[role=list],section');
          if (boundary && !(el.closest(amexList) && el.querySelector('h3') && el.querySelector(details))) break;
          if (el.querySelector(names) && rowData(el)) { found.add(el); break; }
          if (boundary) break;
        }
      }
    }
    const valid = Array.from(found,row => ({row,data:rowData(row)})).filter(c => c.data);
    return valid.filter(({row}) => !valid.some(other => row !== other.row && row.contains(other.row)));
  }
  // Chase may display a success sheet on top of the list. Never dismiss
  // generic confirmations, second Add buttons, security prompts or other offers.
  // The sheet itself is NOT a receipt. Verify the original tile after closing.
  function chaseCloseButton(dialog,item) {
    if (dialog.querySelector('form,input,select,textarea,iframe,[contenteditable=true],'+tile) ||
        dialog.closest('form,[role=alertdialog]')) return null;
    const parts=item.raw.split('\n');
    if (parts.length!==2) return null;
    const [merchant,reward]=parts;
    const labels=shown(dialog,'h1,h2,h3,h4,[role=heading],span,p,[data-testid="offer-merchant-name"],[data-testid="offer-headline"]')
      .filter(el=>!el.closest('a,button,[role=button]') && el.childElementCount<=1).map(el=>clean(el.innerText));
    if (!labels.includes(merchant)) return null;
    const updated=rowData(item.row);
    const onList=updated?.status==='enrolled' && updated.raw===item.raw;
    const inDialog=labels.includes(reward) && (shown(dialog,success).length===1 || hasAddedText(dialog));
    if (!onList && !inDialog) return null;
    const close=shown(dialog,'button').filter(b=>{
      if (b.closest(restricted) || b.matches('[target],[aria-busy=true],[form],[type=submit],[type=reset]') ||
          b.querySelector('a,input,button,[href]') || getComputedStyle(b).pointerEvents==='none') return false;
      const names=[b.innerText,b.getAttribute('aria-label'),b.title].map(clean).filter(Boolean);
      const isClose=s=>/^close(?: (?:offer )?(?:details|dialog|modal))?$/i.test(s);
      return names.some(isClose) && names.every(s=>isClose(s)||/^[×✕x]$/i.test(s));
    });
    return close.length===1 ? close[0] : null;
  }
  // Chase navigates within the same document. Match the success area itself,
  // never the other deals at the bottom, the merchant website, or a generic Back.
  function receiptIssue(item) {
    const alerts=shown(document,'[data-testid="added-to-card-alert"]');
    const amounts=shown(document,'[data-testid="offerAmount"]');
    if(alerts.length!==1 || amounts.length!==1) return '未找到唯一的大通领取回执';
    const alert=alerts[0];
    const merchant=shown(alert,'[data-testid="merchant-name"]');
    const terms=item.raw.split('\n');
    const norm=s=>clean(s).normalize('NFKC').toLowerCase();
    const rate=s=>norm(s).replace(/\bcash\s*back\b/g,'back').replace(/(\$)\s+(?=\d)|(\d)\s+(?=%)/g,'$1$2');
    if(alert.closest(tile) || amounts[0].closest(tile) || merchant.length!==1 ||
       terms.length!==2 || norm(merchant[0].innerText)!==norm(terms[0]))return '大通回执与所选商家不一致';
    if(rate(amounts[0].innerText)!==rate(terms[1]))return '大通回执与所选返现金额或比例不一致';
    const id=/^(?:a-)?(FIGG:\d+)$/i.exec(item.offerId)?.[1];
    const routeId=/\/offer-activated\/(FIGG:\d+)(?=[/?]|$)/i.exec(location.hash)?.[1];
    if(id && routeId && id!==routeId)return '大通返回的是其他优惠';
    // Live Chase: screen readers get "Success", while the rendered label
    // "Added to card" is in its aria-hidden sibling. Only accept the pair
    // inside this verified alert. Never relax visibility for any CTA.
    const labels=all(alert,'[role="heading"],[role="status"],div,span').filter(el=>
      !el.closest('a,button,form,[role=button],[data-testid="merchant-name"]') && rendered(el));
    const ownLabel=el=>clean(Array.from(el.childNodes).filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.data).join(' '));
    const addedLabel=labels.some(el=>/^added to card[.!]?$/i.test(ownLabel(el)) &&
      /^added to card[.!]?$/i.test(clean(el.innerText)) &&
      (visible(el) || labels.some(s=>visible(s) && s.matches('[role="heading"],[role="status"]') && /^success[.!]?$/i.test(ownLabel(s)))));
    return addedLabel?'':'大通回执缺少可见的 Added to card 成功标记';
  }
  function detailBack() {
    const bars=all(document,'mds-navigation-bar[variant="back"][data-testid="backNavigation"]');
    if(bars.length!==1) return;
    const bar=bars[0];
    if(bar.closest(restricted+', [hidden],[inert],[aria-hidden="true"]')) return;
    const buttons=shown(bar.shadowRoot || bar,'button#back-button[type="button"][aria-label="Back" i]');
    if(buttons.length!==1) return;
    const back=buttons[0];
    if(back.closest(restricted) || back.matches('[form],[aria-busy=true],[target]') ||
       getComputedStyle(back).pointerEvents==='none' ||
       (clean(back.innerText) && !/^back$/i.test(clean(back.innerText)))) return;
    return back;
  }
  function previousIsList() {
    const nav=globalThis.navigation;
    const previous=nav?.entries().find(e=>e.index===nav.currentEntry.index-1);
    return !!previous && previous.sameDocument && previous.key===session.entry?.key &&
      previous.url===session.entry.url;
  }
  // Re-associate only entries from the original preview. The page rebuilds
  // and reorders tiles on Back, so their positions and old nodes are unusable.
  function chaseMatch(item) {
    const options=shown(document,item.kind).filter(el=>!item.offerId || el.id===item.offerId)
      .map(row=>({row,data:rowData(row)})).filter(c=>c.data?.raw===item.raw);
    if(options.length>1) throw Error(stale);
    return options[0];
  }
  async function relocate(item) {
    const until=performance.now()+7000;
    let moved=0;
    while(performance.now()<until && globalThis[slot]===session) {
      const state=screen();
      if(state.error || state.card!==session.card || !session.sameCard(state.card))break;
      const found=chaseMatch(item);
      if(found) return found;
      // The initial list can be much shorter after returning. Reveal only
      // more of the original grid; never click a See more or a page link.
      const tiles=shown(document,gridButton);
      if(tiles.length>moved) {
        moved=tiles.length;
        tiles.at(-1).scrollIntoView({behavior:'instant',block:'end'});
      }
      await wait(180);
    }
  }
  async function returnFromDeal(item) {
    const trip=session.trip;
    const until=performance.now()+12000;
    let stable=0,received=0,issue='大通领取回执尚未加载';
    while(performance.now()<until && globalThis[slot]===session && (document.visibilityState==='visible'||session.allowHidden)){
      if(shown(document,blockers+','+dialogs).length){issue=interrupted;break}
      if(chaseDetail()){
        if(!session.expectedDetail()){issue='大通的账户或详情页已变化';break}
        if(!trip.returning){
          issue=receiptIssue(item);
          if(!issue){
            received ||= performance.now();
            const back=detailBack();
            if(back){
              trip.returning=true;
              back.click();
            }else if(performance.now()-received>=700 && previousIsList()){
              // When the native component does not expose its Back button,
              // only return to the exact same-document entry scanned above.
              trip.returning=true;
              history.back();
            }else if(performance.now()-received>=2500)break;
          }else{
            received=0;
          }
        }
      } else if(trip.returning && session.atList()){
        const {card}=screen();
        if(card && session.sameCard(card)){
          const match=chaseMatch(item);
          if(match?.data.status==='available'){
            stable=0;
          }else{
            // An enrolled offer can move to a different filter. The matching
            // Added to card receipt is required even when the tile disappears.
            stable ||= performance.now();
            if(performance.now()-stable>=350){
              session.bindCard(card);
              session.entry=globalThis.navigation?.currentEntry;
              session.rebuilt=true;
              session.trip=null;
              session.busy=false;
              return {ok:true,status:'enrolled'};
            }
          }
        }else stable=0;
      } else break;
      await wait(125);
    }
    session.close();
    if(received && !trip.returning && session.expectedDetail() && !receiptIssue(item))
      return {ok:true,status:'enrolled',stop:true,reason:'大通已确认领取，未找到安全的返回方式。请点 Back 返回原卡后重新读取。'};
    return fail(trip.returning?'返回后无法核实原卡或领取状态，已暂停。请到大通的已领列表核对。':
      issue+'。已暂停，请核对后重新读取。');
  }
  if (old?.busy) return fail('上一条优惠仍在核对，请稍等。');
  if (scan) old?.close();
  if (!scan && (request?.action !== 'add' || !old || old.issuer !== issuer || old.id !== request.session))
    return fail(stale);
  let session;
  try {
    const current = screen();
    if (current.error) { old?.close(); return fail(current.error); }
    if (scan) {
      // The translate pass is incremental. Wait for the actual list to settle,
      // never fetch a second page, scroll the user's tab or change their language.
      if (amex && document.querySelector(amexList)) {
        const limit=performance.now()+3200;
        const list=document.querySelector(amexList);
        let changed=performance.now();
        const watch=new MutationObserver(()=>{changed=performance.now()});
        watch.observe(list,{subtree:true,characterData:true,childList:true,attributes:true,attributeFilter:['title','aria-label','data-testid']});
        try {
          while(performance.now()-changed < (translated()?420:240)) {
            if(performance.now()>limit)return fail('运通列表仍在加载或翻译，请等页面稳定后重新读取。');
            await new Promise(resolve=>setTimeout(resolve,80));
          }
        } finally {watch.disconnect()}
        const now=screen();
        if (now.error || now.card!==current.card || !list.isConnected || globalThis[slot]) return fail(now.error || stale);
      }
      const listed = amex ? shown(document,amexMark).filter(el=>el.closest(amexList)).length
        : shown(document,tile).filter(el=>!el.querySelector(tile)).length;
      const candidates = rows();
      const groups = new Map();
      for (const c of candidates) {
        if (!groups.has(c.data.raw)) groups.set(c.data.raw,[]);
        groups.get(c.data.raw).push(c);
      }
      const byKey = new Map();
      const items = [];
      let merged=0;
      for (const group of groups.values()) {
        let candidate=group[0];
        if (group.length > 1) {
          // The highlighted strip repeats offers from the grid. Match only
          // one exact pair with the same status. Keep the grid action once.
          if (amex || group.length!==2 || group[0].data.status!==group[1].data.status ||
              !group.some(c=>c.row.matches(featuredButton))) continue;
          candidate=group.find(c=>c.row.matches(gridButton));
          if (!candidate) continue;
          merged++;
        }
        const {row,data:{raw,button,status}}=candidate;
        const key = random().slice(0,20);
        if (button) {
          const kind=!amex && row===button && row.matches(chaseButton)
            ? (row.matches(gridButton)?gridButton:featuredButton) : null;
          byKey.set(key,{row,raw,button,kind,offerId:kind?row.id:''});
        }
        items.push({key,raw,status});
      }
      if (!items.length && translated()) return fail('检测到页面翻译，当前有 '+listed+' 个列表标记，尚无可核实的优惠。请等待翻译完成再重读，或在 Chrome 选择显示原文。');
      if (!items.length && !amex) return fail(listed
        ? '已找到 '+listed+' 个大通优惠位置，但无法核实条款或领取状态。未点击任何优惠。'
        : '没有找到已加载的大通优惠。请返回优惠列表，等商家和返现金额显示后重新读取。');
      if (!items.length) return fail('未发现可安全识别的优惠。请确认已打开单张卡的优惠列表。');
      // Compare the original list and selector only inside this isolated
      // document. No URL, card label or site ID is sent to the panel or saved.
      const card = current.card;
      const events = new AbortController();
      const observer = new MutationObserver(() => {
        if(session.trip && (!session.card.isConnected || !session.atList()))return;
        close();
      });
      const close = () => {
        if (globalThis[slot] === session) delete globalThis[slot];
        observer.disconnect();
        events.abort();
        byKey.clear();
        clearTimeout(session.timer);
      };
      session = {id:random(), issuer, card, byKey, close, busy:false, entry:globalThis.navigation?.currentEntry};
      globalThis[slot] = session;
      session.timer = setTimeout(close,15 * 60 * 1000);
      const listen = (target,event,fn=close) => target?.addEventListener(event,fn,{signal:events.signal,capture:true});
      session.bindCard=el=>{
        observer.disconnect();
        session.card=el;
        observer.observe(el,{childList:true,characterData:true,subtree:true,attributes:true});
      };
      session.bindCard(card);
      // A virtualized list can recycle a node, keeping the same title and CTA.
      for (const {row} of byKey.values())
        observer.observe(row,{attributes:true,attributeFilter:['id','data-offer-id','data-offer','data-cy','href']});
      for (const event of ['change','input','click']) listen(document,event,e=>{
        if(e.composedPath().includes(session.card) || e.target?.closest?.(cardMark))close();
      });
      if(!amex){
        const original=location.href;
        const selector=clean(card.innerText);
        session.atList=()=>location.href===original;
        session.sameCard=el=>session.atList() && !!selector && el.matches(cardSelector) && clean(el.innerText)===selector;
        session.expectedDetail=()=>{
          const trip=session.trip;
          if(!trip || !chaseDetail())return false;
          if(trip.route)return trip.route===location.href;
          // An explicit switch to another account invalidates the trip even
          // if its merchant and reward would otherwise match.
          const accountAt=href=>new URLSearchParams(new URL(href).hash.split('?')[1]).get('accountId');
          const originalId=accountAt(original),nextId=accountAt(location.href);
          if(originalId && nextId && originalId!==nextId)return false;
          trip.route=location.href;
          return true;
        };
      }
      const navigate=()=>{
        if(session.trip && (session.expectedDetail() || (session.trip.returning && session.atList())))return;
        close();
      };
      listen(window,'pagehide');
      for (const event of ['hashchange','popstate']) listen(window,event,navigate);
      listen(globalThis.navigation,'currententrychange',navigate);
      listen(document,'visibilitychange',()=>{if(!session.allowHidden)session.close()});
      return {ok:true,items,session:session.id,listed,merged,translated:translated()};
    }
    session = old;
    const item = session.byKey.get(request.key);
    const currentPage = card => globalThis[slot] === session && card === session.card &&
      session.entry === globalThis.navigation?.currentEntry;
    if(item?.kind && session.rebuilt && currentPage(current.card)){
      session.busy=true;
      let found;
      try {found=await relocate(item)}catch{}
      if(!found || !currentPage(current.card) || !session.sameCard(current.card)){
        session.close();
        return {...fail('未在原卡列表中唯一找到下一项，已停止。请重新读取，未点击该项。'),notSent:true};
      }
      if(found.data.status==='enrolled'){
        session.byKey.delete(request.key);
        session.busy=false;
        return {ok:true,status:'enrolled',existing:true};
      }
      item.row=found.row;
      item.button=found.data.button;
    }
    const before = item && rowData(item.row);
    if (!currentPage(current.card) || !before || before.status !== 'available' ||
        before.raw !== item.raw || before.button !== item.button) {
      session.close();
      return fail(stale);
    }
    // Consume the key before the only click, even when the app never confirms.
    session.busy = true;
    session.byKey.delete(request.key);
    if (item.kind) {
      session.trip={returning:false};
      // Suppress only the placeholder's own fallback navigation, even if the
      // page does not handle the click. No success without explicit evidence.
      const stay = e => { if (e.target === item.button) e.preventDefault(); };
      window.addEventListener('click',stay);
      try { item.button.click(); } finally { window.removeEventListener('click',stay); }
    } else item.button.click();
    const chase = !amex && item.button.matches(chaseButton);
    const deadline = performance.now() + (chase ? 7500 : 5000);
    let dialog=null, dismissed=false, confirmedSince=0;
    while (performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve,100));
      if (chase) {
        if(globalThis[slot]!==session)break;
        if(chaseDetail())return await returnFromDeal(item);
        if(!currentPage(session.card) || onOfferPage().error)break;
        if(!session.card.isConnected || !item.row.isConnected)continue;
        const open=shown(document,dialogs);
        if (open.length) {
          confirmedSince=0;
          if (open.length!==1 || (dialog && dialog!==open[0])) break;
          dialog=open[0];
          if (!dismissed) {
            const close=chaseCloseButton(dialog,item);
            if (close) { dismissed=true; close.click(); }
          }
          continue;
        }
      }
      const after = screen();
      if (!currentPage(after.card) || !visible(item.row)) break;
      const updated = rowData(item.row);
      if (updated && updated.raw !== item.raw) break;
      if (updated?.status === 'enrolled') {
        // A plus may turn into a check before the sheet opens. Do not race
        // that transition by dispatching the next Add on the very first tick.
        if (chase) {
          confirmedSince ||= performance.now();
          if (performance.now()-confirmedSince<500) continue;
        }
        session.trip=null;
        session.busy = false;
        return {ok:true,status:'enrolled'};
      }
      confirmedSince=0;
    }
    session.close();
    return fail(dialog ? detailUnknown : unknown);
  } catch {
    (session || old)?.close();
    return fail(scan ? '无法安全读取优惠，请检查银行页面。' : unknown);
  }
}
