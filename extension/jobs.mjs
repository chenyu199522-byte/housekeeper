import {readState,currentCard} from './store.mjs';
import {bindReviewed,runSelection,captureRows} from './capture.mjs';
const prefix='offer-run:';
let running;
// The worker owns a single bounded selection. Never replay after an update,
// browser restart, missing document or expired isolated-world session.
export function registerJobs(){
  chrome.runtime.onMessage.addListener((request,sender,reply)=>{
    if(request?.action!=='offer-run'||sender.id!==chrome.runtime.id)return;
    const id=request.id;
    if(!Number.isInteger(id)||sender.url!==chrome.runtime.getURL('popup.html?tab='+id))return;
    const key=prefix+id;
    if(request.command==='stop'){
      if(running?.id===id)running.cancel=true;
      reply({ok:true});return;
    }
    if(request.command==='status'){
      reply({live:running?.id===id});return;
    }
    if(request.command!=='start'||running){reply({error:'已有领取任务，请先完成或停止。'});return}
    const job=running={id,cancel:false};
    const badge=text=>chrome.action.setBadgeText({tabId:id,text}).catch(()=>{});
    let writes=Promise.resolve();
    const publish=data=>{
      const entry=structuredClone(data);
      writes=writes.then(()=>chrome.storage.session.set({[key]:entry})).catch(()=>{job.cancel=true});
    };
    (async()=>{
      const state=await readState(),card=currentCard(state);
      if(!card||card.ref!==request.ref||state.revision!==request.revision)throw Error('卡片已更改，请重新读取。');
      const scan={id,session:request.session,doc:request.doc};
      const {rows}=captureRows(card,request.items);
      if(!rows.length||rows.length!==request.items.length||new Set(rows.map(r=>r.key)).size!==rows.length||
         rows.some(r=>!r.selected||r.readOnly))throw Error('勾选内容已变化，请重新读取。');
      await bindReviewed(scan,card);
      const total=rows.length;
      const progress=out=>{
        const done=out.confirmed+out.existing+out.unknown+(out.manual?.length||0);
        publish({active:true,total,done,out});
        void badge(done+'/'+total);
      };
      progress({confirmed:0,existing:0,unknown:0});
      await writes;
      reply({ok:true});job.started=true;
      const out=await runSelection({state,card,scan,rows,mode:'add',stop:()=>job.cancel,progress,updated:()=>{}});
      publish({active:false,total,out});
    })().catch(error=>{
      if(job.started)publish({active:false,out:{stopReason:error.message}});
      else reply({error:error.message});
    }).finally(async()=>{
      await writes;
      await badge('');
      running=undefined;
    });
    return true;
  });
  chrome.tabs.onRemoved.addListener(id=>{
    if(running?.id===id)running.cancel=true;
    void chrome.storage.session.remove(prefix+id);
  });
}
export function tabJobId(){
 const value=new URLSearchParams(location.search).get('tab');
 return value && /^\d+$/.test(value)?Number(value):null;
}
export const jobMessage=(command,data={})=>chrome.runtime.sendMessage({action:'offer-run',command,id:tabJobId(),...data});
export async function readJob(){
  const id=tabJobId();
  if(id===null)return null;
  const key=prefix+id;
  const value=(await chrome.storage.session.get(key))[key];
  if(!value)return null;
  if(value.active && !(await jobMessage('status'))?.live){
    return {active:false,out:{stopReason:'后台任务已经中断，请重新读取核对。未自动重试。'}};
  }
  return value;
}
export function clearJob(){return chrome.storage.session.remove(prefix+tabJobId())}
