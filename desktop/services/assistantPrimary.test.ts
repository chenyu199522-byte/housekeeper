import {randomUUID} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {executeAssistantCommand} from './assistantEntryBridge';

const owner='synthetic-primary-owner', local='a'.repeat(32), mac='b'.repeat(32), space='c'.repeat(32);
const old='d'.repeat(64), next='e'.repeat(64);
const call=(primary?:any,expectedUserId=owner,origin:'external'|'local'='external')=>
  executeAssistantCommand(owner,{version:1,action:'primary',id:randomUUID(),
    expiresAt:new Date(Date.now()+60000).toISOString(),payload:{expectedUserId,primary}},undefined,origin);
const command=vi.fn();
beforeEach(()=>{
  localStorage.setItem('chronos_current_user',JSON.stringify({id:owner,username:'demo'}));
  vi.stubGlobal('katanos',{deviceSync:command});
});
afterEach(()=>{localStorage.clear();vi.unstubAllGlobals();command.mockReset()});

it('keeps an unpaired preference local and rechecks the profile before reporting it',async()=>{
  let preferred=false;
  command.mockImplementation(async(id,action,p)=>{
    expect(id).toBe(owner);
    if(action==='local-primary')preferred=p.localPrimary;
    else expect(action).toBe('status');
    return {localPrimary:preferred,enabled:false,loggedIn:false};
  });
  const selection={space:'local',revision:'local-off',target:'self',confirm:true};
  await expect(call(selection,'another')).rejects.toThrow();
  await expect(call(selection,owner,'local')).rejects.toThrow();
  await expect(call({...selection,confirm:false})).rejects.toThrow();
  await expect(call(selection)).resolves.toMatchObject({paired:false,localPrimary:true,route:{execution:'local',recorded:false}});
  await expect(call({...selection,target:'off'})).rejects.toThrow();
  await expect(call()).resolves.toMatchObject({priority:{revision:'local-on'}});
});
it('uses the exact same device IDs and preference as the control in settings',async()=>{
  let changed=false;
  command.mockImplementation(async(_id,action,p)=>{
    if(action==='status')return {enabled:true,loggedIn:true,automatic:true,scope:'finance',
      deviceId:local,spaceId:space,accountId:'demo',folder:'PRIVATE',account:'PRIVATE'};
    if(action==='priority'){
      expect(p).toEqual({accountId:'demo',spaceId:space,deviceId:mac,localDeviceId:local,revision:old,confirm:true});
      changed=true;
    }else expect(action).toBe('devices');
    return {deviceId:local,devices:[local,mac],deviceKinds:{[local]:'windows',[mac]:'mac'},
      priority:{deviceId:changed?mac:local,conflicts:0,revision:changed?next:old}};
  });
  const selection={space,revision:old,target:mac,confirm:true};
  await expect(call({...selection,space:local})).rejects.toThrow();
  await expect(call({...selection,target:'nonmember'})).rejects.toThrow();
  expect(changed).toBe(false);
  const saved=await call(selection);
  expect(saved).toMatchObject({paired:true,priority:{revision:next},route:{execution:'remote',kind:'mac',recorded:false}});
  expect(JSON.stringify(saved)).not.toContain('PRIVATE');
  await expect(call(selection)).rejects.toThrow();
});
