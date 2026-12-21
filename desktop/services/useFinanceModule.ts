import {useCallback,useMemo,useSyncExternalStore} from 'react';
import type {User} from '../types';
import {financeChanged, readCollection} from './financeCatalog';
import {financeWrite} from './financeWriteQueue';
import {storageSetBatch,storageGetRaw} from './storage';
import {db} from './db';
import {applyPlannerOpenDates} from './cardPlanner';

type Key=keyof NonNullable<User['financeModules']>;
function subscribe(change:()=>void){
  window.addEventListener('katanos:profile-changed',change);
  return ()=>window.removeEventListener('katanos:profile-changed',change);
}
// Re-read inside the same queue as bank imports. Never save the profile
// captured by a rendered form or post tax/review data as new transactions.
export function saveFinanceModule(userId:string,key:Key,revision:number,data:unknown){
  const copy=structuredClone(data);
  return financeWrite(async()=>{
    const users=readCollection<User>('chronos_users');
    const own=users.filter(u=>u.id===userId);
    if(own.length!==1||db.profile.getCurrentUser()?.id!==userId)throw Error('当前资料已变更，请重新打开。');
    const original=own[0], prior=original.financeModules?.[key];
    if((prior?.revision??0)!==revision)throw Error('这份记录刚刚更新，请重新打开后核对。');
    const next:User={...original,financeModules:{...original.financeModules,[key]:{revision:revision+1,data:copy}}};
    if(key==='planner')applyPlannerOpenDates(next,prior?.data,copy);
    await storageSetBatch([
      ['chronos_users',JSON.stringify(users.map(u=>u===original?next:u))],
      ['chronos_current_user',JSON.stringify(next)]
    ]);
    financeChanged();
    db.autosave(userId);
  });
}
const snapshot=()=>storageGetRaw('chronos_current_user');
export function useFinanceModule<T>(userId:string,key:Key,fallback:T):[T,(next:T)=>Promise<void>]{
  const current=useSyncExternalStore(subscribe,snapshot,snapshot);
  const doc=useMemo(()=>{
    const user:User|null=current?JSON.parse(current):null;
    return user?.id===userId?user.financeModules?.[key]:undefined;
  },[current,userId,key]);
  const revision=doc?.revision??0;
  const save=useCallback((next:T)=>saveFinanceModule(userId,key,revision,next),[userId,key,revision]);
  return [(doc?.data as T)??fallback,save];
}
