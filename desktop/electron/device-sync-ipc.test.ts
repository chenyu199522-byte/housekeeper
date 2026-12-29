import {it,expect,vi} from 'vitest';
import {mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {installDeviceSync} from './device-sync-ipc.cjs';
import {createSyncStore} from './sync-files.cjs';
const credentials={account:'测试+user@example.invalid',password:crypto.randomUUID(),scope:'finance'};

function fixture(){
  let owner='a',locked=false;
  const channels=new Map<string,Function>();
  const command=vi.fn(async(_user:string,_action:string,_payload?:unknown):Promise<Record<string,unknown>>=>({enabled:false,loggedIn:false}));
  const select=vi.fn(async()=>'/fixture/target');
  const resolveFolder=vi.fn(async (path:string)=>path);
  const reset=installDeviceSync({
    ipcMain:{handle:(name:string,fn:Function)=>channels.set(name,fn)},
    authorize:(id:string)=>{if(locked||owner!==id)throw Error('Inactive');},
    select,resolveFolder,store:{command}
  });
  return {
    command,select,resolveFolder,
    pick:()=>channels.get('katanos:chooseSyncFolder')!({},owner),
    call:(action:string,payload?:unknown)=>channels.get('katanos:deviceSync')!({},owner,action,payload),
    owner:(id:string)=>{owner=id;reset();},
    reset,lock:()=>{locked=true;reset();},
  };
}

it('requires a fresh native folder selection from the same active profile',async()=>{
  const f=fixture();
  const options={folder:'/fixture/target',automatic:false,...credentials};
  await expect(f.call('create',options)).rejects.toThrow();
  expect(await f.pick()).toBe(options.folder);
  f.owner('b');
  await expect(f.call('create',options)).rejects.toThrow();
  f.owner('a');
  await expect(f.call('create',options)).rejects.toThrow();
  await f.pick();
  await expect(f.call('create',{...options,folder:'/an/old/backup'})).rejects.toThrow();
  f.resolveFolder.mockResolvedValueOnce('/different');
  await expect(f.call('create',options)).rejects.toThrow();
  await f.call('create',{...options,key:'ignored'});
  expect(f.command).toHaveBeenCalledWith('a','create',options);
  await expect(f.call('join',{...options,key:'another'})).rejects.toThrow();
  expect(f.command).toHaveBeenCalledTimes(2);
});

it('checks lock state before and after key access and rejects unknown commands',async()=>{
  const f=fixture();
  await expect(f.call('unknown')).rejects.toThrow();
  await expect(f.call('configure',{automatic:'yes'})).rejects.toThrow();
  f.command.mockResolvedValueOnce({loggedIn:true,enabled:true,scope:'finance'});
  f.command.mockImplementationOnce(async()=>{f.lock();return {enabled:true,key:'fixture-only'};});
  await expect(f.call('export-key')).rejects.toThrow();
  await expect(f.pick()).rejects.toThrow();
  await expect(f.call('exchange')).rejects.toThrow();
  expect(f.command).toHaveBeenCalledTimes(2);
  expect(f.select).not.toHaveBeenCalled();
});

it('requires valid credentials and a key for joining and never exposes a key while signed out',async()=>{
  const f=fixture();
  const input={folder:await f.pick(),automatic:false,...credentials};
  for (const bad of [{account:'ab'},{account:'a/b'},{account:'n'.repeat(81)},
                     {password:' '.repeat(20)},{password:'x'.repeat(11)},{password:'x'.repeat(129)}])
    await expect(f.call('create',{...input,...bad})).rejects.toThrow();
  await expect(f.call('join',input)).rejects.toThrow();
  expect(f.command).not.toHaveBeenCalled();
  f.command.mockResolvedValue({enabled:false,loggedIn:false,accountId:'bound',account:credentials.account,scope:'finance'});
  await expect(f.call('create',input)).rejects.toThrow();
  await expect(f.call('join',{...input,account:'other-profile',key:'fixture'})).rejects.toThrow();
  await expect(f.call('join',{...input,scope:'journal',key:'fixture'})).rejects.toThrow();
  for (const action of ['exchange','finish','export-key','configure'])
    await expect(f.call(action,{automatic:true})).rejects.toThrow();
  await f.call('join',{...input,account:credentials.account.toUpperCase(),key:'fixture'});
  expect(f.command).toHaveBeenLastCalledWith('a','join',{...input,key:'fixture'});
});

it('requires explicit scopes at the IPC boundary and never changes scope with the timer',async()=>{
  const f=fixture();
  const input={folder:await f.pick(),automatic:false,...credentials,key:'test'};
  for(const action of ['create','join']){
    for(const scope of [undefined,null,'','ALL','work',false,['finance']])
      await expect(f.call(action,{...input,scope})).rejects.toThrow('scope');
  }
  expect(f.command).not.toHaveBeenCalled();
  f.command.mockResolvedValue({enabled:true,loggedIn:true,scope:'journal'});
  await expect(f.call('configure',{automatic:true,scope:'finance'})).rejects.toThrow('scope');
  for(const scope of [undefined,'finance','all'])
    await expect(f.call('exchange',{scope,records:[]})).rejects.toThrow('scope');
  await f.call('exchange',{scope:'journal',records:[]});
  expect(f.command).toHaveBeenLastCalledWith('a','exchange',{scope:'journal',records:[]});
  await f.call('configure',{automatic:true});
  expect(f.command).toHaveBeenLastCalledWith('a','configure',{automatic:true});
});

it('limits a local-only choice to an active unpaired profile',async()=>{
  const f=fixture(),choice={localPrimary:true,confirm:true};
  for(const diff of [{confirm:false},{localPrimary:1},{localPrimary:undefined}])
    await expect(f.call('local-primary',{...choice,...diff})).rejects.toThrow();
  for(const state of [{accountId:'bound'},{spaceId:'known'},{loggedIn:true},{mirror:true},{needsScope:true}]){
    f.command.mockResolvedValueOnce(state);
    await expect(f.call('local-primary',choice)).rejects.toThrow();
  }
  await f.call('local-primary',{...choice,automatic:true});
  expect(f.command).toHaveBeenLastCalledWith('a','local-primary',choice);
  f.lock();
  await expect(f.call('local-primary',choice)).rejects.toThrow();
  expect(f.command.mock.calls.filter(([,action])=>action==='local-primary')).toHaveLength(1);
});

it('binds the primary ledger to the active paired profile and requires an explicit, versioned choice',async()=>{
  const f=fixture();
  const binding={accountId:'a'.repeat(64),spaceId:'b'.repeat(32),localDeviceId:'c'.repeat(32)};
  const paired={...binding,deviceId:binding.localDeviceId,enabled:true,loggedIn:true,scope:'finance'};
  const selection={deviceId:'d'.repeat(32),revision:'e'.repeat(64),confirm:true};
  const payload={...binding,...selection};
  f.command.mockResolvedValue(paired);
  await f.call('devices',binding);
  expect(f.command).toHaveBeenLastCalledWith('a','devices',{});
  for(const diff of [{accountId:'x'},{spaceId:'other'},{localDeviceId:'old'},{revision:''},{revision:undefined},
    {deviceId:'self'},{deviceId:null},{confirm:false},{confirm:1}])
    await expect(f.call('priority',{...payload,...diff})).rejects.toThrow();
  await f.call('priority',{...payload,folder:'ignored'});
  expect(f.command).toHaveBeenLastCalledWith('a','priority',selection);
  for(const diff of [{mirror:true},{enabled:false},{loggedIn:false},{needsScope:true}]){
    f.command.mockResolvedValue({...paired,...diff});
    await expect(f.call('devices',binding)).rejects.toThrow();
    await expect(f.call('priority',payload)).rejects.toThrow();
  }
  f.command.mockImplementationOnce(async()=>{f.owner('b');return paired;});
  await expect(f.call('priority',payload)).rejects.toThrow();
  expect(f.command.mock.calls.filter(([,action])=>action==='priority')).toHaveLength(1);
});

it('joins a one-way space only as receiver and forwards only the current replacement decision',async()=>{
  const f=fixture();
  const options={...credentials,folder:await f.pick(),automatic:true,key:'HKM1-simulated',mirror:true};
  await expect(f.call('create',options)).rejects.toThrow();
  await expect(f.call('join',{...options,key:'HK1-duplex'})).rejects.toThrow();
  await expect(f.call('join',{...options,mirror:undefined})).rejects.toThrow();
  await f.call('join',{...options,role:'publisher',mirrorReviewId:'ignored'});
  expect(f.command).toHaveBeenLastCalledWith('a','join',options);
  const receiver={enabled:true,loggedIn:true,scope:'finance',mirror:true,role:'receiver',
    localReview:{reviewId:'a'.repeat(64),count:3,generation:11}};
  f.command.mockResolvedValue(receiver);
  const exchange={scope:'finance',records:[],resolveLocal:false};
  await expect(f.call('configure',{automatic:true,mirror:true})).rejects.toThrow();
  await expect(f.call('exchange',{...exchange,resolveLocal:true})).rejects.toThrow();
  await expect(f.call('exchange',{...exchange,mirrorReviewId:'b'.repeat(64)})).rejects.toThrow();
  await f.call('exchange',exchange);
  expect(f.command).toHaveBeenLastCalledWith('a','exchange',exchange);
  const approved={...exchange,mirrorReviewId:receiver.localReview.reviewId};
  await f.call('exchange',approved);
  expect(f.command).toHaveBeenLastCalledWith('a','exchange',approved);
  f.command.mockResolvedValue({...receiver,role:'publisher'});
  await expect(f.call('exchange',exchange)).rejects.toThrow();
});

it('pauses legacy spaces until an explicit full rejoin, allowing key recovery only with permission',async()=>{
  const f=fixture();
  const legacy={enabled:false,loggedIn:false,needsScope:true,accountId:'bound',account:credentials.account};
  const input={folder:await f.pick(),automatic:false,...credentials,key:'test'};
  f.command.mockResolvedValue(legacy);
  await expect(f.call('export-key')).rejects.toThrow();
  f.command.mockResolvedValue({...legacy,canExportKey:true});
  await f.call('export-key');
  expect(f.command).toHaveBeenLastCalledWith('a','export-key',undefined);
  await expect(f.call('exchange',{scope:'all',records:[]})).rejects.toThrow();
  await expect(f.call('configure',{automatic:true})).rejects.toThrow();
  await expect(f.call('create',{...input,scope:'all'})).rejects.toThrow();
  for(const scope of ['journal','finance'])await expect(f.call('join',{...input,scope})).rejects.toThrow('scope');
  await f.call('join',{...input,scope:'all'});
  expect(f.command).toHaveBeenLastCalledWith('a','join',{...input,scope:'all'});
});

it('discards pending authorization after a lock or profile transition even if the id is reused',async()=>{
  const f=fixture();
  f.select.mockImplementationOnce(async()=>{f.reset();return '/fixture/target';});
  await expect(f.pick()).rejects.toThrow();
  const plan=await f.call('restore-plan',{ids:['a']});
  f.reset();
  await expect(f.call('forget',plan)).rejects.toThrow();
  f.command.mockResolvedValueOnce({enabled:true,loggedIn:true,scope:'finance'});
  f.command.mockImplementationOnce(async()=>{f.reset();return {key:'fixture-only'};});
  await expect(f.call('export-key')).rejects.toThrow();
});

it('only disconnects the reviewed profiles and rejects reused or stale decisions',async()=>{
  const f=fixture();
  const paired={enabled:false,spaceId:'one',folder:'private-folder',deviceId:'demo',key:'not-exported'};
  f.command.mockResolvedValue(paired);
  const plan=await f.call('restore-plan',{ids:['a','b','a']});
  expect(plan.paired).toEqual([{id:'a',folder:paired.folder},{id:'b',folder:paired.folder}]);
  await f.call('forget',{token:plan.token});
  expect(f.command).toHaveBeenCalledWith('a','forget');
  expect(f.command).toHaveBeenCalledWith('b','forget');
  await expect(f.call('forget',{token:plan.token})).rejects.toThrow();
  const stale=await f.call('restore-plan',{ids:['a']});
  f.command.mockResolvedValue({enabled:false});
  await expect(f.call('forget',{token:stale.token})).rejects.toThrow();
});

it('pairs two isolated IPC clients with the real store and exchanges only the confirmed journal scope',async()=>{
  const tmp=await realpath(tmpdir());
  const base=await mkdtemp(join(tmp,'hk-sync-ipc-'));
  try{
    const folder=join(base,'shared');
    await mkdir(folder);
    const device=async(id:string)=>{
      const root=join(base,id);
      await mkdir(root);
      const ipc=new Map<string,Function>();
      installDeviceSync({ipcMain:{handle:(name:string,fn:Function)=>ipc.set(name,fn)},
        store:createSyncStore({root,safeStorage:undefined}),authorize:(owner:string)=>expect(owner).toBe(id),
        resolveFolder:realpath,select:async()=>folder});
      expect(await ipc.get('katanos:chooseSyncFolder')!({},id)).toBe(folder);
      return (action:string,payload?:unknown)=>ipc.get('katanos:deviceSync')!({},id,action,payload);
    };
    const a=await device('one'),b=await device('two');
    const options={...credentials,folder,scope:'journal',automatic:false};
    for(const current of [a,b]){
      expect((await current('status')).localPrimary).toBe(false);
      await current('local-primary',{confirm:true,localPrimary:true});
      expect(await current('status')).toMatchObject({localPrimary:true,enabled:false,loggedIn:false});
    }
    const created=await a('create',options);
    expect(created).toMatchObject({scope:'journal',loggedIn:true,protocol:2});
    expect(created).not.toHaveProperty('key');
    const {key}=await a('export-key');
    await expect(b('join',{...options,key,scope:'finance'})).rejects.toThrow(/scope/);
    expect((await b('status')).enabled).toBe(false);
    const joined=await b('join',{...options,key});
    expect(joined.scope).toBe('journal');
    const link={accountId:created.accountId,spaceId:created.spaceId};
    const fromA={...link,localDeviceId:created.deviceId},fromB={...link,localDeviceId:joined.deviceId};
    const {priority}=await a('devices',fromA);
    expect(priority.deviceId).toBe(created.deviceId);
    expect((await b('devices',fromB)).priority).toEqual(priority);
    const moved=await b('priority',{...fromB,confirm:true,revision:priority.revision,deviceId:joined.deviceId});
    expect((await a('devices',fromA)).priority).toEqual(moved.priority);
    expect(moved.priority.deviceId).toBe(joined.deviceId);
    await expect(a('priority',{...fromA,confirm:true,revision:priority.revision,deviceId:created.deviceId})).rejects.toThrow();
    const selected=await a('priority',{...fromA,confirm:true,revision:moved.priority.revision,deviceId:created.deviceId});
    expect(selected.priority.deviceId).toBe(created.deviceId);
    expect((await b('devices',fromB)).priority).toEqual(selected.priority);
    await expect(a('exchange',{scope:'journal',records:[['p/currency','USD']]})).rejects.toThrow();
    const records=[['c/journal/test',{id:'test',text:'隔离测试'}]];
    const sent=await a('exchange',{scope:'journal',records});
    await a('finish',{token:sent.token});
    const reply=await b('exchange',{scope:'journal',records:[]});
    expect(reply.changes).toEqual(records);
    expect(await b('finish',{token:reply.token})).toMatchObject({scope:'journal',received:1});
    expect((await b('disable')).scope).toBe('journal');
  }finally{
    expect(dirname(base)).toBe(tmp);
    expect(basename(base)).toMatch(/^hk-sync-ipc-/);
    await rm(base,{recursive:true,force:true,maxRetries:3});
  }
});

it('receives an isolated Dot snapshot, pauses on local-only edits and refuses superseded approvals',async()=>{
  const tmp=await realpath(tmpdir());
  const base=await mkdtemp(join(tmp,'hk-dot-ipc-'));
  try{
    const folder=join(base,'private'),dotHome=join(base,'dot'),desktopHome=join(base,'desktop');
    for(const dir of [folder,dotHome,desktopHome])await mkdir(dir);
    const dot=createSyncStore({root:dotHome,safeStorage:undefined});
    const options={...credentials,folder,scope:'journal',mirror:true,automatic:true};
    const {key}=await dot.command('dot','create',options);
    const ipc=new Map<string,Function>();
    installDeviceSync({ipcMain:{handle:(name:string,fn:Function)=>ipc.set(name,fn)},
      store:createSyncStore({root:desktopHome,safeStorage:undefined}),authorize:(owner:string)=>expect(owner).toBe('desktop'),
      resolveFolder:realpath,select:async()=>folder});
    const call=(action:string,payload?:unknown)=>ipc.get('katanos:deviceSync')!({},'desktop',action,payload);
    await ipc.get('katanos:chooseSyncFolder')!({},'desktop');
    expect(await call('join',{...options,key})).toMatchObject({mirror:true,role:'receiver',automatic:true});
    const publish=async(text:string)=>{
      const records=[['c/journal/example',{id:'example',text}]];
      const sent=await dot.command('dot','exchange',{scope:'journal',records});
      await dot.command('dot','finish',{token:sent.token});
      return records;
    };
    const receive=async(records:unknown[],mirrorReviewId?:string)=>{
      const reply=await call('exchange',{scope:'journal',records,mirrorReviewId,resolveLocal:false,mirrorDefaults:[]});
      const status=await call('finish',{token:reply.token});
      expect(status.sent).toBe(0);
      return {changes:reply.changes,status};
    };
    expect((await receive([])).status.waiting).toBe(true);
    const first=await publish('cloud one');
    expect((await receive([])).changes).toEqual(first);
    const local=[['c/journal/example',{id:'example',text:'desktop only'}]];
    const held=await receive(local);
    expect(held.changes).toEqual([]);
    expect(held.status.localReview).toMatchObject({count:1,generation:1});
    const second=await publish('cloud two');
    await expect(receive(local,held.status.localReview.reviewId)).rejects.toThrow();
    const changed=await receive(local);
    expect(changed.changes).toEqual([]);
    expect(changed.status.localReview.reviewId).not.toBe(held.status.localReview.reviewId);
    const confirmed=await receive(local,changed.status.localReview.reviewId);
    expect(confirmed.changes).toEqual(second);
    expect(confirmed.status.generation).toBe(2);
    expect(confirmed.status.localReview).toBeUndefined();
    expect((await receive(second)).changes).toEqual([]);
  }finally{
    expect(dirname(base)).toBe(tmp);
    expect(basename(base)).toMatch(/^hk-dot-ipc-/);
    await rm(base,{recursive:true,force:true,maxRetries:3});
  }
});
