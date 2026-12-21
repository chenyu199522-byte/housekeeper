import {webcrypto} from 'node:crypto';
import {act,cleanup,renderHook} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {sealBackup,verifyBackup} from '../electron/backup-format.mjs';
import type {User} from '../types';
import {db} from './db';
import {saveFinanceModule,useFinanceModule} from './useFinanceModule';
import {profileOf,setWalletProfile} from './walletBenefits';

const owner='test-owner',nodeId='account:cc';
const other={id:'other',currency:'USD',financeModules:{tax:{revision:4,data:{note:'other'}}}};
const ledger=[{id:'income',userId:owner,type:'income',category:'工资',date:'2026-06-01',amount:100}];
const current=()=>db.profile.getCurrentUser()!;
const profiles=():User[]=>JSON.parse(localStorage.getItem('chronos_users')!);
const plan=(id:string)=>({
  profiles:[{id:'cc',nodeId,name:'Chase Sapphire Preferred',rules:[],originalProduct:'',
    history:[{id:'open',kind:'open',date:'2025-05-02',note:''}],
    openedChange:{id,before:'2025-05-01',after:'2025-05-02'}}],
  plans:[],inquiries:[],skip524:[]
});
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  const user={id:owner,language:'zh',currency:'USD',financeAccounts:[{
    id:'cc',name:'Chase Sapphire Preferred',accountType:'credit',active:true,openingBalanceCents:0,openingDate:'2026-01-01'
  }]} as User;
  setWalletProfile(user,nodeId,{opened:'2025-05-01'},0);
  localStorage.setItem('chronos_users',JSON.stringify([user,other]));
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
  localStorage.setItem('chronos_transactions',JSON.stringify(ledger));
});
afterEach(()=>{
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('queues independent writes, preserving revisions through stale settings objects and callbacks',async()=>{
  const stale=current();
  const tax={note:'reviewed'};
  const pending=saveFinanceModule(owner,'tax',0,tax);
  tax.note='mutated after save';
  await Promise.all([pending,
    db.profile.updateSettings(owner,{...stale,financeModules:undefined,notificationAdvance:15}),
    saveFinanceModule(owner,'planner',0,plan('v1')),
    db.profile.updateSettings(owner,()=>({financeModules:other.financeModules,language:'zh'}))
  ]);
  await db.profile.updateSettings(owner,{...stale,notificationAdvance:15});
  expect(current().financeModules).toEqual({
    tax:{revision:1,data:{note:'reviewed'}},planner:{revision:1,data:plan('v1')}
  });
  expect(current().notificationAdvance).toBe(15);
  expect(profileOf(current(),nodeId)?.opened).toBe('2025-05-02');
  expect(profiles()).toEqual([current(),other]);
  expect(JSON.parse(localStorage.getItem('chronos_transactions')!)).toEqual(ledger);
});

it('notifies both readers and rejects a stale form without losing the next edit',async()=>{
  const first=renderHook(()=>useFinanceModule(owner,'tax',''));
  const second=renderHook(()=>useFinanceModule(owner,'tax',''));
  const stale=second.result.current[1];
  await act(async()=>first.result.current[1]('a'));
  expect(second.result.current[0]).toBe('a');
  await expect(stale('b')).rejects.toThrow(/刚刚更新/);
  await act(async()=>second.result.current[1]('c'));
  expect(first.result.current[0]).toBe('c');
  expect(current().financeModules?.tax).toEqual({revision:2,data:'c'});
});

it('refuses writes for inactive or ambiguous owners and stale card opening dates',async()=>{
  await expect(saveFinanceModule('other','tax',4,{})).rejects.toThrow(/资料已变更/);
  await saveFinanceModule(owner,'planner',0,plan('v1'));
  const snapshot=current();
  await expect(saveFinanceModule(owner,'planner',1,plan('v2'))).rejects.toThrow(/开卡日期已更新/);
  expect(profiles()).toEqual([snapshot,other]);
  localStorage.setItem('chronos_users',JSON.stringify([snapshot,snapshot]));
  await expect(saveFinanceModule(owner,'tax',0,{})).rejects.toThrow(/资料已变更/);
  expect(current()).toEqual(snapshot);
});

it('rolls back both the planner and wallet if writing the active profile fails',async()=>{
  const before=current(),set=Storage.prototype.setItem;
  const autosave=vi.spyOn(db,'autosave');
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key,value){
    if(key==='chronos_current_user')throw Error('quota');
    set.call(this,key,value);
  });
  await expect(saveFinanceModule(owner,'planner',0,plan('v1'))).rejects.toThrow('quota');
  expect(current()).toEqual(before);
  expect(profiles()).toEqual([before,other]);
  expect(autosave).not.toHaveBeenCalled();
});

it('sends the latest complete profile to the background mirror and explicit close snapshot',async()=>{
  const saveSnapshot=vi.fn().mockResolvedValue(undefined);
  const saveBackgroundSnapshot=vi.fn().mockResolvedValue({reference:'test'});
  vi.stubGlobal('katanos',{saveSnapshot,saveBackgroundSnapshot});
  await saveFinanceModule(owner,'tax',0,{note:'saved'});
  await saveFinanceModule(owner,'planner',0,plan('v1'));
  const mirror=saveBackgroundSnapshot.mock.calls.at(-1)![0];
  expect(JSON.parse(mirror.currentUser)).toEqual(current());
  expect(JSON.parse(mirror.data.users)).toEqual(profiles());
  await db.saveBeforeClose(owner);
  expect(saveSnapshot.mock.calls.at(-1)![0]).toMatchObject({
    currentUser:current(),data:{users:profiles(),transactions:ledger}
  });
});

it.each(['user','all'])('preserves modules and wallet opening through a sealed %s backup and restore',async scope=>{
  await saveFinanceModule(owner,'tax',0,{note:'saved'});
  const rewardAssets={accounts:[{accountId:'cc',unit:'UR',opening:{date:'2026-01-01',amount:5000},
    member:{code:'ur',last4:'1234'}}],changes:[],vouchers:[]};
  await db.profile.updateSettings(owner,()=>({rewardAssets}));
  await saveFinanceModule(owner,'planner',0,plan('v1'));
  const snapshot=current();
  const payload=scope==='user'?db.createUserBackupPayload(owner):db.createFullBackupPayload();
  const backup=await sealBackup(payload,'test');
  await verifyBackup(backup,{requireSeal:true});
  expect(backup.data.users).toHaveLength(scope==='user'?1:2);
  await saveFinanceModule(owner,'tax',1,{note:'changed'});
  await db.restore(backup);
  expect(current().financeModules).toEqual(snapshot.financeModules);
  expect(current().rewardAssets).toEqual(rewardAssets);
  expect(profileOf(current(),nodeId)?.opened).toBe('2025-05-02');
  expect(profiles().find(p=>p.id===owner)).toEqual(current());
  expect(profiles().find(p=>p.id===other.id)).toEqual(other);
  expect(JSON.parse(localStorage.getItem('chronos_transactions')!)).toEqual([expect.objectContaining(ledger[0])]);
  await saveFinanceModule(owner,'tax',1,{note:'after restore'});
  expect(current().financeModules?.tax?.revision).toBe(2);
});
