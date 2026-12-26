import {it,expect,vi} from 'vitest';
import {installDeviceSync} from './device-sync-ipc.cjs';
const credentials={account:'测试+user@example.invalid',password:crypto.randomUUID()};

function fixture(){
  let owner='a',locked=false;
  const channels=new Map<string,Function>();
  const command=vi.fn(async():Promise<Record<string,unknown>>=>({enabled:false,loggedIn:false}));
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
  f.command.mockResolvedValueOnce({loggedIn:true,enabled:true});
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
  f.command.mockResolvedValue({enabled:false,loggedIn:false,accountId:'bound',account:credentials.account});
  await expect(f.call('create',input)).rejects.toThrow();
  await expect(f.call('join',{...input,account:'other-profile',key:'fixture'})).rejects.toThrow();
  for (const action of ['exchange','finish','export-key','configure'])
    await expect(f.call(action,{automatic:true})).rejects.toThrow();
  await f.call('join',{...input,account:credentials.account.toUpperCase(),key:'fixture'});
  expect(f.command).toHaveBeenLastCalledWith('a','join',{...input,key:'fixture'});
});

it('discards pending authorization after a lock or profile transition even if the id is reused',async()=>{
  const f=fixture();
  f.select.mockImplementationOnce(async()=>{f.reset();return '/fixture/target';});
  await expect(f.pick()).rejects.toThrow();
  const plan=await f.call('restore-plan',{ids:['a']});
  f.reset();
  await expect(f.call('forget',plan)).rejects.toThrow();
  f.command.mockResolvedValueOnce({enabled:true,loggedIn:true});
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
