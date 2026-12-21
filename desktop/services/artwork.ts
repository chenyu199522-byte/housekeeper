import {useEffect,useSyncExternalStore} from 'react';

// All visual modules subscribe to this one version-independent contract.
// Data URLs belong to the artwork library and never to a User or ledger row.
export type Assets=Readonly<Record<string,string>>;
export type PackInfo={id:string;name:string;version:string;key:string;count:number};
export type Preview={token:string;info:PackInfo;assets:Assets};
type Library={packs:PackInfo[];active:string|null;assets:Assets;warning?:string};
type Reply<T>=Promise<T|{error:string}>;
export interface ArtworkBridge{
  status():Reply<Library>;
  prepare(key:string|null):Reply<Preview|null>;
  cancel(token:string):Reply<boolean>;
  confirm(token:string):Reply<Library>;
  defaults():Reply<Library>;
  remove(key:string):Reply<Library>;
}
const empty:Assets=Object.freeze({});
let state:Library={packs:[],active:null,assets:empty};
let generation=0;
const listeners=new Set<()=>void>();
function subscribe(notify:()=>void){listeners.add(notify);return ()=>{listeners.delete(notify)}}
function update(next:Library){
  state={...next,assets:Object.keys(next.assets).length?Object.freeze(next.assets):empty};
  listeners.forEach(cb=>cb());
}
export function useArtworkLibrary(){return useSyncExternalStore(subscribe,()=>state)}
export function useArtworkSet():Assets{return useSyncExternalStore(subscribe,()=>state.assets)}
export function useArtwork(key?:string):string|undefined {
  return useSyncExternalStore(subscribe,()=>key?state.assets[key]:undefined);
}
async function unwrap<T>(result:Reply<T>){
  const value=await result;
  if(value && typeof value==='object' && 'error' in value)throw Error(value.error);
  return value as T;
}
async function decode(assets:Assets){
  const urls=Object.values(assets);
  async function worker(){
    for(let url=urls.pop();url;url=urls.pop()){
      const image=new Image();
      image.src=url;
      await image.decode();
      if(!image.naturalWidth || Math.max(image.naturalWidth,image.naturalHeight)>2048) throw Error();
    }
  }
  try{await Promise.all([worker(),worker(),worker()])}
  catch{throw Error('有图片无法正常显示，请更换素材包。')}
}
async function refresh(api:ArtworkBridge){
  const request=++generation;
  try{
    const next=await unwrap(api.status());
    try{await decode(next.assets)}
    catch{next.active=null;next.assets=empty;next.warning='素材包无法显示，暂用默认图案。'}
    if(request===generation)update(next);
  }catch(error){
    if(request===generation)update({packs:[],active:null,assets:empty,warning:error instanceof Error?error.message:'素材暂不可用。'});
  }
}
export function useArtworkStartup(){
  useEffect(()=>{
    const host=window.katanos;
    const api=host?.artwork;
    if(!api || host?.demoMode)return;
    void refresh(api);
    return host?.onLockChange?.(next=>{if(!next.locked&&!next.migrating)void refresh(api)});
  },[]);
}
export function cancelArtwork(token:string){
  void window.katanos?.artwork?.cancel(token).catch(()=>{});
}
export async function previewArtwork(key:string|null){
  const api=window.katanos!.artwork!;
  const pack=await unwrap(api.prepare(key));
  if(!pack)return null;
  try{await decode(pack.assets);return pack}
  catch(e){cancelArtwork(pack.token);throw e}
}
export async function changeArtwork(action:'confirm'|'defaults'|'remove',id=''){
  const api=window.katanos!.artwork!;
  const next=await unwrap(action==='confirm'?api.confirm(id):action==='remove'?api.remove(id):api.defaults());
  generation++;
  update(next);
}

