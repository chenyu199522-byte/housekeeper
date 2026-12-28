'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const mac=process.platform==='darwin';
for(const point of ['prepared','between-renames','trial','confirmed']){
  test('interrupted worker recovery: '+point,t=>{
    const base=fs.realpathSync.native(os.tmpdir());
    const parent=fs.mkdtempSync(path.join(base,'hk-recovery-'));
    t.after(()=>{
      assert.equal(path.dirname(fs.realpathSync.native(parent)),base);
      fs.rmSync(parent,{recursive:true,force:true});
    });
    const work=fs.mkdtempSync(path.join(parent,'.hk-update-'));
    const root=path.join(parent,'Test App'),dir=path.join(parent,'Private');
    const previous=path.join(work,mac?'Previous.app':'previous');
    const version='1.0.8',id=randomUUID();
    fs.mkdirSync(dir);
    const ledger=path.join(dir,'ledger');
    fs.writeFileSync(ledger,'same personal data');
    function put(where,content){
      fs.mkdirSync(where);fs.writeFileSync(path.join(where,'program'),content);
    }
    put(point==='prepared'?root:previous,'old');
    if(point==='trial'||point==='confirmed')put(root,'new');
    if(point==='confirmed')fs.writeFileSync(path.join(dir,'health-'+id),JSON.stringify(version));
    const json=(file,data)=>fs.writeFileSync(file,JSON.stringify(data));
    const worker=path.join(work,'worker.cjs');
    fs.copyFileSync(path.join(__dirname,'worker.cjs'),worker);
    json(path.join(work,'plan.json'),{root,dir,version,id,rel:'no-test-process'});
    json(path.join(dir,'transaction.json'),{id,work,root,version,pid:2147483647});
    for(let i=0;i<2;i++){
      const child=spawnSync(process.execPath,[worker,'--recover'],{windowsHide:true,timeout:10000});
      assert.equal(child.status,0,child.stderr.toString());
      assert.equal(fs.readFileSync(path.join(root,'program'),'utf8'),point==='confirmed'?'new':'old');
      assert.equal(fs.readFileSync(ledger,'utf8'),'same personal data');
      const outcome=JSON.parse(fs.readFileSync(path.join(dir,'result.json')));
      assert.equal(outcome.result,point==='confirmed'?'installed':point==='prepared'?'failed':'rollback');
      assert(!fs.existsSync(path.join(dir,'transaction.json')));
    }
  });
}
test('startup, daily check, preference persistence and skipped release',async t=>{
  const {register}=require('./desktop.cjs');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hk-timer-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  let now=100,events=[],invoke;
  t.mock.method(Date,'now',()=>now);
  for(const name of ['setTimeout','setInterval'])t.mock.method(global,name,(fn,ms)=>{
    events.push({fn,ms});return {unref(){}};
  });
  const app={isPackaged:true,getVersion:()=> '1.0.7'};
  const start=()=>register({serviceRoot:temp,app,ipcMain:{handle:(k,f)=>{invoke=action=>f(null,action);}}});
  start();
  // The source checkout deliberately has no pin. Stub fetch so this also
  // exercises a signed CI build without contacting a real release server.
  t.mock.method(global,'fetch',async()=>{throw Error('network');});
  assert.deepEqual(events.map(e=>e.ms),[5000,60000]);
  events[0].fn();await new Promise(setImmediate);
  const status=await invoke('status');
  assert.equal(status.history.length,1);
  events[1].fn();await new Promise(setImmediate);
  assert.equal((await invoke('status')).history.length,1);
  now+=86400000;events[1].fn();await new Promise(setImmediate);
  assert.equal((await invoke('status')).history.length,2);
  await invoke('disable');events=[];start();
  assert.equal((await invoke('status')).automatic,false);
  events[0].fn();await new Promise(setImmediate);
  assert.equal((await invoke('status')).history.length,2);
});
