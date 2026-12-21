'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');
const {createAppIdentity} = require('./app-identity.cjs');
const {desktopPolicy, externalTarget} = require('./desktopPolicy.cjs');

const prefix = 'data:image/png;base64,';
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image = {isEmpty:()=>false,getSize:()=>({width:1,height:1})};

test('a custom icon survives artwork previews and restores the active pack or default', () => {
  const calls = [];
  const api = createAppIdentity({
    defaultIcon:'housekeeper.ico', nativeImage:{createFromBuffer:()=>image},
    onChange:change=>calls.push(change),
  });
  assert.equal(api.icon,'housekeeper.ico');
  api.setArtwork('pack1');
  assert.equal(api.set({name:' 云 & 星 ',icon:prefix+pixel}),true);
  assert.equal(api.name,'云 & 星');
  assert.equal(api.menuName,'云 && 星');
  assert.equal(api.icon,image);
  api.setArtwork('pack2');
  assert.equal(api.icon,image);
  assert.equal(api.set({name:'云 & 星',icon:prefix+pixel}),true);
  assert.equal(calls.length,2);
  assert.equal(api.set({name:'新名',icon:''}),true);
  assert.equal(api.icon,'pack2');
  api.setArtwork(undefined);
  assert.equal(api.icon,'housekeeper.ico');
  assert.equal(api.set({name:'',icon:''}),true);
  assert.equal(api.name,'Housekeeper');
});

test('reject malformed names, oversized icons and non-PNG sources before decoding', () => {
  let decodes = 0;
  const api = createAppIdentity({
    nativeImage:{createFromBuffer:()=>{decodes++;return image;}},
    onChange:()=>assert.fail('invalid input changed native UI'),
  });
  for (const name of [null,{},'x'.repeat(25),'x\n','\u202eabc','hidden\u200b','\ud800']) {
    assert.equal(api.set({name,icon:prefix+pixel}),false);
  }
  const big = Buffer.from(pixel,'base64');
  big.writeUInt32BE(257,16);
  const animation = Buffer.from(pixel,'base64');
  animation.write('acTL',37);
  for (const icon of [false,'https://example.org/a.png','file:///a.png','C:\\icon.ico',
    'data:image/svg+xml;base64,'+pixel,prefix+'a'.repeat(400000),prefix+'AA==',
    prefix+pixel+'\n',prefix+big.toString('base64'),prefix+animation.toString('base64')]) {
    assert.equal(api.set({name:'Rejected',icon}),false);
  }
  assert.equal(decodes,0);
  assert.equal(api.name,'Housekeeper');
});

test('a native decoder failure leaves the existing name and artwork unchanged', () => {
  for (const result of [()=>{throw Error('decode');},()=>({isEmpty:()=>true}),
    ()=>({...image,getSize:()=>({width:2,height:1})})]) {
    const api = createAppIdentity({defaultIcon:'default',nativeImage:{createFromBuffer:result},onChange:()=>{}});
    assert.equal(api.set({name:'Example',icon:prefix+pixel}),false);
    assert.equal(api.name,'Housekeeper');
    assert.equal(api.icon,'default');
  }
});

test('identity preload is absent in maintenance and forwards only bounded values from a trusted renderer', async () => {
  const source = fs.readFileSync(path.join(__dirname,'preload.cjs'),'utf8');
  const renderer = path.join(__dirname,'../dist/index.html');
  const frame = {url:pathToFileURL(renderer).href};
  const sender = {mainFrame:frame};
  const policy = desktopPolicy(renderer);
  let invoke, calls = 0;
  policy.protect({handle:(_,fn)=>{invoke=fn;}},()=>({isDestroyed:()=>false,webContents:sender}))
    .handle('katanos:setAppIdentity',(_event,args)=>{
      calls++;
      assert.deepEqual(Object.keys(args),['name','icon']);
      return true;
    });
  function preload(...argv) {
    let bridge;
    const contextBridge = {exposeInMainWorld:(key,api)=>{if (key==='katanos') bridge=api;}};
    const ipcRenderer = {invoke:(channel,args)=>{
      assert.equal(channel,'katanos:setAppIdentity');
      return invoke({sender,senderFrame:frame},args);
    }};
    vm.runInNewContext(source,{process:{argv},require:()=>({contextBridge,ipcRenderer})});
    return bridge;
  }
  assert.equal(preload('--hk-classic-maintenance').setAppIdentity,undefined);
  const api = preload();
  assert.equal(await api.setAppIdentity({name:'Example',icon:'',extra:'unused'}),true);
  assert.equal(await api.setAppIdentity({name:'Example',icon:'x'.repeat(400001)}),false);
  assert.throws(()=>invoke({sender,senderFrame:{...frame}},{}));
  frame.url='https://example.org';
  await assert.rejects(api.setAppIdentity({name:'Example',icon:''}));
  assert.equal(calls,1);
});

test('the Ko-fi link passes the existing external browser policy without an exception', () => {
  const target='https://ko-fi.com/chenyu2027';
  assert.equal(externalTarget(target),target);
  assert.equal(externalTarget('file:///C:/bad'),undefined);
});
