'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {macMenu,macFullscreen} = require('./mac-desktop.cjs');
const {launchOptions}=require('./demo-launch.cjs');
const {demoMenu,bindWindow}=require('./demo-main.cjs');
const {entry}=require('./demo-isolation.cjs');

test('macOS menu keeps native editing, close, quit, and a way back to the window', () => {
  for (const lang of ['zh','en']) {
    let opened = false;
    const items = macMenu(lang, () => {opened = true;}).flatMap(group=>group.submenu);
    for (const role of ['paste','copy','cut','undo','selectAll']) assert(items.some(item=>item.role === role));
    for (const [role,key] of [['close','Command+W'],['quit','Command+Q'],['minimize','Command+M'],['togglefullscreen','Control+Command+F']]) {
      const item = items.find(it=>it.role===role);
      assert.equal(item.accelerator,key);
      assert.equal(/[一-龥]/.test(item.label),lang==='zh');
    }
    items.find(it=>it.click).click();
    assert(opened);
  }
});

test('fullscreen responds to rapid changes and native exits without intermediate jumps', () => {
  const win=new EventEmitter();
  const calls=[], events=[];
  let full=false;
  win.isDestroyed=()=>false;
  win.isFullScreen=()=>full;
  win.setFullScreen=value=>calls.push(value);
  const control=macFullscreen(win,value=>events.push(value));
  control.set(true);
  control.set(true);
  control.set(false);
  assert.equal(control.get(),false);
  assert.deepEqual(calls,[true]);
  full=true;
  win.emit('enter-full-screen');
  assert.deepEqual(calls,[true,false]);
  assert.deepEqual(events,[]);
  full=false;
  win.emit('leave-full-screen');
  assert.deepEqual(events,[false]);
  full=true;
  win.emit('enter-full-screen');
  assert.equal(control.get(),true);
  assert.deepEqual(events,[false,true]);
});

test('demo launch passes only a supported display language and no profile arguments',()=>{
  for (const language of ['en','zh',undefined,'en --other-switch','zh-CN',{language:'en'}]) {
    const [,args,{env}]=launchOptions({isPackaged:true},language);
    assert.deepEqual(args,['--housekeeper-demo']);
    assert.equal(env.HK_DEMO_LANGUAGE,['en','zh'].includes(language)?language:undefined);
    assert(!Object.keys(env).some(key=>/^(?:KATANOS|OPENAI|HOUSEKEEPER)_/.test(key)));
  }
});

test('the demo preload exposes the selected language and uses only its isolated language channel',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('./demo-preload.cjs'),'utf8');
  for (const lang of ['en','zh',undefined,'unknown']) {
    let demo;
    const calls=[];
    const contextBridge={executeInMainWorld(){},exposeInMainWorld:(_,value)=>{demo=value;}};
    const ipcRenderer={invoke:(...args)=>{calls.push(args);return Promise.resolve(true);}};
    const argv=lang?['--hk-initial-language='+lang]:[];
    require('node:vm').runInNewContext(source,{process:{argv},require:()=>({contextBridge,ipcRenderer})});
    assert.equal(demo.initialLanguage,lang==='en'?'en':'zh');
    assert.equal(demo.demoMode,true);
    await demo.setDisplayLanguage('zh');
    assert.deepEqual(calls,[['demo:setDisplayLanguage','zh']]);
  }
});

test('demo menu has native editing in either language and restores only its own window',()=>{
  for (const lang of ['en','zh']) {
    const calls=[];
    const win={isDestroyed:()=>false,isMinimized:()=>true,restore:()=>calls.push('restore'),
      show:()=>calls.push('show'),focus:()=>calls.push('focus')};
    const items=demoMenu(lang,win).flatMap(group=>group.submenu);
    for (const role of ['copy','paste','cut','selectAll','undo','redo','close','quit'])
      assert(items.some(item=>item.role===role));
    assert(!items.some(item=>item.role==='services'));
    const show=items.find(item=>item.click);
    assert.equal(show.label,lang==='en'?'Show Demo Window':'显示体验窗口');
    show.click();
    assert.deepEqual(calls,['restore','show','focus']);
  }
});

test('only the isolated demo renderer can switch its own menu language',()=>{
  const handlers=new Map(),calls=[];
  const contents=Object.assign(new EventEmitter(),{mainFrame:{url:entry},setWindowOpenHandler(){}});
  const win=Object.assign(new EventEmitter(),{webContents:contents,isDestroyed:()=>false});
  bindWindow({handle:(name,fn)=>handlers.set(name,fn)},win,lang=>calls.push(lang));
  const change=handlers.get('demo:setDisplayLanguage');
  const event={sender:contents,senderFrame:contents.mainFrame};
  assert.equal(change(event,'en'),true);
  assert.equal(change(event,'zh'),true);
  assert.equal(change(event,'fr'),false);
  assert.throws(()=>change({...event,senderFrame:{url:entry}},'en'));
  assert.deepEqual(calls,['en','zh']);
});
