const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {atomicJson, readJson} = require('./backup-files.cjs');

const shortcut = 'Control+Shift+Space';
const bubblePath = path.join(__dirname, 'assistant-launcher.html');
const bubbleUrl = pathToFileURL(bubblePath).href;

const bubbleLoads = new WeakMap();
function showBubble(win, english) {
  // A fragment selects the visible language with CSS. Keep the existing
  // window and its dragged position, ignoring stale completions on fast toggles.
  const load = win.loadFile(bubblePath, english ? {hash:'en'} : {});
  bubbleLoads.set(win, load);
  load.then(() => {
    if (!win.isDestroyed() && bubbleLoads.get(win) === load) win.showInactive();
  }).catch(() => {
    if (!win.isDestroyed() && bubbleLoads.get(win) === load) win.destroy();
  });
}

// No preload, renderer script, application IPC, profile data, or network access.
// A click is the sole permitted navigation intent, intercepted before it commits.
function createBubble({BrowserWindow, screen, Menu}, open, hide, closed, isEnglish = () => false) {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: area.x + area.width - 148, y: area.y + area.height - 120, width: 124, height: 48,
    alwaysOnTop: true, show: false, focusable: false, skipTaskbar: true,
    frame: false, resizable: false, transparent: true, hasShadow: false,
    webPreferences: {sandbox: true, nodeIntegration: false, contextIsolation: true, devTools: false},
  });
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-redirect', event => event.preventDefault());
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    const source = win.webContents.getURL();
    if (url === bubbleUrl + '?open' && (source === bubbleUrl || source === bubbleUrl + '#en')) open();
  });
  win.webContents.on('context-menu', () => {
    Menu.buildFromTemplate([
      {label:isEnglish() ? 'Open AI Assistant' : '打开 AI 助手', click:open},
      {label:isEnglish() ? 'Hide floating button' : '隐藏桌面悬浮按钮', click:hide},
    ]).popup({window:win});
  });
  win.once('closed', () => closed(win));
  win.webContents.once('render-process-gone', () => { if (!win.isDestroyed()) win.destroy(); });
  showBubble(win, isEnglish());
  return win;
}

function installAssistantLauncher({ipcMain, getWindow, showWindow, refreshTray, dataRoot, desktop, onClear, locked=()=>false, initialLanguage='zh'}) {
  let language = initialLanguage;
  const isEnglish = () => language === 'en';
  const text = (zh, en) => isEnglish() ? en : zh;
  let current;
  let bubble;
  let registered = false;
  let pendingSave = Promise.resolve();
  const status = () => ({
    available: !!current && current.ready,
    busy: !!current?.busy,
    shortcut: registered, floating: !!bubble,
    error: current?.error ? text(...current.error) : '',
  });
  function send(channel) {
    const win = getWindow();
    if (current && win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, current.id);
    }
  }
  function publish() {
    refreshTray();
    send('katanos:assistantLauncherChanged');
  }
  function open(owner) {
    if (!owner || owner !== current || !getWindow() || getWindow().isDestroyed()) return;
    if(!locked())send('katanos:openAssistant');
    showWindow();
  }
  function setShortcut(owner, enabled) {
    if (registered === enabled) return;
    if (enabled) {
      if (!desktop.globalShortcut.register(shortcut, () => { if (registered) open(owner); })) {
        throw new Error('occupied');
      }
    } else desktop.globalShortcut.unregister(shortcut);
    registered = enabled;
  }
  function setFloating(owner, enabled) {
    if (!!bubble === enabled) return;
    if (!enabled) {
      const closing = bubble;
      bubble = null;
      if (!closing.isDestroyed()) closing.destroy();
      return;
    }
    bubble = createBubble(desktop, () => open(owner), () => change(owner,'floating',false), win => {
      if (bubble !== win || current !== owner) return;
      bubble = null;
      owner.error = ['悬浮按钮已关闭，可重新开启。', 'Floating button closed. You can turn it back on.'];
      publish();
    }, isEnglish);
  }
  const apply = (owner, key, enabled) => {
    try {
      if (key === 'shortcut') setShortcut(owner, enabled);
      else setFloating(owner, enabled);
      return true;
    } catch {
      owner.error = key === 'shortcut'
        ? ['快捷键不可用或已被占用，请使用托盘入口。', 'Shortcut unavailable. Use the tray menu instead.']
        : ['悬浮按钮暂时不可用。', 'Floating button unavailable.'];
      return false;
    }
  };
  function clear() {
    onClear?.();
    current = undefined;
    setShortcut(null, false);
    setFloating(null, false);
    refreshTray();
  }
  async function bind(id) {
    clear();
    if (typeof id !== 'string' || !id || id.length > 255) return;
    // Local-only preferences, separate from the ledger, cloud backup and account settings.
    const key = createHash('sha256').update(id).digest('hex');
    const owner = current = {id, ready:false, file:path.join(dataRoot,'assistant-launcher',key + '.json')};
    try {
      await pendingSave;
      const saved = await readJson(owner.file, {});
      if (current !== owner) return;
      owner.prefs = {shortcut:saved.shortcut === true, floating:saved.floating === true};
      for (const name of ['shortcut','floating']) apply(owner,name,owner.prefs[name]);
      owner.ready = true;
    } catch {
      owner.error = ['无法读取桌面入口偏好，请先使用托盘打开助手。', 'Unable to load launcher settings. Open the assistant from the tray.'];
    }
    if (current === owner) publish();
  }
  async function change(owner, key, value) {
    if (owner !== current || !owner?.ready || owner.busy || typeof value !== 'boolean' ||
        !['shortcut','floating'].includes(key)) return status();
    owner.error = '';
    const before = status()[key];
    if (apply(owner,key,value)) {
      owner.busy = true;
      publish();
      const prefs = {...owner.prefs, [key]:value};
      pendingSave = atomicJson(owner.file, prefs).then(() => { owner.prefs = prefs; }, () => {
        if (current !== owner) return;
        apply(owner,key,before);
        owner.error = ['偏好未保存，请重试。', 'Could not save settings. Please try again.'];
      });
      await pendingSave;
      owner.busy = false;
    }
    if (current === owner) publish();
    return status();
  }
  function menu() {
    const owner = current;
    const state = status();
    const toggle = (key, label) => ({
      label, type:'checkbox', enabled:state.available && !state.busy, checked:state[key],
      click:item => change(owner,key,item.checked),
    });
    return [
      {label:text('打开 AI 助手', 'Open AI Assistant'), enabled:!!owner, click:() => open(owner)},
      toggle('shortcut',text('全局快捷键  Ctrl + Shift + 空格', 'Global shortcut  Ctrl + Shift + Space')),
      toggle('floating',text('桌面悬浮按钮', 'Floating button')),
      ...(state.error ? [{label:state.error, enabled:false}] : []),
      {type:'separator'},
    ];
  }
  const focused = id => {
    const win = getWindow();
    return current && current.id === id && win?.isVisible() && win.isFocused();
  };
  ipcMain.handle('katanos:assistantLauncherBind', (_event,id) => bind(id));
  ipcMain.handle('katanos:assistantLauncherStatus', status);
  ipcMain.handle('katanos:setAssistantLauncher', (_event,id,key,enabled) => {
    if (!focused(id)) throw new Error(text('请在当前管家窗口操作。', 'Use the active Housekeeper window.'));
    return change(current,key,enabled);
  });
  function setDisplayLanguage(next) {
    if (language === next) return;
    language = next;
    if (bubble && !bubble.isDestroyed()) showBubble(bubble, isEnglish());
    send('katanos:assistantLauncherChanged');
  }
  return {menu, clear, setDisplayLanguage, profileMatches:id => !!current && current.id === id, flush:() => pendingSave};
}
module.exports = {installAssistantLauncher, createBubble};
