import React from 'react';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import DeviceSyncPanel from './DeviceSyncPanel';
import {runSync} from '../services/syncReplica';
import {changeSync,deviceSyncBusy,exclusiveProfileOperation,scheduleDeviceSync,type SyncDevices,type SyncStatus} from '../services/deviceSync';

const owner=vi.hoisted(()=>({id:'a',username:'Fixture.User'}));
vi.mock('../services/db',()=>({db:{profile:{getCurrentUser:()=>owner}}}));
vi.mock('../services/syncReplica',()=>({runSync:vi.fn()}));
const folder='/Users/fixture/Shared folder';
const secret='fixture-pairing-value';
const account='测试.example+1@example.invalid';
const password=crypto.randomUUID();
let state:SyncStatus;
const command=vi.fn(async (id:string,action:string,payload?:any):Promise<SyncStatus|SyncDevices|(SyncStatus&{key:string})>=>{
  expect(id).toBe('a');
  if (action==='create'||action==='join') state={enabled:true,loggedIn:true,scope:payload.scope,account:payload.account,accountId:'linked',folder,automatic:payload.automatic,
    ...(payload.mirror?{mirror:true,role:'receiver' as const,generation:0}:{})};
  if (action==='configure') state={...state,automatic:payload.automatic};
  if (action==='local-primary') state={...state,localPrimary:payload.localPrimary};
  if (action==='disable') state={enabled:false,automatic:false,loggedIn:false,account,accountId:'linked',scope:state.scope,
    mirror:state.mirror,role:state.role};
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
  await screen.findByText(/Choose Receive from Dot for one-way updates/);
  fireEvent.click(await screen.findByRole('button',{name:'Create sync account'}));
  const panel=within(screen.getByRole('dialog'));
  expect(command.mock.calls.map(r=>r[1])).toEqual(['status']);
  const confirm=panel.getByRole('button',{name:'Create sync account'}) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(panel.getByRole('button',{name:'Choose sync folder'}));
  await panel.findByText(folder);
  const accountField=panel.getByLabelText('Sync account');
  expect((accountField as HTMLInputElement).value).toBe(owner.username);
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
  await screen.findByText(/以 Dot 为准，选“从 Dot 接收”/);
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

const mirrorKey='HKM1-'+secret;
async function prepareReceiver(automatic=false){
  fireEvent.click(await screen.findByRole('button',{name:'从 Dot 接收'}));
  const panel=within(screen.getByRole('dialog'));
  const confirm=panel.getByRole('button',{name:'仅配对'}) as HTMLButtonElement;
  const toggle=panel.getByRole('switch',{name:'自动接收',checked:false});
  expect(panel.getByText(/仅配对，不读取或更改账本/)).toBeTruthy();
  expect(panel.getByText(/自动发送由 Dot 控制.*只在你说“同步”时发送/)).toBeTruthy();
  fireEvent.change(panel.getByLabelText('同步账户'),{target:{value:account}});
  fireEvent.change(panel.getByLabelText('同步密码'),{target:{value:password}});
  fireEvent.change(panel.getByLabelText('配对密钥'),{target:{value:' '+mirrorKey+' '}});
  fireEvent.click(panel.getByRole('button',{name:'选择同步文件夹'}));
  await panel.findByText(folder);
  expect(confirm.disabled).toBe(true);
  expect(panel.queryByRole('radio',{checked:true})).toBeNull();
  fireEvent.click(panel.getByRole('radio',{name:'财务与工作'}));
  expect(panel.getByText(/Dot 将覆盖本机的「财务与工作」记录/)).toBeTruthy();
  expect(panel.getByText(/本机修改不上传，设备设置和范围外数据不变/)).toBeTruthy();
  expect(panel.queryByText(/24 小时/)).toBeNull();
  if (automatic) {
    fireEvent.click(toggle);
    expect(panel.getByRole('button',{name:'确认并接收'})).toBe(confirm);
    expect(panel.getByText(/配对后立即接收一次/)).toBeTruthy();
  }
  expect(command.mock.calls.every(c=>c[1]==='status')).toBe(true);
  expect(runSync).not.toHaveBeenCalled();
  return confirm;
}

it('pairs without reading records by default and receives once on explicit manual update',async()=>{
  const view=render(<DeviceSyncPanel userId="a" lang="zh"/>);
  fireEvent.click(await prepareReceiver());
  await screen.findByText('手动接收');
  expect(command.mock.calls.filter(c=>c[1]!=='status')).toEqual([
    ['a','join',{folder,account,password,scope:'finance',key:mirrorKey,mirror:true,automatic:false}]
  ]);
  expect(screen.getByText('尚未接收')).toBeTruthy();
  expect(screen.getByRole('switch',{name:'自动接收',checked:false})).toBeTruthy();
  expect(runSync).not.toHaveBeenCalled();
  view.unmount();
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  const update=await screen.findByRole('button',{name:'Update now'});
  expect(screen.getByRole('switch',{name:'Receive automatically',checked:false})).toBeTruthy();
  expect(runSync).not.toHaveBeenCalled();
  fireEvent.click(update);
  await waitFor(()=>expect(runSync).toHaveBeenCalledExactlyOnceWith('a',expect.any(Function),true,false));
  expect(state.automatic).toBe(false);
});

it('does not keep an unsaved automatic preference across pairing dialogs',async()=>{
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  const open=await screen.findByRole('button',{name:'Receive from Dot'});
  fireEvent.click(open);
  expect(screen.getByText(/Dot controls sending/)).toBeTruthy();
  fireEvent.click(screen.getByRole('switch',{name:'Receive automatically',checked:false}));
  expect(screen.getByRole('button',{name:'Confirm and receive'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  fireEvent.click(open);
  expect(screen.getByRole('switch',{name:'Receive automatically',checked:false})).toBeTruthy();
  expect(screen.getByRole('button',{name:'Pair only'})).toBeTruthy();
  expect(command.mock.calls.every(c=>c[1]==='status')).toBe(true);
});

it('joins Dot with explicit automatic reception, pulls immediately and keeps manual updates after pausing',async()=>{
  vi.mocked(runSync).mockImplementation(async()=>{
    state={...state,lastSuccess:'2026-12-22T12:30:00Z',lastReceivedAt:'2026-12-20T11:20:00Z',generation:14,received:3};
    return state;
  });
  render(<DeviceSyncPanel userId="a" lang="zh"/>);
  fireEvent.click(await prepareReceiver(true));
  const update=await screen.findByRole('button',{name:'立即更新'});
  expect(command).toHaveBeenCalledWith('a','join',{folder,account,password,scope:'finance',key:mirrorKey,mirror:true,automatic:true});
  expect(runSync).toHaveBeenCalledExactlyOnceWith('a',expect.any(Function),true,false);
  expect(screen.getByText('14')).toBeTruthy();
  expect(screen.getByText('上次更新')).toBeTruthy();
  expect(screen.getByText(new Date(state.lastReceivedAt!).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}))).toBeTruthy();
  expect(screen.queryByText(/发送|24 小时/)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('switch',{name:'自动接收'}));
  await screen.findByText('手动接收');
  expect(command).toHaveBeenCalledWith('a','configure',{automatic:false});
  fireEvent.click(update);
  await waitFor(()=>expect(runSync).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button',{name:'停用并退出'}));
  fireEvent.click(screen.getByRole('button',{name:'确认退出'}));
  await screen.findByText('已退出');
  expect(screen.queryByRole('button',{name:'登录并加入'})).toBeNull();
  expect(screen.getByRole('button',{name:'从 Dot 接收'})).toBeTruthy();
});

it('keeps local changes on hold and confirms only the current cloud replacement review',async()=>{
  const localReview={count:3,reviewId:'a'.repeat(64),generation:21};
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,mirror:true,role:'receiver',
    localReview,conflicts:1,details:['p/currency']};
  vi.mocked(runSync).mockImplementationOnce(async()=>{
    state={...state,localReview:undefined,conflicts:0,generation:21,received:3,lastSuccess:new Date().toISOString()};
    return state;
  });
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  expect((await screen.findByRole('alert')).textContent).toContain('3 local differences');
  expect(screen.queryByRole('button',{name:'Use this device’s version'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Keep for now'}));
  await screen.findByText(/Automatic updates are off.*Update now/);
  expect(command).toHaveBeenCalledWith('a','configure',{automatic:false});
  expect(screen.getByRole('switch',{checked:false})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Confirm cloud replacement'})).toBeNull();
  expect(runSync).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Review again'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm cloud replacement'}));
  await screen.findByText('21');
  expect(runSync).toHaveBeenCalledExactlyOnceWith('a',expect.any(Function),true,false,localReview.reviewId);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('persists Keep for now through reopening, reconnect and polling until a manual update',async()=>{
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,mirror:true,role:'receiver',
    localReview:{count:1,reviewId:'b'.repeat(64),generation:6}};
  const view=render(<DeviceSyncPanel userId="a" lang="zh"/>);
  fireEvent.click(await screen.findByRole('button',{name:'暂时保留'}));
  await screen.findByRole('button',{name:'重新核对'});
  view.unmount();
  render(<DeviceSyncPanel userId="a" lang="zh"/>);
  await screen.findByText(/自动接收已关闭.*立即更新.*重新开启自动接收/);
  expect(state.automatic).toBe(false);
  vi.useFakeTimers();
  const stop=scheduleDeviceSync('a')!;
  try {
    await vi.advanceTimersByTimeAsync(3100);
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(121000);
    expect(runSync).not.toHaveBeenCalled();
  } finally {stop();vi.useRealTimers();}
  fireEvent.click(screen.getByRole('button',{name:'立即更新'}));
  await waitFor(()=>expect(runSync).toHaveBeenCalledExactlyOnceWith('a',expect.any(Function),true,false));
  expect(state.automatic).toBe(false);
});

it.each(['rejected','still enabled'])('does not report a pause when configuration is %s',async outcome=>{
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,mirror:true,role:'receiver',
    localReview:{count:2,reviewId:'b'.repeat(64),generation:5}};
  render(<DeviceSyncPanel userId="a" lang="zh"/>);
  const keep=await screen.findByRole('button',{name:'暂时保留'});
  if (outcome==='rejected') command.mockRejectedValueOnce(Error('write failed'));
  else command.mockResolvedValueOnce(state);
  fireEvent.click(keep);
  await screen.findByText(/未能确认自动接收已关闭/);
  expect(screen.getByRole('switch',{checked:true})).toBeTruthy();
  expect(screen.getByText('待核对')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'重新核对'})).toBeNull();
  expect(screen.queryByText(/^自动接收已关闭/)).toBeNull();
  expect(runSync).not.toHaveBeenCalled();
  fireEvent.click(keep);
  await screen.findByRole('button',{name:'重新核对'});
  fireEvent.click(screen.getByRole('switch'));
  await screen.findByRole('button',{name:'暂时保留'});
  expect(state.automatic).toBe(true);
});

it('reports a partial pairing without retrying the password when the first pull fails',async()=>{
  vi.mocked(runSync).mockRejectedValueOnce(Error('folder offline'));
  render(<DeviceSyncPanel userId="a" lang="zh"/>);
  fireEvent.click(await prepareReceiver(true));
  await screen.findByText(/已连接，首次更新未完成/);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('尚未接收')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'立即更新'}));
  await waitFor(()=>expect(runSync).toHaveBeenCalledTimes(2));
  expect(command.mock.calls.filter(c=>c[1]==='join')).toHaveLength(1);
});

it('distinguishes a connected empty space from a received version',async()=>{
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,mirror:true,role:'receiver',
    waiting:true,generation:0,lastSuccess:new Date().toISOString()};
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  expect((await screen.findByRole('status')).textContent).toContain('Waiting for the first records');
  expect(screen.getByText('No updates yet')).toBeTruthy();
  expect(screen.queryByText(/Last success/)).toBeNull();
});

it.each(['zh','en'] as const)('explains folder delivery without implying a cloud login in %s',async lang=>{
  const en=lang==='en';
  render(<DeviceSyncPanel userId="a" lang={lang}/>);
  await screen.findByText(en?'Record with Dot':'由 Dot 记，电脑接收');
  expect(screen.getByText(en?'Edit on multiple devices':'多台设备都要编辑')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:en?'Receive from Dot':'从 Dot 接收'}));
  expect(screen.getByText(en?/Pairing does not connect a cloud drive/:/配对不会自动连接网盘/)).toBeTruthy();
  expect(command.mock.calls.every(([,op])=>op==='status')).toBe(true);
});

it.each(['zh','en'] as const)('limits no-change feedback to the local folder and clears it on error in %s',async lang=>{
  state={enabled:true,loggedIn:true,folder,scope:'finance',automatic:false,mirror:true,role:'receiver',
    received:0,generation:5,lastSuccess:new Date().toISOString()};
  render(<DeviceSyncPanel userId="a" lang={lang}/>);
  expect((await screen.findByRole('status')).textContent).toMatch(lang==='en'?/no new version in this folder/:/文件夹里没有新版本/);
  vi.mocked(runSync).mockRejectedValueOnce(Error('offline'));
  fireEvent.click(screen.getByRole('button',{name:lang==='en'?'Update now':'立即更新'}));
  await screen.findByRole('alert');
  expect(screen.queryByRole('status')).toBeNull();
});

it.each(['zh','en'])('remembers a local-only choice before pairing without starting sync in %s',async lang=>{
  const name=lang==='zh'?'优先使用此设备':'Prefer this device';
  const view=render(<DeviceSyncPanel userId="a" lang={lang}/>);
  const toggle=await screen.findByRole('switch',{name,checked:false});
  expect(screen.getByText(owner.username)).toBeTruthy();
  fireEvent.click(toggle);
  await screen.findByRole('switch',{name,checked:true});
  expect(command).toHaveBeenCalledWith('a','local-primary',{confirm:true,localPrimary:true});
  expect(state).toMatchObject({automatic:false,enabled:false,loggedIn:false});
  view.unmount();
  render(<DeviceSyncPanel userId="a" lang={lang}/>);
  fireEvent.click(await screen.findByRole('switch',{name,checked:true}));
  await screen.findByRole('switch',{name,checked:false});
  expect(command).toHaveBeenCalledWith('a','local-primary',{confirm:true,localPrimary:false});
  expect(runSync).not.toHaveBeenCalled();
  expect(native.chooseSyncFolder).not.toHaveBeenCalled();
});

it.each(['zh','en'])('switches a paired account between Windows, Mac, Luna and off with a fresh revision in %s',async lang=>{
  const windows='1'.repeat(32),mac='2'.repeat(32),luna='3'.repeat(32);
  const bound={accountId:'6'.repeat(64),spaceId:'7'.repeat(32),localDeviceId:windows};
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,account,
    spaceId:bound.spaceId,accountId:bound.accountId,deviceId:windows};
  let revision='a'.repeat(64),primary:string|null=windows,conflicts=0;
  const choices=():SyncDevices=>({deviceId:windows,devices:[windows,mac,luna],deviceKinds:{[windows]:'windows',[mac]:'mac',[luna]:'luna'},
    priority:{deviceId:primary,conflicts,revision}});
  const original=command.getMockImplementation()!;
  command.mockImplementation(async(id,action,payload)=>{
    if(action==='devices') {
      expect(payload).toEqual(bound);
      return choices();
    }
    if(action==='priority'){
      if(payload.revision!==revision)throw Error('stale');
      revision='c'.repeat(64);
      primary=payload.deviceId==='off'?null:payload.deviceId;conflicts=0;
      return choices();
    }
    return original(id,action,payload);
  });
  try {
    const view=render(<DeviceSyncPanel userId="a" lang={lang}/>);
    const select=await screen.findByRole('combobox',{name:lang==='zh'?'主账本':'Primary ledger'}) as HTMLSelectElement;
    expect(select.value).toBe(windows);
    for(const name of ['Windows','Mac','Luna']) expect(select.textContent).toContain(name);
    fireEvent.change(select,{target:{value:luna}});
    await waitFor(()=>expect(select.value).toBe(luna));
    expect(command).toHaveBeenCalledWith('a','priority',{...bound,confirm:true,revision:'a'.repeat(64),deviceId:luna});
    revision='b'.repeat(64);primary=null;conflicts=2;
    fireEvent.change(select,{target:{value:windows}});
    await waitFor(()=>expect(select.value).toBe(''));
    expect(screen.getByText(lang==='zh'?/多台设备同时更改/:/Several devices changed/)).toBeTruthy();
    fireEvent.change(select,{target:{value:mac}});
    await waitFor(()=>expect(select.value).toBe(mac));
    expect(command).toHaveBeenCalledWith('a','priority',{...bound,confirm:true,revision:'b'.repeat(64),deviceId:mac});
    fireEvent.change(select,{target:{value:'off'}});
    await waitFor(()=>expect(select.value).toBe('off'));
    expect(primary).toBeNull();
    expect(runSync).not.toHaveBeenCalled();
    view.rerender(<DeviceSyncPanel userId="a" lang={lang} locked/>);
    expect(screen.queryByRole('combobox')).toBeNull();
  } finally {command.mockImplementation(original);}
});

it('keeps the primary ledger control out of one-way accounts',async()=>{
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder,account,deviceId:'1'.repeat(32),
    spaceId:'7'.repeat(32),accountId:'6'.repeat(64),mirror:true,role:'receiver'};
  render(<DeviceSyncPanel userId="a" lang="en"/>);
  await screen.findByText(account);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(command.mock.calls.map(r=>r[1])).toEqual(['status']);
});

it('checks two-way sync every minute, catches up on reconnect and respects cleanup',async()=>{
  vi.useFakeTimers();
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,folder};
  vi.mocked(runSync).mockImplementation(async()=>{
    state={...state,nextDue:new Date(Date.now()+60_000).toISOString()};
    return state;
  });
  const stop=scheduleDeviceSync('a')!;
  try {
    await vi.advanceTimersByTimeAsync(3500);
    expect(runSync).toHaveBeenCalledWith('a',expect.any(Function),false,false);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(58_000);
    expect(runSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(11000);
    expect(runSync).toHaveBeenCalledTimes(2);
    state={...state,nextDue:new Date(Date.now()-1000).toISOString()};
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1100);
    expect(runSync).toHaveBeenCalledTimes(3);
  } finally { stop(); }
  await vi.advanceTimersByTimeAsync(86400000);
  expect(runSync).toHaveBeenCalledTimes(3);
});

it('checks Dot on launch, focus, online and once per minute, independent of the old daily deadline',async()=>{
  vi.useFakeTimers();
  state={enabled:true,loggedIn:true,scope:'finance',automatic:true,mirror:true,role:'receiver',
    lastSuccess:new Date().toISOString(),nextDue:new Date(Date.now()+86_400_000).toISOString(),
    localReview:{count:2,reviewId:'b'.repeat(64),generation:11}};
  const stop=scheduleDeviceSync('a')!;
  try{
    await vi.advanceTimersByTimeAsync(3001);
    expect(runSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59998);
    expect(runSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(runSync).toHaveBeenCalledTimes(2);
    for(const name of ['focus','online']){
      window.dispatchEvent(new Event(name));
      window.dispatchEvent(new Event(name));
      await vi.advanceTimersByTimeAsync(1001);
    }
    expect(runSync).toHaveBeenCalledTimes(4);
    for(const call of vi.mocked(runSync).mock.calls)expect(call).toEqual(['a',expect.any(Function),false,false]);
    await changeSync('a','sync');
    await vi.advanceTimersByTimeAsync(59000);
    expect(runSync).toHaveBeenCalledTimes(5);
    await changeSync('a','configure',{automatic:false});
    await vi.advanceTimersByTimeAsync(65000);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(65000);
    expect(runSync).toHaveBeenCalledTimes(5);
    await changeSync('a','configure',{automatic:true});
    await vi.advanceTimersByTimeAsync(1001);
    expect(runSync).toHaveBeenCalledTimes(6);
  }finally{stop();}
  await vi.advanceTimersByTimeAsync(130000);
  expect(runSync).toHaveBeenCalledTimes(6);
});

it('never schedules a manual pairing until automatic reception is enabled',async()=>{
  vi.useFakeTimers();
  const stop=scheduleDeviceSync('a')!;
  try {
    const request={mirror:true,scope:'all',folder,account,password,key:mirrorKey};
    await expect(changeSync('a','join',request)).rejects.toThrow(/preference/);
    expect(command).not.toHaveBeenCalled();
    const paired=await changeSync('a','join',{...request,automatic:false});
    expect(paired).toMatchObject({role:'receiver',automatic:false,loggedIn:true});
    await vi.advanceTimersByTimeAsync(65000);
    for (const name of ['online','focus']) {
      window.dispatchEvent(new Event(name));
      await vi.advanceTimersByTimeAsync(61000);
    }
    expect(runSync).not.toHaveBeenCalled();
    await changeSync('a','configure',{automatic:true});
    await vi.advanceTimersByTimeAsync(1001);
    expect(runSync).toHaveBeenCalledExactlyOnceWith('a',expect.any(Function),false,false);
  } finally {stop();}
});

it('does not self-trigger on join, grant timed approvals or schedule a publisher',async()=>{
  vi.useFakeTimers();
  const stop=scheduleDeviceSync('a')!;
  try{
    await changeSync('a','join',{mirror:true,scope:'all',automatic:true,account,folder,password,key:mirrorKey});
    await vi.advanceTimersByTimeAsync(59999);
    expect(runSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(runSync).toHaveBeenCalledTimes(2);
    await expect(changeSync('a','sync',{mirrorReviewId:'c'.repeat(64)},false)).rejects.toThrow();
    state={...state,role:'publisher'};
    await vi.advanceTimersByTimeAsync(120000);
    expect(runSync).toHaveBeenCalledTimes(2);
  }finally{stop();}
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
