const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {executable,offlineLockDirectories}=require('./assistant-paths.cjs');
const {versionFailure}=require('../electron/control-version.cjs');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;

async function readExact(root,segments,limit=64*1024*1024) {
  let file=root;
  try {
    for(const segment of ['',...segments.slice(0,-1)]){
      file=path.join(file,segment);
      const stat=await fs.lstat(file);
      if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('回执目录无效');
    }
    file=path.join(file,segments.at(-1));
    const initial=await fs.lstat(file);
    if(initial.isSymbolicLink()||!initial.isFile()||initial.size>limit)throw new Error('回执文件无效');
    const handle=await fs.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      const live=await handle.stat();
      if(live.dev!==initial.dev||live.ino!==initial.ino)throw new Error('回执文件已变化');
      const bytes=await handle.readFile();
      let value;
      try{value=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));}
      catch{throw new Error('本地回执或请求文件格式损坏。');}
      if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('本地回执或请求文件格式损坏。');
      return {bytes,value};
    }finally{await handle.close();}
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}

function validateIdentity(id,expectedDigest){
  if(!uuid.test(id)||expectedDigest!==undefined&&!sha.test(expectedDigest))throw new Error('需要有效命令 UUID 和完整的小写 SHA-256 摘要');
}

async function pendingReceipt(root,id,target,expectedDigest,ownerField){
  const unknown={id,status:'not_found',acknowledged:false,ledgerStatus:'unknown'};
  for(const folder of ['processing','requests']){
    const input=await readExact(root,['control',folder,id+'.json']);
    if(!input)continue;
    if(input.value.id!==id||expectedDigest&&crypto.createHash('sha256').update(input.bytes).digest('hex')!==expectedDigest)
      throw new Error('排队命令与编号或摘要不符');
    if(!target||input.value.payload?.[ownerField]!==target)return unknown;
    return {id,status:folder==='processing'?'processing':'queued',acknowledged:false,ledgerStatus:'unknown'};
  }
  return unknown;
}

// Offline evidence of a single command, never the current state of the ledger.
// Don't return queries, records, warnings, backups or free-form error text.
async function checkOfflineAccess(root) {
  // No running, unlocked app to authorize an offline read. When the lock
  // protects external access, insist on an online query, even if now unlocked.
  let denied=false;
  try{
    for(const dataRoot of await offlineLockDirectories(root)) {
      const state=await readExact(dataRoot,['app-lock-v1.json'],65536);
      if(!state)continue;
      const v=state.value;
      if(v.version!==1||!['off','startup','idle'].includes(v.mode)||!['free','standard','advanced'].includes(v.level)||
          (v.mode==='off')!==(v.level==='free')||typeof v.allowTimers!=='boolean'||
          typeof v.allowExternal!=='boolean'||!Number.isInteger(v.minutes)||v.minutes<1||v.minutes>1440||
          (v.mode==='off'
            ? ['salt','hash','tag','wrapped','pending'].some(k=>Object.hasOwn(v,k))
            : typeof v.salt!=='string'||!/^[a-f0-9]{32}$/.test(v.salt)||typeof v.hash!=='string'||!sha.test(v.hash)||
              typeof v.tag!=='string'||!sha.test(v.tag)||typeof v.wrapped!=='string'||!v.wrapped||
              crypto.createHash('sha256').update(v.wrapped).digest('hex')!==v.hash))
        throw Error();
      if(Object.hasOwn(v,'pending')||v.mode!=='off'&&!v.allowExternal)denied=true;
    }
  }catch{
    throw new Error('无法确认管家锁定设置，已禁止离线读回。请打开管家检查设置并使用在线查询。');
  }
  if(denied)throw new Error('应用锁禁止离线读取回执。请在管家解锁后使用在线 result、query 或 bank result 查询。');
}
async function guardedReceipt(read,root,...args){
  await checkOfflineAccess(root);
  const receipt=await read(root,...args);
  await checkOfflineAccess(root);
  return receipt;
}
async function assistantReceipt(root,id,userId,expectedDigest){
  validateIdentity(id,expectedDigest);
  if(!userId?.trim())throw new Error('请用 --user 指定原命令所属资料');
  const saved=await readExact(root,['control','responses',id+'.json']);
  if(!saved)return pendingReceipt(root,id,userId,expectedDigest,'expectedUserId');
  const receipt=saved.value;
  if(receipt?.id!==id||!sha.test(receipt.digest)||expectedDigest&&receipt.digest!==expectedDigest||typeof receipt.ok!=='boolean')
    throw new Error('原回执与命令编号或摘要不符');
  if(receipt.userId!==userId||(receipt.result?.userId!==undefined&&receipt.result.userId!==userId))
    throw new Error('无法验证这份助手回执属于目标资料');
  const {digest,ok,action,at,appVersion,errorCode}=receipt;
  const summary={id,digest,userId,action,at,appVersion,ok,errorCode,acknowledged:true,status:'acknowledged',ledgerStatus:'unknown'};
  if(ok && ['commit','undo-commit','result'].includes(action)){
    const value=action==='result'?(receipt.result?.batch??receipt.result?.lastBatch):receipt.result;
    if(value && typeof value.batchId==='string'){
      summary.batchId=value.batchId;
      if(Number.isSafeInteger(value.applied))summary.applied=value.applied;
      if(Number.isSafeInteger(value.skipped))summary.skipped=value.skipped;
      summary.undone=!!(value.undone||value.undoneAt);
    }
  }
  return summary;
}

async function bankReceipt(root,id,requestedUser,expectedDigest){
  validateIdentity(id,expectedDigest);
  const activeUser=async()=>{
    const identity=await readExact(root,['control','profile.json'])||await readExact(root,['owner.json']);
    return identity?.value?.userId;
  };
  const userId=await activeUser();
  if(requestedUser&&userId&&requestedUser!==userId)throw new Error('目标资料与本地银行接口绑定不一致');
  const target=userId||requestedUser;
  const file=id+'.json',saved=await readExact(root,['control','responses',file]);
  if(saved){
    const receipt=saved.value;
    if(receipt.id!==id||expectedDigest&&receipt.digest!==expectedDigest)throw new Error('原回执与命令编号或摘要不符');
    let owner=receipt.userId||receipt.result?.userId;
    if(!owner&&sha.test(receipt.digest)){
      // Older processors archived the exact request under its digest or UUID.
      for(const name of [id+'-'+receipt.digest+'.json',file]){
        const original=await readExact(root,['control','processed',name]);
        if(original&&original.value.id===id&&crypto.createHash('sha256').update(original.bytes).digest('hex')===receipt.digest){
          owner=original.value.payload?.userId;break;
        }
      }
    }
    if(!userId||owner!==userId||(receipt.result?.userId&&receipt.result.userId!==userId)||await activeUser()!==userId)
      throw new Error('无法验证这份银行回执属于目标资料');
    return {value:receipt,bytes:saved.bytes};
  }
  return {value:await pendingReceipt(root,id,target,expectedDigest,'userId')};
}

async function localServiceEvidence(isDefaultRoot){
  let localApp='unknown';
  if(isDefaultRoot&&!process.env.KATANOS_DATA_DIR&&process.platform==='win32'){
    try{
      // The two CLI processes also use Housekeeper.exe in ELECTRON_RUN_AS_NODE mode.
      const skip=[process.pid];
      if(process.versions.electron && path.basename(process.argv[1] || '') === 'bank-control.cjs') skip.push(process.ppid);
      const ps=path.join(process.env.SystemRoot, 'System32','WindowsPowerShell','v1.0','powershell.exe');
      const {stdout}=await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',
        "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "+
        "Get-Process -Name Housekeeper -ErrorAction SilentlyContinue | Where-Object { $_.Id -notin @("+skip.join(',')+") } | ForEach-Object { if ($_.Path) { $_.Path } else { '?' } }; exit 0"],{windowsHide:true,timeout:3500});
      const paths=stdout.trim().split(/\r?\n/);
      if(paths.some(p=>p.toLowerCase()===executable.toLowerCase()))localApp='running';
      else if(!paths.includes('?'))localApp='not_running';
    }catch{}
  }
  return {localApp,remoteConnection:'unobservable'};
}

async function writeReceipt(bytes,out) {
  const dest=path.resolve(out),tmp=dest+'.'+crypto.randomUUID()+'.tmp';
  await fs.mkdir(path.dirname(dest),{recursive:true});
  try{await fs.writeFile(tmp,bytes,{flag:'wx'});await fs.rename(tmp,dest);}
  finally{await fs.unlink(tmp).catch(()=>{});}
  return dest;
}
function checkGuardResponse(command,receipt){
  if(command.version!==2)return receipt;
  const failure=versionFailure(receipt.appVersion,command.minAppVersion);
  if(!failure)return receipt;
  const {result,...metadata}=receipt;
  return {...metadata,ok:false,errorCode:failure.code,error:failure.message};
}
module.exports={
  assistantReceipt:(...args)=>guardedReceipt(assistantReceipt,...args),
  bankReceipt:(...args)=>guardedReceipt(bankReceipt,...args),
  localServiceEvidence,writeReceipt,checkGuardResponse
};
