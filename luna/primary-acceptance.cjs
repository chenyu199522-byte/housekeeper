'use strict';
// A fresh CLI for every Dot request. Windows and Mac use the same native
// store module with simulated platform labels, without accessing a real app.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const pkg=path.resolve(process.argv[2]||__dirname);
const {createSyncStore}=require(path.join(pkg,'sync-files.cjs'));
const base=fs.realpathSync(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(base,'hk-primary-'));
const sub=name=>{const dir=path.join(tmp,name);fs.mkdirSync(dir,{mode:0o700});return dir};
const folder=sub('share'),scope='finance',credentials={account:'demo.primary',password:randomUUID()};
let calls=0;
function command(home,args,body={},reject=false){
  calls++;
  const env={LUNA_HOME:path.join(tmp,home),TZ:'UTC',TEMP:tmp,TMP:tmp,TMPDIR:tmp,HOME:tmp,USERPROFILE:tmp};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[k])env[k]=process.env[k];
  const r=spawnSync(process.execPath,['--no-warnings',path.join(pkg,'luna.cjs'),...args],
    {cwd:tmp,env,input:JSON.stringify(body),encoding:'utf8',windowsHide:true,timeout:45000});
  if(r.error)throw r.error;
  assert.equal(r.status,reject?1:0,'call '+calls+' '+args.slice(0,2).join(' ')+' '+r.stderr.slice(0,240));
  const response=JSON.parse(reject?r.stderr:r.stdout);
  assert.equal(response.ok,!reject);
  return response;
}
function client(name,deviceKind){
  const store=createSyncStore({root:sub(name),deviceKind});
  return (action,p)=>store.command('demo-'+name,action,p);
}
async function test(){
  const win=client('pc','windows'),mac=client('apple','mac');
  await win('local-primary',{localPrimary:true,confirm:true});
  const created=await win('create',{...credentials,folder,scope});
  assert.equal(created.priority.deviceId,created.deviceId);
  const {key,accountId,spaceId}=created;
  const joined=await mac('join',{...credentials,key,folder,scope});
  const run=(...args)=>command('luna',...args);
  const who=['--user',run(['init']).userId];
  const query=['sync','primary',...who];
  const set=(name,...args)=>[...query,'--device',name,'--confirm',...args];
  run(query,{},true);
  const luna=run(['sync','join',...who,'--folder',folder,'--scope',scope],{...credentials,key});
  const ledger=()=>fs.readFileSync(path.join(tmp,'luna','ledger.sqlite'));
  const before=ledger();
  const inherited=run(query);
  assert.equal(inherited.paired,true);
  assert.equal(inherited.route.deviceId,created.deviceId);
  run(set('off'));
  const start=run(query);
  assert.equal(start.scope,scope);
  assert.equal(start.accountId,accountId);
  assert.equal(start.spaceId,spaceId);
  assert.equal(start.route.reason,'unassigned');
  assert.deepEqual(start.deviceKinds,{[luna.deviceId]:'luna',[created.deviceId]:'windows',[joined.deviceId]:'mac'});
  run(['sync','primary','--user','other'],{},true);
  run([...query,'--device','windows'],{},true);
  run([...query,'--confirm'],{},true);
  run(set('unknown'),{},true);
  const first=run(set('windows','--revision',start.priority.revision));
  assert.deepEqual(first.route,{deviceId:created.deviceId,kind:'windows',execution:'remote',
    reason:null,online:null,recorded:false});
  assert.deepEqual((await mac('devices')).priority,first.priority);
  assert.deepEqual(run(set('windows')).priority,first.priority);
  run(set('luna','--revision',start.priority.revision),{},true);
  const picked=await mac('priority',{deviceId:'self',confirm:true,revision:first.priority.revision});
  assert.deepEqual(run(query).priority,picked.priority);
  assert.equal(run(query).route.kind,'mac');
  const local=run(set('luna'));
  assert.equal(local.route.execution,'local');
  assert.equal(local.route.deviceId,luna.deviceId);
  assert.deepEqual(run(set('self')).priority,local.priority);
  assert.deepEqual((await win('devices')).priority,local.priority);
  assert(before.equals(ledger()),'Reading or switching the preference changed the ledger');
  // Within one minute of a previous successful sync, a write is sent immediately.
  const account=run(['action','account',...who,'--source','payment-source','--name','Demo card',
    '--date','2025-01-01','--type','debit','--balance','100','--apply']).targets[0].id;
  run(['sync','run',...who]);
  run(['sync','auto','on',...who]);
  assert.equal(run(['sync','due',...who]).skipped,true);
  const expense=['action','expense',...who,'--source','dot-test-1','--date','2025-03-04',
    '--category','food','--amount','12.34','--account',account,'--description','Test meal','--apply'];
  const row=run(expense);
  assert.equal(row.applied,1);
  assert(row.sync.sent>0);
  assert.equal(run(expense).applied,0);
  for(const side of [win,mac]){
    const {changes,token}=await side('exchange',{records:[['p/currency','USD']],scope});
    const entries=changes.filter(([name])=>name.startsWith('c/transactions/'));
    assert.equal(entries.length,1);
    assert.equal(entries[0][1].amount,12.34);
    await side('finish',{token});
  }
  const extra=client('pc2','windows');
  await extra('join',{...credentials,key,folder,scope});
  run(set('windows'),{},true);
  assert.equal(run(set(created.deviceId)).route.deviceId,created.deviceId);
  // Two genuine policy heads with a common parent. Hide only the synthetic
  // first head while the second device publishes, then deliver both.
  const dir=path.join(folder,'Housekeeper-Sync-'+spaceId);
  const old=fs.readdirSync(dir);
  const prior=run(query).priority;
  run(set('mac'));
  const record=fs.readdirSync(dir).find(n=>!old.includes(n)&&n.endsWith('.hkp'));
  const head=path.join(dir,record);
  fs.renameSync(head,head+'.offline');
  await win('priority',{deviceId:luna.deviceId,confirm:true,revision:prior.revision});
  fs.renameSync(head+'.offline',head);
  const conflict=run(query);
  assert.equal(conflict.route.reason,'conflict');
  assert.equal(conflict.route.execution,'pause');
  run(set('mac'),{},true);
  assert.equal(run(set('mac','--revision',conflict.priority.revision)).route.kind,'mac');
  fs.renameSync(folder,folder+'.offline');
  run(query,{},true);
  run(set('luna'),{},true);
  fs.renameSync(folder+'.offline',folder);
  assert.equal(run(query).route.kind,'mac');
  assert.equal(run(set('off')).route.reason,'unassigned');
  run(['account','logout',...who]);
  run(query,{},true);
  const m=['--user',command('mirror',['init']).userId];
  command('mirror',['sync','create','--mirror',...m,'--folder',sub('mirror-files'),'--scope',scope],credentials);
  command('mirror',['sync','primary',...m],{},true);
  console.log(JSON.stringify({ok:true,calls,simulated:true,desktopStoreKinds:['windows','mac'],
    routes:['windows','mac','luna','off'],sameBatchReplay:0,immediateSend:true,conflictPaused:true,offlineRejected:true}));
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  assert.equal(path.dirname(fs.realpathSync(tmp)),base);
  assert.match(path.basename(tmp),/^hk-primary-[a-zA-Z0-9]+$/);
  fs.rmSync(tmp,{recursive:true,force:true});
});
