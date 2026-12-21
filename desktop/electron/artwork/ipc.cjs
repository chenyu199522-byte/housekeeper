'use strict';
const {randomUUID}=require('node:crypto');
const {check,PackError}=require('./format.cjs');
const {createLibrary}=require('./library.cjs');
function installArtwork({ipcMain,dialog,serviceRoot,getWindow,locked,setTrayIcon}){
  const library=createLibrary(serviceRoot);
  let pending=null,tail=Promise.resolve();
  const guard=()=>check(!locked(),'请先解锁个人管家。');
  function queue(fn){
    const run=tail.then(async()=>{guard();return fn()});
    tail=run.catch(()=>{});
    return run;
  }
  function show(state){
    guard();
    try{setTrayIcon(state.assets['app.tray'])}catch{state.warning='托盘图标暂不可用，已保留默认图标。'}
    return state;
  }
  function handle(name,fn){
    ipcMain.handle('housekeeper:artwork:'+name,async(_event,...args)=>{
      try{return await queue(()=>fn(...args))}
      catch(e){return {error:e instanceof PackError?e.message:'无法读取或保存素材，请检查文件和可用磁盘空间。'}}
    });
  }
  handle('status',async()=>show(await library.status()));
  handle('prepare',async key=>{
    pending=null;
    let pack;
    if(key===null){
      const result=await dialog.showOpenDialog(getWindow(),{title:'导入素材包',properties:['openFile'],
        filters:[{name:'Housekeeper 素材包',extensions:['hkassets']}]});
      if(result.canceled || result.filePaths.length!==1)return null;
      guard();
      pack=await library.preview(result.filePaths[0]);
    }else pack=await library.load(key);
    guard();
    const token=randomUUID();
    pending={token,pack,until:Date.now()+600000};
    return {token,info:pack.info,assets:pack.assets};
  });
  handle('cancel',token=>{if(pending?.token===token)pending=null;return true});
  handle('confirm',async token=>{
    const ticket=pending;
    check(ticket && ticket.token===token && ticket.until>Date.now(),'预览已失效，请重新选择素材包。');
    const value=await library.commit(ticket.pack,guard);
    pending=null;
    return show(value);
  });
  handle('defaults',async()=>{pending=null;return show(await library.defaults(guard))});
  handle('remove',async key=>{pending=null;return show(await library.remove(key,guard))});
  return {clearPreview:()=>{pending=null}};
}
module.exports={installArtwork};

