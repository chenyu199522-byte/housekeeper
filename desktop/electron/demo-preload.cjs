const { contextBridge, ipcRenderer } = require('electron');

// Some renderer features have browser fallbacks when their native bridge is
// absent. Stop file pickers, dropped files and browser exports as well.
contextBridge.executeInMainWorld({func:()=>{
  for (const key of ['showOpenFilePicker','showDirectoryPicker','showSaveFilePicker','RTCPeerConnection','webkitRTCPeerConnection'])
    Object.defineProperty(window,key,{value:undefined,writable:false,configurable:false});
  const isFile = element=>element instanceof HTMLInputElement && element.type==='file';
  for (const key of ['click','showPicker']) {
    const original=HTMLInputElement.prototype[key];
    if (original) Object.defineProperty(HTMLInputElement.prototype,key,{value:function(...args) {
      if (!isFile(this)) return original.apply(this,args);
    }});
  }
  const block=event=>{event.preventDefault();event.stopImmediatePropagation();};
  window.addEventListener('click',event=>{
    if (event.composedPath().some(el=>isFile(el) || (el instanceof HTMLAnchorElement &&
       (el.hasAttribute('download') || !el.getAttribute('href')?.startsWith('#'))))) block(event);
  },true);
  window.addEventListener('keydown',event=>{
    if (isFile(event.target) && ['Enter',' '].includes(event.key)) block(event);
  },true);
  for (const name of ['dragover','drop','paste']) window.addEventListener(name,event=>{
    const data=event.dataTransfer||event.clipboardData;
    if (data?.files?.length || data?.types?.includes('Files')) block(event);
  },true);
}});

contextBridge.exposeInMainWorld('katanos',{
  demoMode:true,
  initialLanguage:process.argv.filter(arg=>arg.startsWith('--hk-initial-language=')).pop()==='--hk-initial-language=en'?'en':'zh',
  setDisplayLanguage:language=>ipcRenderer.invoke('demo:setDisplayLanguage',language),
  reloadDemoPreview:()=>ipcRenderer.invoke('demo:reloadPreview'),
  assistantEntryBackup:input=>ipcRenderer.invoke('demo:assistantEntryBackup',input),
  assistantUndoRow:input=>ipcRenderer.invoke('demo:assistantUndoRow',input),
  saveSnapshot:payload=>ipcRenderer.invoke('demo:saveSnapshot',payload),
  minimize:()=>ipcRenderer.invoke('demo:minimize'),
  isFullScreen:()=>ipcRenderer.invoke('demo:isFullScreen'),
  setFullScreen:enabled=>ipcRenderer.invoke('demo:setFullScreen',enabled===true),
  onFullScreenChanged:callback=>{
    const listener=(_event,enabled)=>callback(enabled===true);
    ipcRenderer.on('demo:fullScreenChanged',listener);
    return ()=>ipcRenderer.removeListener('demo:fullScreenChanged',listener);
  },
  signalReady:async()=>{},
  onRequestClose:()=>()=>{},
  confirmClose:()=>ipcRenderer.invoke('demo:close'),
});
