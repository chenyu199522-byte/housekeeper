const fs = require('node:fs/promises');
const path = require('node:path');
const {Worker, isMainThread, parentPort, workerData} = require('node:worker_threads');
const {maintainBackups} = require('./business-backups.cjs');
const {PARTS,restoreProfiles} = require('./profile-files.cjs');
const {protectionEnabled} = require('./protected-json.cjs');

async function bytes(dir) {
  let total=0;
  let entries;
  try {entries=await fs.readdir(dir,{withFileTypes:true});}
  catch(error) { if(error.code==='ENOENT')return 0;throw error; }
  for(const entry of entries) {
    if(entry.isSymbolicLink())continue;
    const file=path.join(dir,entry.name);
    try {
      if(entry.isDirectory())total+=await bytes(file);
      else if(entry.isFile())total+=(await fs.lstat(file)).size;
    } catch(error) { if(error.code!=='ENOENT')throw error; }
  }
  return total;
}

async function storageStats({data,bank,assistant}) {
  const folder=path.join(data,'katanos');
  const [profiles,modules,parts,bankBackups,assistantBackups]=await Promise.all([
    Promise.all(['users.json','meta.json'].map(async name=>{
      try{return (await fs.lstat(path.join(folder,name))).size;}
      catch(e){if(e.code==='ENOENT')return 0;throw e;}
    })), bytes(path.join(folder,'users')),bytes(path.join(folder,PARTS)),
    bytes(path.join(bank,'backups')),bytes(path.join(assistant,'backups')),
  ]);
  return {profiles:profiles[0]+profiles[1],modules,parts,bankBackups,assistantBackups};
}

// One worker per maintenance pass. Its own module cache retains failed-file
// signatures across batches so an unreadable file cannot starve other backups.
if(!isMainThread && workerData?.housekeeperMaintenance===1) {
  parentPort.on('message',async key=>{
    if(key!=='bank' && key!=='assistant')return;
    try {parentPort.postMessage(await maintainBackups(workerData.roots[key],{limit:1,mode:'pack'}));}
    catch {parentPort.postMessage({failed:1,remaining:0,processed:0});}
  });
}

function createMaintenance(roots,idle,delay=30000) {
  let timer,worker,stopped=false,running,finish;
  const queue=['bank','assistant'];
  const state={processed:0,failed:0,phase:'waiting'};
  function schedule() {
    if(stopped||running||timer)return;
    timer=setTimeout(tick,delay);
    timer.unref?.();
  }
  function finishPass() {
    state.phase=state.failed?'attention':'done';
    if(worker)void worker.terminate();
    worker=undefined;
  }
  function received(result) {
    if(!running)return;
    const current=queue.shift();
    if(result.remaining)queue.push(current);
    state.processed+=result.processed;
    state.failed+=result.failed;
    finish();
    running=finish=undefined;
    if(!queue.length||stopped)return finishPass();
    state.phase='waiting';
    schedule();
  }
  function tick(){
    timer=undefined;
    if(stopped||!queue.length)return;
    // The worker has no access to unlocked keys. Do not give it a plaintext
    // maintenance job while new backups must use the protected format.
    if(protectionEnabled('backup'))return finishPass();
    if(!idle())return schedule();
    state.phase='working';
    running=new Promise(resolve=>{finish=resolve;});
    const failure=()=>{
      if(!worker||stopped&&!running)return;
      if(!running) {
        clearTimeout(timer);
        state.failed++;
        queue.length=0;
        return finishPass();
      }
      queue.splice(1);
      received({processed:0,failed:1,remaining:0});
    };
    try{
      if(!worker) {
        worker=new Worker(__filename,{workerData:{housekeeperMaintenance:1,roots}});
        worker.on('message',received);
        worker.on('error',failure);
        worker.on('exit',failure);
      }
      worker.postMessage(queue[0]);
    }catch{
      queue.splice(1);
      received({processed:0,failed:1,remaining:0});
    }
  }
  return {
    start:schedule,
    async stats(){return {...await storageStats(roots),...state};},
    async stop(){
      stopped=true;
      clearTimeout(timer);
      if(running)await running;
      if(worker)await worker.terminate();
      worker=undefined;
    },
  };
}

async function restoreClassicFiles(roots) {
  if(protectionEnabled() || protectionEnabled('backup'))throw Error('资料保护已开启，不能还原到旧版格式。');
  for(const dir of [roots.bank,roots.assistant]){
    const result=await maintainBackups(dir,{limit:Number.MAX_SAFE_INTEGER,mode:'restore'});
    if(result.failed||result.remaining)throw Error('备份未全部还原。');
  }
  await restoreProfiles(path.join(roots.data,'katanos'));
}

module.exports={storageStats,createMaintenance,restoreClassicFiles};
