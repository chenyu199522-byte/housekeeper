const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {installLoginStart} = require('./login-start.cjs');
const {assistantAccessPaths} = require('./protection-ipc.cjs');

function fixture(overrides = {}) {
  const handlers = new Map();
  const writes = [];
  const app = {
    isPackaged: true, isInApplicationsFolder: () => true,
    getLoginItemSettings: () => ({openAtLogin:writes.at(-1)?.openAtLogin ?? false}),
    setLoginItemSettings: options => writes.push(options),
  };
  installLoginStart({
    app, platform:'darwin', packagedLocation:true,
    ipcMain:{handle:(key,handler)=>handlers.set(key,handler)},
    getWindow:()=>({isVisible:()=>true, isFocused:()=>true}),
    ...overrides,
  });
  return {app, writes, status:handlers.get('katanos:loginStartStatus'),
    set:enabled=>handlers.get('katanos:setLoginStart')({},enabled)};
}

test('Mac changes only its own login item, on explicit request, and reads back the system state', () => {
  const {app,writes,status,set} = fixture();
  assert.equal(status(),'off');
  assert.deepEqual(writes,[]);
  assert.equal(set(true),'enabled');
  assert.equal(set(true),'enabled');
  assert.equal(set(false),'off');
  assert.deepEqual(writes,[{openAtLogin:true},{openAtLogin:false}]);
  app.getLoginItemSettings=()=>({status:'requires-approval',openAtLogin:true});
  assert.equal(status(),'disabled');
  assert.equal(set(true),'disabled');
  assert.equal(writes.length,2);
  app.getLoginItemSettings=()=>({openAtLogin:false});
  assert.equal(set(true),'off');
});

test('Mac never registers a disk image, dev build, isolated profile, or background request', () => {
  for (const overrides of [{isolated:true},{packagedLocation:false},{platform:'linux'},
    {getWindow:()=>({isVisible:()=>true,isFocused:()=>false})}]) {
    const {set,writes}=fixture(overrides);
    assert.throws(()=>set(true));
    assert.deepEqual(writes,[]);
  }
  const {app,status,set,writes}=fixture();
  assert.throws(()=>set('true'));
  app.isInApplicationsFolder=()=>false;
  assert.equal(status(),'unavailable');
  assert.throws(()=>set(true));
  assert.deepEqual(writes,[]);
});

test('Windows retains its named tray entry and leaves other launch items alone', () => {
  const execPath='C:\\Program Files\\Housekeeper\\Housekeeper.exe';
  const {app,set,writes,status}=fixture({platform:'win32',execPath});
  let entries=[];
  app.getLoginItemSettings=()=>({launchItems:entries});
  app.setLoginItemSettings=options=>{
    writes.push(options);
    entries=[{...options,scope:'user'}];
  };
  assert.equal(set(true),'enabled');
  assert.deepEqual(writes[0],{
    name:require('../package.json').housekeeperAppId+'.background',path:execPath,
    args:['--bank-import-background'],openAtLogin:true,enabled:true,
  });
  entries=[{name:'another',scope:'user'}];
  assert.equal(status(),'other');
  assert.throws(()=>set(false));
  assert.equal(writes.length,1);
});

test('Mac preload requires a user activation and excludes speech, maintenance and unsupported platforms', async () => {
  const source=fs.readFileSync(path.join(__dirname,'preload.cjs'),'utf8');
  const calls=[];
  const navigator={userActivation:{isActive:false}};
  function preload(platform,...argv) {
    let api;
    const contextBridge={exposeInMainWorld:(name,value)=>{if(name==='katanos')api=value;}};
    const ipcRenderer={invoke:async (...args)=>calls.push(args)};
    vm.runInNewContext(source,{process:{platform,argv},navigator,require:()=>({contextBridge,ipcRenderer})});
    return api;
  }
  assert.equal(preload('darwin','--hk-classic-maintenance').setLoginStart,undefined);
  assert.equal(preload('linux').setLoginStart,undefined);
  const bridge=preload('darwin');
  assert.equal(bridge.assistantVoiceStatus,undefined);
  await assert.rejects(bridge.setLoginStart(true));
  navigator.userActivation.isActive=true;
  await assert.rejects(bridge.setLoginStart('true'));
  await bridge.setLoginStart(true);
  assert.deepEqual(calls,[['katanos:setLoginStart',true]]);
});

test('installed assistant folder and exported commands agree on both platforms',async()=>{
  const resourcesPath='/Users/Example/Applications/My App.app/Contents/Resources';
  assert.deepEqual(assistantAccessPaths({platform:'darwin',resourcesPath}),{
    folder:resourcesPath+'/assistant',cli:resourcesPath+'/assistant/scripts/housekeeper.cjs',
  });
  const win=assistantAccessPaths({platform:'win32',execPath:'C:\\Housekeeper\\Housekeeper.exe'});
  assert.equal(win.cli,'C:\\Housekeeper\\assistant\\housekeeper.cmd');
  const {ASSISTANT_ENTRY_PROTOCOL:text}=await import('./assistant-protocol.mjs');
  assert.ok(text.includes('node "/Applications/Housekeeper.app/Contents/Resources/assistant/scripts/housekeeper.cjs" capabilities --start'));
  assert.ok(text.includes('.\\assistant\\housekeeper.cmd capabilities --start'));
});
