'use strict';
// Copied beside a detached runtime. No code or executable is loaded from the
// downloaded archive until the old process has authenticated and staged it.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');
const work=__dirname,here=name=>path.join(work,name);
const mac=process.platform==='darwin';
const plan=JSON.parse(fs.readFileSync(here('plan.json')));
const {root,rel,dataRoot,dir,parentPid,version,id}=plan;
const previous=here(mac?'Previous.app':'previous'),next=here(mac?'Housekeeper.app':'next');
const record=path.join(dir,'transaction.json'),report=path.join(dir,'result.json');
const health=path.join(dir,'health-'+id);
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_NO_ASAR;
const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
const exists=fs.existsSync;
function write(file,data){
  const tmp=file+'.'+id;
  fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flush:true});
  fs.renameSync(tmp,file);
}
async function move(from,to){
  for(let i=0;;i++){
    try{fs.renameSync(from,to);return;}
    catch(e){if(i>=60||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e;await sleep(250);}
  }
}
function launch(trial){
  const args=trial?['--hk-update-health='+id]:[];
  const child=spawn(path.join(root,rel),args,{cwd:root,env,detached:true,windowsHide:true,stdio:'ignore'});
  child.on('error',()=>{});child.unref();
  return child;
}
function finish(result){
  fs.rmSync(path.join(dir,'reserve-'+id),{force:true});
  write(report,{version,result,at:new Date().toISOString()});
  fs.rmSync(record,{force:true});
  fs.rmSync(health,{force:true});
}
async function restore(){
  if(exists(previous)){
    if(exists(root))await move(root,here('rejected'));
    await move(previous,root);
    finish('rollback');
  }else finish('failed');
  launch(false);
}
async function main(){
  if(path.dirname(work)!==path.dirname(root)||!path.basename(work).startsWith('.hk-update-'))throw Error('path');
  if(process.argv.includes('--recover')){
    if(!exists(record))return;
    const saved=JSON.parse(fs.readFileSync(record));
    if(plan.isolated)env.KATANOS_DATA_DIR=dataRoot;
    if(saved.id!==id||saved.work!==work||saved.root!==root||alive(saved.pid))return;
    if(exists(previous)&&fs.lstatSync(previous).isSymbolicLink())throw Error('path');
    if(exists(health)&&fs.readFileSync(health,'utf8')===JSON.stringify(version)){finish('installed');return;}
    return restore();
  }
  fs.writeFileSync(here('listening'),String(process.pid));
  for(let i=0;alive(parentPid)&&i<600;i++)await sleep(200);
  if(alive(parentPid)||!exists(here('approved'))||fs.readFileSync(here('approved'),'utf8')!==id)return;
  const journal={id,work,version,pid:process.pid,root};
  try{
    write(record,journal);
    // Leave room for a failure receipt even if the snapshot fills this volume.
    fs.writeFileSync(path.join(dir,'reserve-'+id),Buffer.alloc(131072,1),{flag:'wx',flush:true});
    // Private, cold snapshot. Never restore over newer user edits or follow
    // directory links into external backup folders. Keep all profile stores.
    const backup=path.join(dir,'before-'+id);
    const cache=new Set(['GPUCache','Code Cache','Cache','DawnGraphiteCache','DawnWebGPUCache','Crashpad']);
    fs.mkdirSync(backup,{mode:0o700});
    for(const name of fs.readdirSync(dataRoot)){
      if(path.join(dataRoot,name)===dir)continue;
      await fs.promises.cp(path.join(dataRoot,name),path.join(backup,name),{recursive:true,errorOnExist:true,force:false,filter:src=>{
      if(src===dir||path.dirname(src)===dataRoot&&(cache.has(path.basename(src))||path.basename(src).startsWith('Singleton')))return false;
      if(fs.lstatSync(src).isSymbolicLink())throw Error('link');
      return true;
    }});
    }
    fs.writeFileSync(here('snapshot.complete'),id,{flush:true});
    await move(root,previous);
    await move(next,root);
    const child=launch(true);
    for(let i=0;i<450;i++){
      await sleep(200);
      if(!child.pid||child.exitCode!==null||child.signalCode)break;
      if(exists(health)&&fs.readFileSync(health,'utf8')===JSON.stringify(version)){
        finish('installed');
        return;
      }
    }
    if(child.pid&&child.exitCode===null&&!child.signalCode){
      child.kill();
      for(let i=0;alive(child.pid)&&i<100;i++)await sleep(100);
      if(alive(child.pid))return;
    }
  }catch(e){
    try{fs.writeFileSync(here('error'),e.code||'install');}catch{}
  }
  await restore();
}
main().catch(e=>{fs.writeFileSync(here('error'),e.code||'install');process.exitCode=1;});
