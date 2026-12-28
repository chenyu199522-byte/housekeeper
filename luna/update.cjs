'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash,randomUUID}=require('node:crypto');
const rt=require('./runtime.cjs');
const {slots,open,read,resolveSlot,privateDir}=require('./update-slots.cjs');
const {createClient,newer}=require('./updates/client.cjs');
const current=rt.version;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function check(ok,message){if(!ok)throw Error(message);}
function unpack(file,directory,asset){
  const bytes=fs.readFileSync(rt.regular(file));
  check(bytes.length===asset.size&&sha(bytes)===asset.sha256,'Luna archive changed after verification.');
  const env={...process.env};
  delete env.TAR_OPTIONS;
  // Only ordinary files and directories from the signed Linux artifact.
  // Feed the verified bytes to tar, never re-open the cache by pathname.
  const tar=mode=>execFileSync('tar',[mode,'-'],{env,input:bytes,cwd:directory,windowsHide:true,
    encoding:'utf8',timeout:60000,stdio:['pipe','pipe','pipe']});
  const paths=tar('-tzf').trimEnd().split(/\r?\n/);
  const types=tar('-tvzf').trimEnd().split(/\r?\n/);
  check(paths.length===types.length&&paths.length<5000&&paths.every((p,i)=>
    /^[-d]/.test(types[i])&&p.replace(/\/$/,'').split('/').every(k=>/^[A-Za-z0-9_][a-zA-Z0-9_+.-]*$/.test(k))&&
    !/^(?:data|node_modules)(?:\/|$)/i.test(p)),'Unexpected entry in Luna archive.');
  tar('-xzf');
}
function durable(dir){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const item=path.join(dir,entry.name);
    if(entry.isDirectory())durable(item);
    else{rt.regular(item);sync(item);}
  }
  if(process.platform!=='win32')sync(dir);
}
function sync(p){
  const fd=fs.openSync(p,process.platform==='win32'?'r+':'r');
  try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
async function probe(dir,version){
  check(JSON.parse(fs.readFileSync(rt.regular(path.join(dir,'release.json')))).version===version,'Luna package version mismatch.');
  for(const file of ['luna.cjs','update.cjs','update-slots.cjs','runtime.cjs','updates/client.cjs','updates/delta.cjs','updates/public.pem'])
    rt.regular(path.join(dir,file));
  const home=fs.mkdtempSync(path.join(path.dirname(dir),'.luna-health-'));
  let snapshot;
  try{
    let owner;
    if(fs.existsSync(rt.primary)){
      owner=rt.inspect(rt.primary);
      const {name,sha256}=await rt.snapshot('update-'+randomUUID().replaceAll('-',''),undefined,owner);
      snapshot=name;
      const copy=path.join(home,'ledger.sqlite');
      fs.copyFileSync(rt.location('snapshots',name),copy,fs.constants.COPYFILE_EXCL);
      check(sha(fs.readFileSync(copy))===sha256,'Luna safety copy mismatch.');
    }
    const cli=rt.regular(path.join(dir,'luna.cjs'));
    const result=JSON.parse(execFileSync(process.execPath,['--no-warnings','-e','require(process.argv[1]).entry(process.cwd())',cli,owner?'status':'init'],{
      cwd:dir,windowsHide:true,encoding:'utf8',timeout:45000,env:{...process.env,LUNA_HOME:home},
      stdio:['ignore','pipe','pipe']}));
    check(result.ok&&result.version===version&&(!owner||result.userId===owner),'Luna restart check failed.');
    if(owner)check(rt.inspect(rt.primary)===owner,'Luna profile changed.');
    return snapshot;
  }finally{fs.rmSync(home,{recursive:true,force:true});}
}
async function activate(base,archive,manifest,asset){
  const db=open(base,true);
  let stage;
  try{
    const {current:active,previous}=read(db);
    check(resolveSlot(base,active)===__dirname,'Another update completed. Check the active version.');
    const rollback=!archive;
    check(!rollback||previous,'No previous Luna release.');
    const id=rollback?previous:'release-'+randomUUID();
    if(!rollback){
      stage=path.join(slots(base),id);
      fs.mkdirSync(stage,{mode:0o700});
      unpack(archive,stage,asset);
      durable(stage);
      if(process.platform!=='win32')sync(slots(base));
    }
    const candidate=resolveSlot(base,id);
    const version=rollback?JSON.parse(fs.readFileSync(rt.regular(path.join(candidate,'release.json')))).version:manifest.version;
    // A restart, timeout, disk error or kill before COMMIT leaves the old
    // selector intact. No runtime ever migrates the working ledger here.
    db.prepare('INSERT OR REPLACE INTO activation VALUES(1,?,?)').run(id,rollback?null:active);
    let backup;
    try{backup=await probe(candidate,version);}
    catch{throw Error('Luna health check failed. Activation rolled back.');}
    db.exec('COMMIT;');
    stage=undefined;
    return {version,previous:current,result:rollback?'rollback':'installed',backup};
  }finally{
    db.close();
    if(stage)fs.rmSync(stage,{recursive:true,force:true});
  }
}
async function command(base,args){
  const [op,...flags]=args;
  check(process.env.LUNA_HOME!==''&&Number(process.versions.node.split('.')[0])>=24,'Use Node 24 and a valid Luna home.');
  if(op==='rollback'&&flags.length===1&&flags[0]==='--confirm'){
    rt.checkSession();
    return activate(base);
  }
  check((['check','download'].includes(op)&&!flags.length)||
    (op==='install'&&flags.length===3&&flags[0]==='--version'&&/^\d+\.\d+\.\d+$/.test(flags[1])&&flags[2]==='--confirm'),
    'Use update check | download | install --version X.Y.Z --confirm | rollback --confirm.');
  check(['x64','arm64'].includes(process.arch),'Unsupported Luna architecture.');
  const target='linux-'+process.arch;
  const dir=privateDir(path.join(path.dirname(base),'.luna-cache-'+sha(base).slice(0,16)));
  const client=createClient({dir,target,current,installRoot:__dirname});
  const manifest=await client.check();
  const {version:latest,notes,schema}=manifest;
  const available=newer(latest,current);
  const compatible=schema.min<=1&&schema.max>=1;
  const info={current,latest,notes,available,compatible,target};
  if(op==='check')return info;
  check(available&&compatible,'No compatible newer Luna release.');
  if(op==='install'){
    check(flags[1]===latest,'Release changed. Run update check again.');
    rt.checkSession();
  }
  const archive=await client.download(manifest);
  if(op==='download')return {...info,result:'downloaded'};
  check(typeof archive==='string'&&path.isAbsolute(archive),'Expected verified Luna archive.');
  return activate(base,archive,manifest,manifest.assets[target]);
}
module.exports={command};
