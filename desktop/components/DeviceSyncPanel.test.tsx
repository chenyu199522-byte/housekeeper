import React from 'react';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import DeviceSyncPanel from './DeviceSyncPanel';
import {runSync} from '../services/syncReplica';
import {changeSync,deviceSyncBusy,exclusiveProfileOperation,scheduleDeviceSync,type SyncStatus} from '../services/deviceSync';

const owner=vi.hoisted(()=>({id:'a'}));
vi.mock('../services/db',()=>({db:{profile:{getCurrentUser:()=>owner}}}));
vi.mock('../services/syncReplica',()=>({runSync:vi.fn()}));
const folder='/Users/fixture/Shared folder';
const secret='fixture-pairing-value';
const account='测试.example+1@example.invalid';
const password=crypto.randomUUID();
let state:SyncStatus;
const command=vi.fn(async (id:string,action:string,payload?:any)=>{
  expect(id).toBe('a');
  if (action==='create'||action==='join') state={enabled:true,loggedIn:true,scope:payload.scope,account:payload.account,accountId:'linked',folder,automatic:payload.automatic};
  if (action==='configure') state={...state,automatic:payload.automatic};
  if (action==='disable') state={enabled:false,automatic:false,loggedIn:false,account,accountId:'linked',scope:state.scope};
  return action==='create'||action==='export-key'?{...state,key:secret}:state;
});
const native={deviceSync:command,chooseSyncFolder:vi.fn(async()=>folder)};
beforeEach(()=>{
  owner.id='a';
  state={enabled:false,loggedIn:false,automatic:false};
  vi.stubGlobal('katanos',native);
  Object.defineProperties(HTMLDialogElement.prototype,{
    showModal:{configurable:true,value(){this.open=true;}},
    close:{configurable:true,value(){this.open=false;}},
  });
  vi.mocked(runSync).mockImplementation(async()=>state);
});
afterEach(()=>{
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('creates only on confirmation, hides the new key and keeps the schedule opt-in',async()=>{
  const view=render(<DeviceSyncPanel userId="a" lang="en"/>);
  fireEvent.click(await screen.findByRole('button',{name:'Create sync account'}));
  const panel=within(screen.getByRole('dialog'));
  expect(command.mock.calls.map(r=>r[1])).toEqual(['status']);
  const confirm=panel.getByRole('button',{name:'Create sync account'}) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(panel.getByRole('button',{name:'Choose sync folder'}));
  await panel.findByText(folder);
  const accountField=panel.getByLabelText('Sync account');
  fireEvent.change(accountField,{target:{value:'ab'}});
  fireEvent.change(panel.getByLabelText('Sync password'),{target:{value:password}});
  fireEvent.change(panel.getByLabelText('Confirm password'),{target:{value:password+'!'}});
  expect(panel.getByRole('alert').textContent).toContain('do not match');
  fireEvent.change(panel.getByLabelText('Confirm password'),{target:{value:password}});
  expect(confirm.disabled).toBe(true);
  fireEvent.change(accountField,{target:{value:' '+account.toUpperCase()+' '}});
  expect(confirm.disabled).toBe(true);
  expect(panel.queryByRole('radio',{checked:true})).toBeNull();
  fireEvent.click(panel.getByRole('radio',{name:'Finance and work'}));
  fireEvent.click(confirm);
  const show=await screen.findByRole('button',{name:'Show key'});
  expect(command).toHaveBeenCalledWith('a','create',{folder,automatic:false,scope:'finance',account,password});
  expect(screen.getByText('Finance and work')).toBeTruthy();
  expect(runSync).not.toHaveBeenCalled();
  expect(screen.queryByText(secret)).toBeNull();
  fireEvent.click(show);
  await screen.findByText(secret);
  fireEvent.click(screen.getByRole('switch'));
  await waitFor(()=>expect(command).toHaveBeenCalledWith('a','configure',{automatic:true}));
  expect(screen.queryByText(secret)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Show key'}));
  await screen.findByText(secret);
  view.rerender(<DeviceSyncPanel userId="a" lang="en" locked/>);
  expect(screen.queryByText(secret)).toBeNull();
  expect(screen.queryByRole('button',{name:'Show key'})).toBeNull();
});

it('joins with a masked key, performs manual sync and can disable independently of backup',async()=>{
  render(<DeviceSyncPanel userId="a" lang="zh"/>);
  fireEvent.click(await screen.findByRole('button',{name:'登录并加入'}));
  const panel=within(screen.getByRole('dialog'));
  const field=panel.getByLabelText('配对密钥');
  expect(field.getAttribute('type')).toBe('password');
  fireEvent.change(field,{target:{value:' '+secret+' '}});
  fireEvent.change(panel.getByLabelText('同步账户'),{target:{value:account}});
  fireEvent.change(panel.getByLabelText('同步密码'),{target:{value:password}});
  fireEvent.click(panel.getByRole('button',{name:'选择同步文件夹'}));
  await panel.findByText(folder);
  expect(panel.queryByRole('radio',{checked:true})).toBeNull();
  expect((panel.getByRole('button',{name:'登录并加入'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(panel.getByRole('radio',{name:'日记与心情'}));
  fireEvent.click(panel.getByRole('button',{name:'登录并加入'}));
  const manual=await screen.findByRole('button',{name:'立即同步'});
  expect(command).toHaveBeenCalledWith('a','join',{folder,key:secret,automatic:false,scope:'journal',account,password});
  fireEvent.click(manual);
  await waitFor(()=>expect(runSync).toHaveBeenCalledWith('a',expect.any(Function),true,false));
  fireEvent.click(screen.getByRole('button',{name:'停用并退出'}));
  expect(screen.getByText(/请先保存配对密钥/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'确认退出'}));
  await screen.findByText('已退出');
  expect(command).toHaveBeenCalledWith('a','disable',undefined);
  expect(screen.queryByRole('button',{name:'显示密钥'})).toBeNull();
  expect(screen.queryByRole('button',{name:'创建同步账户'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'登录并加入'}));
  const linked=screen.getByLabelText('同步账户') as HTMLInputElement;
  expect(linked.value).toBe(account);
  expect(linked.readOnly).toBe(true);
  expect(screen.queryByRole('radio',{checked:true})).toBeNull();
  expect((screen.getByRole('radio',{name:'全部支持的模块'}) as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole('radio',{name:'日记与心情'}) as HTMLInputElement).disabled).toBe(false);
  expect((screen.getByLabelText('同步密码') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('配对密钥') as HTMLInputElement).value).toBe('');
});

it('requires explicit all-module confirmation before resuming a legacy space and clears a canceled choice',async()=>{
  state={enabled:false,loggedIn:false,automatic:false,account,accountId:'old',needsScope:true,canExportKey:true,folder};
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  await screen.findByText('Paused');
  expect(screen.queryByRole('button',{name:'Sync now'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Create sync account'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Show key'}));
  await screen.findByText(secret);
  const open=()=>fireEvent.click(screen.getByRole('button',{name:'Sign in and join'}));
  open();
  expect(screen.queryByText(secret)).toBeNull();
  for(const name of ['Finance and work','Journal and moods']){
    expect((screen.getByRole('radio',{name}) as HTMLInputElement).disabled).toBe(true);
  }
  const select=()=>fireEvent.click(screen.getByRole('radio',{name:'All supported modules'}));
  select();
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  open();
  const panel=within(screen.getByRole('dialog'));
  expect(panel.queryByRole('radio',{checked:true})).toBeNull();
  fireEvent.change(panel.getByLabelText('Sync password'),{target:{value:password}});
  fireEvent.change(panel.getByLabelText('Pairing key'),{target:{value:secret}});
  fireEvent.click(panel.getByRole('button',{name:'Choose sync folder'}));
  await panel.findByText(folder);
  const confirm=panel.getByRole('button',{name:'Sign in and join'}) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  select();
  fireEvent.click(confirm);
  await screen.findByRole('button',{name:'Sync now'});
  expect(command).toHaveBeenCalledWith('a','join',{folder,key:secret,automatic:false,scope:'all',account,password});
  expect(runSync).not.toHaveBeenCalled();
});

it('requires reviewing the conflicting records and confirming before local resolution',async()=>{
  state={enabled:true,loggedIn:true,scope:'all',automatic:false,folder,conflicts:1,details:['c/todos/note']};
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  const choose=await screen.findByRole('button',{name:'Use this device’s version'});
  fireEvent.click(choose);
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText(/note/)).toBeTruthy();
  fireEvent.click(dialog.getByRole('button',{name:'Cancel'}));
  expect(runSync).not.toHaveBeenCalled();
  fireEvent.click(choose);
  fireEvent.click(screen.getByRole('button',{name:'Confirm local version'}));
  await waitFor(()=>expect(runSync).toHaveBeenCalledWith('a',expect.any(Function),true,true));
});

it('never invokes desktop sync in isolated demo mode',()=>{
  vi.stubGlobal('katanos',{...native,demoMode:true});
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  expect(scheduleDeviceSync('a')).toBeUndefined();
  expect(command).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
});

it('runs an overdue schedule once, sleeps until due again, and respects cleanup',async()=>{
  vi.useFakeTimers();
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder};
  vi.mocked(runSync).mockImplementation(async()=>{
    state={...state,nextDue:new Date(Date.now()+86400000).toISOString()};
    return state;
  });
  const stop=scheduleDeviceSync('a')!;
  try {
    await vi.advanceTimersByTimeAsync(3500);
    expect(runSync).toHaveBeenCalledWith('a',expect.any(Function),false,false);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(86390000);
    expect(runSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(11000);
    expect(runSync).toHaveBeenCalledTimes(2);
  } finally { stop(); }
  await vi.advanceTimersByTimeAsync(86400000);
  expect(runSync).toHaveBeenCalledTimes(2);
});

it.each([{loggedIn:false,scope:'all' as const},{loggedIn:true},{loggedIn:true,scope:'all' as const,needsScope:true}])(
  'does not sync a signed-out or unconfirmed profile %j',async flags=>{
  vi.useFakeTimers();
  state={enabled:true,automatic:true,folder,...flags};
  const stop=scheduleDeviceSync('a')!;
  try {
    await vi.advanceTimersByTimeAsync(4000);
    expect(runSync).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(86400000);
    expect(runSync).not.toHaveBeenCalled();
  } finally {stop();}
});

it('rechecks the active profile after a delayed automatic status read',async()=>{
  vi.useFakeTimers();
  let accept!:(result:SyncStatus)=>void;
  command.mockImplementationOnce(()=>new Promise<SyncStatus>(done=>{accept=done;}));
  const stop=scheduleDeviceSync('a')!;
  try {
    await vi.advanceTimersByTimeAsync(3100);
    expect(command).toHaveBeenCalledWith('a','status',undefined);
    owner.id='new';
    accept({enabled:true,loggedIn:true,scope:'journal',automatic:true,folder});
    await vi.advanceTimersByTimeAsync(1500);
    expect(runSync).not.toHaveBeenCalled();
  } finally {stop();}
});

it('prevents overlapping restore and sync, and rechecks owner on async profile changes',async()=>{
  let release!:()=>void;
  const restore=exclusiveProfileOperation(()=>new Promise<void>(done=>{release=done;}));
  expect(deviceSyncBusy()).toBe(true);
  await expect(changeSync('a','sync')).rejects.toThrow();
  release();await restore;
  owner.id='another';
  await expect(changeSync('a','sync')).rejects.toThrow();
  expect(runSync).not.toHaveBeenCalled();
  expect(command).not.toHaveBeenCalled();
  expect(deviceSyncBusy()).toBe(false);
});
