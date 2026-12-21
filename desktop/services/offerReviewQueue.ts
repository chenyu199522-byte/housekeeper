import type {User} from '../types';
import {storageGetRaw,storageSetBatch} from './storage';
import {verifyOwner} from './assistantActivity';
import {getOffers,type CardOffer} from './cardOffers';
import {changeWallet} from './walletWrite';
import {profileOf} from './walletBenefits';
import {applyOfferReview} from './offerTransfer';
import {classifyChannels} from './offerClassify';

const preference=(owner:string)=>'hk:offers:api:v1:'+encodeURIComponent(owner);
export function apiReviewEnabled(owner:string){
  return storageGetRaw(preference(owner))==='enabled';
}
export async function setApiReview(owner:string,on:boolean){
  verifyOwner(owner);
  if(on!==apiReviewEnabled(owner))await storageSetBatch([[preference(owner),on?'enabled':'disabled']]);
  if(!on)for(const task of active.values())if(task.owner===owner)task.controller.abort();
}
export function pendingChannel(o:CardOffer){
  return !!o.source&&!o.channel&&!!o.terms&&!o.archived&&!o.corrected&&!o.usageRule&&!o.uses?.length&&!o.usedOn&&!o.receivedOn&&o.status==='enrolled';
}
const listeners=new Set<()=>void>();
export function subscribeReviews(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn);};}
type Notice={busy:boolean;text:string};
const notes=new Map<string,Notice>();
const keyOf=(owner:string,card:string)=>JSON.stringify([owner,card]);
export function offerReviewState(owner:string,card:string){return notes.get(keyOf(owner,card));}
type Job={controller:AbortController;owner:string;waiting:Map<string,CardOffer>};
const active=new Map<string,Job>();
export function stopReview(owner:string,card:string){active.get(keyOf(owner,card))?.controller.abort();}
function note(key:string,text:string,busy=false){
  notes.set(key,{text,busy});
  for(const listener of listeners)listener();
}

// Offers are already durable before this starts. The unresolved records themselves
// form the persistent work list. A failed request never replays an import.
export async function startReview(user:User,card:string,targets:CardOffer[]){
  const owner=user.id,key=keyOf(owner,card);
  const queue=targets.filter(pendingChannel);
  if(!queue.length)return;
  const previous=active.get(key);
  if(previous){
    for(const item of queue)previous.waiting.set(item.id,item);
    return;
  }
  const job:Job={controller:new AbortController(),owner,waiting:new Map()};
  active.set(key,job);
  let seen=0,saved=0;
  const {signal}=job.controller;
  const progress=()=>note(key,'正在识别渠道 · 已检查 '+seen+' 项，补全 '+saved+' 项',true);
  try{
    progress();
    let batch=queue;
    while(batch.length){
      const source=new Map(batch.map(o=>[o.id,o]));
      await classifyChannels(user,batch,signal,async(handled,accepted)=>{
        if(accepted.size)await changeWallet(owner,next=>{
          if(signal.aborted)return;
          const current=getOffers(next,card);
          const rows=current.flatMap(o=>{
            const orig=source.get(o.id),match=accepted.get(o.id);
            return orig&&match&&pendingChannel(o)&&o.terms===orig.terms&&o.source?.card===orig.source?.card&&
              o.source?.offer===orig.source?.offer?[{id:o.id,terms:o.terms!,...match}]:[];
          });
          if(rows.length)saved+=applyOfferReview(next,card,rows,profileOf(next,card)?.revision??0,'api');
        });
        seen+=handled.length;
        progress();
      });
      batch=Array.from(job.waiting.values());
      job.waiting.clear();
    }
    note(key,'API 已检查 '+seen+' 项，补全 '+saved+' 项渠道。');
  }catch{
    note(key,(signal.aborted?'已停止分类。':'分类中断，请检查网络或 API 设置后重试。')+'优惠已保留。');
  }finally{active.delete(key);}
}
