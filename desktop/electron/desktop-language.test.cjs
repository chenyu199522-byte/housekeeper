const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {pathToFileURL} = require('node:url');
const {mkdtempSync, writeFileSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {readInstallerLanguage, localizeDialogs} = require('./desktop-language.cjs');
const {installAssistantLauncher} = require('./assistant-launcher.cjs');

function temporaryDirectory(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'housekeeper-language-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  return dir;
}

test('only packaged apps read a valid English installation hint', t => {
  const dir = temporaryDirectory(t);
  const file = path.join(dir, 'housekeeper-language.txt');
  assert.equal(readInstallerLanguage(true, dir), 'zh');
  writeFileSync(file, 'en\r\n');
  assert.equal(readInstallerLanguage(true, dir), 'en');
  assert.equal(readInstallerLanguage(false, dir), 'zh');
  writeFileSync(file, 'en --example');
  assert.equal(readInstallerLanguage(true, dir), 'zh');
});

test('preload passes initial language and normalizes IPC without exporting channels in maintenance', async () => {
  const source = readFileSync(path.join(__dirname, 'preload.cjs'), 'utf8');
  const calls = [];
  function load(...argv) {
    const exposed = {};
    const contextBridge = {exposeInMainWorld:(key, api) => { exposed[key] = api; }};
    const ipcRenderer = {invoke:async (...args) => { calls.push(args); return true; }};
    vm.runInNewContext(source, {process:{argv},require:() => ({contextBridge, ipcRenderer})});
    return exposed.katanos;
  }
  const api = load('--hk-initial-language=en');
  assert.equal(api.initialLanguage, 'en');
  assert.equal(load().initialLanguage, 'zh');
  assert.equal(load('--hk-classic-maintenance').setDisplayLanguage, undefined);
  await api.setDisplayLanguage('en-US');
  await api.setDisplayLanguage('zh-CN');
  assert.equal(api.initialLanguage, 'en');
  assert.deepEqual(calls, [['katanos:setDisplayLanguage','en'],['katanos:setDisplayLanguage','zh']]);
});

test('dialogs translate captions and preserve overloads, filters and paths', () => {
  let language = 'en';
  const dialog = localizeDialogs({showOpenDialog:(...args)=>args,showSaveDialog:v=>v}, () => language);
  const options = {title:'添加活动截图',filters:[{name:'图片',extensions:['png']}],properties:['openFile']};
  const [parent, en] = dialog.showOpenDialog('parent', options);
  assert.equal(parent, 'parent');
  assert.equal(en.title, 'Add offer screenshots');
  assert.equal(en.buttonLabel, 'Open');
  assert.equal(en.filters[0].name, 'Images');
  assert.deepEqual(en.filters[0].extensions, ['png']);
  assert.equal(dialog.showOpenDialog({properties:['openDirectory']})[0].buttonLabel, 'Select folder');
  assert.equal(dialog.showSaveDialog({title:'导出银行奖励 CSV',defaultPath:'资料/我的.csv'}).defaultPath, '资料/我的.csv');
  language = 'zh';
  assert.equal(dialog.showOpenDialog(options)[0].filters[0].name, '图片');
  assert.equal(dialog.showSaveDialog({}).buttonLabel, '保存');
});

test('floating and tray menus switch in place and accept only their local open link', async t => {
  let bubble, menu, opened = 0;
  const handlers = {};
  const main = {isVisible:()=>true, isFocused:()=>true, isDestroyed:()=>false, webContents:{isDestroyed:()=>false, send:()=>{}}};
  class Window extends EventEmitter {
    constructor(options) {
      super();
      bubble = this;
      assert.equal(options.webPreferences.sandbox, true);
      this.webContents = Object.assign(new EventEmitter(), {setWindowOpenHandler(){},getURL:()=>this.url});
    }
    async loadFile(file, options) { this.url = pathToFileURL(file).href + (options.hash ? '#'+options.hash : ''); }
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    showInactive() {}
  }
  const launcher = installAssistantLauncher({
    ipcMain:{handle:(key, handler)=>{handlers[key]=handler;}},getWindow:()=>main,showWindow:()=>{opened++},
    refreshTray(){},dataRoot:temporaryDirectory(t),initialLanguage:'en',
    desktop:{BrowserWindow:Window,screen:{getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:800,height:600}})},
      Menu:{buildFromTemplate:items=>({popup(){menu=items;}})},globalShortcut:{register:()=>false}},
  });
  await handlers['katanos:assistantLauncherBind']({}, 'test');
  await handlers['katanos:setAssistantLauncher']({}, 'test','floating',true);
  await handlers['katanos:setAssistantLauncher']({}, 'test','shortcut',true);
  const first = bubble;
  assert.match(first.url, /#en$/);
  assert.equal(launcher.menu()[0].label, 'Open AI Assistant');
  assert.match(handlers['katanos:assistantLauncherStatus']().error, /Shortcut/);
  first.webContents.emit('context-menu');
  assert.equal(menu[1].label, 'Hide floating button');
  const navigate = url => first.webContents.emit('will-navigate',{preventDefault(){}}, url);
  const target = new URL('?open', first.url).href;
  navigate(target);
  navigate(target+'Extra');
  navigate('https://example.com/?open');
  assert.equal(opened, 1);
  launcher.setDisplayLanguage('zh');
  assert.equal(first, bubble);
  assert.doesNotMatch(first.url, /#en$/);
  assert.equal(launcher.menu()[0].label, '打开 AI 助手');
  assert.match(handlers['katanos:assistantLauncherStatus']().error, /快捷键/);
  first.webContents.emit('context-menu');
  assert.equal(menu[1].label, '隐藏桌面悬浮按钮');
  navigate(target);
  first.url += '#untrusted';
  navigate(target);
  assert.equal(opened, 2);
  launcher.clear();
});
