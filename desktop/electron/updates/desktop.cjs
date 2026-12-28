'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createClient,newer,atomic,validFile}=require('./client.cjs');
const {stage}=require('./install.cjs');
const day=86400000;
function checkDb(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('katanos_storage');
    req.onupgradeneeded=()=>req.transaction.abort();
    req.onerror=()=>reject(Error());
    req.onsuccess=()=>{
      const db=req.result;
      if(db.version!==1||!db.objectStoreNames.contains('kv')){db.close();reject(Error());return;}
      const tx=db.transaction('kv','readonly'),store=tx.objectStore('kv');
      const keys=['chronos_users','chronos_current_user','chronos_transactions'].map(k=>store.get(k));
      tx.onabort=()=>reject(Error());
      tx.oncomplete=()=>{
        db.close();
        resolve(keys.map(x=>typeof x.result==='string'&&x.result.length>0));
      };
    };
  });
}
function classify(e){
  if(['storage','trust','platform','unconfigured','incompatible','busy','install'].includes(e.message))return e.message;
  return ['ENOSPC','EACCES','EROFS','EPERM','EDQUOT'].includes(e.code)?'storage':'network';
}
function register({app,ipcMain,serviceRoot,dataRoot,getWindow,canInstall,flush,background}){
  const dir=path.join(serviceRoot,'software-updates-v1'),current=app.getVersion(),target=process.platform+'-'+process.arch;
  const settings=path.join(dir,'preferences.json'),result=path.join(dir,'result.json'),journal=path.join(dir,'transaction.json');
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const prefs={automatic:true,history:[]};
  const view={current,phase:'idle',progress:0};
  let client,task,autoRun,abort,manifest,due=0;
  const save=()=>atomic(settings,prefs);
  const history=entry=>{prefs.history=[entry,...prefs.history].slice(0,50);save();};
  function record(event,version){history({at:new Date().toISOString(),result:event,version});}
  function consume(){
    if(!fs.existsSync(result))return;
    const entry=read(result);
    if(!['installed','rollback','failed'].includes(entry.result))throw Error('install');
    if(entry.result!=='installed'){prefs.skipped=entry.version;view.phase='skipped';}
    if(prefs.history[0]?.at!==entry.at)history(entry);
    fs.unlinkSync(result);
  }
  function show(m){
    manifest=m;view.latest=m.version;view.notes=m.notes;
    view.phase=!newer(m.version,current)?'current':prefs.skipped===m.version?'skipped':'available';
  }
  function snapshot(){
    try{consume();}catch{view.phase='error';view.error='storage';}
    return {...view,automatic:prefs.automatic,history:prefs.history};
  }
  function hasLocalArchive(){
    // Rechecked cryptographically before staging. Offline restarts can
    // still use an already verified download.
    return fs.existsSync(path.join(dir,manifest.assets[target].name));
  }
  function ready(){
    view.progress=100;
    view.phase=prefs.deferred===manifest.version?'deferred':'ready';
  }
  try{
    client=createClient({dir,current,target});
    if(fs.existsSync(settings)){
      const data=read(settings);
      if(typeof data.automatic!=='boolean'||!Array.isArray(data.history))throw Error();
      Object.assign(prefs,data);
    }
    consume();
    const old=client.cached();
    if(old){
      show(old);
      if(view.phase==='available'&&prefs.ready===old.version&&fs.existsSync(path.join(dir,old.assets[target].name)))ready();
    }
  }catch{prefs.automatic=false;view.phase='error';view.error='storage';}
  async function run(action,automatic){
    if(!client)throw Error('storage');
    view.error=undefined;
    if(action==='check'){
      view.phase='checking';
      const m=await client.check(abort.signal);
      if(!automatic&&prefs.skipped===m.version){delete prefs.skipped;save();}
      show(m);
      due=Date.now()+day;
      if(view.phase!=='available')return;
      if(await validFile(path.join(dir,m.assets[target].name),m.assets[target])){ready();return;}
      if(!automatic||!prefs.automatic)return;
      action='download';
    }
    if(action==='download'&&manifest&&view.phase==='available'){
      view.phase='downloading';view.progress=0;
      await client.download(manifest,n=>{view.progress=n;},abort.signal);
      prefs.ready=manifest.version;record('downloaded',manifest.version);
      ready();
    }else if(action==='install'&&manifest&&['ready','deferred'].includes(view.phase)){
      view.phase='installing';
      if(!canInstall()||fs.existsSync(journal))throw Error('busy');
      const m=client.cached();
      if(!m||!newer(m.version,current)||JSON.stringify(m)!==JSON.stringify(manifest))throw Error('trust');
      const asset=m.assets[target],file=path.join(dir,asset.name);
      const start=await stage({file,asset,app,dataRoot,version:m.version,current,dir});
      if(!canInstall())throw Error('busy');
      await flush();
      const baseline=await inspect();
      if(!baseline||!baseline[0]||!baseline[1])throw Error('incompatible');
      atomic(path.join(dir,'baseline.json'),baseline);
      await start();
      setImmediate(()=>app.quit());
    }
  }
  async function inspect(){
    try{
      return await getWindow().webContents.executeJavaScript('('+checkDb.toString()+')()');
    }catch{return null;}
  }
  function start(action,automatic){
    autoRun=automatic;abort=new AbortController();
    task=run(action,automatic).catch(e=>{
      if(abort.signal.aborted){view.phase=manifest&&newer(manifest.version,current)?'available':'idle';return;}
      const installing=view.phase==='installing';
      view.error=classify(e);view.phase='error';
      if(installing&&view.error==='network')view.error='install';
      if(automatic){
        due=Date.now()+(view.error==='network'?15*60000:day);
        if(view.error==='network'&&manifest&&prefs.ready===manifest.version&&newer(manifest.version,current)&&
          prefs.skipped!==manifest.version&&hasLocalArchive())ready();
      }
      try{record('failed',manifest?.version||current);}catch{}
    }).finally(()=>{task=null;autoRun=false;});
  }
  ipcMain.handle('software-update',async(_event,action)=>{
    if(action==='status'||view.phase==='installing')return snapshot();
    if(action==='disable'||action==='enable'){
      prefs.automatic=action==='enable';save();
      if(!prefs.automatic&&autoRun)abort.abort();
      if(prefs.automatic&&!task)start('check',true);
    }else if(!task){
      if(action==='skip'&&manifest&&['available','deferred','ready'].includes(view.phase)){
        prefs.skipped=manifest.version;record('skipped',manifest.version);view.phase='skipped';
      }else if(action==='later'&&view.phase==='ready'){
        prefs.deferred=manifest.version;save();ready();
      }else if(['check','download','install'].includes(action))start(action,false);
    }
    return snapshot();
  });
  const tick=()=>{
    if(!app.isPackaged||background||!prefs.automatic||task||view.phase==='installing'||Date.now()<due||fs.existsSync(journal))return;
    start('check',true);
  };
  if(app.isPackaged&&!background){
    setTimeout(tick,5000).unref();
    setInterval(tick,60000).unref();
  }
  return async function healthy(){
    if(!fs.existsSync(journal))return;
    const job=read(journal);
    if(!/^[0-9a-f-]{36}$/.test(job.id)||!Number.isInteger(job.pid)||job.pid<1)return;
    if(job.version!==current){
      // Power lost while preparing the backup, before exchanging programs.
      try{process.kill(job.pid,0);return;}catch(e){if(e.code!=='ESRCH')return;}
      if(!newer(job.version,current))return;
      record('failed',job.version);
      fs.rmSync(path.join(dir,'reserve-'+job.id),{force:true});
      fs.unlinkSync(journal);
      return;
    }
    const baseline=read(path.join(dir,'baseline.json')),now=await inspect();
    if(!now||baseline.some((had,i)=>had&&!now[i]))return;
    atomic(path.join(dir,'health-'+job.id),current);
    if(!process.argv.includes('--hk-update-health='+job.id)){
      // Restart after power loss between directory activation and confirmation.
      try{process.kill(job.pid,0);return;}catch{}
      fs.rmSync(path.join(dir,'reserve-'+job.id),{force:true});
      record('installed',current);
      fs.unlinkSync(journal);
    }
  };
}
module.exports={register};
