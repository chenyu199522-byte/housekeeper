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
function oneMessage() {
  const d=profile('one-message');
  const date='2024-08-08';
  const add=(name,kind,...args)=>d.action('setup-'+name,['payroll','--mode',kind,'--name',name,'--effective','2024-08-01',...args]).targets[0].id;
  const warehouse=add('仓库','hourly','--rate','23');
  const store=add('便利店','hourly','--rate','17.5');
  const nursing=add('养老院','hourly','--rate','26');
  const sales=add('礼品卡','business');
  add('办公室','salary','--basis','monthly','--salary','4100','--cycle','monthly');
  const shift=(id,regularHours,extra={})=>({module:'payroll',action:'shift',id,data:{date,regularHours,...extra}});
  const items=[
    shift(warehouse,8,{overtimeHours:3,overtimeMultiplier:1.5}),
    {module:'workIncome',action:'create',data:{date,platform:'uber',totalIncome:70,workTime:'3.00',workTimeManuallyAdjusted:true}},
    shift(store,2.5),shift(nursing,3),
    {module:'payroll',action:'business',id:sales,data:{date,grossCents:12000,costCents:10000}}
  ];
  const send=ops=>['json','--operations',JSON.stringify(ops)];
  d.action('mistake',send([...items.slice(0,-1),shift(sales,3)]),true);
  for (const module of ['transactions','payrollShifts','businessEntries','workIncome'])
    assert.equal(d.query(module,{date}).length,0,'failed batch must leave all jobs unchanged: '+module);
  const result=d.action('multi',send(items));
  assert.equal(result.applied,5);
  assert.equal(d.action('multi',send(items)).applied,0);
  const [day]=d.query('workDaySummary',{date});
  assert.equal(day.hourlyJobs.length,3);
  assert.equal(day.hourlyGrossCents,40925);
  assert.equal(day.platformRecordedCents,7000);
  assert.equal(day.businessKnownNetCents,2000);
  assert.equal(day.combinedCents,49925);
  assert.equal(day.salaryJobs[0].monthlyCents,410000);
  assert.equal(day.timeReview.status,'unverified');
  assert.equal(day.linkedPayReceivedCents,0);
  assert.equal(d.query('transactions').length,1);
  console.log('PASS one request with three hourly jobs, Uber and business, rollback on one wrong target and no duplicates on retry');
}
function parallelJobs() {
  const d=profile('parallel');
  const folder=path.join(dir,'parallel-replicas');
  fs.mkdirSync(folder);
  const peers=[profile('parallel-b'),profile('parallel-c')];
  const {key}=d.run(['sync','create',...d.user,'--scope','finance','--folder',folder],credentials);
  for (const peer of peers) peer.run(['sync','join',...peer.user,'--scope','finance','--folder',folder],{...credentials,key});
  const date='2024-11-06';
  const daily=day=>d.query('workDaySummary',{date:day})[0];
  const shifts=day=>d.query('payrollShifts',{date:day});
  const payroll=(name,kind,...args)=>d.action('job-'+name,[
    'payroll','--name',name,'--mode',kind,'--effective','2024-11-01',...args,
  ]).targets[0].id;
  const hourly=['--rate','23'];
  const warehouse=payroll('仓库','hourly',...hourly,'--normal-hours','8','--factor','1.5',
    '--start','08:00','--end','16:30','--break','30');
  payroll('办公室','salary','--salary','4100','--basis','monthly','--cycle','monthly');
  payroll('司机','driver');
  const gift=payroll('礼品卡','business');
  const jobs=d.query('payroll',{date});
  assert.equal(jobs.length,4);
  const job=jobs.find(j=>j.id===warehouse);
  assert.equal(job.cycle,null);
  assert.equal(job.groupingOnly,true);
  assert.equal(job.normalMinutes,480);
  assert.equal(job.overtimeMultiplier,1.5);
  assert.deepEqual(job.schedule,{start:'08:00',end:'16:30',breakMinutes:30});
  assert.equal(d.query('payrollShifts').length,0);
  assert.equal(daily(date).combinedCents,0);
  assert.equal(daily(date).salaryJobs[0].monthlyCents,410000);
  d.action('future-shift',['shift','--id',warehouse,'--date','tomorrow','--scheduled'],true);
  d.action('future-sale',['business','--id',gift,'--date','tomorrow','--gross','120'],true);
  const local=d.run(['status']).localDate;
  const quick=d.action('short',['shift','--hours','1'],false,false);
  const draft=JSON.parse(quick.raw).operations[0];
  assert.equal(draft.data.date,local);
  assert.equal(draft.id,warehouse);
  assert.equal(d.query('payrollShifts').length,0);
  const first=['shift','--date',date,'--start','08:00','--end','19:30','--break','30','--overtime','3','--factor','1.5'];
  d.action('warehouse-1',first);
  assert.equal(d.action('warehouse-1',first).applied,0);
  const [row]=shifts(date);
  assert.equal(row.versionId,warehouse);
  assert.equal(row.minutes,660);
  assert.equal(row.regularMinutes,480);
  assert.equal(row.regularCents,18400);
  assert.equal(row.overtimeHours,3);
  assert.equal(row.overtimeMultiplier,1.5);
  assert.equal(row.overtimeCents,10350);
  assert.equal(row.grossCents,28750);
  assert.equal(d.query('transactions').length,0);
  const rides=['json','--operations',JSON.stringify([{module:'workIncome',action:'create',
    data:{date,platform:'uber',totalIncome:70,workTime:'3.00',workTimeManuallyAdjusted:true}}])];
  d.action('uber-1',rides);
  assert.equal(d.action('uber-1',rides).applied,0);
  const [uber]=d.query('workIncome',{date});
  assert.equal(uber.totalIncome,70);
  assert.equal(uber.workMinutes,180);
  const summary=daily(date);
  assert.equal(summary.hourlyGrossCents,28750);
  assert.equal(summary.hourlyMinutes,660);
  assert.equal(summary.platformRecordedCents,7000);
  assert.equal(summary.platformMinutes,180);
  assert.equal(summary.platforms.find(p=>p.platform==='uber').minutes,180);
  assert.equal(summary.combinedCents,35750);
  assert.equal(summary.linkedPayReceivedCents,0);
  const reports=d.query('transactions');
  assert.equal(reports.length,1);
  assert.equal(reports[0].sourceType,'uber_daily');
  assert.equal(reports[0].amount,70);
  assert.ok(!reports[0].assetAccountId);
  console.log('PASS four simultaneous jobs, no automatic shifts, $287.50 hourly + $70 Uber (180 min) = $357.50 with one driver report and no wage deposit');

  const business=['business','--id',gift,'--date',date,'--gross','120','--cost','100','--note','sample'];
  d.action('resale',business);
  assert.equal(d.action('resale',business).applied,0);
  const [sale]=d.query('businessEntries',{date});
  assert.equal(sale.netCents,2000);
  assert.equal(sale.grossCents,12000);
  assert.equal(sale.costCents,10000);
  assert.equal(daily(date).combinedCents,37750);
  const next='2024-11-07';
  d.action('unknown-cost',['business','--id',gift,'--date',next,'--gross','55']);
  assert.equal(daily(next).businessNetCents,null);
  assert.equal(daily(next).combinedCents,0);
  d.action('loss',['business','--id',gift,'--date','2024-11-08','--gross','0','--cost','10']);
  assert.equal(daily('2024-11-08').combinedCents,-1000);
  assert.deepEqual(d.query('transactions'),reports);
  console.log('PASS business net, cost only and unknown cost stay separate from cash');

  const scheduled=['shift','--scheduled','--date',next,'--job','仓库'];
  d.action('warehouse-2',scheduled);
  const [old]=shifts(next);
  assert.equal(old.grossCents,18400);
  const correct=['shift','--id',warehouse,'--date',next,'--shift-id',old.id,'--revision',String(old.revision),
    '--start','08:00','--end','19:30','--break','30'];
  d.action('wrong-day-fix',correct.map(v=>v===next?'2024-11-08':v),true);
  d.action('warehouse-fix',correct);
  assert.equal(d.action('warehouse-fix',correct).applied,0);
  assert.equal(d.action('warehouse-2',scheduled).applied,0);
  d.action('wrong-revision',correct,true);
  const fixed=shifts(next);
  assert.equal(fixed.length,1);
  assert.equal(fixed[0].id,old.id);
  assert.equal(fixed[0].grossCents,28750);
  assert.equal(fixed[0].overtimeHours,3);
  assert.ok(fixed[0].revision>old.revision);
  d.action('overnight',['shift','--date','2024-11-09','--start','21:30','--end','03:00','--break','30']);
  assert.equal(shifts('2024-11-09')[0].grossCents,11500);
  assert.equal(shifts('2024-11-10').length,0);
  console.log('PASS next day confirmed template, correction in place, stale revision refusal and overnight attribution');

  const second=payroll('前台','hourly',...hourly);
  const third=payroll('临时工','hourly',...hourly,'--normal-hours','8');
  const hours=['shift','--date','2024-11-11','--hours','8','--overtime','3','--factor','1.5'];
  const ask=d.action('which',hours,true);
  assert.equal(ask.needsClarification,true);
  assert.equal(ask.applied,0);
  assert.deepEqual(ask.choices.map(j=>j.name).sort(),['仓库','前台','临时工'].sort());
  d.action('missing-job',[...hours,'--job','仓'],true);
  assert.equal(shifts('2024-11-11').length,0);
  d.action('which',[...hours,'--job','前台']);
  assert.equal(d.action('which',[...hours,'--job','前台']).applied,0);
  const net=['shift','--date','2024-11-11','--net-hours','11'];
  d.action('no-multiplier',[...net,'--id',third],true);
  d.action('warehouse-net',[...net,'--job','仓库']);
  const both=shifts('2024-11-11');
  assert.deepEqual(both.map(r=>r.versionId).sort(),[warehouse,second].sort());
  assert.ok(both.every(r=>r.minutes===660 && r.grossCents===28750 && !r.start && !r.end));
  assert.equal(daily('2024-11-11').combinedCents,57500);
  const front=both.find(r=>r.versionId===second);
  const partial=['shift','--id',second,'--date',front.date,'--shift-id',front.id,'--revision',String(front.revision),'--overtime','2'];
  d.action('front-correct',partial);
  assert.equal(d.action('front-correct',partial).applied,0);
  const updated=shifts(front.date).find(r=>r.id===front.id);
  assert.equal(updated.minutes,600);
  assert.equal(updated.regularMinutes,480);
  assert.equal(updated.grossCents,25300);
  const byClock=shifts(next)[0];
  d.action('warehouse-factor-only',['shift','--id',warehouse,'--date',next,'--shift-id',byClock.id,'--revision',String(byClock.revision),'--factor','2']);
  assert.equal(shifts(next)[0].grossCents,32200);
  assert.equal(shifts(next)[0].minutes,660);
  assert.equal(d.action('warehouse-1',first).applied,0);
  assert.equal(shifts(date).length,1);
  d.action('no-template',['shift','--id',second,'--date',next,'--scheduled'],true);
  d.action('mixed',[...hours,'--job','前台','--scheduled'],true);
  d.action('mixed-hours',[...hours,'--job','前台','--net-hours','11'],true);
  d.action('too-much',[...net,'--job','前台','--overtime','12','--factor','1.5'],true);
  d.action('no-target',['shift','--id',warehouse,'--job','前台','--hours','1'],true);
  console.log('PASS exact job matching and one clarification for three concurrent hourly jobs, hours-only, inclusive net, identical pay and late replay');

  const bank=d.action('bank',['account','--type','debit','--name','Checking','--date','2024-01-01','--balance','0']).targets[0].id;
  const payday='2024-11-15';
  const pay=d.action('pay',['income','--date',payday,'--amount','287.50','--category','salary','--description','Pay','--account',bank]).targets[0].id;
  const link=['payroll-link','--id',warehouse,'--date',date,'--transaction',pay,'--amount','287.50'];
  d.action('wrong-payroll',link.map(v=>v===warehouse?gift:v),true);
  d.action('match',link);
  assert.equal(d.action('match',link).applied,0);
  d.action('reuse',link.map(s=>s===warehouse?second:s),true);
  assert.equal(d.query('transactions').length,2);
  assert.equal(d.query('accounts',{id:bank})[0].balanceCents,28750);
  assert.equal(daily(date).linkedPayReceivedCents,0);
  assert.equal(daily(date).combinedCents,37750);
  assert.equal(daily(payday).linkedPayReceivedCents,28750);
  assert.equal(daily(payday).combinedCents,0);
  console.log('PASS later paycheck linked once, excluded from earnings and visible only on deposit day');
  d.sync();
  for (const peer of peers) {
    peer.sync();
    assert.equal(peer.query('payroll',{date}).length,6);
    assert.equal(peer.query('workDaySummary',{date})[0].combinedCents,37750);
    assert.equal(peer.query('workDaySummary',{date:payday})[0].linkedPayReceivedCents,28750);
    assert.equal(peer.query('workDaySummary',{date:next})[0].businessNetCents,null);
    assert.equal(peer.action('warehouse-1',first).applied,0);
    assert.equal(peer.action('front-correct',partial).applied,0);
    assert.equal(peer.action('uber-1',rides).applied,0);
    assert.equal(peer.action('match',link).applied,0);
    assert.equal(peer.query('transactions').length,2);
  }
  const late=['shift','--date','2024-11-17','--job','仓库','--hours','8','--overtime','3'];
  peers[0].action('second-device',late);
  peers[0].sync();
  for (const peer of [d,peers[1]]) {
    peer.sync();
    assert.equal(peer.action('second-device',late).applied,0);
    assert.equal(peer.query('workDaySummary',{date:'2024-11-17'})[0].combinedCents,28750);
  }
  console.log('PASS six job profiles, cross-replica corrections, payroll receipts, Uber and idempotent return trip');
}
function timeAndCostChecks() {
  const d=profile('times-and-costs');
  assert.equal(d.run(['status']).timeZone,'America/Los_Angeles');
  const job=(name,rate)=>['payroll','--mode','hourly','--effective','2024-01-01','--name',name,'--rate',rate];
  const warehouse=d.action('job-warehouse',job('仓库','23')).targets[0].id;
  const store=d.action('job-store',job('便利店','20')).targets[0].id;
  const collision=d.action('different-role',job('仓库','28'),true);
  assert.match(collision.error,/同名|区分|名称/);
  assert.equal(d.query('payroll').length,2);
  const first='2024-08-01',second='2024-08-02';
  const clock=(id,date,start,end)=>['shift','--id',id,'--date',date,'--start',start,'--end',end];
  const daily=date=>d.query('workDaySummary',{date})[0];
  d.action('night',clock(warehouse,first,'22:00','02:30'));
  const conflict=d.action('same-job',clock(warehouse,second,'01:15','05:15'),true);
  assert.match(conflict.error,/重叠|重复|冲突/);
  assert.equal(d.query('payrollShifts',{date:second}).length,0);
  const sameTime=clock(store,second,'01:15','05:15');
  assert.match(d.action('morning',sameTime,true).error,/交叉|重叠/);
  assert.equal(d.query('payrollShifts',{date:second}).length,0);
  const pending=d.action('morning',sameTime,false,false);
  assert.ok(pending.warnings.length);
  const {raw,baseRevision,planDigest}=pending;
  assert.equal(d.run(['commit',...d.user],{raw,baseRevision,planDigest}).applied,1);
  assert.equal(d.action('morning',sameTime).applied,0);
  const review=daily(second);
  assert.equal(review.timeReview.status,'overlap');
  assert.equal(review.timeReview.overlaps[0].overlapMinutes,75);
  assert.equal(daily(first).hourlyGrossCents,10350);
  assert.equal(review.hourlyGrossCents,8000);
  const rows=d.query('payrollShifts');
  assert.equal(rows.length,2);
  assert.equal(rows.find(r=>r.versionId===warehouse).minutes,270);
  assert.equal(rows.find(r=>r.versionId===store).minutes,240);
  console.log('PASS overnight overlap flags 75 minutes between jobs without losing either wage, rejects a same-job overlap or duplicate name');

  for (const [date,hours] of [['2024-03-10','1'],['2024-11-03','3']]) {
    const blocked=d.action('transition-'+date,clock(warehouse,date,'01:30','03:30'),true);
    assert.match(blocked.error,/净工时|净时长|net-hours|netHours/i);
    assert.equal(d.query('payrollShifts',{date}).length,0);
    d.action('transition-'+date,['shift','--id',warehouse,'--date',date,'--net-hours',hours]);
    assert.equal(daily(date).hourlyMinutes,Number(hours)*60);
  }
  console.log('PASS Pacific spring and fall clock changes need explicit net duration');

  const gift=d.action('gift',['payroll','--mode','business','--name','礼品卡','--effective',first]).targets[0].id;
  const sale=['business','--id',gift,'--date',first,'--gross','55'];
  d.action('sale',sale);
  const [entry]=d.query('businessEntries',{date:first});
  assert.ok(Number.isSafeInteger(entry.revision));
  assert.equal(entry.netCents,null);
  const fix=['business','--id',gift,'--date',first,'--entry-id',entry.id,'--revision',String(entry.revision),'--cost','30'];
  d.action('add-cost',fix);
  assert.equal(d.action('add-cost',fix).applied,0);
  assert.equal(d.action('sale',sale).applied,0);
  d.action('stale-cost',[...fix.slice(0,-1),'35'],true);
  const corrected=d.query('businessEntries',{date:first});
  assert.equal(corrected.length,1);
  assert.equal(corrected[0].id,entry.id);
  assert.ok(corrected[0].revision>entry.revision);
  assert.equal(corrected[0].grossCents,5500);
  assert.equal(corrected[0].costCents,3000);
  assert.equal(corrected[0].netCents,2500);
  assert.equal(daily(first).combinedCents,12850);
  assert.equal(d.query('transactions').length,0);
  console.log('PASS add a missing cost to one existing sale, replays preserve the edit and stale revisions cannot overwrite it');
}

function platformWindows(){
  const d=profile('work-windows');
  const date='2024-03-12';
  const id=d.action('store',['payroll','--mode','hourly','--name','Store','--rate','20','--effective',date]).targets[0].id;
  d.action('store-shift',['shift','--id',id,'--date',date,'--start','17:00','--end','19:00']);
  const data={date,platform:'uber',totalIncome:70,departureTime:'18:30',arrivalTime:'21:30'};
  const report=['json','--operations',JSON.stringify([{module:'workIncome',action:'create',data}])];
  const {raw,baseRevision,planDigest,warnings}=d.action('window-report',report,false,false);
  assert.ok(warnings.length);
  assert.equal(d.run(['commit',...d.user],{raw,baseRevision,planDigest}).applied,1);
  assert.equal(d.action('window-report',report).applied,0);
  const [day]=d.query('workDaySummary',{date});
  assert.equal(day.hourlyMinutes,120);
  assert.equal(day.platformMinutes,180);
  assert.equal(day.combinedCents,11000);
  assert.equal(day.timeReview.status,'overlap');
  const [pair]=day.timeReview.overlaps;
  assert.equal(pair.overlapMinutes,30);
  assert.equal(pair.includesPlatformWindow,true);
  assert.equal(d.query('transactions').length,1);
  console.log('PASS 30-minute reported Uber / store window overlap, both earnings retained, no invented elapsed hours');
}
function emptyPayrollPeers(label) {
  const folder=path.join(dir,label);
  fs.mkdirSync(folder);
  const peers=['a','b','c'].map(name=>profile(label+'-'+name));
  const [a]=peers;
  const {key}=a.run(['sync','create',...a.user,'--scope','finance','--folder',folder],credentials);
  for(const peer of peers.slice(1)) peer.run(['sync','join',...peer.user,'--scope','finance','--folder',folder],{...credentials,key});
  for(const peer of peers) assert.deepEqual(peer.query('payroll'),[]);
  return peers;
}

function concurrentNewJobs(withEntries) {
  // Start both scenarios in separate fresh sync spaces. No shared payroll
  // profile exists when the three independent first writes happen.
  const peers=emptyPayrollPeers(withEntries?'new-with-entries':'new-only');
  const date='2024-08-09';
  const configs=[
    ['仓库','hourly','--rate','23','--normal-hours','8','--factor','1.5','--cycle','weekly'],
    ['便利店','hourly','--rate','18.50','--cycle','biweekly'],
    withEntries?['礼品卡','business']:['办公室','salary','--salary','4100','--basis','monthly','--cycle','monthly'],
  ];
  const requests=[],versions=[],entries=[];
  function write(peer,source,args) {
    const result=peer.action(source,args);
    assert.equal(result.applied,1);
    const id=result.targets[0].id;
    requests.push({source,args,id});
    return id;
  }
  for(const [index,peer] of peers.entries()) {
    const [name,kind,...terms]=configs[index];
    const id=write(peer,'new-job-'+index,['payroll','--name',name,'--mode',kind,'--effective',date,...terms]);
    const local=peer.query('payroll',{date});
    assert.equal(local.length,1);
    assert.equal(local[0].id,id);
    versions.push(local[0]);
    if(withEntries) {
      const report=index===2?['business','--gross','120','--cost','100','--note','offline sale']:
        index===0?['shift','--hours','8','--overtime','3']:['shift','--net-hours','2'];
      entries.push(write(peer,'new-entry-'+index,[...report,'--id',id,'--date',date]));
    }
  }
  assert.equal(new Set(versions.map(v=>v.id)).size,3);
  for(const peer of [...peers,...peers]) peer.sync();
  for(const peer of peers) {
    for(const {source,args,id} of requests) {
      const replay=peer.action(source,args);
      assert.equal(replay.applied,0);
      assert.equal(replay.targets[0].id,id);
    }
    const merged=peer.query('payroll');
    assert.equal(merged.length,3);
    for(const version of versions) assert.deepEqual(merged.find(v=>v.id===version.id),version);
    const shifts=peer.query('payrollShifts');
    const sales=peer.query('businessEntries');
    const [day]=peer.query('workDaySummary',{date});
    assert.equal(shifts.length,withEntries?2:0);
    assert.equal(sales.length,withEntries?1:0);
    assert.equal(day.combinedCents,withEntries?34450:0);
    assert.equal(peer.query('transactions').length,0);
    if(withEntries) {
      for(const [i,cents] of [28750,3700].entries()) {
        const shift=shifts.find(row=>row.id===entries[i]);
        assert.equal(shift.versionId,versions[i].id);
        assert.equal(shift.grossCents,cents);
        assert.equal(shift.minutes,i===0?660:120);
      }
      assert.equal(day.hourlyGrossCents,32450);
      assert.equal(day.businessNetCents,2000);
      assert.equal(sales[0].versionId,versions[2].id);
      assert.equal(sales[0].id,entries[2]);
      assert.equal(sales[0].note,'offline sale');
      assert.equal(sales[0].netCents,2000);
    } else {
      assert.equal(day.salaryJobs.length,1);
      assert.equal(day.salaryJobs[0].monthlyCents,410000);
      assert.equal(peer.query('payrollPeriods',{date}).find(row=>row.versionId===versions[2].id).grossCents,
        Math.round(410000 * 23 / 31)); // Aug 9–31 inclusive. Only the first pay period is prorated.
    }
  }
  console.log('PASS three first jobs merge across fresh replicas with stable IDs and zero replay writes',withEntries?'including shifts and sale':'without entries');
}

function concurrentSameNameJobs() {
  const peers=emptyPayrollPeers('same-name');
  const date='2024-08-09';
  const ids=peers.map((peer,i)=>peer.action('different-source-'+i,
    ['payroll','--name','仓库','--mode','hourly','--rate',String(20+i),'--effective',date]).targets[0].id);
  assert.equal(new Set(ids).size,3);
  peers[0].sync();
  for(const peer of [peers[1],peers[2],peers[0]]) {
    const reply=peer.run(['sync','run',...peer.user]);
    assert.ok(reply.conflicts>0);
    assert.equal(reply.received,0);
  }
  for(const [index,peer] of peers.entries()) {
    const jobs=peer.query('payroll');
    assert.equal(jobs.length,1);
    assert.equal(jobs[0].id,ids[index]);
    assert.equal(jobs[0].name,'仓库');
    assert.equal(jobs[0].rateCents,(20+index)*100);
  }
  console.log('PASS concurrent first jobs sharing a name but not an ID stop for review on all three replicas');
}

function independentShiftEdits() {
  const folder=path.join(dir,'shift-independent');
  fs.mkdirSync(folder);
  const peers=['a','b','c'].map(name=>profile('independent-'+name));
  const [a]=peers;
  const {key}=a.run(['sync','create',...a.user,'--scope','finance','--folder',folder],credentials);
  for(const peer of peers.slice(1)) peer.run(['sync','join',...peer.user,'--scope','finance','--folder',folder],{...credentials,key});
  const date='2024-10-01',next='2024-10-02';
  const jobs=[['仓库','23'],['前台','21'],['便利店','19']].map(([name,rate])=>
    a.action('independent-job-'+name,['payroll','--mode','hourly','--effective',date,'--name',name,'--rate',rate,
      '--normal-hours','8','--factor','1.5','--cycle','weekly']).targets[0].id);
  for(const peer of peers) peer.sync();
  const versions=a.query('payroll',{date});
  assert.equal(versions.length,3);
  for(const peer of peers) assert.deepEqual(peer.query('payroll',{date}),versions);
  const requests=[],expected=new Map();
  // A revision identifies the current work state on each replica. All other
  // shift fields, including IDs, assignments, minutes and cents must survive.
  const fields=({revision,...row})=>row;
  function localWrite(index,source,args,minutes,cents,previousId) {
    const peer=peers[index];
    const result=peer.action(source,args);
    assert.equal(result.applied,1);
    const id=result.targets[0].id;
    if(previousId) assert.equal(id,previousId);
    else assert.ok(!expected.has(id));
    const [row]=peer.query('payrollShifts',{id});
    assert.equal(row.versionId,jobs[index]);
    assert.equal(row.minutes,minutes);
    assert.equal(row.grossCents,cents);
    expected.set(id,fields(row));
    requests.push([source,args]);
  }
  function checkRound(total,minutes) {
    for(const peer of [...peers,...peers]) peer.sync();
    for(const peer of peers) {
      for(const [source,args] of requests) assert.equal(peer.action(source,args).applied,0);
      const rows=peer.query('payrollShifts');
      assert.equal(rows.length,expected.size);
      assert.equal(new Set(rows.map(r=>r.id)).size,expected.size);
      for(const row of rows) assert.deepEqual(fields(row),expected.get(row.id));
      const [summary]=peer.query('workDaySummary',{date});
      assert.equal(summary.hourlyJobs.length,3);
      assert.equal(summary.hourlyGrossCents,total);
      assert.equal(summary.hourlyMinutes,minutes);
      assert.equal(summary.combinedCents,total);
      assert.deepEqual(peer.query('payroll',{date}),versions);
      assert.equal(peer.query('transactions').length,0);
    }
  }
  // No sync between writes. Each device has only its own new shift.
  for(const [i,amount] of [6900,4200,1900].entries()) {
    localWrite(i,'independent-new-'+i,['shift','--id',jobs[i],'--date',date,'--hours',String(3-i)],(3-i)*60,amount);
    assert.equal(peers[i].query('payrollShifts').length,1);
  }
  checkRound(13000,360);
  // Edit two separate shifts from the shared baseline while the third
  // replica records another day. Neither edit may erase the other change.
  for(const i of [0,1]) {
    const old=peers[i].query('payrollShifts',{date}).find(r=>r.versionId===jobs[i]);
    localWrite(i,'independent-fix-'+i,['shift','--id',jobs[i],'--date',date,'--shift-id',old.id,
      '--revision',String(old.revision),...(i===0?['--hours','4','--overtime','1','--factor','1.5']:['--hours','2.5'])],
      i===0?300:150,i===0?12650:5250,old.id);
  }
  localWrite(2,'independent-next',['shift','--id',jobs[2],'--date',next,'--net-hours','1.5'],90,2850);
  assert.equal(expected.size,4);
  checkRound(19800,510);
  for(const peer of peers) assert.equal(peer.query('workDaySummary',{date:next})[0].combinedCents,2850);
  console.log('PASS three independent offline shifts, two distinct edits plus a new shift merge on every replica without duplicate entries');
}

function concurrentShiftEdits() {
  const folder=path.join(dir,'shift-conflicts');
  fs.mkdirSync(folder);
  const peers=['a','b','c'].map(name=>profile('shift-'+name));
  const [a]=peers;
  const {key}=a.run(['sync','create',...a.user,'--scope','finance','--folder',folder],credentials);
  for(const peer of peers.slice(1)) peer.run(['sync','join',...peer.user,'--scope','finance','--folder',folder],{...credentials,key});
  const date='2024-10-01';
  const id=a.action('shared-job',['payroll','--mode','hourly','--effective',date,'--name','仓库','--rate','20']).targets[0].id;
  const shift=a.action('shared-shift',['shift','--id',id,'--date',date,'--hours','8']).targets[0].id;
  for(const peer of peers) peer.sync();
  // Each replica edits the same revision before any one of the edits is sent.
  for(const [index,peer] of peers.entries()) {
    const [original]=peer.query('payrollShifts',{date});
    assert.equal(original.id,shift);
    assert.equal(original.minutes,480);
    peer.action('edit-'+index,['shift','--id',id,'--date',date,'--shift-id',shift,
      '--revision',String(original.revision),'--hours',String(5+index)]);
  }
  a.sync();
  for(const peer of [peers[1],peers[2],a]) {
    const reply=peer.run(['sync','run',...peer.user]);
    assert.ok(reply.conflicts>0);
    assert.equal(reply.received,0);
  }
  for(const [index,peer] of peers.entries()) {
    const after=peer.query('payrollShifts',{date});
    assert.equal(after.length,1);
    assert.equal(after[0].id,shift);
    assert.equal(after[0].minutes,(5+index)*60);
    assert.equal(after[0].grossCents,(5+index)*2000);
    assert.equal(peer.query('transactions').length,0);
  }
  console.log('PASS three conflicting edits to the same shift keep all three local versions pending review');
}

function overtimeAndDeposits() {
  const d=profile('overtime');
  const date='2024-11-04';
  const job=(name,...terms)=>d.action('job-'+name,['payroll','--mode','hourly','--effective',date,
    '--name',name,'--rate','23','--factor','1.5',...terms]).targets[0].id;
  const store=job('门店','--normal-hours','8','--cycle','weekly');
  assert.equal(d.query('payroll',{id:store})[0].overtimeMode,'daily');
  const late=['shift','--date',date,'--job','门店','--start','15:00','--end','20:00'];
  const early=['shift','--date',date,'--job','门店','--start','08:00','--end','14:00'];
  const lateId=d.action('late',late).targets[0].id;
  const preview=d.action('early',early,false,false);
  assert.equal(preview.operations[0].after.recalculated[0].grossCents,14950);
  assert.ok(preview.warnings.some(w=>w.includes('recalculated')));
  const {raw,planDigest,baseRevision}=preview;
  assert.equal(d.run(['commit',...d.user],{raw,planDigest,baseRevision}).applied,1);
  assert.equal(d.action('early',early).applied,0);
  const gross=()=>d.query('workDaySummary',{date})[0].hourlyGrossCents;
  assert.equal(gross(),28750);
  const fix=(value)=>{
    const [row]=d.query('payrollShifts',{id:lateId});
    const args=['shift','--id',store,'--date',date,'--shift-id',lateId,'--revision',String(row.revision),'--overtime',value];
    assert.equal(d.action('fix-'+value,args).applied,1);
    assert.equal(d.action('fix-'+value,args).applied,0);
  };
  fix('0'); assert.equal(gross(),25300);
  fix('auto'); assert.equal(gross(),28750);
  assert.equal(d.action('late',late).applied,0);
  const weekly=job('收银','--overtime-mode','weekly','--weekly-hours','10','--week-start','monday');
  assert.equal(d.query('payroll',{id:weekly})[0].weekStart,1);
  const report=(id,day,n)=>d.action(id+'-'+day,['shift','--id',id,'--date',day,'--net-hours',n]);
  report(weekly,'2024-11-05','6');
  report(weekly,'2024-11-06','7');
  report(weekly,'2024-11-11','7');
  assert.equal(d.query('payrollShifts',{date:'2024-11-06'})[0].overtimeMinutes,180);
  assert.equal(d.query('payrollShifts',{date:'2024-11-11'})[0].overtimeMinutes,0);
  const manual=d.action('manual',['payroll','--mode','hourly','--effective','2024-11-12',
    '--replace',weekly,'--overtime-mode','manual']).targets[0].id;
  report(manual,'2024-11-12','11');
  assert.equal(d.query('payrollShifts',{date:'2024-11-12'})[0].grossCents,25300);
  assert.equal(d.query('payrollShifts',{date:'2024-11-06'})[0].overtimeMinutes,180);
  assert.equal(d.query('payroll',{id:manual})[0].weeklyMinutes,undefined);
  console.log('PASS daily and weekly thresholds, reverse entry, explicit zero, return to auto, manual policy changes going forward');
  const next='2024-11-14';
  report(store,next,'4');
  const bank=d.action('bank',['account','--type','debit','--name','Deposit test','--date',date,'--balance','0']).targets[0].id;
  const posted='2024-11-20';
  const tx=d.action('deposit',['income','--date',posted,'--amount','395','--description','Payroll',
    '--category','salary','--account',bank]).targets[0].id;
  const parts=[
    {versionId:store,date,amountCents:25000},
    {versionId:store,date:next,amountCents:7500},
    {versionId:manual,date:'2024-11-12',amountCents:7000},
  ];
  const link=splits=>['payroll-link','--id',store,'--date',date,'--transaction',tx,'--amount','395','--splits',JSON.stringify(splits)];
  d.action('wrong',link(parts.slice(0,2)),true);
  assert.equal(d.query('workDaySummary',{date:posted})[0].linkedPayReceivedCents,0);
  assert.equal(d.action('link',link(parts)).applied,1);
  assert.equal(d.action('link',link(parts)).applied,0);
  d.action('relink',link(parts),true);
  d.run(['backup','split',...d.user]);
  d.run(['restore','split','restored',...d.user]);
  for(const copy of [undefined,'restored']){
    for(const part of parts){
      const period=d.query('payrollPeriods',{date:part.date},copy).find(p=>p.versionId===part.versionId);
      assert.equal(period.receivedCents,part.amountCents);
      assert.deepEqual(period.transactionIds,[tx]);
    }
    const [day]=d.query('workDaySummary',{date:posted},copy);
    assert.equal(day.linkedPayReceivedCents,39500);
    assert.equal(day.combinedCents,0);
    assert.equal(day.payReceipts.length,2);
    assert.equal(d.query('transactions',{},copy).length,1);
  }
  console.log('PASS one confirmed payment split over two jobs and three periods, idempotent readback and restored copy');
}
function payChanges() {
  const d=profile('rate-changes');
  const date='2024-11-04';
  const settings=['--cycle','weekly','--normal-hours','8','--factor','1.5','--start','08:00','--end','17:00','--break','60'];
  const jobs=[['仓库','23'],['前台','21'],['厨房','27']];
  for (const [name,rate] of jobs) {
    d.action('job-'+name,['payroll','--mode','hourly','--name',name,'--effective',date,'--rate',rate,...settings]);
    d.action('first-'+name,['shift','--job',name,'--date',date,'--hours','1']);
  }
  const versions=on=>d.query('payroll',{date:on}).sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const first=versions(date);
  assert.equal(d.query('workDaySummary',{date})[0].hourlyGrossCents,7100);
  const old=first.find(j=>j.name==='仓库');
  const others=rows=>rows.filter(j=>j.name!=='仓库').map(j=>[j.id,j.rateCents]);
  const on='2024-11-11';
  const raise=['payroll','--mode','hourly','--effective',on,'--rate','25'];
  d.action('duplicate-job',[...raise,'--name','仓库'],true);
  d.action('reset-alone',[...raise,'--name','物流','--reset-terms'],true);
  d.action('warehouse-raise',[...raise,'--replace',old.id]);
  const current=versions(on);
  assert.equal(current.length,3);
  assert.deepEqual(others(current),others(first));
  const raised=current.find(j=>j.name==='仓库');
  assert.equal(raised.rateCents,2500);
  assert.equal(versions(date).find(j=>j.name==='仓库').rateCents,2300);
  assert.notEqual(raised.id,old.id);
  for(const field of ['cycle','normalMinutes','overtimeMultiplier','schedule'])assert.deepEqual(raised[field],old[field],field);
  d.action('new-template',['shift','--date',on,'--job','仓库','--scheduled']);
  assert.equal(d.query('payrollShifts',{date:on})[0].grossCents,20000);
  d.action('new-ot',['shift','--date','2024-11-12','--job','仓库','--net-hours','10']);
  assert.equal(d.query('payrollShifts',{date:'2024-11-12'})[0].grossCents,27500);
  const reset='2024-11-18';
  d.action('reset',['payroll','--mode','hourly','--effective',reset,'--rate','26','--reset-terms','--replace',raised.id]);
  const last=versions(reset);
  assert.deepEqual(others(last),others(first));
  const cleared=last.find(j=>j.name==='仓库');
  assert.equal(cleared.rateCents,2600);
  assert.equal(cleared.groupingOnly,true);
  assert.equal(cleared.cycle,null);
  assert.ok(!cleared.normalMinutes&&!cleared.overtimeMultiplier&&!cleared.schedule);
  d.action('reset-guard',['shift','--date',reset,'--job','仓库','--scheduled'],true);
  assert.equal(d.query('transactions').length,0);
  console.log('PASS three hourly rates on one date, selective raise preserves confirmed rules and isolated reset');
}
try {
  oneMessage();
  overtimeAndDeposits();
  parallelJobs();
  payChanges();
  timeAndCostChecks();
  platformWindows();
  concurrentNewJobs(false);
  concurrentNewJobs(true);
  concurrentSameNameJobs();
  independentShiftEdits();
  concurrentShiftEdits();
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
  hour.push('--replace',monthly);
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
  const driver=a.action('driver',['payroll','--mode','driver','--effective','2024-12-01','--replace',hourly]).targets[0].id;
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
  const newJob = rate => ['payroll','--mode','hourly','--effective','2025-01-01','--rate',rate,'--cycle','weekly','--replace',driver];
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
