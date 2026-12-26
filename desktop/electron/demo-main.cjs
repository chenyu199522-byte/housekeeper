const path = require('node:path');
const {scheme,entry,resource,serveResource,createDemoProfile,claimReservation,memoryBackups} = require('./demo-isolation.cjs');

function lockSession(ses) {
  ses.protocol.handle(scheme,serveResource);
  ses.setPermissionRequestHandler((_contents,_permission,reply)=>reply(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.setDevicePermissionHandler(()=>false);
  ses.setDisplayMediaRequestHandler((_request,reply)=>reply({}));
  ses.on('will-download',event=>event.preventDefault());
  ses.webRequest.onBeforeRequest(({url,method},reply)=>{
    const local=method==='GET' && (resource(url) || url.startsWith('data:') || url.startsWith('blob:hk-demo://app/'));
    reply({cancel:!local});
  });
}

function bindWindow(ipcMain,win) {
  const contents=win.webContents;
  const deny=event=>event.preventDefault();
  for (const event of ['will-navigate','will-frame-navigate','will-redirect','will-attach-webview'])
    contents.on(event,deny);
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  contents.on('before-input-event',(event,key)=>{
    if ((key.control||key.meta) && ['o','s','p'].includes(key.key.toLowerCase())) deny(event);
  });
  const handle=(name,fn)=>ipcMain.handle('demo:'+name,(event,...args)=>{
    if (win.isDestroyed() || event.sender!==contents || !event.senderFrame ||
        event.senderFrame!==contents.mainFrame || event.senderFrame.url.split('#',1)[0]!==entry)
      throw new Error('只允许体验窗口操作。');
    return fn(...args);
  });
  const snapshots=memoryBackups();
  handle('saveSnapshot',snapshots.saveSnapshot);
  handle('assistantEntryBackup',snapshots.backup);
  handle('assistantUndoRow',snapshots.undoRow);
  // Never allow a renderer navigation. Reload only this isolated, fixed local entry.
  handle('reloadPreview',()=>{
    setImmediate(()=>{
      if (!win.isDestroyed() && !contents.isDestroyed() && contents.getURL().split('#',1)[0]===entry)
        contents.reload();
    });
    return true;
  });
  handle('minimize',()=>{win.minimize();return true;});
  handle('isFullScreen',()=>win.isFullScreen());
  handle('setFullScreen',enabled=>{win.setFullScreen(enabled===true);return enabled===true;});
  for (const [event,enabled] of [['enter-full-screen',true],['leave-full-screen',false]]) {
    win.on(event,()=>{if(!contents.isDestroyed()) contents.send('demo:fullScreenChanged',enabled);});
  }
  handle('close',()=>{
    // The demo has no tray and no writer other than this renderer.
    setImmediate(()=>{if(!win.isDestroyed()) win.close();});
    return true;
  });
}

function demoWindowSize({width,height}) {
  return {width:Math.min(1280,width),height:Math.min(820,height)};
}

function startDemo() {
  const {app,protocol,session,BrowserWindow,ipcMain,Menu,screen}=require('electron');
  const profile=process.env.HK_DEMO_RESERVATION
    ? claimReservation(process.env.HK_DEMO_RESERVATION)
    : createDemoProfile();
  delete process.env.HK_DEMO_RESERVATION;
  if (profile.cleanup) process.once('exit',profile.cleanup);
  for (const key of Object.keys(process.env))
    if (/^(?:KATANOS_|HOUSEKEEPER_|OPENAI_|VITE_)/i.test(key)) delete process.env[key];
  for(const name of ['user-data-dir','disk-cache-dir','disable-web-security','allow-file-access-from-files',
    'allow-running-insecure-content','unsafely-treat-insecure-origin-as-secure','ignore-certificate-errors'])
    app.commandLine.removeSwitch(name);
  for(const name of ['appData','userData','sessionData','crashDumps','temp']) app.setPath(name,profile.root);
  app.setAppLogsPath(profile.root);
  app.commandLine.appendSwitch('user-data-dir',profile.root);
  app.commandLine.appendSwitch('lang','zh-CN');
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
  app.commandLine.appendSwitch('force-webrtc-ip-handling-policy','disable_non_proxied_udp');
  app.enableSandbox();
  app.setName('Housekeeper 体验');
  if (process.platform === 'win32') app.setAppUserModelId((require('../package.json').housekeeperAppId || 'app.yu.housekeeper') + '.demo');
  protocol.registerSchemesAsPrivileged([{scheme,privileges:{
    standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,
  }}]);
  app.once('window-all-closed',()=>app.quit());
  app.whenReady().then(async()=>{
    Menu.setApplicationMenu(null);
    // No persist: prefix. All renderer IDB, caches, cookies and localStorage
    // disappear together even if the OS has not yet released a temp file.
    const ses=session.fromPartition('housekeeper-demo',{cache:false});
    lockSession(ses);
    const win=new BrowserWindow({
      ...demoWindowSize(screen.getPrimaryDisplay().workAreaSize),frame:false,resizable:true,minimizable:true,maximizable:true,
      fullscreenable:true,show:false,backgroundColor:'#111318',title:'Housekeeper 体验',
      webPreferences:{
        preload:path.join(__dirname,'demo-preload.cjs'),session:ses,
        sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInWorker:false,
        nodeIntegrationInSubFrames:false,webviewTag:false,webSecurity:true,allowRunningInsecureContent:false,
        devTools:false,spellcheck:false,navigateOnDragDrop:false,
      },
    });
    bindWindow(ipcMain,win);
    win.on('page-title-updated',event=>event.preventDefault());
    win.webContents.once('render-process-gone',()=>{if(!win.isDestroyed()) win.destroy();});
    await win.loadURL(entry);
    if (!win.isDestroyed()) {
      if (screen.getPrimaryDisplay().workAreaSize.width >= 1280) win.maximize();
      win.show();
    }
  }).catch(()=>app.exit(1));
}

module.exports={startDemo,lockSession,bindWindow,demoWindowSize};
