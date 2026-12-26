'use strict';
// End-to-end with separate disposable profiles and the public CLI only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const cli = path.resolve(process.argv[2]||__dirname,'luna.cjs');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hk-payroll-'));
const exchange = path.join(dir,'share');
const credentials = {account:'test-payroll',password:randomUUID()};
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
{
const p=profile('ride')
const date='2024-11-06',act=(source,start,end,amountCents)=>p.action(source,['json','--operations',JSON.stringify([{module:'workIncome',action:'create',data:{date,platform:'uber',segment:{start,end,amountCents}}}])])
act('a','06:00','09:00',7000)
act('b','11:00','12:00',3000)

let [row]=p.query('workIncome',{date})
assert.equal(row.rideSegments.length,2)
assert.equal(row.workMinutes,240)
assert.equal(row.totalIncome,100)
assert.equal(act('b','11:00','12:00',3000).applied,0)
const previous=row.rideSegments[1]
const fix={start:'11:30',end:'12:00',minutes:30,amountCents:2500,replaceId:previous.id,previous}
const ride=data=>['json','--operations',JSON.stringify([{module:'workIncome',action:'create',data:{date,platform:'uber',segment:data}}])]
p.action('correct',ride(fix))
p.action('bad',ride(fix),true)
p.action('collision',ride({start:'08:30',end:'09:30',amountCents:4000}),true)
assert.equal(p.query('transactions').length,1)
assert.equal(p.query('workIncome',{date})[0].totalIncome,95)
const job=p.action('job',['payroll','--mode','hourly','--rate','23','--effective',date,'--name','Shop']).targets[0].id
const gap=['shift','--date',date,'--id',job,'--start','09:00','--end','11:30']
assert.equal(p.action('gap',gap).applied,1)
const overlaps=['shift','--date',date,'--id',job,'--start','11:30','--end','13:00']
const before=p.action('overlap',overlaps,false,false)
assert.equal(before.operations[0].after.timeReview.overlaps[0].overlapMinutes,30)
assert.ok(before.warnings.length>0)
p.action('overlap',overlaps,true)
assert.equal(p.query('payrollShifts').length,1)
const r=ride({start:'10:00',end:'10:45',amountCents:1000})
const peek=p.action('ride-overlap',r,false,false)
assert.equal(peek.operations[0].after.timeReview.overlaps[0].overlapMinutes,45)
p.action('ride-overlap',r,true)
p.run(['commit',...p.user],{raw:peek.raw,baseRevision:peek.baseRevision,planDigest:peek.planDigest})
assert.equal(p.query('workIncome',{date})[0].totalIncome,105)
assert.equal(p.query('transactions').length,1)
assert.equal(p.query('workDaySummary',{date})[0].timeReview.overlaps[0].overlapMinutes,45)
console.log('PASS segment corrections, gaps, conflicting clocks in both directions before commit, one platform ledger entry',calls)
}
{
const p=profile('overnight')
const raw=(data,id)=>['json','--operations',JSON.stringify([{module:'workIncome',action:id?'update':'create',id,data}])]
const early={date:'2024-11-06',platform:'uber',segment:{start:'22:00',end:'02:00',amountCents:7000}}
const late={date:'2024-11-07',platform:'uber',departureTime:'00:30',arrivalTime:'01:30',totalIncome:40}
p.action('first',raw(early))
assert.match(p.action('second',raw(late),true).error,/重叠/)
assert.equal(p.query('transactions').length,1)
p.action('after',raw({...late,departureTime:'02:00',arrivalTime:'03:00'}))
const lateId=p.query('workIncome',{date:late.date})[0].id
assert.match(p.action('move',raw(late,lateId),true).error,/重叠/)
const rev=profile('reverse')
rev.action('second',raw(late))
assert.match(rev.action('first',raw(early),true).error,/重叠/)
const z=profile('cash')
const aId=z.action('acct',['account','--type','debit','--name','Main','--date','2024-10-23','--balance','0']).targets[0].id
z.action('book',['income','--date',early.date,'--amount','100','--category','uber-income','--description','Uber payout','--account',aId])
const second=raw({...early,segment:{start:'12:00',end:'12:30',amountCents:3000}})
z.action('impossible',raw({...early,segment:{start:'12:00',end:'12:30',amountCents:3000,minutes:600}}),true)
z.action('first',raw(early))
assert.ok(z.action('check',second,false,false).warnings.some(w=>w.includes('同额')))
z.action('check',second,true)
assert.equal(z.query('workIncome',{date:early.date})[0].totalIncome,70)
assert.deepEqual(z.query('transactions').map(t=>t.amount).sort((a,b)=>a-b),[70,100])
console.log('PASS daily and segmented overnight overlaps, correction, impossible durations, cumulative income duplicate warning',calls)
}
fs.mkdirSync(exchange)
const a=profile('cloud'),b=profile('desktop')
const {key}=a.run(['sync','create',...a.user,'--scope','all','--folder',exchange],credentials)
b.run(['sync','join',...b.user,'--scope','all','--folder',exchange],{...credentials,key})
const primary=a.run(['sync','priority',...a.user,'--device','self','--confirm'])
const lead=primary.deviceId
const co=(p,cmd,body={},reject=false)=>p.run(['coordination',cmd,...p.user],body,reject)
const choose=(p,primaryId=lead)=>co(p,'configure',{confirm:true,rules:true,notices:true,primaryId})
const pref=(p,op,body={})=>p.run(['preferences',op,...p.user],body).preferences
for(const d of [a,b])choose(d)
pref(a,'set',{expectedRevision:0,rules:{personal:'testPreferences87'}})
a.sync();b.sync()
assert.equal(pref(b,'show').rules.personal,'testPreferences87')
pref(b,'set',{expectedRevision:1,rules:{personal:'local-choice'}})
pref(a,'set',{expectedRevision:1,rules:{personal:'cloud-choice'}})
co(a,'run');assert.equal(co(b,'run').needsReview,true)
assert.equal(pref(b,'show').rules.personal,'local-choice')
const {reviewId}=co(b,'review')
co(b,'accept',{reviewId,confirm:true})
assert.equal(pref(b,'show').rules.personal,'cloud-choice')
console.log('PASS rules on paired devices')
const today=a.run(['status']).localDate
a.action('debit',['account','--type','debit','--name','Test','--balance','100','--date',today])
const acc=a.query('accounts')[0]
a.action('charge',['expense','--account',acc.id,'--description','午饭','--date',today,'--amount','18.20'])
a.sync();b.sync();a.sync()
const alert=(d,c,b)=>d.run(['alerts',c,...d.user],b)
for(const d of [a,b])alert(d,'configure',{enabled:true,catchUpDays:4,largeExpenseThreshold:10})
assert.equal(alert(b,'due').delegated,true)
const [item]=alert(a,'due').items
assert.ok(item)
alert(a,'ack',{id:item.id,notifyAt:item.notifyAt})
assert.equal(alert(a,'due').count,0)
const second=b.run(['sync','priority',...b.user,'--device','self','--confirm'])
choose(b,second.deviceId)
assert.equal(alert(a,'due').delegated,true)
assert.equal(alert(b,'due').count,0)
console.log('PASS notification and ack after changeover',calls)
const x=profile('lost')
x.run(['account','register',...x.user],{...credentials,sessionMinutes:180})
assert.equal(x.run(['account','status']).sessionMinutes,180)
x.action('book',['task','--text','回家路上买水'])
const {key:secret}=x.run(['secure-backup','export-key',...x.user])
const {files}=x.run(['secure-backup','status',...x.user])
const y=profile('recover',x.user[1])
const recovered=y.run(['secure-backup','restore',...y.user,'--file',files[0].file,'--copy','recovered'],{key:secret})
assert.equal(y.query('todos',{},'recovered').length,1)
const activate=['secure-backup','activate',...y.user,'--copy','recovered','--confirm','--sha256']
y.run([...activate,'a'.repeat(64)],{},true)
assert.equal(fs.existsSync(path.join(y.home,'ledger.sqlite')),false)
assert.equal(y.run([...activate,recovered.sha256]).loginRequired,true)
y.run(['status'],{},true)
y.run(['account','login',...y.user],credentials)
assert.equal(y.query('todos').length,1)
assert.equal(y.run(['alerts','status']).enabled,false)
assert.equal(y.run(['sync','status']).enabled,false)
assert.equal(y.action('book',['task','--text','回家路上买水']).applied,0)
assert.equal(y.action('other',['task','--text','洗车']).applied,1)
y.run([...activate,recovered.sha256],{},true)
assert.equal(y.query('todos').length,2)
assert.equal(x.query('todos').length,1)
console.log('PASS reactivated verified encrypted backup, fresh home only, re-login, no duplicate replay',calls)
 } finally { if(path.dirname(dir)===require('node:os').tmpdir().replace(/[\\/]$/,'')&&path.basename(dir).startsWith('hk-payroll-'))fs.rmSync(dir,{recursive:true,force:true}); }
