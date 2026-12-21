const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {atomicJson}=require('./backup-files.cjs');
const {archiveDuplicate,receiptExists}=require('./control-receipts.cjs');
const {appVersionDefault,coded,checkVersions,errorCode,externalPermitted,externalFailure}=require('./control-errors.cjs');
const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);

/** Local file protocol: no HTTP listener, shell execution, arbitrary paths or DB access. */
function createBankControl(root,{execute,ready=()=>true,appVersion=appVersionDefault,currentUser=()=>undefined,onRejected,externalAllowed}) {
  const base=path.join(root,'control');
  const folders=Object.fromEntries(['requests','processing','responses','processed'].map(n=>[n,path.join(base,n)]));
  let serial=Promise.resolve(),profileWrites=Promise.resolve(),timer;
  const init=async()=>{for(const dir of [root,base,...Object.values(folders)]){await fs.mkdir(dir,{recursive:true});if((await fs.lstat(dir)).isSymbolicLink())throw new Error('Control directories must not be links');}};
  const run=async()=>{
    // No renderer is mounted during cold lock. Consume and reject only the
    // external control channel. The scheduled bank file queue is independent.
    if(!ready()&&externalPermitted(externalAllowed))return;
    await init();
    for(const entry of await fs.readdir(folders.requests,{withFileTypes:true})){
      if(entry.isFile()&&validId(entry.name.slice(0,-5))&&entry.name.endsWith('.json')){
        const target=path.join(folders.processing,entry.name);
        try{await fs.lstat(target);}catch(error){if(error.code!=='ENOENT')throw error;await fs.rename(path.join(folders.requests,entry.name),target);}
      }
    }
    for(const entry of await fs.readdir(folders.processing,{withFileTypes:true})){
      if(!entry.isFile()||!entry.name.endsWith('.json')||!validId(entry.name.slice(0,-5)))continue;
      const file=path.join(folders.processing,entry.name),id=entry.name.slice(0,-5);
      const userId=currentUser();
      if(await archiveDuplicate(folders,id)){
        onRejected?.(userId,{code:'duplicate'});
        continue;
      }
      let digest,result,action,receivedAt,dispatched=false;
      try{
        const stat=await fs.lstat(file);if(stat.isSymbolicLink()||stat.size>20*1024*1024)throw new Error('Control file invalid or too large');
        receivedAt=stat.mtimeMs;
        const bytes=await fs.readFile(file);if(bytes.length>20*1024*1024)throw new Error('Control file too large');
        digest=crypto.createHash('sha256').update(bytes).digest('hex');
        const command=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
        if(!command||typeof command!=='object'||command.id!==id)throw coded('invalid_request','Invalid control envelope');
        const supported=['status','preview','configure','scan','result','review-list','review-preview','review-commit','accounts-preview','accounts-sync','card-flow-read','classification-status','classification-trial','classification-preview','classification-commit','records-query','weekly-deposits'].includes(command.action);
        if(supported) action=command.action;
        if(!externalPermitted(externalAllowed,receivedAt))throw externalFailure(false);
        checkVersions(command,appVersion);
        if(!supported)throw coded('unsupported_action','Unsupported control command');
        const expires=Date.parse(command.expiresAt);
        if(!Number.isFinite(expires)||expires>Date.now()+10*60000)throw coded('invalid_request','Control expiration invalid');
        if(expires<Date.now())throw coded('expired_request','Control command expired; inspect state before retrying');
        if(userId&&command.payload?.userId&&command.payload.userId!==userId)throw coded('profile_mismatch','命令目标与当前资料不一致');
        if(!externalPermitted(externalAllowed,receivedAt))throw externalFailure(false);
        if(!ready())return;
        dispatched=true;
        const value=await execute(command,digest);
        if(!externalPermitted(externalAllowed,receivedAt))throw externalFailure(true);
        if(userId!==currentUser())throw coded('profile_mismatch','命令处理期间个人资料已变化，请按原编号核查');
        result={id,digest,action,appVersion,userId,ok:true,result:value,at:new Date().toISOString()};
      }catch(error){
        const blocked=error?.code==='external_locked'||error?.code==='external_lock_changed'||!externalPermitted(externalAllowed,receivedAt);
        if(blocked) error=externalFailure(dispatched);
        result={id,digest,action,appVersion,userId:blocked?undefined:userId,ok:false,errorCode:errorCode(error),error:String(error.message||error),at:new Date().toISOString()};
        if(!dispatched)onRejected?.(userId,{action,code:result.errorCode});
      }
      // Never overwrite a previous receipt on an ID/content conflict.
      if(!await receiptExists(path.join(folders.responses,entry.name)))await atomicJson(path.join(folders.responses,entry.name),result);
      await fs.rename(file,path.join(folders.processed,`${id}-${digest||crypto.randomUUID()}.json`));
    }
  };
  const scan=()=>{const next=serial.catch(()=>{}).then(run);serial=next;return next;};
  return {folders,scan,setProfile(userId){
    profileWrites=profileWrites.catch(()=>{}).then(async()=>{await init();await atomicJson(path.join(base,'profile.json'),{userId,appVersion});});return profileWrites;},
    start(){if(!timer){timer=setInterval(()=>void scan().catch(()=>{}),2000);timer.unref?.();void scan().catch(()=>{});}},stop(){clearInterval(timer);timer=null;}};
}
module.exports={createBankControl};
