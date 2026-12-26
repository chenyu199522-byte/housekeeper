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
  const join=(key,fail=false,auth=credentials)=>run(['sync','join',...identity,'--folder',folder],{...auth,key},fail);
  const write=(source,action,data,fail=false)=>run(['action',action,'--source',source,...identity,'--apply',
    ...Object.entries(data).flatMap(([k,v])=>['--'+k,String(v)])],null,fail);
  const records=module=>run(['query',...identity],{query:{module}}).records;
  const syncNow=()=>{const result=sync('run');assert.equal(result.conflicts,0,JSON.stringify(result.details));return result};
  assert.equal(sync('status').enabled,false);
  assert.equal(sync('due').skipped,true);
  return {user,run,identity,join,sync,write,records,syncNow};
}
function test(){
  const a=replica('A'),b=replica('B'),c=replica('C');
  assert.equal(new Set([a.user,b.user,c.user]).size,3);
  a.run(['account','register',...a.identity],credentials);
  a.run(['account','logout',...a.identity]);
  a.run(['status'],null,true);
  a.run(['backup','locked'],null,true);
  a.run(['account','login',...a.identity],{...credentials,password:credentials.password+'x'},true);
  a.run(['account','login',...a.identity],credentials);
  const {key,automatic,spaceId,accountId}=a.run(['sync','create',...a.identity,'--folder',folder],credentials);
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
  b.run(['sync','create',...b.identity,'--folder',folder],credentials,true);
  assert.equal(accountId,b.join(key).accountId);
  assert.equal(b.syncNow().received,0);
  console.log(JSON.stringify({ok:true,calls,profiles:3,checks:['login','logout','same account only','opt-in','pairing','expenses','replay','independent cards',
    'calendar','journal','check-ins','offline edits','conflicts','manual review','24h gate','tamper','missing file','disable']}));
}
try{test()}finally{fs.rmSync(root,{recursive:true,force:true})}

