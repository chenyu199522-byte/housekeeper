/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
const { contextBridge, ipcRenderer } = require('electron');

const initialLanguage = process.argv.filter(item => item.startsWith('--hk-initial-language=')).pop() === '--hk-initial-language=en' ? 'en' : 'zh';
let displayLanguage = initialLanguage;
const nativeText = (zh, en) => displayLanguage === 'en' ? en : zh;
let launcherProfile;
let lastInput=0;
if(typeof window!=='undefined')for(const type of ['pointerdown','pointermove','wheel','touchstart'])window.addEventListener(type,e=>{
  if(!e.isTrusted||!document.hasFocus()||Date.now()-lastInput<1000)return;
  lastInput=Date.now();
  void ipcRenderer.invoke('katanos:lockTouch').catch(()=>{});
},{capture:true,passive:true});

contextBridge.exposeInMainWorld('katanos', {
  demoMode: false,
  ...(!process.argv.includes('--hk-classic-maintenance') ? {
    initialLanguage,
    setAppIdentity: async input => {
      if (!input || typeof input.name !== 'string' || input.name.length > 24 ||
          typeof input.icon !== 'string' || input.icon.length > 400000) return false;
      return ipcRenderer.invoke('katanos:setAppIdentity', {name:input.name, icon:input.icon});
    },
    setDisplayLanguage: async language => {
      if (typeof language !== 'string') return false;
      const next = /^en(?:[-_]|$)/i.test(language) ? 'en' : 'zh';
      const ok = await ipcRenderer.invoke('katanos:setDisplayLanguage', next);
      if (ok) displayLanguage = next;
      return ok;
    },
    artwork: {
      status: () => ipcRenderer.invoke('housekeeper:artwork:status'),
      prepare: key => ipcRenderer.invoke('housekeeper:artwork:prepare',key),
      confirm: token => ipcRenderer.invoke('housekeeper:artwork:confirm',token),
      cancel: token => ipcRenderer.invoke('housekeeper:artwork:cancel',token),
      defaults: () => ipcRenderer.invoke('housekeeper:artwork:defaults'),
      remove: key => ipcRenderer.invoke('housekeeper:artwork:remove',key),
    },
    openDemo: () => ipcRenderer.invoke('katanos:openDemo'),
    lockStatus: () => ipcRenderer.invoke('katanos:lockStatus'),
    lockNow: () => ipcRenderer.invoke('katanos:lockNow'),
    unlock: password => ipcRenderer.invoke('katanos:unlock',password),
    configureLock: settings => ipcRenderer.invoke('katanos:configureLock',settings),
    finishProtection: () => ipcRenderer.invoke('katanos:finishProtection'),
    storageCipher: (action,rows) => ipcRenderer.invoke('katanos:storageCipher',action,rows),
    externalAccessFolder: () => ipcRenderer.invoke('katanos:externalAccessFolder'),
    openProtectedBackup: (data,password) => ipcRenderer.invoke('katanos:openProtectedBackup',data,password),
    onLockChange: callback => {
      const listener=(_event,value)=>callback(value);
      ipcRenderer.on('katanos:lockChange',listener);
      return ()=>ipcRenderer.removeListener('katanos:lockChange',listener);
    },
  } : {}),
  ...(process.argv.includes('--hk-classic-maintenance') ? {
    classicResult: ok => ipcRenderer.invoke('katanos:classicResult',ok===true),
  } : {}),
  storageStats: () => ipcRenderer.invoke('katanos:storageStats'),
  ...(['win32','darwin'].includes(process.platform) && !process.argv.includes('--hk-classic-maintenance') ? {
    softwareUpdate: action => ipcRenderer.invoke('software-update',action),
    chooseSyncFolder: userId => ipcRenderer.invoke('katanos:chooseSyncFolder',userId),
    deviceSync: (userId,action,payload) => ipcRenderer.invoke('katanos:deviceSync',userId,action,payload),
    onOpenAssistant: (id, callback) => {
      const profile = launcherProfile = {id};
      const listener = (_event, owner) => {
        if (profile === launcherProfile && id === owner) callback();
      };
      ipcRenderer.on('katanos:openAssistant', listener);
      void ipcRenderer.invoke('katanos:assistantLauncherBind', id).catch(() => {});
      return () => {
        ipcRenderer.removeListener('katanos:openAssistant', listener);
        if (launcherProfile === profile) {
          launcherProfile = undefined;
          void ipcRenderer.invoke('katanos:assistantLauncherBind', null).catch(() => {});
        }
      };
    },
    assistantLauncherStatus: () => ipcRenderer.invoke('katanos:assistantLauncherStatus'),
    ...(process.platform === 'win32' ? {
    assistantVoiceStatus: () => ipcRenderer.invoke('katanos:assistantVoiceStatus'),
    listenAssistantVoice: async (language, onReady) => {
      const profile = launcherProfile;
      if (!navigator.userActivation?.isActive || !profile) throw new Error(nativeText('请点击语音输入开始听写。', 'Click the microphone to start dictation.'));
      const ready = (_event,id) => {
        if (profile === launcherProfile && profile.id === id && typeof onReady === 'function') onReady();
      };
      ipcRenderer.on('katanos:assistantVoiceReady',ready);
      try {
        const result = await ipcRenderer.invoke('katanos:listenAssistantVoice',profile.id,language);
        return profile === launcherProfile ? result : {status:'cancelled'};
      } finally {
        ipcRenderer.removeListener('katanos:assistantVoiceReady',ready);
      }
    },
    stopAssistantVoice: () => ipcRenderer.invoke('katanos:stopAssistantVoice'),
    cancelAssistantVoice: () => ipcRenderer.invoke('katanos:cancelAssistantVoice'),
    } : {}),
    onAssistantLauncherChanged: callback => {
      const listener = (_event, id) => { if (launcherProfile?.id === id) callback(); };
      ipcRenderer.on('katanos:assistantLauncherChanged', listener);
      return () => ipcRenderer.removeListener('katanos:assistantLauncherChanged', listener);
    },
    setAssistantLauncher: (key, enabled) => {
      if (!navigator.userActivation?.isActive || !launcherProfile) {
        return Promise.reject(new Error(nativeText('请在个人管家窗口中亲自操作。', 'Use this control in the Housekeeper window.')));
      }
      return ipcRenderer.invoke('katanos:setAssistantLauncher', launcherProfile.id, key, enabled);
    },
  } : {}),
  ...(['win32','darwin'].includes(process.platform) && !process.argv.includes('--hk-classic-maintenance') ? {
    loginStartStatus: () => ipcRenderer.invoke('katanos:loginStartStatus'),
    setLoginStart: enabled => {
      if (typeof enabled !== 'boolean' || !navigator.userActivation?.isActive) return Promise.reject(new Error(nativeText('请亲自操作启动开关。', 'Click the launch switch to change this setting.')));
      return ipcRenderer.invoke('katanos:setLoginStart',enabled);
    },
  } : {}),
  generateAI: input => ipcRenderer.invoke('katanos:generateAI',input),
  cancelAI: id => ipcRenderer.invoke('katanos:cancelAI',id),
  assistantEntryReady: userId => ipcRenderer.invoke('katanos:assistantEntryReady',userId),
  assistantEntryReply: payload => ipcRenderer.invoke('katanos:assistantEntryReply',payload),
  assistantEntryBackup: input => ipcRenderer.invoke('katanos:assistantEntryBackup',input),
  assistantUndoRow: input => ipcRenderer.invoke('katanos:assistantUndoRow',input),
  onAssistantEntryRequest: callback => {const listener=(_event,payload)=>callback(payload);ipcRenderer.on('katanos:assistantEntryRequest',listener);return()=>ipcRenderer.removeListener('katanos:assistantEntryRequest',listener);},
  aiPackageAction: (packagePath,action) => ipcRenderer.invoke('katanos:aiPackageAction',packagePath,action),
  bankImportStatus:()=>ipcRenderer.invoke('katanos:bankImportStatus'),
  bankImportResult:input=>ipcRenderer.invoke('katanos:bankImportResult',input),
  bankImportControlReady:userId=>ipcRenderer.invoke('katanos:bankImportControlReady',userId),
  bankImportScan:userId=>ipcRenderer.invoke('katanos:bankImportScan',userId),
  bankImportBackup:payload=>ipcRenderer.invoke('katanos:bankImportBackup',payload),
  bankImportVerifyBackup:evidence=>ipcRenderer.invoke('katanos:bankImportVerifyBackup',evidence),
  bankImportReadPriorState:input=>ipcRenderer.invoke('katanos:bankImportReadPriorState',input),
  bankImportReadBackupRows:input=>ipcRenderer.invoke('katanos:bankImportReadBackupRows',input),
  bankImportOpenFolder:()=>ipcRenderer.invoke('katanos:bankImportOpenFolder'),
  bankImportReply:payload=>ipcRenderer.invoke('katanos:bankImportReply',payload),
  onBankImportRequest:callback=>{const listener=(_event,payload)=>callback(payload);ipcRenderer.on('katanos:bankImportRequest',listener);return()=>ipcRenderer.removeListener('katanos:bankImportRequest',listener);},
  importUbBackup: () => ipcRenderer.invoke('katanos:importUbBackup'),
  saveUbSafetyBackup: (payload) => ipcRenderer.invoke('katanos:saveUbSafetyBackup', payload),
  exportUbFile: (content, format) => ipcRenderer.invoke('katanos:exportUbFile', content, format),
  saveSnapshot: (payload, options) => ipcRenderer.invoke('katanos:saveSnapshot', payload, options),
  saveBackgroundSnapshot: payload => ipcRenderer.invoke('katanos:saveSnapshot', payload, {background:true, encoding:'json-collections'}),
  saveFinanceLite:bytes=>ipcRenderer.invoke('katanos:saveFinanceLite',bytes),
  exportBankRewardsCsv: (content, suggestedName) => ipcRenderer.invoke('katanos:exportBankRewardsCsv', content, suggestedName),
  exportAIReading: (payload) => ipcRenderer.invoke('katanos:exportAIReading', payload),
  exportSnapshot: (payload, suggestedName) =>
    ipcRenderer.invoke('katanos:exportSnapshot', payload, suggestedName),
  exportUserFolder: (payload, suggestedName) =>
    ipcRenderer.invoke('katanos:exportUserFolder', payload, suggestedName),
  importUserFolder: () => ipcRenderer.invoke('katanos:importUserFolder'),
  setFullScreen: (enabled) => ipcRenderer.invoke('katanos:setFullScreen', enabled),
  isFullScreen: () => ipcRenderer.invoke('katanos:isFullScreen'),
  onFullScreenChanged: (callback) => {
    const listener = (_event, enabled) => callback(enabled);
    ipcRenderer.on('katanos:fullScreenChanged', listener);
    return () => ipcRenderer.removeListener('katanos:fullScreenChanged', listener);
  },
  minimize: () => ipcRenderer.invoke('katanos:minimize'),
  confirmClose: (behavior) => ipcRenderer.invoke('katanos:confirmClose', behavior),
  deleteUserData: (userId) => ipcRenderer.invoke('katanos:deleteUserData', userId),
  openExternal: (url) => ipcRenderer.invoke('katanos:openExternal', url),
  copyText: (text) => ipcRenderer.invoke('katanos:copyText', text),
  logError: (payload) => ipcRenderer.invoke('katanos:logError', payload),
  getAppInfo: () => ipcRenderer.invoke('katanos:getAppInfo'),
  openLogFolder: () => ipcRenderer.invoke('katanos:openLogFolder'),
  encryptSecret: (value) => ipcRenderer.invoke('katanos:encryptSecret', value),
  decryptSecret: (value) => ipcRenderer.invoke('katanos:decryptSecret', value),
  signalReady: () => ipcRenderer.invoke('katanos:signalReady'),
  driveBackupStatus: () => ipcRenderer.invoke('katanos:driveBackupStatus'),
  exportQueuedBackup: () => ipcRenderer.invoke('katanos:exportQueuedBackup'),
  readListedBackup: file => ipcRenderer.invoke('katanos:readListedBackup',file),
  selectBackupFolder: () => ipcRenderer.invoke('katanos:selectBackupFolder'),
  writeBackupFile: (options) => ipcRenderer.invoke('katanos:writeBackupFile', options),
  listBackupFiles: (folderPath) => ipcRenderer.invoke('katanos:listBackupFiles', folderPath),
  deleteBackupFile: (filePath) => ipcRenderer.invoke('katanos:deleteBackupFile', filePath),
  checkFolderWritable: (folderPath) => ipcRenderer.invoke('katanos:checkFolderWritable', folderPath),
  onRequestClose: (callback) => {
    const listener = (_event, forceQuit) => callback(forceQuit === true);
    ipcRenderer.on('katanos:requestClose', listener);
    return () => ipcRenderer.removeListener('katanos:requestClose', listener);
  },
});

contextBridge.exposeInMainWorld("rewardTools",Object.fromEntries(["aiRead","aiSave","aiConnect","aiModels","aiRemove","aiRun","aiCancel","selectImages","discardImages","imageExport"].map(name=>[name,(...args)=>ipcRenderer.invoke("rewards:"+name,...args)])));
