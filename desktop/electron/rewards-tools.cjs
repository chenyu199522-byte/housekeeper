const {createAIService}=require('./rewards-ai-service.cjs');
const {createWebReader}=require('./rewards-web-reader.cjs');
const {createImageStore}=require('./rewards-image-store.cjs');
const fs=require('node:fs');const path=require('node:path');const {randomUUID}=require('node:crypto');
function registerRewardTools({app,ipcMain,dialog,BrowserWindow,session,safeStorage,nativeImage,getWindow}) {
 let ai;
 const directory=()=>path.join(app.getPath('userData'),'reward-ai');
 const atomicWrite=(file,bytes)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,bytes,{flag:'wx',flush:true});fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}};
 const service=()=>ai||(ai=createAIService({directory:directory(),safeStorage,atomicWrite,readOfferPage:createWebReader({BrowserWindow,session})}));
 const handle=(name,action)=>ipcMain.handle('rewards:'+name,(event,...args)=>{
  const win=getWindow();if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw new Error('请求来源无效。');
  return action(...args);
 });
 // Never seed, probe, read or overwrite a machine-wide provider from the active profile.
 handle('aiRead',()=>({providers:[],hasSearchKey:false}));
 handle('aiRun',input=>service().run(input,true));
 handle('aiCancel',()=>service().cancel());
 for(const name of ['aiSave','aiConnect','aiModels','aiRemove'])handle(name,()=>{throw new Error('请在个人管家统一 AI 设置中管理连接。');});
 // Evidence bytes are embedded in RewardState, so normal backups include originals.
 handle('selectImages',async()=>{
  const result=await dialog.showOpenDialog(getWindow(),{title:'添加活动截图',properties:['openFile','multiSelections'],filters:[{name:'图片',extensions:['png','jpg','jpeg','webp','gif','bmp']}]});
  if(result.canceled)return [];
  const images=createImageStore(path.join(app.getPath('temp'),'unused-reward-images'),nativeImage);
  const picked=await images.prepare(result.filePaths);
  return picked.map(item=>({...item,dataUrl:images.preview(item.id,true)}));
 });
 handle('discardImages',()=>{});
 handle('imageExport',async(data,name)=>{
  if(typeof data!=='string'||data.length>36*1024*1024||!/^data:image\/(png|jpeg|webp|gif|bmp);base64,[A-Za-z0-9+/=]+$/.test(data))throw new Error('图片内容无效。');
  const bytes=Buffer.from(data.slice(data.indexOf(',')+1),'base64');if(nativeImage.createFromBuffer(bytes).isEmpty())throw new Error('图片无法读取。');
  const clean=typeof name==='string'?path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,180):'截图.png';
  const result=await dialog.showSaveDialog(getWindow(),{defaultPath:clean||'截图.png'});
  if(!result.canceled)await fs.promises.writeFile(result.filePath,bytes);
  return {canceled:result.canceled};
 });
}
module.exports={registerRewardTools};
