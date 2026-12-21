import {parseTile} from './batch.mjs';
import {sameOffer,makeOffer} from './core.mjs';
import {currentCard,saveState} from './store.mjs';
import {offerPage} from './page.mjs';
import {issuers,readerKey} from './providers.mjs';
import {wfUsbPage} from './banks/wf-usb.mjs';
import {boaCitiPage} from './banks/boa-citi.mjs';
import {couponPage} from './banks/coupons.mjs';
import {partnerPage} from './banks/partners.mjs';
const readers={paypal:partnerPage,capitalone:partnerPage,shopping:partnerPage,kroger:couponPage,heb:couponPage,safeway:couponPage,amex:offerPage,sapphire:offerPage,boa:boaCitiPage,citi:boaCitiPage,wells:wfUsbPage,usbank:wfUsbPage};

const changed='标签页或页面已切换，已停止后续操作。请在对应优惠页点击插件图标并重新读取。';
async function bankTab(product, expectedId) {
  const tab=expectedId!=null&&binding?.background&&binding.id===expectedId?await chrome.tabs.get(expectedId):
    (await chrome.tabs.query({active:true,currentWindow:true}))[0];
  const panelTab=new URLSearchParams(globalThis.location?.search||'').get('tab');
  if(panelTab!==null && String(tab?.id)!==panelTab)throw Error(changed);
  const bank=Object.hasOwn(issuers,product)&&issuers[product];
  if(expectedId!=null&&tab?.id!==expectedId)throw Error(changed);
  if(!tab?.url)throw Error('请在当前银行优惠页点击一次工具栏中的 Card Offers 图标，授权本页后重新读取。');
  let url;
  try {url=new URL(tab?.url)} catch {}
  if (!bank || !Number.isInteger(tab.id) || !Number.isInteger(tab.windowId) || url?.protocol!=='https:' ||
      url.port || url.username || url.password || !bank.hosts.includes(url.hostname)){
    const other=url?.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
      Object.values(issuers).find(item=>item.hosts.includes(url.hostname));
    const reason=other&&other!==bank?'检测到 '+other.name+'，请先在侧栏选择对应银行的卡片。':'请先切到对应银行的优惠列表，';
    throw Error(reason+'再点击工具栏中的 Card Offers 图标。');
  }
  return tab;
}
export async function currentTab(product, expectedId) {
  return (await bankTab(product,expectedId)).id;
}

// The global panel survives navigation. Invalidate a preview even if the user
// comes back to its original tab. Focus changes inside Chrome are irrelevant.
let binding;
function watch(tab,background=false) {
  binding?.close();
  const {id,windowId}=tab;
  const close=()=>{
    if(binding?.close!==close)return;
    binding=undefined;
    clearTimeout(timer);
    chrome.tabs.onActivated.removeListener(activate);
    chrome.tabs.onUpdated.removeListener(update);
    chrome.tabs.onDetached.removeListener(leave);
    chrome.tabs.onRemoved.removeListener(leave);
  };
  const activate=next=>{if(!background&&next.windowId===windowId&&next.tabId!==id)close()};
  const update=(tabId,delta)=>{
    if(tabId!==id||!(delta.status==='loading'||delta.url))return;
    // Chrome also reports "loading" for a same-document Chase hash change.
    // Only the dispatched Add may leave the preview URL and return once.
    const trip=binding?.trip;
    if(trip && delta.url){
      const route=new URL(delta.url);
      const detail=trip.issuer==='sapphire' && route.origin==='https://secure.chase.com' &&
          /^\/web\/auth\/dashboard\/?$/.test(route.pathname) &&
          /^#\/dashboard\/merchantOffers\/offer-activated\/[^/?#]+\/?(?:\?|$)/.test(route.hash) ||
          trip.issuer==='boa' && route.origin==='https://deals.merchant-rewards.com' &&
          route.origin===new URL(tab.url).origin && /^\/offers\/[^/]+\/?$/.test(route.pathname);
      if(!trip.detail && detail){
        trip.detail=true;
        return;
      }
      if(trip.detail && !trip.back && delta.url===tab.url){trip.back=true;return}
    }
    close();
  };
  const leave=tabId=>{if(tabId===id)close()};
  const timer=setTimeout(close,15*60*1000);
  chrome.tabs.onActivated.addListener(activate);
  chrome.tabs.onUpdated.addListener(update);
  chrome.tabs.onDetached.addListener(leave);
  chrome.tabs.onRemoved.addListener(leave);
  return binding={id,windowId,close,background};
}
const matches=(id,session,doc)=>!!binding && !!doc && !!session &&
  binding.id===id && binding.session===session && binding.doc===doc;
export async function onPage(id,request,doc) {
  const scan=request.action==='scan';
  let tab;
  try {tab=await bankTab(request.issuer,id)}
  catch(error){
    if(scan)throw error;
    return {ok:false,stop:true,notSent:true,reason:error.message};
  }
  if(!scan&&(!matches(id,request.session,doc)||tab.windowId!==binding.windowId||binding.issuer!==request.issuer))
    return {ok:false,stop:true,notSent:true,reason:changed};
  const current=scan?watch(tab):binding;
  const issuer=readerKey(request.issuer);
  if(!scan&&['sapphire','boa'].includes(issuer))current.trip={issuer};
  let result;
  try {
    [result]=await chrome.scripting.executeScript({target:doc?{tabId:id,documentIds:[doc]}:{tabId:id},func:readers[issuer],args:[{...request,issuer}],world:'ISOLATED'});
  } catch {current.close();throw Error('页面已切换或无法访问。请点击插件图标并核对领取结果。')}
  finally {delete current.trip}
  if (!result?.documentId || result.frameId!==0 || doc && result.documentId!==doc || !result.result) {
    current.close();
    throw Error('无法确认当前标签页。');
  }
  // Keep an already-dispatched success tied to this document, even when the
  // user switches away just before Chrome delivers its receipt.
  if(scan) {
    if(current!==binding)throw Error(changed);
    if(result.result.ok&&result.result.session)Object.assign(current,{session:result.result.session,doc:result.documentId,issuer:request.issuer});
    else current.close();
  }
  return {...result.result,doc:result.documentId};
}
// Only the extension's own side panel can hand a reviewed selection to the
// worker. Revalidate the pinned foreground document before allowing a switch.
export async function bindReviewed(scan,card) {
  const tab=await bankTab(card.product,scan.id);
  const [target]=await chrome.scripting.executeScript({
    target:{tabId:tab.id,documentIds:[scan.doc]},world:'ISOLATED',
    func:(token,issuer)=>{
      const s=globalThis[Symbol.for('housekeeper.offers.session.v1')];
      if(!s||s.busy||s.id!==token||s.issuer!==issuer||document.visibilityState!=='visible')return false;
      s.allowHidden=true;
      return true;
    },args:[scan.session,readerKey(card.product)]
  });
  if(target?.frameId!==0||target.documentId!==scan.doc||target.result!==true)throw Error(changed);
  Object.assign(watch(tab,true),{issuer:card.product,session:scan.session,doc:scan.doc});
}
export function captureRows(card,items) {
  const rows=[],seen=new Set();let skipped=0;
  for(const it of items) {
    try {
      if(typeof it.key!=='string'||!it.key||typeof it.raw!=='string'||!['available','enrolled'].includes(it.status)) throw Error();
      const row=parseTile(it.raw);
      const fingerprint=row.raw.replace(/\s+/g,' ').toLowerCase();
      if(seen.has(fingerprint)) throw Error();
      seen.add(fingerprint);
      const known=card.offers.find(o=>o.terms?.replace(/\s+/g,' ').toLowerCase()===fingerprint);
      const held=card.inbox?.find(o=>o.raw===row.raw);
      const readOnly=it.readOnly===true && it.status!=='enrolled';
      const prevent=readOnly||known?.status==='enrolled'||held?.pending===true||held?.confirmed===true;
      rows.push({...row,key:it.key,status:it.status,readOnly,prevent,selected:!prevent||it.status==='enrolled'});
    } catch {skipped++;}
  }
  return {rows,skipped};
}
export function keepReceipt(card,row,step) {
  card.inbox ||= [];
  let i=card.inbox.findIndex(o=>o.raw===row.raw);
  const record={raw:row.raw,pending:step==='pending',confirmed:step==='confirmed'};
  if (i>=0 && card.inbox[i].confirmed) record.confirmed=true;
  if(i>=0 && card.inbox[i].exportId) record.exportId=card.inbox[i].exportId;
  const fields={...row.fields,status:record.confirmed?'enrolled':'unknown'};
  let entry;
  try {entry=makeOffer(fields,record.exportId)} catch {}
  const same=entry&&card.offers.find(o=>sameOffer(o,entry));
  const exact=card.offers.find(o=>o.terms===row.raw);
  if(record.confirmed && exact && (exact.status==='enrolled'||same===exact)) {
    exact.status='enrolled';
    if(i>=0)card.inbox.splice(i,1);
    return;
  }
  if (entry && !same && !exact && record.confirmed && !row.issues.length && card.offers.length<500 && fields.end) {
    card.offers.unshift(entry);
    if(i>=0)card.inbox.splice(i,1);
    return;
  }
  if (i<0) {
    if(card.inbox.length>=500)throw Error('待补全已达 500 项，请先处理后再领取。');
    card.inbox.push(record);
  } else card.inbox[i]=record;
}
export async function runSelection({state,card,scan,rows,mode,run=onPage,stop,updated,progress}) {
  const out={confirmed:0,existing:0,unknown:0,stopReason:''};
  const switched=()=>run===onPage&&!matches(scan.id,scan.session,scan.doc);
  let beforeDispatch;
  const save=async(row,step)=>{
    state=await saveState(state.revision,s=>{
      const selected=currentCard(s);
      if (!selected||selected.ref!==card.ref||selected.product!==card.product) throw Error('插件所选卡片已改变。');
      if(step==='pending')beforeDispatch=selected.inbox?.find(item=>item.raw===row.raw);
      if(step==='notSent') {
        // No click was dispatched. Restore the previous entry if one existed.
        const index=selected.inbox?.findIndex(item=>item.raw===row.raw);
        if(index>=0)selected.inbox.splice(index,1,...(beforeDispatch?[beforeDispatch]:[]));
        return;
      }
      keepReceipt(selected,row,step);
    });
    updated(state);
  };
  const processRows=async()=>{
    const selectedRows=rows.filter(r=>r.selected);
    if(readerKey(card.product)!=='amex')selectedRows.sort((a,b)=>Number(b.status==='enrolled')-Number(a.status==='enrolled'));
    for(const row of selectedRows) {
      if(switched()){out.stopReason=changed;break}
      if(stop()){out.stopReason='已停止，未处理的项目保持原样。';break}
      if(row.status==='enrolled') {
        await save(row,'confirmed');out.existing++; progress(out);continue;
      }
      if(mode!=='add'||row.prevent||row.readOnly)continue;
      // Pre-record an unresolved action before dispatch. On interruption we
      // never repeat it or assume that the bank accepted a click.
      await save(row,'pending');
      if(stop()||switched()){await save(row,'notSent');out.stopReason=switched()?changed:'已停止。';break}
      let result;
      try {
        result=await run(scan.id,{action:'add',issuer:card.product,session:scan.session,key:row.key},scan.doc);
      } catch(e) {result={ok:false,stop:true,reason:e.message};}
      if(result?.notSent) {
        await save(row,'notSent');
        if(result.manual===true&&result.stop===false){
          (out.manual ||= []).push(row.fields.merchant);
          progress(out);continue;
        }
        out.stopReason=result.reason;break;
      } else if(result?.ok && result.status==='enrolled') {
        await save(row,'confirmed');
        if(result.existing)out.existing++;
        else out.confirmed++;
        if(result.stop){out.stopReason=result.reason||changed;progress(out);break}
      } else {
        out.unknown++;
        if(result?.stop!==false){out.stopReason=result?.reason||'未确认成功，请在银行核对。';progress(out);break}
      }
      progress(out);
    }
  };
  await navigator.locks.request('offers-action:'+scan.id,{ifAvailable:true},async lock=>{
    if (!lock) throw Error('当前页正在处理，请勿重复领取。');
    const current=run===onPage&&!switched()?binding:null;
    try {await processRows()} finally {current?.close()}
  });
  return out;
}
