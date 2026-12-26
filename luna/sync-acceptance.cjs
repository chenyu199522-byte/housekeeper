'use strict';
// Independent CLI processes. The transport is an isolated folder, never a
// live cloud drive, and none of the profiles come from the caller's machine.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'luna-qa-')));
const credentials={account:'team-QA',password:require('node:crypto').randomBytes(24).toString('hex')};
const folder=path.join(root,'private share');
fs.mkdirSync(folder);
let calls=0;
function replica(name){
  const env={...process.env,LUNA_HOME:path.join(root,name),TZ:'America/New_York'};
  delete env.NODE_OPTIONS;
  function run(args,input,fail=false){
    calls++;
    const r=spawnSync(process.execPath,['--no-warnings',path.join(__dirname,'luna.cjs'),...args],{
      cwd:root,env,windowsHide:true,timeout:30000,input:input?JSON.stringify(input):'',encoding:'utf8'
    });
    if(r.error)throw r.error;
    assert.equal(r.status!==0,fail,name+' '+args.slice(0,2).join(' ')+' #'+calls+' '+r.stderr.slice(0,450));
    const data=JSON.parse(fail?r.stderr:r.stdout);
    assert.equal(data.ok,!fail);
    return data;
  }
  const user=run(['init']).userId;
  const identity=['--user',user];
  const sync=(command,...args)=>run(['sync',command,...identity,...args]);
  const join=(key,fail=false,auth=credentials,scope='all')=>run(['sync','join',...identity,'--folder',folder,'--scope',scope],{...auth,key},fail);
  const write=(source,action,data,fail=false)=>run(['action',action,'--source',source,...identity,'--apply',
    ...Object.entries(data).flatMap(([k,v])=>['--'+k,String(v)])],null,fail);
  const records=module=>run(['query',...identity],{query:{module}}).records;
  const syncNow=()=>{const result=sync('run');assert.equal(result.conflicts,0,JSON.stringify(result.details));return result};
  assert.equal(sync('status').enabled,false);
  assert.equal(sync('due').skipped,true);
  return {user,run,identity,join,sync,write,records,syncNow};
}
function restricted(scope){
  const a=replica(scope+'-source'),b=replica(scope+'-target');
  const create=['sync','create',...a.identity,'--folder',folder];
  const sourceFile=path.join(root,scope+'-source','ledger.sqlite');
  const before=fs.readFileSync(sourceFile);
  const overview=a.sync('scope');
  assert.equal(overview.readOnly,true);
  assert.deepEqual(overview.options.map(o=>o.scope),['finance','journal','all']);
  assert.equal(a.sync('scope','--scope',scope).options.length,1);
  assert(before.equals(fs.readFileSync(sourceFile)));
  a.run(create,credentials,true);
  a.run([...create,'--scope','auto'],credentials,true);
  const {key}=a.run([...create,'--scope',scope],credentials);
  b.run(['sync','join',...b.identity,'--folder',folder],{...credentials,key},true);
  b.join(key,true,credentials,'all');
  b.join(key,true,credentials,scope==='finance'?'journal':'finance');
  assert.equal(b.run(['account','status']).registered,false);
  assert.equal(b.join(key,false,credentials,scope).scope,scope);
  b.run(['sync','auto','on',...b.identity,'--scope','all'],null,true);
  assert.equal(b.sync('scope').boundScope,scope);
  assert.equal(b.sync('status').automatic,false);
  const date='2024-02-29';
  const category=a.write('scope-category','category',{name:'Isolated category'}).targets[0].id;
  const account=a.write('scope-account','account',{name:'Private debit',type:'debit',balance:'200',date}).targets[0].id;
  const spend={account,category,date,amount:'28.56',description:'Private spending'};
  const sale=a.write('scope-payment','expense',spend);
  const diary=a.write('scope-diary','journal',{date,content:'Private journal'});
  const append={id:diary.targets[0].id,content:'Private appendix'};
  const addition=a.write('scope-append','journal-append',append);
  const combined={operations:JSON.stringify([
    {module:'journal',action:'create',data:{date:'2024-03-01',content:'Mixed journal'}},
    {module:'reminders',action:'create',data:{date,text:'Mixed reminder'}},
  ])};
  const mixed=a.write('scope-mixed','json',combined);
  const local=b.write('other-domain',scope==='finance'?'journal':'account',scope==='finance'?
    {date:'2024-02-28',content:'Local diary'}:{date,name:'Local card',type:'debit',balance:15});
  a.syncNow();b.syncNow();a.syncNow();
  const result=(batch,fail=false)=>b.run(['result',...b.identity],{batchId:batch.batchId},fail);
  const redacted=result(mixed).batch;
  assert.deepEqual(redacted.targets,[]);
  assert.equal(redacted.applied,0);
  b.write('scope-mixed','json',combined,true);
  if(scope==='finance'){
    assert.equal(b.records('journal').length,1);
    assert.equal(b.records('journal')[0].id,local.targets[0].id);
    assert.equal(b.records('accounts')[0].id,account);
    assert.equal(b.records('transactions').length,1);
    assert.equal(b.records('reminders').length,1);
    assert.equal(a.records('journal').length,2);
    result(diary,true);result(addition,true);
    assert.equal(result(sale).batch.moneyDelta,undefined);
    assert.equal(b.write('scope-payment','expense',spend).applied,0);
    assert.equal(b.records('transactions').length,1);
  }else{
    assert.equal(b.records('accounts').length,1);
    assert.equal(b.records('accounts')[0].id,local.targets[0].id);
    assert.equal(b.records('transactions').length,0);
    assert.equal(b.records('reminders').length,0);
    assert.equal(a.records('accounts').length,1);
    assert.equal(b.records('journal').length,2);
    result(sale,true);
    assert.deepEqual(Object.keys(result(addition).batch.targets[0]).sort(),['action','id','module']);
    assert.equal(b.write('scope-append','journal-append',append).applied,0);
    assert.equal(b.records('journal').find(j=>j.id===append.id).content.split(append.content).length,2);
  }
  assert.equal(b.syncNow().sent,0);
  b.sync('disable');
  b.join(key,true,credentials,'all');
  b.join(key,false,credentials,scope);
  assert.equal(b.syncNow().received,0);
}
function newPolicyCases(a,b,c){
  const who=a.sync('devices')
  assert.equal(who.priority.deviceId,null)
  b.run(['sync','priority',...b.identity,'--device','self'],null,true)
  const {deviceId}=b.sync('priority','--device','self','--confirm')
  assert.equal(c.sync('devices').priority.deviceId,deviceId)
  const common='2024-01-01'
  const id=a.write('warehouse','payroll',{mode:'hourly',name:'仓库',effective:common,rate:23}).targets[0].id
  a.syncNow();b.syncNow();c.syncNow()
  const first={id,date:'2024-01-07',start:'09:00',end:'12:00'}
  const next={id,date:'2024-01-08',start:'13:00',end:'17:00'}
  a.write('first','shift',first);b.write('next','shift',next)
  b.syncNow();a.syncNow();c.syncNow();b.syncNow()
  for(const client of [a,b,c]){
    const shifts=client.records('payrollShifts')
    assert.equal(shifts.length,2)
    assert.deepEqual(shifts.map(s=>s.grossCents).sort((x,y)=>x-y),[6900,9200])
    assert.equal(client.write('next','shift',next).applied,0)
    assert.equal(client.write('first','shift',first).applied,0)
  }
  const roles=['Morning','Evening'].map(title=>a.write('test-'+title,'habit',{title}).targets[0].id)
  a.syncNow();b.syncNow();c.syncNow()
  for(const [index,id] of roles.entries()){
    a.write('local-'+index,'checkin',{id,date:common,status:'missed'})
    b.write('cloud-'+index,'checkin',{id,date:common,status:'skipped'})
  }
  a.syncNow()
  assert.equal(b.sync('run').conflicts,2)
  assert.equal(a.sync('run').conflicts,2)
  const {reviewId,items}=a.sync('review')
  assert.equal(items.length,2)
  const choices=roles.map((id,index)=>{
    const key='c/habits/'+encodeURIComponent(id)
    const item=items.find(x=>x.key===key)
    assert.equal(item.choices.filter(v=>v.preferred).length,1)
    assert.ok(item.choices.every(v=>v.value===undefined))
    const detail=a.sync('review','--key',key)
    assert.equal(detail.reviewId,reviewId)
    assert.equal(detail.items[0].choices[0].value.id,id)
    return {key,versionId:item.choices.find(v=>v.preferred===Boolean(index)).versionId}
  })
  const resolve=['sync','resolve',...a.identity]
  a.run(resolve,{reviewId,choices},true)
  a.run([...resolve,'--confirm'],{reviewId,choices:choices.slice(1)},true)
  const resolved=a.run([...resolve,'--confirm'],{reviewId,choices})
  assert.equal(resolved.conflicts,0)
  assert.equal(resolved.received>0,true)
  for(const client of [b,c,a]){
    client.syncNow()
    assert.deepEqual(client.records('habits').find(h=>h.id===roles[0]).misses,[common])
    assert.deepEqual(client.records('habits').find(h=>h.id===roles[1]).skips,[common])
  }
  assert.equal(a.sync('priority','--device','off','--confirm').priority.deviceId,null)
  assert.equal(c.sync('devices').priority.deviceId,null)
}
function test(){
  restricted('finance');
  restricted('journal');
  const a=replica('A'),b=replica('B'),c=replica('C');
  assert.equal(new Set([a.user,b.user,c.user]).size,3);
  a.run(['account','register',...a.identity],credentials);
  a.run(['account','logout',...a.identity]);
  a.run(['status'],null,true);
  a.run(['backup','locked'],null,true);
  a.run(['account','login',...a.identity],{...credentials,password:credentials.password+'x'},true);
  a.run(['account','login',...a.identity],credentials);
  const {key,automatic,spaceId,accountId}=a.run(['sync','create',...a.identity,'--folder',folder,'--scope','all'],credentials);
  assert.equal(automatic,false);
  assert.equal(a.sync('status').key,undefined);
  assert.equal(a.sync('due').skipped,true);
  b.join('HK1-'+Buffer.alloc(32).toString('base64url'),true);
  assert.equal(b.sync('status').enabled,false);
  b.join(key,true,{...credentials,password:credentials.password+'x'});
  b.join(key,true,{...credentials,account:'other'});
  assert.equal(b.run(['account','status']).registered,false);
  assert.equal(accountId,b.join(key).accountId);
  assert.equal(accountId,c.join(key).accountId);
  b.run(['account','logout',...b.identity]);
  b.run(['sync','run',...b.identity],null,true);
  b.run(['account','login',...b.identity],credentials);
  const date='2024-02-29';
  const id=reply=>reply.targets[0].id;
  const category=id(a.write('cat:1','category',{name:'QA category'}));
  const account=id(a.write('account:1','account',{name:'Local Debit',type:'debit',balance:'1000',date}));
  const other=id(a.write('account:2','account',{name:'Local Credit',type:'credit',balance:'1000',limit:'1000',date}));
  const habit=id(a.write('habit:1','habit',{title:'Walk'}));
  const detail={account,category,date,amount:'12.75',description:'Synthetic lunch'};
  a.write('sale:1','expense',detail);
  assert.ok(a.syncNow().sent>0);
  assert.ok(b.syncNow().received>0);
  assert.equal(c.records('transactions').length,0);
  c.syncNow();
  assert.equal(b.write('sale:1','expense',detail).applied,0);
  b.write('sale:1','expense',{...detail,account:other},true);
  // Same day and amount can warrant a second look, even on another card.
  const second=['action','expense','--source','sale:2',...b.identity,
    ...Object.entries({...detail,account:other}).flatMap(([k,v])=>['--'+k,v])];
  const {raw,baseRevision,planDigest}=b.run(second);
  b.run(['commit',...b.identity],{raw,baseRevision,planDigest});
  b.write('check:1','checkin',{id:habit,date,status:'done'});
  c.write('day:1','journal',{date,content:'Synthetic Diary Entry'});
  c.write('event:1','event',{date,title:'Sample',start:'12:00',end:'13:00'});
  b.syncNow();c.syncNow();a.syncNow();b.syncNow();
  for(const d of [a,b,c]){
    const tx=d.records('transactions');
    assert.equal(tx.length,2);
    assert.deepEqual(new Set(tx.map(t=>t.assetAccountId)),new Set([account,other]));
    assert.equal(d.records('accounts').find(r=>r.id===account).balanceCents,98725);
    assert.deepEqual(d.records('habits')[0].logs,[date]);
    assert.equal(d.records('journal')[0].content,'Synthetic Diary Entry');
    assert.equal(d.records('events').length,1);
    const r=d.syncNow();assert.equal(r.sent+r.received,0);
  }
  // Concurrent replays of the same purchase must converge even before sync.
  const repeat={...detail,description:'Train',amount:'9.01'};
  a.write('sale:3','expense',repeat);
  b.write('sale:3','expense',repeat);
  a.syncNow();b.syncNow();c.syncNow();
  assert.equal(c.records('transactions').length,3);
  // Concurrent incompatible edits must not overwrite either copy.
  a.write('check:2','checkin',{id:habit,date,status:'missed'});
  b.write('check:3','checkin',{id:habit,date,status:'skipped'});
  a.syncNow();
  assert.ok(b.sync('run').conflicts>0);
  assert.ok(a.sync('run').conflicts>0);
  assert.deepEqual(a.records('habits')[0].misses,[date]);
  assert.deepEqual(b.records('habits')[0].skips,[date]);
  b.run(['sync','resolve-local',...b.identity],null,true);
  assert.equal(b.sync('resolve-local','--confirm').conflicts,0);
  a.syncNow();c.syncNow();
  assert.deepEqual(a.records('habits')[0].skips,[date]);
  newPolicyCases(a,b,c);
  const auto=c.sync('auto','on');
  assert.equal(Date.parse(auto.nextDue)-Date.parse(auto.lastSuccess),86400000);
  assert.equal(c.sync('due').skipped,true);
  c.sync('auto','off');
  const shared=path.join(folder,'Housekeeper-Sync-'+spaceId);
  const files=fs.readdirSync(shared);
  for(const f of files){
    const data=fs.readFileSync(path.join(shared,f));
    for(const text of [key,credentials.password,credentials.account.toLowerCase(),'Synthetic Diary Entry','Synthetic lunch','Local Debit',a.user])
      assert.equal(data.includes(text),false);
  }
  const record=path.join(shared,files.find(f=>f.endsWith('.hks')));
  const original=fs.readFileSync(record);
  const broken=Buffer.from(original);
  broken[17]^=8;
  fs.writeFileSync(record,broken);
  c.run(['sync','run',...c.identity],null,true);
  assert.equal(c.records('transactions').length,3);
  fs.renameSync(record,record+'.missing');
  c.run(['sync','run',...c.identity],null,true);
  fs.writeFileSync(record,original);
  c.syncNow();
  b.sync('disable');
  assert.equal(b.sync('run').skipped,true);
  b.run(['sync','export-key',...b.identity],null,true);
  b.run(['sync','create',...b.identity,'--folder',folder,'--scope','all'],credentials,true);
  assert.equal(accountId,b.join(key).accountId);
  assert.equal(b.syncNow().received,0);
  console.log(JSON.stringify({ok:true,calls,profiles:7,checks:['scopes','scope mismatch','domain receipts','mixed batches','login','logout','same account only','opt-in','pairing','expenses','replay','independent cards',
    'calendar','journal','check-ins','offline edits','conflicts','manual review','24h gate','tamper','missing file','disable',
    'same hourly job across days','paired primary','mixed explicit decisions','reset priority']}));
}
try{test()}finally{fs.rmSync(root,{recursive:true,force:true})}

