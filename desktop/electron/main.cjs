/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
// Branch before loading any production profile, control queue, process lock or
// desktop integrations. A demo is a separate process, never a second real tab.
if (process.argv.includes('--housekeeper-demo')) {
  require('./demo-main.cjs').startDemo();
  return;
}

const { app, BrowserWindow, ipcMain: nativeIpc, dialog: nativeDialog, session, screen, shell, clipboard, safeStorage, Tray, Menu, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const {readInstallerLanguage, localizeDialogs} = require('./desktop-language.cjs');
const isMac = process.platform === 'darwin';
let initialLanguage = readInstallerLanguage(app.isPackaged, process.resourcesPath);
let macFullscreen;
function updateMacMenu() {
  if (isMac && !restoreClassic) {
    const {macMenu} = require('./mac-desktop.cjs');
    Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu(displayLanguage, showWindow)));
  }
}
let displayLanguage = initialLanguage;
const nativeText = (zh, en) => displayLanguage === 'en' ? en : zh;
const dialog = localizeDialogs(nativeDialog, () => displayLanguage);
const { createWindowReveal, watchWindowStartup } = require('./window-startup.cjs');
const {atomicJson, readJson:readBackupJson, queuedBackups, backupDirectory, folderBackups} = require('./backup-files.cjs');
const backupFormat = () => import('./backup-format.mjs');

// contacts is an opaque legacy file; no contact UI or CRUD remains.
const USER_DATA_FILES = ['events', 'todos', 'checklists', 'transactions', 'financeBudgets', 'financeGoals', 'financeDebts', 'financeRecurring', 'contacts', 'habits', 'journal', 'books', 'archives', 'archiveCatalogs', 'vault', 'bankRewards', 'ubLedger', 'assistantArchive'];
let isQuitting = false;
let tray = null;
let artworkLibrary;
const applyArtworkTray = value => {
  if (process.platform !== 'win32' && !isMac) return;
  const image = value ? require('electron').nativeImage.createFromDataURL(value) : undefined;
  identity.setArtwork(image && !image.isEmpty() ? image : undefined);
};
let assistantLauncher;
let assistantSpeech;
let resetSyncSession;
let mainWindow = null;
const {localFileName, desktopPolicy, externalTarget, diagnostic} = require('./desktopPolicy.cjs');
const rendererPath = path.join(__dirname, '../dist/index.html');
const devServerUrl = app.isPackaged ? null : process.env.VITE_DEV_SERVER_URL || 'http://localhost:3000';
const policy = desktopPolicy(rendererPath, devServerUrl);
const ipcMain = policy.protect(nativeIpc, () => mainWindow);
const restoreClassic=process.argv.includes('--restore-classic-storage');
const bankBackground=restoreClassic||process.argv.includes('--bank-import-background');
let wantsWindow = !bankBackground;
let windowReady = false;
let deferredFullScreen;
let revealMainWindow;
// Windows loads the matching ICO frame from disk for the tray and window.
const windowsIconPath = process.platform !== 'win32' ? undefined : app.isPackaged
  ? path.join(process.resourcesPath, 'housekeeper.ico')
  : path.join(__dirname, '../build-resources/yu/icon.ico');
const defaultIcon = isMac ? require('electron').nativeImage.createFromPath(app.isPackaged
  ? path.join(process.resourcesPath, 'housekeeper.png')
  : path.join(__dirname, '../build-resources/yu/icon.png')) : windowsIconPath;
const menuBarImage = icon => isMac ? icon.resize({width:18,height:18,quality:'best'}) : icon;
const identity = require('./app-identity.cjs').createAppIdentity({
  nativeImage: require('electron').nativeImage,
  defaultIcon,
  onChange({name, icon}) {
    if (isMac && icon && !icon.isEmpty()) app.dock?.setIcon(icon);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (name) mainWindow.setTitle(name);
      if (icon && process.platform === 'win32') mainWindow.setIcon(icon);
    }
    if (tray && !tray.isDestroyed()) {
      if (icon) tray.setImage(menuBarImage(icon));
      if (name) refreshTray();
    }
  },
});
if (!restoreClassic) {
  ipcMain.handle('katanos:setAppIdentity', (_event, input) => identity.set(input));
}
const showWindow = () => {
  wantsWindow = true;
  if (!windowReady || !mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (deferredFullScreen !== undefined) {
    const enabled = deferredFullScreen;
    deferredFullScreen = undefined;
    if (macFullscreen) {
      revealMainWindow();
      macFullscreen.set(enabled);
      return;
    }
    if (mainWindow.isFullScreen() !== enabled) mainWindow.setFullScreen(enabled);
  }
  return revealMainWindow();
};
const refreshTray = () => {
  if (!tray || tray.isDestroyed()) return;
  tray.setToolTip(identity.name);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: nativeText('打开 ', 'Open ') + identity.menuName, click: showWindow },
    { type: 'separator' },
    ...(assistantLauncher?.menu() || []),
    { label: nativeText('退出 ', 'Quit ') + identity.menuName, click: () => {
      mainWindow?.webContents.send('katanos:requestClose', true);
      showWindow();
    } },
  ]));
};
ipcMain.handle('katanos:setDisplayLanguage', (_event, language) => {
  if (language !== 'en' && language !== 'zh') return false;
  if (language !== displayLanguage) {
    displayLanguage = language;
    assistantLauncher?.setDisplayLanguage(language);
    updateMacMenu();
    refreshTray();
  }
  return true;
});
const ensureTray = async () => {
  if (tray && !tray.isDestroyed()) return;
  const icon = defaultIcon ? menuBarImage(identity.icon) : await app.getFileIcon(process.execPath, { size: 'small' });
  if (tray && !tray.isDestroyed()) return;
  tray = new Tray(icon);
  refreshTray();
  tray.on('double-click', showWindow);
  if (!isMac) tray.on('click', showWindow);
};
const appStartTimestamp = new Date();
const SECRET_PREFIX = 'enc$';

app.setName('Housekeeper');
// A locally packaged transfer candidate must have its own profile even when launched directly.
if (app.getVersion().includes('-transfer.') && !process.env.KATANOS_DATA_DIR) {
  process.env.KATANOS_DATA_DIR = path.join(app.getPath('appData'), 'Housekeeper-transfer-candidate');
}
const locations = require('./storage-paths.cjs').storagePaths(process.execPath);
require('node:fs').mkdirSync(locations.dataRoot,{recursive:true, mode:0o700});
app.setPath('userData', locations.dataRoot);
app.setPath('sessionData',locations.dataRoot);
// One writer per userData directory. Isolated QA profiles retain separate locks.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(restoreClassic ? 2 : 0);
}
app.on('second-instance', (_event,argv) => {
  if(restoreClassic||argv.includes('--bank-import-background')||argv.includes('--restore-classic-storage'))return;
  showWindow();
});
if (!isMac) app.commandLine.appendSwitch('lang', nativeText('zh-CN', 'en-US'));
if (process.platform === 'win32') app.setAppUserModelId(locations.legacy?'com.katanos.app':require('../package.json').housekeeperAppId || 'app.yu.housekeeper');
if (!app.isPackaged) {
  app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', 'file://*');
}

const getAppDir = () => path.join(app.getPath('userData'), 'katanos');
const getUsersDir = () => path.join(getAppDir(), 'users');
const getUserDir = (userId) => path.join(getUsersDir(), localFileName(userId));
const getLogDir = () => path.join(getAppDir(), 'logs');
const getLogFile = () => path.join(getLogDir(), 'errors.log');
const dataRoot=app.getPath('userData');
const {sealJson,openJson,protectionEnabled,isSealed}=require('./protected-json.cjs');
const {lock,serialize}=require('./protection-ipc.cjs').installProtection({
  ipcMain,getWindow:()=>mainWindow,dataRoot,names:USER_DATA_FILES,app,shell,
  flush:()=>autosaveQueue.flush(),onLock:()=>{assistantSpeech?.cancel();artworkLibrary?.clearPreview();resetSyncSession?.()},
});
const externalAllowed=at=>!lock.blockExternal(at);
const timersAllowed=()=>{const s=lock.state();return !s.cold&&!s.migrating&&(!s.locked||s.allowTimers)};
if(restoreClassic&&(lock.state().damaged||lock.state().locked)){app.exit(2);return;}
app.whenReady().then(()=>{
  const monitor=require('electron').powerMonitor;
  monitor.on('resume',()=>lock.check());
  monitor.on('lock-screen',()=>{if(lock.state().mode==='idle')lock.lock()});
});
if (!restoreClassic && (process.platform === 'win32' || isMac)) {
  assistantLauncher = require('./assistant-launcher.cjs').installAssistantLauncher({
    ipcMain, getWindow:() => mainWindow, showWindow, refreshTray, dataRoot, initialLanguage, locked:()=>lock.check(),
    desktop:{BrowserWindow, screen, Menu, globalShortcut},
    onClear:() => {assistantSpeech?.cancel();resetSyncSession?.();},
  });
}
if (assistantLauncher && !isMac) {
  const {installSpeech, localSpeechProvider} = require('./speech/index.cjs');
  assistantSpeech = installSpeech({
    ipcMain, getWindow:() => mainWindow, profileMatches:assistantLauncher.profileMatches,
    provider:localSpeechProvider(app.isPackaged ? process.resourcesPath : null),
  });
}
const {serviceRoot}=locations;
if (!restoreClassic) artworkLibrary = require('./artwork/ipc.cjs').installArtwork({
  ipcMain,dialog,serviceRoot,getWindow:()=>mainWindow,locked:()=>lock.check() || lock.state().migrating,setTrayIcon:applyArtworkTray,
});
const roots={data:dataRoot,bank:path.join(serviceRoot,'bank-import'),assistant:path.join(serviceRoot,'assistant-entry')};
const {createMaintenance,restoreClassicFiles}=require('./storage-maintenance.cjs');
const profileFiles=require('./profile-files.cjs');
const maintenance=createMaintenance(roots,()=>!mainWindow?.isVisible()||require('electron').powerMonitor.getSystemIdleTime()>=30);
const updateHealth=restoreClassic?null:require('./updates/desktop.cjs').register({
  app,ipcMain,serviceRoot,dataRoot,getWindow:()=>mainWindow,background:bankBackground&&locations.isolated,
  canInstall:()=>!lock.check()&&!lock.state().migrating&&!lock.state().damaged&&!isQuitting,
  flush:async()=>{await autosaveQueue.flush();await assistantLauncher?.flush();},
});
ipcMain.handle('katanos:storageStats',()=>maintenance.stats());
if (!restoreClassic) ipcMain.handle('katanos:openDemo', () => require('./demo-launch.cjs').openDemo(app,displayLanguage));
require('./login-start.cjs').installLoginStart({
  ipcMain,app,legacy:locations.legacy,getWindow:()=>mainWindow,platform:process.platform,execPath:process.execPath,
  isolated:restoreClassic || Boolean(process.env.KATANOS_DATA_DIR), packagedLocation:app.isPackaged,
});
if(!restoreClassic)require('./bank-import-ipc.cjs').installBankImportIPC({ipcMain,getWindow:()=>mainWindow,
  root:roots.bank,externalAllowed,appVersion:app.getVersion()});
if(!restoreClassic)require('./assistant-entry-ipc.cjs').installAssistantEntryIPC({ipcMain,getWindow:()=>mainWindow,
  root:roots.assistant,externalAllowed,appVersion:app.getVersion()});
require('./ai-package-ipc.cjs').installAIPackageIPC({ipcMain,getWindow:()=>mainWindow,
  outputRoot:path.join(app.getPath('userData'),'ai-exports'),appVersion:app.getVersion(),shell,clipboard});

const applyContentSecurityPolicy = () => {
  if (!app.isPackaged) return;
  const csp = [
    "default-src 'self' file:",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://ipapi.co https://api.coingecko.com https://generativelanguage.googleapis.com https://*.wikipedia.org https://www.googleapis.com",
    "media-src 'self'",
    "frame-src 'none'",
    "worker-src 'self' blob:",
    "form-action 'self'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...(details.responseHeaders || {}) };
    if (details.resourceType === 'mainFrame' && /^file:/i.test(details.url)) {
      responseHeaders['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders });
  });
};

const ensureLogDir = async () => {
  await fs.mkdir(getLogDir(), { recursive: true });
};

const ensureLogFile = async () => {
  await ensureLogDir();
  const logFile = getLogFile();
  try {
    await fs.access(logFile);
  } catch (e) {
    await fs.writeFile(logFile, '', 'utf8');
  }
};

const appendLogLine = async (entry) => {
  try {
    await ensureLogFile();
    const line = JSON.stringify(entry);
    await fs.appendFile(getLogFile(), `${line}\n`, 'utf8');
  } catch (e) {
    // Swallow logging errors to avoid recursive crashes.
  }
};

const logError = (entry) => {
  void appendLogLine({timestamp:new Date().toISOString(), ...diagnostic(entry)});
};

const getAppInfo = () => ({
  appVersion: app.getVersion(),
  appName: app.getName(),
  isPackaged: app.isPackaged,
  appPath: app.getAppPath(),
  userDataPath: app.getPath('userData'),
  katanosDataPath: getAppDir(),
  logPath: getLogFile(),
  logDir: getLogDir(),
  platform: process.platform,
  arch: process.arch,
  osVersion: os.release(),
  locale: app.getLocale(),
  electronVersion: process.versions.electron,
  chromeVersion: process.versions.chrome,
  nodeVersion: process.versions.node,
  v8Version: process.versions.v8,
  uptimeSec: process.uptime(),
  startedAt: appStartTimestamp.toISOString(),
  totalMemory: os.totalmem(),
  freeMemory: os.freemem(),
});

const ensureDir = async () => {
  await fs.mkdir(getAppDir(), { recursive: true });
};

const getDefaultWindowSize = () => {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const targetWidth = Math.round(width * 0.9);
  const targetHeight = Math.round(height * 0.9);
  return {
    width: Math.min(width, Math.max(1024, targetWidth)),
    height: Math.min(height, Math.max(720, targetHeight)),
  };
};

const writeJson = async (filePath, payload) => {
  await atomicJson(filePath, payload);
};

const readJson = async (filePath, fallback) => {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return JSON.parse(content);
  } catch (e) {
    return fallback;
  }
};

const SUPPORTED_SPLASH_LANGS = new Set(['zh', 'it', 'en', 'fr', 'es', 'de']);

const normalizeSplashLang = (value) => {
  if (!value || typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  if (SUPPORTED_SPLASH_LANGS.has(normalized)) return normalized;
  const base = normalized.split('-')[0];
  return SUPPORTED_SPLASH_LANGS.has(base) ? base : null;
};

const getLocaleSplashLang = () => initialLanguage;

const getStoredSplashLang = async () => {
  const meta = await readJson(path.join(getAppDir(), 'meta.json'), null);
  const userLang = normalizeSplashLang(meta?.currentUser?.language);
  if (userLang) return userLang;
  const lastLoginLang = normalizeSplashLang(meta?.extras?.appLocalStorage?.katanos_last_login_lang);
  if (lastLoginLang) return lastLoginLang;
  return null;
};

const resolveSplashLanguage = async () => {
  const stored = await getStoredSplashLang();
  return stored || getLocaleSplashLang();
};

const {createAutosaveQueue, createMirrorDecoder, createMirrorWriter} = require('./autosave-queue.cjs');

async function writeMirrorProfiles(users, meta) {
  await fs.mkdir(getUsersDir(), {recursive:true});
  await profileFiles.writeProfiles(getAppDir(),users,meta);
}

const writeAutosave = createMirrorWriter(USER_DATA_FILES, {
  checkOwner: localFileName,
  writeProfiles: writeMirrorProfiles,
  writeRows: (userId, key, items) =>
    atomicJson(path.join(getUserDir(userId), key + '.json'), sealJson(items), {compact:true}),
});

const writeUserExport = async (targetDir, source) => {
  // Both the sealed file and legacy flat files must use the same portable snapshot.
  const payload = await (await backupFormat()).sealPortableBackup(source,app.getVersion());
  await atomicJson(path.join(targetDir,'backup.json'),sealJson(payload,'backup'));
  if(protectionEnabled('backup'))return;
  await atomicJson(path.join(targetDir,'ai-reading.json'),payload.aiReadable);
  const data = payload?.data || {};
  const users = Array.isArray(data.users) ? data.users : [];

  const meta = {
    version: payload?.version || '1.0',
    archivesVersion: payload?.archivesVersion,
    timestamp: payload?.timestamp || new Date().toISOString(),
    userId: payload?.userId || null,
    currentUser: payload?.currentUser || users[0] || null,
    extras: payload?.extras || {},
    scope: 'user',
  };

  await fs.mkdir(targetDir, { recursive: true });
  await writeJson(path.join(targetDir, 'meta.json'), meta);
  await writeJson(path.join(targetDir, 'users.json'), users);

  for (const key of USER_DATA_FILES) {
    const items = Array.isArray(data[key]) ? data[key] : [];
    await writeJson(path.join(targetDir, `${key}.json`), items);
  }
};

const createStartupSplash = () => {
  const splash = new BrowserWindow({
    icon: windowsIconPath,
    width: 248,
    height: 76,
    frame: false,
    resizable: false,
    transparent: false,
    focusable: false,
    skipTaskbar: true,
    backgroundColor: '#25272b',
    show: false,
    center: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  splash.once('ready-to-show', () => {
    if (wantsWindow && !windowReady && !splash.isDestroyed()) splash.showInactive();
  });
  void resolveSplashLanguage().then(lang => {
    if (!splash.isDestroyed()) return splash.loadFile(path.join(__dirname, 'splash.html'), {
      query: { lang, version: app.getVersion() },
    });
  }).catch(error => {
    if (!splash.isDestroyed()) logError({source:'main', type:'splash-load', error:error});
  });
  return splash;
};

const createWindow = () => {
  const { width, height } = getDefaultWindowSize();
  windowReady = false;
  deferredFullScreen = undefined;
  const win = new BrowserWindow({
    title: identity.name,
    icon: windowsIconPath ? identity.icon : undefined,
    width,
    height,
    frame: false,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: ['--hk-initial-language=' + initialLanguage],
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  // Windows 11+ supplies per-monitor, antialiased rounded corners natively.
  if (process.platform === 'win32' && Number(os.release().split('.')[2]) < 22000) {
    require('./window-corners.cjs').installWindowCorners(win, screen);
  }
  mainWindow = win;
  win.on('page-title-updated', event => {
    if (identity.name !== 'Housekeeper') event.preventDefault();
  });
  win.webContents.on('before-input-event',(_event,e)=>{if(e.type==='keyDown')lock.touch()});
  if (assistantSpeech) {
    win.on('blur',assistantSpeech.cancel);
    win.on('hide',assistantSpeech.cancel);
    win.on('minimize',assistantSpeech.cancel);
  }
  if (assistantLauncher) {
    win.once('closed', assistantLauncher.clear);
    win.webContents.on('did-navigate', assistantLauncher.clear);
    win.webContents.on('render-process-gone', assistantLauncher.clear);
  }
  revealMainWindow = createWindowReveal(win, process.platform === 'win32');
  const publishFullscreen = enabled => {
    if (!win.webContents.isDestroyed()) win.webContents.send('katanos:fullScreenChanged', deferredFullScreen ?? enabled);
  };
  if (isMac) {
    macFullscreen = require('./mac-desktop.cjs').macFullscreen(win, publishFullscreen);
  } else {
    win.on('enter-full-screen', () => publishFullscreen(true));
    win.on('leave-full-screen', () => publishFullscreen(false));
  }
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11' || input.alt || input.control || input.meta || input.shift) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (macFullscreen) macFullscreen.set(!macFullscreen.get());
    else win.setFullScreen(!win.isFullScreen());
  });
  watchWindowStartup({
    win, ipcMain, onCommit:()=>void updateHealth?.().catch(()=>{}), wantsWindow: () => wantsWindow, createSplash: createStartupSplash,
    showStartupError: () => {
      void win.loadFile(path.join(__dirname, 'startup-error.html')).catch(error => {
        logError({source: 'main', type: 'startup-error-page', error: error});
      });
    },
    finish: () => {
      windowReady = true;
      if (assistantLauncher && wantsWindow) void ensureTray();
      const opened = wantsWindow ? showWindow() : ensureTray();
      return Promise.resolve(opened);
    },
  });
  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(rendererPath);
  }

  const openLink = value => {
    const target = externalTarget(value);
    if (target) void shell.openExternal(target).catch(() => {
      logError({source:'main', type:'open-external-failed'});
    });
  };
  win.webContents.setWindowOpenHandler(({url}) => {
    openLink(url);
    return {action:'deny'};
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (policy.trusted(url)) return;
    event.preventDefault();
    openLink(url);
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!policy.trusted(url)) event.preventDefault();
  });
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      logError({
        source: 'renderer',
        type: 'console-message',
        level,
        message,
        line,
        sourceId,
        url: win.webContents.getURL(),
      });
    }
  });
  win.webContents.on('did-navigate', () => mirrorDecoders.delete(win.webContents));
  win.webContents.on('render-process-gone', (_event, details) => {
    mirrorDecoders.delete(win.webContents);
    logError({
      source: 'main',
      type: 'render-process-gone',
      details,
      url: win.webContents.getURL(),
    });
  });
  win.webContents.on('unresponsive', () => {
    logError({
      source: 'main',
      type: 'renderer-unresponsive',
      url: win.webContents.getURL(),
    });
  });

  if (process.platform !== 'darwin') win.setMenuBarVisibility(false);

  win.on('close', (event) => {
    if (isQuitting) return;
    if (win.webContents.isDestroyed()) return;
    event.preventDefault();
    win.webContents.send('katanos:requestClose');
  });
};

const mirrorDecoders = new WeakMap();
const autosaveQueue = createAutosaveQueue((...args)=>serialize(()=>writeAutosave(...args)), () => {});
ipcMain.handle('katanos:saveSnapshot', async (event, payload, options) => {
  let reference;
  // Decode synchronously before enqueueing to preserve ordering with explicit saves and close.
  if (options?.encoding !== undefined || typeof payload?.data?.users === 'string' || payload?.base !== undefined) {
    if (options?.background !== true || options.encoding !== 'json-collections') {
      throw Error(nativeText('无法识别本地镜像格式。', 'Unrecognized local mirror format.'));
    }
    const sender = event.sender;
    if (!mirrorDecoders.has(sender)) mirrorDecoders.set(sender, createMirrorDecoder(USER_DATA_FILES));
    ({payload, reference} = mirrorDecoders.get(sender)(payload));
  }
  await autosaveQueue.save(payload, options);
  return reference ? {path:getAppDir(), reference} : {path:getAppDir()};
});

ipcMain.handle('katanos:saveFinanceLite',async(event,bytes)=>{
  requireUnlocked();
  if(!(bytes instanceof Uint8Array)||bytes.length<64||bytes.length>17*1024*1024+64||
    Buffer.from(bytes.subarray(0,5)).toString('hex')!=='484b464c01'||
    Buffer.from(bytes.subarray(16,20)).readUInt32BE()!==bytes.length-64)throw Error('Invalid finance package');
  const {canceled,filePath}=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{
    title:nativeText('导出财务精简包','Export finance package'),
    defaultPath:'Housekeeper-'+new Date().toISOString().replace(/[:.]/g,'-')+'.hkfin',
    filters:[{name:'Housekeeper',extensions:['hkfin']}],
  });
  if(canceled||!filePath)return false;
  requireUnlocked();
  if(path.extname(filePath).toLowerCase()!=='.hkfin')throw Error('请选择 .hkfin 文件名');
  // A failed or cancelled write cannot replace the last good file or advance the cursor.
  const out=await fs.open(filePath,'wx',0o600);
  try{await out.writeFile(bytes);await out.sync();}finally{await out.close();}
  return true;
});

ipcMain.handle('katanos:exportBankRewardsCsv', async (_event, content, suggestedName) => {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > 20 * 1024 * 1024) throw new Error(nativeText('CSV 内容无效或超过 20 MB。', 'CSV content is invalid or larger than 20 MB.'));
  const name = path.basename(String(suggestedName || nativeText('银行奖励.csv', 'bank-rewards.csv'))).replace(/[^\p{L}\p{N}._-]/gu, '_');
  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(_event.sender), {
    title: '导出银行奖励 CSV',
    defaultPath: path.join(app.getPath('documents'), name.endsWith('.csv') ? name : `${name}.csv`),
    filters: [{ name: 'CSV 表格', extensions: ['csv'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  await fs.writeFile(filePath, content, 'utf8');
  return { path: filePath };
});

ipcMain.handle('katanos:exportSnapshot', async (_event, payload, suggestedName) => {
  await ensureDir();
  const defaultName = suggestedName || 'katanos_backup.json';
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: '导出 Housekeeper 备份',
    defaultPath: path.join(getAppDir(), localFileName(defaultName)),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await writeJson(filePath, sealJson(await (await backupFormat()).sealPortableBackup(payload,app.getVersion()),'backup'));
  return { canceled: false, path: filePath };
});

ipcMain.handle('katanos:exportUserFolder', async (_event, payload, suggestedName) => {
  await ensureDir();
  const date = new Date().toISOString().slice(0, 10);
  const userId = payload?.userId || payload?.currentUser?.id || 'user';
  const defaultName = suggestedName || `katanos_backup_${date}_${userId}`;

  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: '选择 Housekeeper 备份导出文件夹',
    properties: ['openDirectory'],
  });

  if (canceled || !filePaths || !filePaths[0]) {
    return { canceled: true };
  }

  const targetDir = path.join(filePaths[0], localFileName(defaultName));
  await writeUserExport(targetDir, payload);
  return { canceled: false, path: targetDir };
});

ipcMain.handle('katanos:setFullScreen', async (event, enabled) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  const next = Boolean(enabled);
  if (!win.isVisible()) {
    deferredFullScreen = next;
    // Entering fullscreen on an initially hidden Windows HWND keeps it hidden
    // and sizes Chromium for the first frame. Leaving fullscreen can show it,
    // so keep exits deferred until an explicit request to open the window.
    if (process.platform === 'win32' && !windowReady && next && !win.isFullScreen()) {
      win.setFullScreen(true);
    }
    return next;
  }
  if (macFullscreen) macFullscreen.set(next);
  else if (win.isFullScreen() !== next) win.setFullScreen(next);
  return next;
});

ipcMain.handle('katanos:isFullScreen', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? deferredFullScreen ?? macFullscreen?.get() ?? win.isFullScreen() : false;
});

ipcMain.handle('katanos:minimize', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  win.minimize();
  return true;
});

ipcMain.handle('katanos:confirmClose', async (event, behavior) => {
  await autosaveQueue.flush();
  if (behavior === 'tray') {
    await ensureTray();
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) win.hide();
    return true;
  }
  await maintenance.stop();
  await assistantLauncher?.flush();
  if (process.platform === 'win32') await revealMainWindow?.prepareToQuit();
  isQuitting = true;
  app.quit();
  return true;
});

ipcMain.handle('katanos:openExternal', async (_event, url) => {
  const target = externalTarget(url);
  if (!target) return false;
  try {
    await shell.openExternal(target);
    return true;
  } catch (e) {
    return false;
  }
});

const activeAI = new Map();
ipcMain.handle('katanos:cancelAI', (event,id)=>{
  if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)return false;
  const task=activeAI.get(id);
  if(!task||task.sender!==event.sender)return false;
  task.controller.abort();
  return true;
});
ipcMain.handle('katanos:generateAI', async (event, input) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return {ok:false,error:nativeText('请求来源无效。', 'Invalid request origin.')};
  const id=input?.requestId;
  if(id!==undefined&&(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(id)||activeAI.has(id)))return {ok:false,error:nativeText('请求编号无效或正在使用。', 'The request ID is invalid or already in use.')};
  const controller=new AbortController();
  if(id)activeAI.set(id,{controller,sender:event.sender});
  try {return await require('./openai.cjs').generateAI(input, {signal:controller.signal,decrypt:value=>{
    if (!value.startsWith(SECRET_PREFIX)) return value;
    if (!safeStorage.isEncryptionAvailable()) throw new Error('unavailable');
    return safeStorage.decryptString(Buffer.from(value.slice(SECRET_PREFIX.length),'base64'));
  }});}finally{if(id)activeAI.delete(id);}
});

ipcMain.handle('katanos:encryptSecret', async (_event, value) => {
  if (typeof value !== 'string') return { ok: false, error: 'invalid' };
  if (!value) return { ok: true, value: '' };
  if (value.startsWith(SECRET_PREFIX)) return { ok: true, value };
  if (!safeStorage.isEncryptionAvailable()) {
    logError({ source: 'main', type: 'secret-encryption-unavailable' });
    return { ok: false, error: 'unavailable' };
  }
  try {
    const encrypted = safeStorage.encryptString(value).toString('base64');
    return { ok: true, value: `${SECRET_PREFIX}${encrypted}` };
  } catch (error) {
    logError({ source: 'main', type: 'secret-encryption-failed', error: error });
    return { ok: false, error: 'failed' };
  }
});

ipcMain.handle('katanos:decryptSecret', async (_event, value) => {
  if (typeof value !== 'string') return { ok: false, error: 'invalid' };
  if (!value) return { ok: true, value: '' };
  if (!value.startsWith(SECRET_PREFIX)) return { ok: true, value };
  if (!safeStorage.isEncryptionAvailable()) {
    logError({ source: 'main', type: 'secret-decryption-unavailable' });
    return { ok: false, error: 'unavailable' };
  }
  try {
    const payload = value.slice(SECRET_PREFIX.length);
    const decrypted = safeStorage.decryptString(Buffer.from(payload, 'base64'));
    return { ok: true, value: decrypted };
  } catch (error) {
    logError({ source: 'main', type: 'secret-decryption-failed', error: error });
    return { ok: false, error: 'failed' };
  }
});

ipcMain.handle('katanos:copyText', async (_event, text) => {
  if (!text || typeof text !== 'string') return false;
  try {
    clipboard.writeText(text);
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('katanos:deleteUserData', async (_event, userId) => {
  if (!userId) return false;
  try {
    await autosaveQueue.flush();
    writeAutosave.invalidate();
    await fs.rm(getUserDir(userId), { recursive: true, force: true });
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('katanos:importUserFolder', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: '选择 Housekeeper 备份导入文件夹',
    properties: ['openDirectory'],
  });

  if (canceled || !filePaths || !filePaths[0]) {
    return { canceled: true };
  }

  const folder = filePaths[0];
  const complete = openJson(await readBackupJson(path.join(folder,'backup.json'),null));
  if (complete) { await (await backupFormat()).verifyBackup(complete); return {canceled:false,payload:complete}; }
  const {meta,users} = await profileFiles.readProfiles(folder,true);
  const entries = await fs.readdir(path.join(folder,'users'), {withFileTypes:true}).catch(error => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  });
  (await backupFormat()).assertFlatUserFolder({meta,users},entries);
  const data = {};

  for (const key of USER_DATA_FILES) {
    const items = openJson(await readBackupJson(path.join(folder, `${key}.json`), null));
    // Older folders did not export every module. Missing means preserve, not erase.
    if (items !== null) data[key] = items;
  }

  const payload = {
    version: meta.version || '1.0',
    archivesVersion: meta.archivesVersion,
    timestamp: meta.timestamp || new Date().toISOString(),
    userId: meta.userId || meta.currentUser?.id || users[0]?.id || null,
    currentUser: meta.currentUser || users[0] || null,
    scope: 'user',
    extras: meta.extras || {},
    data: {
      users,
      ...data,
    },
  };

  return { canceled: false, payload };
});


// === BACKUP SYSTEM IPC HANDLERS ===
const oldBackups=queuedBackups(dataRoot);
const folderStore=folderBackups(dataRoot);
function requireUnlocked() {
  if(lock.check()||lock.state().migrating)throw Error(nativeText('请先解锁管家。','Unlock Housekeeper first.'));
}
if (!restoreClassic && (isMac || process.platform === 'win32')) {
  const {createSyncStore}=require('./sync-files.cjs');
  resetSyncSession=require('./device-sync-ipc.cjs').installDeviceSync({
    ipcMain, store:createSyncStore({root:dataRoot,safeStorage}),
    authorize: userId=>{
      requireUnlocked();
      if (!assistantLauncher?.profileMatches(userId)) throw Error('Profile changed');
    },
    resolveFolder: folder=>backupDirectory(folder,dataRoot),
    select: async event=>{
      const {canceled,filePaths}=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
        title:nativeText('选择跨设备同步文件夹','Choose a shared sync folder'),
        properties:['openDirectory','createDirectory']
      });
      return canceled ? null : filePaths?.[0];
    }
  });
}
ipcMain.handle('katanos:driveBackupStatus', () => {
  requireUnlocked();
  return oldBackups.status();
});
ipcMain.handle('katanos:exportQueuedBackup', async event => {
  requireUnlocked();
  const latest=await oldBackups.latest();
  const {canceled,filePath}=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{
    title:nativeText('另存最新一份旧备份','Save a copy of the latest queued backup'),
    // Let the OS choose its last save location even if Documents is offline.
    defaultPath:latest.name,
    filters:[{name:'JSON',extensions:['json']}]
  });
  if(canceled||!filePath)return {canceled:true};
  requireUnlocked();
  const dir=await backupDirectory(path.dirname(filePath),dataRoot);
  const dest=path.join(dir,path.basename(filePath));
  const existing=await fs.lstat(dest).catch(err=>{if(err.code==='ENOENT')return null;throw err;});
  if(existing)throw Error(nativeText('文件已存在，请另选文件名。','Choose a new filename to keep the existing file.'));
  await atomicJson(dest,latest.data,{compact:true,existingDirectory:true});
  return {canceled:false,path:dest};
});
ipcMain.handle('katanos:selectBackupFolder', async event => {
  requireUnlocked();
  const {canceled,filePaths}=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
    title:nativeText('选择备份文件夹','Choose backup folder'),properties:['openDirectory','createDirectory']
  });
  if(canceled||!filePaths?.length)return {canceled:true,path:null};
  return {canceled:false,path:await backupDirectory(filePaths[0],dataRoot)};
});
ipcMain.handle('katanos:writeBackupFile', async (_event,{folderPath,fileName,data})=>{
  try {
    if(!timersAllowed())return {success:false};
    return await folderStore.write(folderPath,fileName,data);
  } catch(error){return {success:false,error:error.message};}
});
ipcMain.handle('katanos:listBackupFiles', async (_event,folder)=>{
  if(!timersAllowed())return [];
  return folderStore.list(folder);
});
ipcMain.handle('katanos:readListedBackup', async (_event,file)=>{
  requireUnlocked();
  const raw=await folderStore.read(file);
  requireUnlocked();
  return raw;
});
ipcMain.handle('katanos:deleteBackupFile', async (_event,file)=>{
  if(!timersAllowed())return false;
  try{return await folderStore.remove(file);}catch{return false;}
});
ipcMain.handle('katanos:checkFolderWritable', async (_event,folder)=>{
  try{
    const dir=await backupDirectory(folder,dataRoot);
    await fs.access(dir,require('node:fs').constants.W_OK);
    return {writable:true};
  }catch{return {writable:false};}
});

ipcMain.handle('katanos:logError', async (_event, payload) => {
  const data = payload && typeof payload === 'object' ? payload : { message: String(payload) };
  logError({
    ...data,
    source: 'renderer',
  });
  return true;
});

ipcMain.handle('katanos:getAppInfo', async () => {
  return getAppInfo();
});

ipcMain.handle('katanos:openLogFolder', async () => {
  try {
    await ensureLogDir();
    const logFile = getLogFile();
    try {
      await fs.access(logFile);
      shell.showItemInFolder(logFile);
      return { ok: true };
    } catch (e) {
      const result = await shell.openPath(getLogDir());
      if (result) {
        logError({ source: 'main', type: 'open-path-failed', message: result, path: getLogDir() });
        return { ok: false, error: result };
      }
      return { ok: true };
    }
  } catch (e) {
    logError({ source: 'main', type: 'open-log-folder-failed', error: e });
    return { ok: false, error: 'open-log-folder-failed' };
  }
});

app.whenReady().then(() => {
  if (isMac && !restoreClassic) {
    const language = app.getPreferredSystemLanguages()[0] || app.getLocale();
    displayLanguage = initialLanguage = /^zh(?:-|$)/i.test(language) ? 'zh' : 'en';
    assistantLauncher?.setDisplayLanguage(initialLanguage);
    updateMacMenu();
  }
  applyContentSecurityPolicy();
  const allowPermission = (contents, permission, origin) => {
    if (!contents || contents !== mainWindow?.webContents || permission !== 'geolocation') return false;
    const document = contents.getURL();
    if (!policy.trusted(document)) return false;
    if (!origin || policy.trusted(origin)) return true;
    return document.startsWith('file:') && ['file://', 'file:///'].includes(origin);
  };
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(details?.isMainFrame !== false && allowPermission(contents, permission, details?.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
    details?.isMainFrame !== false && allowPermission(contents, permission, origin));

  if(restoreClassic) {
    // Run with the same file origin as the normal renderer but no mounted UI,
    // service queues, network jobs, or user-controlled paths.
    const offline=mainWindow=new BrowserWindow({show:false,webPreferences:{
      preload:path.join(__dirname,'preload.cjs'),additionalArguments:['--hk-classic-maintenance'],
      contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:false,
    }});
    let started=false;
    const fail=()=>app.exit(1);
    ipcMain.handle('katanos:classicResult',async (_event,ok)=>{
      if(started)return;
      started=true;
      if(ok!==true)return fail();
      try {await restoreClassicFiles(roots);app.exit(0);} catch {fail();}
    });
    offline.webContents.once('render-process-gone',fail);
    offline.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    void offline.loadFile(rendererPath).catch(fail);
    return;
  }
  void ensureLogFile();
  void createWindow();
  if(!lock.state().locked)maintenance.start();

  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      showWindow();
    } else if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

process.on('uncaughtException', (error) => {
  logError({ source: 'main', type: 'uncaughtException', error: error });
});

process.on('unhandledRejection', (reason) => {
  logError({ source: 'main', type: 'unhandledRejection', error: reason });
});

app.on('before-quit', (event) => {
  if (!isQuitting && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    event.preventDefault();
    mainWindow.webContents.send('katanos:requestClose', true);
    return;
  }
  assistantLauncher?.clear();
  tray?.destroy();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

require('./ub-backup.cjs').registerUbBackup({ app, ipcMain, dialog, BrowserWindow });

require("./rewards-tools.cjs").registerRewardTools({app,ipcMain,dialog,BrowserWindow,session,safeStorage,nativeImage:require("electron").nativeImage,getWindow:()=>mainWindow});
