'use strict';
// End-to-end with separate disposable profiles and the public CLI only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const cli = path.join(__dirname,'luna.cjs');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hk-payroll-'));
const exchange = path.join(dir,'share');
const credentials = {account:'test-payroll',password:randomUUID()};
let calls=0;
function profile(name) {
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
  const user = ['--user',run(['init']).userId];
  const action = (source,args,reject=false,write=true)=>run(['action',...args,...user,'--source',source,...(write?['--apply']:[])],{},reject);
  const query = (module,filters={},copy)=>run(['query',...user,...(copy?['--copy',copy]:[])],{query:{module,...filters}}).records;
  const sync = ()=>assert.equal(run(['sync','run',...user]).conflicts,0);
  return {home,run,user,action,query,sync};
}
try {
  fs.mkdirSync(exchange);
  const a=profile('one'),b=profile('two'),c=profile('three');
  const {key}=a.run(['sync','create',...a.user,'--scope','finance','--folder',exchange],credentials);
  for(const d of [b,c])d.run(['sync','join',...d.user,'--scope','finance','--folder',exchange],{...credentials,key});
  const salary=['payroll','--mode','salary','--effective','2024-10-01','--name','Demo salary','--salary','4000','--basis','monthly','--cycle','monthly'];
  const hour=['工作模式','--mode','时薪','--effective','2024-11-01','--name','Demo shifts','--rate','25','--cycle','每两周'];
  const old=a.run(['preview',...a.user],{raw:{version:1,batchId:'do-not-guess',operations:[
    {module:'workIncome',action:'create',data:{mode:'hourly',date:'2024-01-01'}},
  ]}},true);
  assert.match(old.error,/payroll/);
  const preview=a.action('salary',salary,false,false);
  assert.equal(JSON.parse(preview.raw).operations[0].data.salaryCents,400000);
  assert.equal(a.query('payroll').length,0);
  const monthly=a.action('salary',salary).targets[0].id;
  assert.equal(a.action('salary',salary).applied,0);
  a.action('salary',hour,true);
  a.action('wrong-day',hour.map(x=>x==='2024-11-01'?'2024-11-31':x),true);
  const hourly=a.action('hour',hour).targets[0].id;
  const shift=['shift','--id',hourly,'--date','2024-11-06','--start','09:00','--end','14:30','--break','30'];
  a.action('early',shift.map(x=>x==='2024-11-06'?'2024-10-31':x),true);
  a.action('break',shift.map(x=>x==='30'?'335':x),true);
  a.action('first-shift',shift);
  assert.equal(a.action('first-shift',shift).applied,0);
  a.action('duplicate-shift',shift,true);
  a.action('driver',['payroll','--mode','driver','--effective','2024-12-01']);
  a.action('late',shift.map(x=>x==='2024-11-06'?'2024-12-01':x),true);
  const periods=(d,date,copy)=>d.query('payrollPeriods',{date},copy);
  assert.equal(periods(a,'2024-10-15')[0].grossCents,400000);
  const estimate=periods(a,'2024-11-06')[0];
  assert.equal(estimate.grossCents,12500);
  assert.equal(estimate.minutes,300);
  assert.equal(estimate.receivedCents,0);
  assert.equal(a.query('transactions').length,0);
  console.log('PASS preview, dated transitions, preserved history, net minutes and expected pay without cash');
  const bank=a.action('bank',['account','--type','debit','--name','Demo checking','--date','2024-01-01','--balance','0']).targets[0].id;
  a.action('invalid-plan',['payment-day','--id',bank,'--day','27'],true);
  a.action('invalid-bill',['statement','--id',bank,'--date','2024-11-27','--remaining','1.23'],true);
  const income=(date,amount)=>['income','--date',date,'--amount',amount,'--category','salary','--description','Payroll deposit','--account',bank];
  const dep=a.action('deposit',income('2024-10-31','4000')).targets[0].id;
  const link=(id,date,transaction,amount)=>['payroll-link','--id',id,'--date',date,'--transaction',transaction,'--amount',amount];
  a.action('mismatch',link(monthly,'2024-10-15',dep,'4001'),true);
  const firstLink=link(monthly,'2024-10-15',dep,'4000');
  a.action('link-1',firstLink);
  assert.equal(a.action('link-1',firstLink).applied,0);
  a.action('reuse',link(hourly,'2024-11-06',dep,'4000'),true);
  a.sync();b.sync();c.sync();
  assert.equal(b.action('link-1',firstLink).applied,0);
  assert.equal(b.action('deposit',income('2024-10-31','4000')).applied,0);
  const dep2=b.action('deposit2',income('2024-11-16','125')).targets[0].id;
  const secondLink=link(hourly,'2024-11-06',dep2,'125');
  b.action('link-2',secondLink);
  b.sync();a.sync();c.sync();
  for(const d of [a,b,c]) {
    const history=d.query('payroll');
    assert.equal(history.length,3);
    assert.equal(d.query('payroll',{date:'2024-11-07'})[0].id,hourly);
    assert.equal(history.find(r=>r.kind==='salary').endDate,'2024-10-31');
    assert.equal(d.query('payrollShifts').length,1);
    assert.equal(periods(d,'2024-10-03')[0].receivedCents,400000);
    const current=periods(d,'2024-11-06')[0];
    assert.equal(current.receivedCents,12500);
    assert.equal(current.grossCents,12500);
    assert.equal(current.needsReview,false);
    assert.equal(d.query('transactions').length,2);
    assert.equal(d.query('accounts').find(v=>v.id===bank).balanceCents,412500);
    assert.equal(d.action('link-2',secondLink).applied,0);
  }
  const db=new DatabaseSync(path.join(a.home,'ledger.sqlite'),{readOnly:true});
  try{assert.equal(db.prepare("SELECT COUNT(*) n FROM audit WHERE name GLOB 'before-*'").get().n,2);}
  finally{db.close();}
  a.run(['backup','paycheck',...a.user]);
  a.run(['restore','paycheck','copy',...a.user]);
  assert.equal(periods(a,'2024-11-06','copy')[0].receivedCents,12500);
  console.log('PASS existing deposits linked once, three synthetic replicas and independent copy');
  const newJob = rate => ['payroll','--mode','hourly','--effective','2025-01-01','--rate',rate,'--cycle','weekly'];
  a.action('branch-a',newJob('27'));
  b.action('branch-b',newJob('29'));
  a.sync();
  for (const d of [b,a]) {
    const reply = d.run(['sync','run',...d.user]);
    assert.ok(reply.conflicts > 0);
    assert.equal(reply.received,0);
    assert.equal(d.query('payroll',{date:'2025-02-01'})[0].rateCents,d===a?2700:2900);
    assert.equal(d.query('transactions').length,2);
  }
  console.log('PASS concurrent salary changes stop for review on both profiles');
  console.log(JSON.stringify({ok:true,calls}));
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
