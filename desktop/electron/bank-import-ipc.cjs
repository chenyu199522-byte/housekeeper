const path=require('node:path');
const {writeBusinessBackup,readBusinessBackup}=require('./business-backups.cjs');
const crypto=require('node:crypto');
const {atomicJson,readJson}=require('./backup-files.cjs');
const {createBankImportQueue}=require('./bank-import-files.cjs');
const {externalPermitted}=require('./control-errors.cjs');

function installBankImportIPC({ipcMain,getWindow,root,appVersion,externalAllowed}) {
  const requests=new Map();
  const authorize=event=>{if(!getWindow()||event.sender!==getWindow().webContents)throw new Error('银行导入窗口无效');};
  const request=(action,payload)=>new Promise((resolve,reject)=>{
    const win=getWindow();if(!win||win.isDestroyed())return reject(new Error('软件窗口尚未就绪'));
    const id=crypto.randomUUID();
    const timer=setTimeout(()=>{requests.delete(id);reject(new Error('导入处理超时，将在下次扫描重试'));},120000);
    requests.set(id,{resolve,reject,timer});win.webContents.send('katanos:bankImportRequest',{id,action,...payload});
  });
  ipcMain.handle('katanos:bankImportReply',(event,{id,result,error})=>{
    authorize(event);const req=requests.get(id);if(!req)return;
    clearTimeout(req.timer);requests.delete(id);error?req.reject(new Error(String(error))):req.resolve(result);
  });
  let ownerId=null,queue=null,activeProfile=null;
  let controlReady=false;
  const control=require('./bank-control-files.cjs').createBankControl(root,{
    appVersion,externalAllowed,currentUser:()=>activeProfile,
    ready:()=>controlReady&&!!getWindow()&&!getWindow().isDestroyed(),
    execute:(command,digest)=>request('control',{userId:activeProfile,command,digest}),
    onRejected(userId,rejection){
      const win=getWindow();
      if(!userId||userId!==activeProfile||!win||win.isDestroyed())return;
      try{win.webContents.send('katanos:bankImportRequest',{userId,rejection});}
      catch{/* Preserve the original receipt even while closing. */}
    },
  });
  if(!externalPermitted(externalAllowed)) control.start();
  ipcMain.handle('katanos:bankImportControlReady',async(event,userId)=>{
    authorize(event);if(typeof userId!=='string'||!userId)throw new Error('资料编号缺失');
    activeProfile=userId;controlReady=false;await control.setProfile(userId);if(activeProfile!==userId)return false;
    controlReady=true;control.start();return true;
  });
  const getQueue=()=>queue||(queue=createBankImportQueue(root,{
    appVersion,
    validate:raw=>request('validate',{raw,userId:ownerId}),
    transaction:job=>request('commit',{...job,userId:ownerId}),
    checkReceipt:key=>request('hasJob',{key,userId:ownerId}),
  }));
  ipcMain.handle('katanos:bankImportStatus',async event=>{
    authorize(event);
    const profile=activeProfile, owner=await readJson(path.join(root,'owner.json'),null);
    const unavailable={root,waiting:0,processing:0,lastSuccess:null,unavailable:true};
    if(owner&&owner.userId!==profile)return unavailable;
    const status=await getQueue().status({history:!!owner});
    return activeProfile===profile?status:unavailable;
  });
  ipcMain.handle('katanos:bankImportResult',async(event,{userId,fileDigest}={})=>{
    authorize(event);
    if(typeof userId!=='string'||!userId||activeProfile!==userId)throw new Error('命令目标与当前资料不一致');
    if(typeof fileDigest!=='string'||!/^[a-f0-9]{64}$/.test(fileDigest))throw new Error('需要完整的小写 SHA-256 文件摘要');
    const owner=await readJson(path.join(root,'owner.json'),null);
    if(!owner)return {fileDigest,status:'not_found',ledgerStatus:'unknown'};
    if(owner.userId!==userId)throw new Error('导入目录已绑定其他资料');
    if(activeProfile!==userId)throw new Error('命令目标与当前资料不一致');
    ownerId=userId;
    const result=await getQueue().result(fileDigest);
    if(activeProfile!==userId)throw new Error('命令处理期间个人资料已变化');
    return result;
  });
  ipcMain.handle('katanos:bankImportScan',async(event,userId)=>{
    authorize(event);if(typeof userId!=='string'||!userId)throw new Error('资料编号缺失');
    await getQueue().status();
    const owner=await readJson(path.join(root,'owner.json'),null);
    if(owner&&owner.userId!==userId)throw new Error('导入目录已绑定其他资料，不能混用');
    if(!owner)await atomicJson(path.join(root,'owner.json'),{userId});
    ownerId=userId;return getQueue().scan();
  });
  ipcMain.handle('katanos:bankImportBackup',async(event,{key,payload})=>{
    authorize(event);if(!/^[a-f0-9]{64}$/.test(key))throw new Error('备份批次编号无效');
    const {sealBackup}=await import('./backup-format.mjs');
    const sealed=await sealBackup(payload,appVersion);
    const fileName=`before-${key}-${crypto.randomUUID()}.json`;
    await writeBusinessBackup(root,fileName,sealed);
    return {fileName,digest:sealed.integrity.digest};
  });
  ipcMain.handle('katanos:bankImportVerifyBackup',async(event,evidence)=>{
    authorize(event);
    if(!evidence||typeof evidence.fileName!=='string'||!/^before-[a-f0-9]{64}-[a-f0-9-]+\.json$/.test(evidence.fileName))throw new Error('备份凭据无效');
    const {verifyBackup}=await import('./backup-format.mjs');
    const saved=await readBusinessBackup(root,evidence.fileName);await verifyBackup(saved);
    if(saved.integrity.digest!==evidence.digest)throw new Error('原导入备份已变化');return true;
  });
  ipcMain.handle('katanos:bankImportReadPriorState',async(event,{userId,evidence})=>{
    authorize(event);
    if(!userId||activeProfile!==userId||!evidence?.digest)throw Error('核对原始银行资料归属失败');
    let saved;
    try{
      saved=await readBusinessBackup(root,evidence.fileName);
      if(saved?.scope!=='all'||saved.schemaVersion!=='2.0'||saved.backupFormatVersion!==1||
         saved.integrity?.algorithm!=='SHA-256'||saved.integrity.digest!==evidence.digest)throw Error('旧分类依据校验失败');
      await (await import('./backup-format.mjs')).verifyBackup(saved);
    }catch{
      if(activeProfile!==userId)throw Error('银行资料已切换');
      return null; // A missing historical snapshot must never prevent an unrelated new import.
    }
    if(activeProfile!==userId)throw Error('银行资料已切换');
    const profiles=saved.data.users.filter(p=>p.id===userId);
    if(profiles.length!==1)throw Error('原资料不唯一');
    const state=profiles[0].bankImport;
    return {records:state?.records||[],bindings:state?.bindings||[],rows:saved.data.transactions.filter(r=>r.userId===userId)};
  });
  ipcMain.handle('katanos:bankImportReadBackupRows',async(event,input)=>{
    authorize(event);
    const {evidence,userId,transactionIds}=input||{};
    const backupName=/^before-[a-f0-9]{64}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.json$/;
    if(!evidence||typeof evidence.fileName!=='string'||!backupName.test(evidence.fileName)||
      typeof evidence.digest!=='string'||!/^[a-f0-9]{64}$/.test(evidence.digest))throw new Error('备份凭据无效');
    if(typeof userId!=='string'||!userId.trim()||!Array.isArray(transactionIds)||transactionIds.length<1||
      transactionIds.length>100||transactionIds.some(id=>typeof id!=='string'||!id.trim())||
      new Set(transactionIds).size!==transactionIds.length)throw new Error('待核对交易编号无效');
    const saved=await readBusinessBackup(root,evidence.fileName);
    // verifyBackup intentionally accepts old imports; this repair evidence endpoint never does.
    if(saved?.scope!=='all'||saved.schemaVersion!=='2.0'||saved.backupFormatVersion!==1||
      saved.integrity?.algorithm!=='SHA-256'||saved.integrity.digest!==evidence.digest)throw new Error('必须使用完整且校验一致的原始备份');
    const {verifyBackup}=await import('./backup-format.mjs');
    await verifyBackup(saved);
    if(!saved.data.users.some(user=>user.id===userId))throw new Error('备份不含指定个人资料');
    const indexed=new Map(saved.data.transactions.map(row=>[row.id,row]));
    const rows=transactionIds.map(id=>{
      const row=indexed.get(id);
      if(!row||row.userId!==userId)throw new Error('备份交易缺失或归属不匹配');
      return row;
    });
    return {fileName:evidence.fileName,digest:evidence.digest,rows};
  });
  ipcMain.handle('katanos:bankImportOpenFolder',async event=>{authorize(event);await getQueue().status();await require('electron').shell.openPath(root);});
  return {control};
}
module.exports={installBankImportIPC};
