// Merchant links, shopping sessions and limited in-store slots require a
// deliberate choice. None of those count as an enrollment receipt.
export const partnerBanks = {
  paypal: {
    name:'PayPal', hosts:['www.paypal.com'], url:'https://www.paypal.com/offers/',
    hint:'打开 PayPal Offers。仅保存带有 Save offer 按钮的优惠，显示 Offer saved 后才确认。Shop Now 需自行按条款购物。'
  },
  capitalone: {
    name:'Capital One Offers', hosts:['capitaloneoffers.com'], url:'https://www.capitalone.com/learn-grow/money-management/capital-one-offers/',
    hint:'登录 Capital One 后进入 Offers，核对选卡。门店名额请自己选择，可收录明确已激活的门店优惠。线上优惠须从指定入口购物。'
  },
  shopping: {
    name:'Capital One Shopping', hosts:['capitaloneshopping.com'], url:'https://capitaloneshopping.com/',
    hint:'仅浏览已加载的购物奖励。请自行选择商家并按页面提示完成购物，插件不会打开购物链接或把浏览记作领取。'
  }
};

// Standalone isolated-world entry point. Only return the offer copy, never
// card identifiers, URL parameters, image sources or tracking identifiers.
export async function partnerPage(request) {
  const slot=Symbol.for('housekeeper.offers.session.v1');
  const prior=globalThis[slot];
  const {issuer,action}=request||{};
  const scan=action==='scan';
  const paypal=issuer==='paypal', shopping=issuer==='shopping';
  const stale='页面或优惠已变化，请回到原来的优惠列表重新读取。';
  const unknown='尚未看到这条优惠的 Offer saved 回执。已停止，请在 PayPal 核对保存结果后重新读取。';
  let sent=false;
  const fail=reason=>scan?{ok:false,reason}:{ok:false,reason,stop:true,...(!sent&&{notSent:true})};
  const id=()=>crypto.randomUUID().replaceAll('-','');
  const clean=value=>(value||'').trim().replace(/\s+/gu,' ');
  const visible=el=>{
    if(!el?.isConnected||el.closest('[aria-hidden="true"],[hidden],[inert]'))return false;
    if(el.checkVisibility&&!el.checkVisibility({opacityProperty:true,visibilityProperty:true,
        checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true}))return false;
    const rect=el.getBoundingClientRect();
    return rect.width>0&&rect.height>0;
  };
  const shown=(root,selector)=>Array.from(root.querySelectorAll(selector)).filter(visible);
  const controls='button,[role=button],a,[role=link]';
  const blockers='dialog[open],[aria-modal=true],[role=dialog],[role=alertdialog],input[type=password],input[autocomplete=one-time-code],iframe[title*="captcha" i],[id*="captcha" i],[data-testid*="challenge" i],input[name*="otp" i]';
  const selector='[data-card-selected=true],[data-testid*="account-selector" i],[data-testid*="card-selector" i],[role=combobox][aria-label*="card" i],select[aria-label*="card" i],select[aria-label*="account" i]';
  const privateArea='input,select,textarea,iframe,form,[contenteditable=true],[data-card-id],[data-account-id],[autocomplete],[data-testid*="account" i],[data-testid*="card-number" i]';
  const sensitive=value=>/(?:\d[\s-]?){7,}|(?:x{3,}|[•*·]{2,}|ending(?:\s+in)?|last\s*(?:four|4)|尾号)\s*[-:#]?\s*\d|@|sk-[\w-]{10,}|https?:\/\/|(?:account|card)\s*(?:number|no\.|#|ending|[:·-]?\s*\d{4})|\b(?:passcode|password|otp|cvv2?|cvc2?|captcha|secret|bearer|token|api key|security code|verification code)\b|验证码|密码|卡号|账号|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i
    .test(value.normalize('NFKC').replace(/\b20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'[date]'));
  function onPage(){
    if(window.top!==window||(document.visibilityState!=='visible' && !(!scan && globalThis[slot]?.allowHidden===true))||location.username||location.password||
      shown(document,blockers).length)return false;
    if(paypal)return location.origin==='https://www.paypal.com'&&/^\/(?:us\/)?offers(?:\/(?:saved|saved-offers|all))?\/?$/.test(location.pathname);
    if(shopping)return location.origin==='https://capitaloneshopping.com'&&/^\/(?:offers\/?|deals\/?)?$/.test(location.pathname);
    return issuer==='capitalone'&&location.origin==='https://capitaloneoffers.com'&&/^\/(?:feed\/?|offers\/?)?$/.test(location.pathname);
  }
  const tiles=paypal?'[data-cy="primary_offer_card"],[data-cy="tertiary_offer_card"]':
    shopping?'[data-test-merchant-name][role=button],button[aria-label^="View "][aria-label*=" offer - Earn " i]':
    'div[role=button][data-testid^="feed-tile-"]';
  const money=/(?:\d(?:[.,]\d+)?\s*%|\$\s*\d|\d\s*(?:[x×]|points?|miles?|pts)\b)/i;
  const blockedTerms=/\b(?:redeemed|expired|no longer available|offer ended|not available|failed|unsuccessful|could not save|unable to save|try again)\b/i;
  const shopOnly=/\b(?:shop now|activate and shop|activate offer|shop to earn|buy now|pay now|check ?out|send money|transfer money|visit store|open (?:in )?app)\b/i;
  const forbidden='a,[role=link],[href],[data-url],[data-href],[target],form,[form],[formaction],[aria-haspopup],[popovertarget],[aria-disabled=true],[aria-busy=true],[aria-pressed=true],:disabled,[contenteditable=true]';
  const save=/^save offer$/i;
  const saved=/^offer saved[.!]?$/i;
  const active=/^(?:in[- ]store (?:offer )?activated|added to card|activated)[.!]?$/i;
  function paypalStatus(tile){
    const buttons=shown(tile,controls);
    const labels=btn=>[btn.innerText,btn.getAttribute('aria-label'),btn.title].map(clean).filter(Boolean);
    const done=buttons.filter(btn=>btn.matches('button')&&labels(btn).length&&labels(btn).every(text=>saved.test(text)));
    const actions=buttons.filter(btn=>btn.matches('button')&&labels(btn).some(text=>save.test(text)));
    if(done.length===1&&!actions.length)return {status:'enrolled'};
    const button=actions[0];
    if(!button||buttons.length!==1||!labels(button).every(text=>save.test(text))||
       !save.test(clean(button.innerText))||!button.matches('button:not([type]),button[type=button]')||
       button.closest(forbidden)||button.parentElement.closest(controls)||button.querySelector(controls+',input,[href]')||
       getComputedStyle(button).pointerEvents==='none'||button.form||shopOnly.test(tile.innerText))return {status:'available',readOnly:true};
    return {status:'available',button};
  }
  // All text comes from one bounded tile. A page-wide "Added to Card"
  // section title, counter or shopping link never marks its children saved.
  function read(row){
    if(!visible(row)||row.closest('nav,footer,aside,'+privateArea+','+selector)||
      row.querySelector(privateArea+','+tiles)||blockedTerms.test(row.innerText)||sensitive(row.innerText))return;
    let name,terms,mode={status:'available',readOnly:true};
    if(paypal){
      const captions=shown(row,'p[data-ppui-info*="caption-text"]');
      const body=shown(row,'p[data-ppui-info*="body-text"]');
      if(!captions.length||body.length!==1||captions.length>3)return;
      name=clean(captions[0].innerText);
      terms=[body[0],...captions.slice(1)].map(el=>clean(el.innerText)).filter(Boolean).join(' ');
      mode=paypalStatus(row);
    }else if(shopping&&row.matches('button')){
      const match=/^View (.+?) offer - (Earn .+)$/i.exec(clean(row.getAttribute('aria-label')));
      if(!match)return;
      [,name,terms]=match;
    }else{
      if(shopping){
        name=clean(row.getAttribute('data-test-merchant-name'));
        const headings=shown(row,'[data-testid="deal-item-merchant-name"]');
        if(headings.length!==1||clean(headings[0].innerText)!==name)return;
      }else{
        const names=shown(row,'img[alt]').map(el=>clean(el.alt)).filter(Boolean);
        if(names.length!==1)return;
        name=names[0].replace(/\s+logo$/i,'');
      }
      const parts=[];
      const text=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
      let enrolled=false;
      for(let node=text.nextNode();node;node=text.nextNode()){
        const el=node.parentElement,part=clean(node.data);
        if(!part||!visible(el)||part===name||el.closest('svg,script,noscript,template,style,button,a,[role=link]'))continue;
        if(active.test(part)){enrolled=true;continue}
        parts.push(part);
      }
      terms=parts.join(' ');
      if(!shopping&&enrolled&&/\bin[- ]store\b/i.test(terms)&&!/\bonline\b/i.test(terms)&&!shopOnly.test(row.innerText))
        mode={status:'enrolled'};
    }
    const raw=name+'\n'+terms;
    if(!name||name.length>80||!/\p{L}/u.test(name)||money.test(name)||raw.length>800||sensitive(raw)||
      !money.test(terms)||blockedTerms.test(raw))return;
    return {raw,row,...mode};
  }
  let session=prior;
  try {
    if(prior?.busy)return fail('上一项正在等待回执，请稍等。');
    if(scan)prior?.close();
    else if(action!=='add'||!paypal||!prior||prior.id!==request.session||prior.issuer!==issuer)return fail(stale);
    if(!onPage())return fail('请打开对应的优惠列表并关闭对话框，完成登录验证后再读取。');
    if(scan){
      const rows=shown(document,tiles);
      const found=new Map();
      for(const row of rows){
        const data=read(row);
        if(!data)continue;
        const fingerprint=data.raw.toLowerCase();
        found.set(fingerprint,found.has(fingerprint)?null:data);
      }
      const items=[],byKey=new Map();
      for(const data of found.values()){
        if(!data)continue;
        const key=id();
        items.push({key,raw:data.raw,status:data.status,...(data.readOnly&&{readOnly:true})});
        if(data.button)byKey.set(key,data);
      }
      if(!items.length)return fail('未找到可确认的商家与奖励。请打开全部优惠，等待页面加载后再读取。');
      const token=id();
      if(byKey.size){
        const events=new AbortController();
        const cards=shown(document,selector);
        const close=()=>{
          events.abort();
          observer.disconnect();
          clearTimeout(session.timer);
          byKey.clear();
          if(globalThis[slot]===session)delete globalThis[slot];
        };
        const observer=new MutationObserver(close);
        session={id:token,issuer,byKey,close,busy:false,href:location.href,entry:globalThis.navigation?.currentEntry,
          cards,indices:cards.map(el=>el.selectedIndex)};
        globalThis[slot]=session;
        session.timer=setTimeout(close,15*60*1000);
        for(const card of cards)observer.observe(card,{attributes:true,childList:true,characterData:true,subtree:true});
        const options={signal:events.signal,capture:true};
        for(const event of ['pagehide','popstate','hashchange'])window.addEventListener(event,close,options);
        document.addEventListener('visibilitychange',()=>{if(!session.allowHidden)close()},options);
        globalThis.navigation?.addEventListener('currententrychange',close,options);
        for(const event of ['click','change','input'])document.addEventListener(event,e=>{
          if(e.target.closest?.(selector))close();
        },options);
      }
      return {ok:true,items,session:token,listed:rows.length};
    }
    const valid=()=>{
      if(globalThis[slot]!==session||location.href!==session.href||globalThis.navigation?.currentEntry!==session.entry||!onPage())return false;
      const cards=shown(document,selector);
      return cards.length===session.cards.length&&cards.every((el,i)=>el===session.cards[i]&&el.selectedIndex===session.indices[i]);
    };
    const item=prior.byKey.get(request.key);
    const current=item&&read(item.row);
    if(!valid()||!current||current.raw!==item.raw||current.button!==item.button||!item.row.matches(tiles)){
      session.close();return fail(stale);
    }
    prior.byKey.delete(request.key);
    prior.busy=true;
    const list=item.row.parentElement;
    sent=true;
    item.button.click();
    let since=0;
    const end=performance.now()+6000;
    while(performance.now()<end){
      await new Promise(resolve=>setTimeout(resolve,100));
      if(!valid()||!list.isConnected)break;
      let receipt=read(item.row);
      if(!item.row.isConnected){
        const matches=shown(list,tiles).map(read).filter(data=>data?.raw===item.raw);
        if(matches.length>1)break;
        receipt=matches[0];
      }
      if(receipt&&receipt.raw!==item.raw)break;
      if(!receipt||receipt.status!=='enrolled'||!list.contains(receipt.row)||!receipt.row.matches(tiles)){since=0;continue}
      since ||= performance.now();
      if(performance.now()-since>350){
        prior.busy=false;
        return {ok:true,status:'enrolled'};
      }
    }
    session.close();
    return fail(unknown);
  }catch{
    session?.close();
    return fail(sent?unknown:stale);
  }
}
