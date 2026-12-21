const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {sealJson,openJson,isSealed,protectionEnabled} = require('./protected-json.cjs');

async function atomicJson(file, data, {compact = false, existingDirectory = false} = {}) {
  if(!existingDirectory) await fs.mkdir(path.dirname(file), {recursive:true});
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  const json = JSON.stringify(data, null, compact ? 0 : 2);
  try {
    const handle = await fs.open(tmp, 'wx');
    try { await handle.writeFile(json, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    if (await fs.readFile(tmp, 'utf8') !== json) throw new Error('备份写入校验失败。');
    await fs.rename(tmp, file);
  } finally { await fs.unlink(tmp).catch(()=>{}); }
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

// Old Drive jobs are read-only. Never probe the sync mount, deliver, or prune
// when opening Settings. A native Save As dialog is required to copy a file.
const CLOUD_NAME = /^housekeeper-cloud-[\w.-]+\.json$/;
function queuedBackups(dataRoot) {
  const root=path.join(dataRoot,'cloud-backup'), outbox=path.join(root,'outbox');
  async function inspect() {
    const [config,receipt,uploaded,staged,names]=await Promise.all([
      readJson(path.join(root,'config.json'),{}), readJson(path.join(root,'delivered.json'),{}),
      readJson(path.join(root,'uploaded.json'),{}), readJson(path.join(root,'staged.json'),{}),
      fs.readdir(outbox,{withFileTypes:true}).catch(err=>{if(err.code==='ENOENT')return [];throw err;})
    ]);
    const waiting=names.filter(entry=>entry.isFile() && CLOUD_NAME.test(entry.name)).map(entry=>entry.name).filter(name=>{
      const delivery=receipt.files?.[name];
      if(config.transport!=='drive-desktop')return name===staged.fileName && uploaded.digest!==staged.digest;
      return !config.destinationId || delivery?.destinationId!==config.destinationId ||
        delivery.fileName!==name || !delivery.deliveredAt || !delivery.digest ||
        (name===staged.fileName && delivery.digest!==staged.digest);
    }).sort();
    const latest=waiting.at(-1);
    const file=latest && path.join(outbox,latest);
    const size=file?(await fs.lstat(file)).size:0;
    return {file,staged,status:{enabled:false,connected:false,account:'',folderUrl:'',
      syncDirectory:config.syncDirectory || '',lastPreparedAt:staged.timestamp||null,lastUploadedAt:null,
      pending:!!file,pendingCount:waiting.length,latestSize:size,error:null,runState:'paused'}};
  }
  return {
    async status(){return (await inspect()).status;},
    async latest(){
      const {file,staged}=await inspect();
      if(!file || !(await fs.lstat(file)).isFile())throw Error('No queued backup');
      const stored=await readJson(file,null);
      const backup=openJson(stored);
      const {verifyBackup,hasProfileApiKey,sealPortableBackup}=await import('./backup-format.mjs');
      if(backup?.scope!=='all' || !backup.integrity)throw Error('Expected a complete backup');
      await verifyBackup(backup);
      if(path.basename(file)===staged.fileName && backup.integrity.digest!==staged.digest)throw Error('Backup has changed');
      const redact=hasProfileApiKey(backup);
      const clean=redact?await sealPortableBackup(backup,backup.appVersion):backup;
      const result=isSealed(stored)&&!redact?stored:sealJson(clean,'backup');
      if((isSealed(stored)||protectionEnabled('backup'))&&!isSealed(result))throw Error('Unlock backup protection first');
      return {name:path.basename(file),data:result};
    }
  };
}

// Never recreate a missing mount or use the application's live data directory.
async function backupDirectory(folder,dataRoot) {
  if(typeof folder!=='string'||!path.isAbsolute(folder))throw Error('Select a backup folder');
  const dir=await fs.realpath(folder);
  const local=await fs.realpath(dataRoot);
  const rel=path.relative(local,dir);
  if(!(await fs.stat(dir)).isDirectory() || !(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)))
    throw Error('Choose a folder outside the application data directory');
  return dir;
}

const LOCAL_NAME=/^katanos-backup-[\w.-]+\.json$/;
function folderBackups(dataRoot) {
  const {backupSelection}=require('./desktopPolicy.cjs');
  const selection=backupSelection();
  // Cache metadata only. Do not pull every unchanged cloud file again on refresh.
  const cache=new Map();
  const fingerprint=s=>[s.dev,s.ino,s.ctimeMs,s.mtimeMs,s.size].join('/');
  async function list(folder) {
    const dir=await backupDirectory(folder,dataRoot);
    const results=[];
    for(const name of await fs.readdir(dir)){
      if(!LOCAL_NAME.test(name))continue;
      const file=path.join(dir,name);
      try {
        const stat=await fs.lstat(file);
        if(!stat.isFile())continue;
        const key=fingerprint(stat);
        let entry=cache.get(file);
        if(!entry||entry.key!==key){
          const payload=openJson(await readJson(file,null));
          if(!payload?.integrity || !['all','user'].includes(payload.scope))continue;
          const {verifyBackup}=await import('./backup-format.mjs');
          await verifyBackup(payload);
          if(payload.scope==='user' && !payload.userId)continue;
          entry={key,scope:payload.scope,userId:payload.scope==='user'?payload.userId:undefined};
          if(cache.size>=300)cache.delete(cache.keys().next().value);
          cache.set(file,entry);
        }
        results.push({name,path:file,size:stat.size,mtime:stat.mtimeMs,scope:entry.scope,userId:entry.userId,stat});
      } catch { /* A missing, corrupt or locked file is never eligible for rotation. */ }
    }
    selection.begin();
    for(const row of results)selection.remember(row.path,row.stat);
    return results.map(({stat,...row})=>row);
  }
  return {
    list,
    async read(file){
      const stat=await fs.lstat(file);
      if(!selection.matches(file,stat))throw Error('Refresh backup history');
      const raw=await readJson(file,null);
      if(!selection.matches(file,await fs.lstat(file)))throw Error('Backup has changed');
      return raw;
    },
    async remove(file){
      if(typeof file!=='string'||!selection.consume(file,await fs.lstat(file)))return false;
      await fs.unlink(file);
      cache.delete(file);
      return true;
    },
    async write(folder,name,data){
      if(typeof name!=='string'||!LOCAL_NAME.test(name))throw Error('Invalid backup filename');
      const {verifyBackup}=await import('./backup-format.mjs');
      await verifyBackup(data,{requireSeal:true});
      const dir=await backupDirectory(folder,dataRoot);
      const file=path.join(dir,name);
      const existing=await fs.lstat(file).catch(err=>{if(err.code==='ENOENT')return null;throw err;});
      if(existing)throw Error('Backup already exists');
      await atomicJson(file,sealJson(data,'backup'),{compact:true,existingDirectory:true});
      return {success:true,path:file,sizeBytes:(await fs.lstat(file)).size};
    }
  };
}
module.exports = {atomicJson,readJson,queuedBackups,backupDirectory,folderBackups};
