'use strict';
// End-to-end with separate disposable profiles and the public CLI only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const cli = path.resolve(process.argv[2]||__dirname,'luna.cjs');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hk-clock-'));
const exchange = path.join(dir,'share');
const credentials = {account:'test-clock',password:randomUUID()};
let calls=0,now=Date.parse('2026-03-06T09:00:00Z');
function profile(name,restoredUser) {
  const home = path.join(dir,name);
  const env = {TZ:'America/Los_Angeles',LUNA_HOME:home,HOME:dir,USERPROFILE:dir,TEMP:dir,TMP:dir,TMPDIR:dir};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG']) if(process.env[k]) env[k]=process.env[k];
  function run(args,body={},reject=false){
    calls++;
    const r=spawnSync(process.execPath,['--no-warnings','--import','data:text/javascript,'+encodeURIComponent('const D=Date;globalThis.Date=class extends D{static now(){return '+now+'}constructor(...args){super(...(args.length?args:[Date.now()]))}}'),cli,...args],{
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
const a=profile('local')
const user=a.user
const signIn=['account','login',...user]
a.run(['account','register',...user],{...credentials,sessionMinutes:60})
now+=3599999
assert.equal(a.run(['account','status']).loggedIn,true)
now+=1
assert.equal(a.run(['account','status']).loggedIn,false)
a.run(['query',...user],{query:{module:'transactions'}},true)
a.run(signIn,{...credentials,password:randomUUID()},true)
assert.equal(a.run(signIn,{...credentials,sessionMinutes:null}).loggedIn,true)
const alert=(op,body={},reject=false)=>a.run(['alerts',op,...user],body,reject)
alert('configure',{enabled:true,timeZone:'America/Los_Angeles',leadMinutes:0,dueTime:'09:00',catchUpDays:31})
alert('configure',{catchUpDays:32},true)
a.action('remind',['reminder','--date','2026-03-08','--text','Appointment'])
now=Date.parse('2026-03-08T15:59:59Z')
assert.equal(alert('due').count,0)
now+=1000
const item=alert('due').items[0]
assert.equal(item.notifyAt,'2026-03-08T16:00:00.000Z')
now+=30*86400000
assert.equal(alert('due').items[0].id,item.id)
alert('configure',{catchUpDays:7})
assert.equal(alert('due').count,0)
alert('configure',{catchUpDays:31})
assert.equal(alert('due').items[0].id,item.id)
const proof={id:item.id,notifyAt:item.notifyAt}
assert.equal(alert('ack',proof).ackedAt,alert('ack',proof).ackedAt)
assert.equal(alert('due').count,0)
console.log('PASS session expiry at boundary, re-auth, DST conversion, 30d catch up, ack retry')
const p=profile('leader'),b=profile('other')
fs.mkdirSync(exchange)
const {key}=p.run(['sync','create',...p.user,'--scope','finance','--folder',exchange],credentials)
b.run(['sync','join',...b.user,'--scope','finance','--folder',exchange],{...credentials,key})
const {deviceId}=p.run(['sync','priority',...p.user,'--device','self','--confirm'])
p.run(['coordination','configure',...p.user],{confirm:true,primaryId:deviceId,rules:true,notices:true},true)
assert.equal(p.run(['sync','status']).scope,'finance')
b.sync();p.sync();
const auto=b.run(['sync','auto','on',...b.user])
let next=Date.parse(auto.nextDue)
assert.equal(next-Date.parse(auto.lastSuccess),60000)
const due=()=>b.run(['sync','due',...b.user])
let rounds=0
for(let i=1;i<=30;i++){
 p.action('daily'+i,['reminder','--date','2026-04-'+String(i).padStart(2,'0'),'--text','test '+i])
 p.sync()
 now=next-1
 if(i!==15&&i!==16)assert.equal(due().skipped,true,'before interval '+i)
 now+=1
 if(i===14||i===15) { next+=60000;continue }
 const r=due()
 assert.equal(r.conflicts,0)
 assert.equal(b.query('reminders',{limit:100}).length,i)
 assert.equal(due().skipped,true)
 next+=60000;rounds++
}
assert.equal(b.query('journal').length,0)
assert.equal(b.query('reminders',{limit:100}).length,30)
b.run(['sync','auto','off',...b.user])
now+=86400000
assert.equal(due().skipped,true)
console.log('PASS simulated 30 one-minute opt-in checks, two skipped runs, 30 distinct reminders, off switch, restricted scope',rounds,calls)
 } finally { if(path.dirname(dir)===require('node:os').tmpdir().replace(/[\\/]$/,'')&&path.basename(dir).startsWith('hk-clock-'))fs.rmSync(dir,{recursive:true,force:true}); }
