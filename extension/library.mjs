import {issuers,readerKey} from './providers.mjs';
import {parseTile} from './batch.mjs';
import {statuses,offerRule,products} from './core.mjs';
import {localSummary} from './translation.mjs';
import {merchantName} from './language.mjs';
import {icon,merchantIcon} from './icons.mjs';

const destinations={
 sapphire:'https://secure.chase.com/web/auth/dashboard#/dashboard/merchantOffers/offer-hub',
 amex:'https://global.americanexpress.com/offers/eligible',
 boa:'https://promotions.bankofamerica.com/en/deals',
 wells:'https://web.secure.wellsfargo.com/auth/deals-portal',
 usbank:'https://onlinebanking.usbank.com/digital/servicing/dominjection/cashback-deals',
 paypal:'https://www.paypal.com/offers',
 capitalone:'https://capitaloneoffers.com/feed/',shopping:'https://capitaloneshopping.com/'
};
const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const aliases={sapphire:'大通',amex:'运通',boa:'美国银行',citi:'花旗',wells:'富国',usbank:'美国合众银行'};
export const localOnly=key=>['kroger','heb','safeway','capitalone','shopping','paypal'].includes(key);
export function libraryRows(state){
  const rows=[];
  for(const card of state.cards){
    const seen=new Set();
    const add=(o,status,summary,raw=o.terms)=>{
      const key=normalize(raw);
      // Separate saved offers can share a stock phrase. Only suppress
      // copies of the same raw row from the inbox or the discovery list.
      if(!o.id && key && seen.has(key))return;
      if(key)seen.add(key);
      const name=o.merchant||raw?.split('\n')[0]||'商家待核实';
      const zh=o.id?merchantName(o,card.translations?.[o.id]):'';
      const label=[zh,name].filter(Boolean).join(' · ');
      const bank=issuers[card.product]?.name||products[card.product];
      const body=summary||localSummary({terms:raw||''})||raw||o.title;
      const haystack=normalize([label,bank,aliases[readerKey(card.product)],card.label,body,raw,o.title,o.category].join(' '));
      rows.push({card,label,body,raw,status,end:o.end,bank,haystack});
    };
    for(const o of card.offers)add(o,o.status,localSummary(o)||offerRule(o));
    for(const o of [...card.inbox||[],...card.discovered||[]]){
      try {
        const {fields}=parseTile(o.raw);
        const status=o.pending?'pending':o.confirmed?'enrolled':o.readOnly?'manual':'available';
        add(fields,status,null,o.raw);
      }catch{}
    }
  }
  return rows;
}

export function openLibrary({state,show,modal,escape,today}){
  const all=libraryRows(state);
  const names={...statuses,pending:'待核对',manual:'仅查看'};
  const banks=[...new Set(all.map(row=>row.bank))];
  show('全部优惠','<div class="library-controls"><label class="search">'+icon('search')+'<input type="search" autofocus placeholder="跨卡搜索商户、银行、卡片或优惠" aria-label="跨卡搜索"></label>'+
    '<div class="grid"><select aria-label="银行" id="banks"><option value="">全部来源</option>'+banks.map(b=>'<option>'+escape(b)+'</option>').join('')+'</select>'+
    '<select aria-label="领取状态" id="claimed"><option value="">全部状态</option>'+Object.entries(names).map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></div>'+
    '<small id="found" aria-live="polite"></small></div><div id="results"></div>',
    '<button type="button" class="secondary" id="exit-library">返回</button>');
  modal.querySelector('#exit-library').onclick=()=>modal.close();
  const q=modal.querySelector('input'),bank=modal.querySelector('#banks'),filter=modal.querySelector('#claimed');
  const render=()=>{
    const rows=all.filter(r=>(!bank.value||bank.value===r.bank)&&(!filter.value||filter.value===r.status)&&normalize(q.value).split(' ').every(t=>r.haystack.includes(t)));
    modal.querySelector('#found').textContent=rows.length+' 项 · '+new Set(rows.map(o=>o.card.ref)).size+' 张卡或会员账户';
    const target=modal.querySelector('#results');
    target.innerHTML='';
    let n=0;
    const more=()=>{
      target.querySelector('button')?.remove();
      const batch=rows.slice(n,n+60);
      n+=batch.length;
      target.insertAdjacentHTML('beforeend',batch.map(r=>`<details class="library-item"><summary class="row">
      ${merchantIcon({merchant:r.label})}<span><strong>${escape(r.label)}</strong><small>${escape(r.card.label)} · ${escape(r.bank)}</small><small class="offer-line">${escape(r.body)}</small></span>
      <span class="tag ${escape(r.status)}">${r.end&&r.end<today()?'已过期':names[r.status]||'待核实'}</span></summary>
      <p class="copy-text">${escape(r.raw||r.body)}${r.end?' · 至 '+escape(r.end):''}</p></details>`).join(''));
      if(n<rows.length){target.insertAdjacentHTML('beforeend','<button type="button" class="link">显示更多</button>');target.querySelector('button').onclick=more}
    };
    more();
    if(!rows.length)target.innerHTML='<p>没有匹配的记录。读取网页后，点「保存待领」可保留还没领取的优惠。</p>';
  };
  q.oninput=bank.onchange=filter.onchange=render;render();
}

export function openDirectory({state,show,modal,escape,editCard,selectCard,detected}){
 const sections=[['银行',['sapphire','amex','boa','citi','wells','usbank']],['钱包与购物',['paypal','capitalone','shopping']],['超市优惠券',['kroger','heb','safeway']]];
 const render=key=>{
   const item=issuers[key];if(!item)return '';
   return '<button type="button" class="portal" data-product="'+key+'" aria-pressed="'+(key===detected)+'"><b>'+escape(item.name)+'</b><small>'+escape(aliases[key]||'')+'</small></button>';
 };
 show('领取中心','<p>选择优惠来源，在官网打开列表，再从该标签页点插件图标。</p><div id="portal-tip"></div>'+
 sections.map(([name,items])=>'<h3>'+name+'</h3><div class="portal-grid">'+items.map(render).join('')+'</div>').join(''),
 '<button type="button" class="secondary" id="portal-close">返回</button>');
 modal.querySelector('#portal-close').onclick=()=>modal.close();
 const choose=key=>{
   const info=issuers[key],target=modal.querySelector('#portal-tip');
   const cards=state.cards.filter(c=>readerKey(c.product)===key);
   const product=key==='sapphire'?'chase':key==='amex'?'amex-us':key;
   target.innerHTML='<strong>'+escape(info.name)+(key===detected?' · 当前网站':'')+'</strong><p>'+escape(info.hint)+'</p>'+
     '<div class="portal-links">'+cards.map((c,i)=>'<button type="button" data-ref="'+i+'" class="secondary">'+escape(c.label)+'</button>').join('')+
     '<button type="button" class="link" id="create-reader">'+icon('plus')+(localOnly(product)?'添加会员账户':'添加卡片')+'</button>'+
     '<a class="primary" target="_blank" rel="noopener noreferrer" href="'+escape(destinations[key]||info.url)+'">打开官网'+icon('arrow')+'</a></div>';
   target.querySelectorAll('[data-ref]').forEach(b=>b.onclick=()=>selectCard(cards[+b.dataset.ref]));
   target.querySelector('#create-reader').onclick=()=>editCard(undefined,product);
   modal.querySelectorAll('.portal').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.product===key)));
   modal.querySelector('.body').scrollTop=0;
 };
 modal.querySelectorAll('.portal').forEach(btn=>btn.onclick=()=>choose(btn.dataset.product));
 const active=readerKey(state.cards.find(c=>c.ref===state.selected)?.product);
 choose(detected||(issuers[active]?active:'sapphire'));
}
export async function detectedBank(){
 try{
   const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
   const pinned=new URLSearchParams(location.search).get('tab');
   if(pinned && String(tab.id)!==pinned)return;
   const u=new URL(tab.url);
   if(u.protocol!=='https:'||u.port||u.username||u.password)return;
   return Object.keys(issuers).find(k=>issuers[k].hosts.includes(u.hostname));
 }catch{}
}
