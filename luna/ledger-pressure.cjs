'use strict';
// End-to-end with separate disposable profiles with isolated test fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const cli = path.resolve(process.argv[2]||__dirname,'luna.cjs');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hk-ledger-'));
const exchange = path.join(dir,'share');
const credentials = {account:'test-ledger',password:randomUUID()};
let calls=0;
function profile(name,restoredUser) {
  const home = path.join(dir,name);
  const env = {TZ:'America/Los_Angeles',LUNA_HOME:home,HOME:dir,USERPROFILE:dir,TEMP:dir,TMP:dir,TMPDIR:dir};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG']) if(process.env[k]) env[k]=process.env[k];
  function run(args,body={},reject=false){
    calls++;
    const r=spawnSync(process.execPath,['--no-warnings',cli,...args],{
      cwd:dir,env,input:JSON.stringify(body),encoding:'utf8',windowsHide:true,timeout:45000,
    });
    if(r.error)throw r.error;
    assert.equal(r.signal,null);
    const label = 'command '+calls+' '+args.slice(0,2).join(' ');
    assert.equal(r.status!==0,reject,label+' '+r.stderr.slice(0,240));
    const result=JSON.parse(reject?r.stderr:r.stdout);
    assert.equal(result.ok,!reject,label);
    return result;
  }
  const user = ['--user',restoredUser||run(['init']).userId];
  const action = (source,args,reject=false,write=true)=>run(['action',...args,...user,'--source',source,...(write?['--apply']:[])],{},reject);
  const query = (module,filters={},copy)=>run(['query',...user,...(copy?['--copy',copy]:[])],{query:{module,...filters}}).records;
  const sync = ()=>assert.equal(run(['sync','run',...user]).conflicts,0);
  return {home,run,user,action,query,sync};
}
try {
const a=profile('volume'), seed=a.action('acct',['account','--type','debit','--name','Shop','--balance','10000','--date','2015-01-01']).targets[0].id;
a.action('exp',['expense','--description','午饭','--amount','18.20','--date','2016-01-01','--account',seed]);
const runtime=path.join(path.dirname(cli),'runtime.cjs');
process.env.LUNA_HOME=a.home;
const rt=require(runtime).open({write:true});
const hash=v=>require('node:crypto').createHash('sha256').update(v).digest('hex');
let expected, cents=0;
try {
 const example=JSON.parse(rt.kv.getItem('chronos_transactions'))[0];
 const rows=Array.from({length:100000},(_,i)=>({...example,id:'stress-'+i,amount:1+i%11,date:new Date(Date.UTC(2016,0,1)+Math.floor(i*3653/100000)*86400000).toISOString().slice(0,10),description:'fixture-'+i}));
 const json=JSON.stringify(rows);
 expected=hash(json);
 cents=rows.reduce((n,row)=>n+Math.round(row.amount*100),0);
 rt.kv.setItem('chronos_transactions',json);rt.close(true);
}finally{rt.close()}
const probe=spawnSync(process.execPath,['--no-warnings','-e','const rt=require(process.argv[1]).open({write:true});rt.kv.setItem("chronos_transactions","[]");process.exit(19)',runtime],{cwd:dir,env:{...process.env,LUNA_HOME:a.home},windowsHide:true,timeout:30000});
assert.equal(probe.status,19);
function checkDB(file){
 const db=new DatabaseSync(file,{readOnly:true});
 try{
   assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok');
   const v=db.prepare('SELECT v FROM kv WHERE k=?').get('chronos_transactions').v;
   assert.equal(hash(v),expected);
   assert.equal(JSON.parse(v).reduce((n,row)=>n+Math.round(row.amount*100),0),cents);
 }finally{db.close()}
}
checkDB(path.join(a.home,'ledger.sqlite'));
const q={query:{module:'transactions',limit:3}};
let started=Date.now();
const result=a.run(['query',...a.user],q);
assert.equal(result.total,100000);assert.equal(result.records.length,3);
const queryMs=Date.now()-started;
started=Date.now();
a.run(['secure-backup','run',...a.user]);
const {key}=a.run(['secure-backup','export-key',...a.user]);const file=a.run(['secure-backup','status',...a.user]).files[0].file;
const backupMs=Date.now()-started;
const b=profile('recovery',a.user[1]);
started=Date.now();
b.run(['secure-backup','restore',...b.user,'--file',file,'--copy','big'],{key});
const restoreMs=Date.now()-started;
const copy=b.run(['query',...b.user,'--copy','big'],q);
assert.equal(copy.total,100000);assert.deepEqual(copy.records,result.records);
checkDB(path.join(b.home,'restored','big.sqlite'));
console.log('PASS synthetic SQLite inserts, uncommitted crash rollback, integrity, encrypted backup, separate restoration and full transactions hash',{rows:copy.total,cents,queryMs,backupMs,restoreMs,dbSize:fs.statSync(path.join(a.home,'ledger.sqlite')).size,backupSize:fs.statSync(file).size});
 } finally { if(path.dirname(dir)===require('node:os').tmpdir().replace(/[\\/]$/,'')&&path.basename(dir).startsWith('hk-ledger-'))fs.rmSync(dir,{recursive:true,force:true}); }
