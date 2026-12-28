'use strict';
// Run from a built Luna distribution. All subprocesses use this disposable
// directory and a private clock, never the invoking user's profile.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID} = require('node:crypto');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');

function test(home) {
  const env = {...process.env, TZ:'UTC', LUNA_HOME:home};
  delete env.NODE_OPTIONS;
  let now = '2024-03-27T13:00:00Z', calls = 0, source = 0;
  function execute(args,body,reject = false) {
    calls++;
    const preload = 'const D=Date;globalThis.Date=class extends D{static now(){return D.parse('+
      JSON.stringify(now)+')} constructor(...args){super(...(args.length?args:[Date.now()]))}}';
    const child = spawnSync(process.execPath,['--no-warnings','--import','data:text/javascript,'+encodeURIComponent(preload),...args],
      {env,cwd:__dirname,encoding:'utf8',input:body ? JSON.stringify(body) : '',timeout:30000,windowsHide:true});
    if (child.error) throw child.error;
    assert.equal(child.status,reject ? 1 : 0,'CLI '+calls+' '+args.slice(0,3).join(' ').slice(0,65)+' '+child.stderr.slice(0,300));
    return child.stdout;
  }
  const run = (args,body) => JSON.parse(execute(['luna.cjs',...args],body));
  const {userId} = run(['init']);
  const user = ['--user',userId];
  const alert = (verb,data) => run(['alerts',verb,...user],data);
  const fail = (verb,data) => execute(['luna.cjs','alerts',verb,...user],data,true);
  const write = (name,params) => {
    const flags = Object.entries(params).flatMap(([k,v])=>['--'+k,String(v)]);
    return run(['action',name,...user,'--source','sample:'+ ++source,...flags,'--apply']).targets[0].id;
  };
  const find = (kind,sourceId,verb='scan') => alert(verb).items.find(i => i.kind===kind && i.sourceId===sourceId);
  const credentials = {account:'alerts.selftest',password:randomUUID()};
  run(['account','register',...user],credentials);
  assert.equal(alert('status').enabled,false);
  execute(['luna.cjs','alerts','due','--user',randomUUID()],null,true);
  fail('configure',{timeZone:'Unknown/Zone'});
  fail('configure',{enabled:true,largeExpenseThreshold:0});
  fail('configure',{leadMinutes:-1});
  fail('configure',{dueTime:'24:01'});
  fail('configure',{password:'not-accepted'});
  const card = write('account',{name:'Example credit',type:'credit',balance:3000,limit:3000,date:'2024-01-01'});
  write('payment-day',{id:card,day:27});
  const ledger = path.join(home,'ledger.sqlite');
  const before = fs.readFileSync(ledger);
  const plan = find('monthly_plan',card);
  assert.equal(plan.date,'2024-03-27');
  assert(!plan.amountCents);
  assert(before.equals(fs.readFileSync(ledger)),'scan changed database');
  assert.equal(alert('due').count,0);
  alert('configure',{enabled:true,timeZone:'America/New_York',dueTime:'09:15',leadMinutes:15});
  const lines = execute(['luna.cjs','alerts','watch',...user,'--interval','1','--cycles','2']).trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.deepEqual(lines.map(s=>s.event||s.scans),['pending',2]);
  assert.equal(lines[1].emitted,1);
  assert.equal(lines[0].item.notifyAt,'2024-03-27T13:00:00.000Z');
  assert.equal(alert('due').items[0].id,plan.id);
  write('statement',{id:card,date:'2024-03-27',remaining:'123.45'});
  const [bill] = alert('due').items;
  assert.equal(bill.kind,'manual_statement');
  assert.equal(bill.amountCents,12345);
  assert.equal(bill.id,plan.id);
  fail('snooze',{id:bill.id,minutes:0});
  const snooze = alert('snooze',{id:bill.id,minutes:5});
  assert.equal(snooze.backup?.created,true);
  assert.equal(snooze.backup.cloud.skipped,true);
  assert.equal(alert('due').count,0);
  now = '2024-03-27T13:06:00Z';
  const [retry] = alert('due').items;
  assert.equal(retry.id,bill.id);
  assert.equal(retry.notifyAt,snooze.notifyAt);
  assert.notEqual(retry.notifyAt,bill.notifyAt);
  fail('ack',{id:bill.id,notifyAt:bill.notifyAt});
  write('statement',{id:card,date:'2024-03-27',remaining:0});
  assert.equal(alert('due').count,0);
  fail('ack',{id:bill.id});

  const reminder = write('reminder',{text:'Call',date:'2024-03-25'});
  const delayed = find('reminder',reminder,'due');
  assert.equal(delayed.date,'2024-03-25');
  const receipt = alert('ack',{id:delayed.id,notifyAt:delayed.notifyAt});
  assert.equal(receipt.backup?.created,true);
  assert.equal(receipt.backup.cloud.skipped,true);
  assert.equal(receipt.ackedAt,alert('ack',{id:delayed.id}).ackedAt);
  assert.equal(alert('due').count,0);
  const event = write('event',{title:'Meeting',start:'2024-03-27T09:45-04:00',end:'2024-03-27T10:00-04:00'});
  assert.equal(find('calendar',event).notifyAt,'2024-03-27T13:30:00.000Z');
  assert(!find('calendar',event,'due'));
  now = '2024-03-27T13:31:00Z';
  const live = find('calendar',event,'due');
  write('reschedule',{id:event,start:'2024-03-28T09:45-04:00',end:'2024-03-28T10:00-04:00'});
  assert(!find('calendar',event,'due'));
  assert.notEqual(find('calendar',event).id,live.id);
  fail('ack',{id:live.id});
  const category = write('category',{name:'Alert test'});
  const expense = write('expense',{description:'Meal',category,account:card,amount:250,date:'2024-03-27'});
  assert(!find('large_expense',expense));
  alert('configure',{largeExpenseThreshold:250.01});
  assert(!find('large_expense',expense));
  alert('configure',{largeExpenseThreshold:250});
  assert.equal(find('large_expense',expense,'due').amount,250);
  alert('configure',{largeExpenseThreshold:null});
  assert(!find('large_expense',expense));
  const sub = write('json',{operations:JSON.stringify([{module:'subscriptions',action:'create',data:{
    type:'expense',description:'Subscription',category,amount:250,frequency:'monthly',startDate:'2024-01-27',nextDate:'2024-01-27'}}])});
  assert.equal(find('subscription',sub,'due').amount,250);

  // Provide simulated bank observations and an explicit payment link through
  // the real private storage adapter. This is never a live bank request.
  function bank(remaining) {
    const payload = JSON.stringify({remaining,card,expense,sub});
    const program = "const input="+payload+";require('./runtime.cjs').withRuntime({write:true},rt=>{"+
      "const read=k=>JSON.parse(rt.kv.getItem(k)),save=(k,v)=>rt.kv.setItem(k,JSON.stringify(v));"+
      "const u=read('chronos_current_user'),c=u.financeAccounts.find(r=>r.id===input.card);"+
      "c.bankSynced=true;c.bankSnapshots=[{sourceAccountId:'fixture',observedAt:new Date().toISOString(),"+
      "statement:{dueDate:'2024-03-27',remainingDueCents:input.remaining}}];"+
      "save('chronos_current_user',u);save('chronos_users',[u]);"+
      "const p=read('chronos_finance_recurring');p.find(r=>r.id===input.sub).expenseLinks=[{dueDate:'2024-03-27',transactionId:input.expense}];"+
      "save('chronos_finance_recurring',p);})";
    execute(['--eval',program]);
  }
  bank(3499);
  const issuer = alert('due');
  assert.equal(issuer.count,1);
  assert.equal(issuer.items[0].kind,'bank_statement');
  assert.equal(issuer.items[0].amount,34.99);
  assert.equal(issuer.items[0].amountSource,'issuer');
  bank(null);
  assert.equal(alert('due').count,0,'the confirmed manual zero for this date still applies when the issuer omits an amount');
  write('statement',{id:card,date:'2024-03-27',remaining:19});
  const hybrid = alert('due').items[0];
  assert.equal(hybrid.kind,'bank_statement');
  assert.equal(hybrid.amountSource,'manual');
  assert.equal(hybrid.amount,19);
  bank(0);
  assert.equal(alert('due').count,0);
  alert('configure',{dueTime:'02:30',leadMinutes:0});
  now = '2024-03-10T07:45:00Z';
  const gap = write('reminder',{text:'DST spring',date:'2024-03-10'});
  assert.equal(find('reminder',gap,'due').dueAt,'2024-03-10T07:30:00.000Z');
  alert('configure',{dueTime:'01:30'});
  now = '2024-11-03T07:30:00Z';
  const fold = write('reminder',{text:'DST fall',date:'2024-11-03'});
  assert.equal(find('reminder',fold,'due').dueAt,'2024-11-03T05:30:00.000Z');
  execute(['--eval',"require('./runtime.cjs').withRuntime({write:true},rt=>{"+
    "const key='chronos_events',items=JSON.parse(rt.kv.getItem(key));"+
    "for(const start of ['2024-11-03T01:40','2024-11-03T01:45:30.005'])"+
    "items.push({id:start,userId:rt.userId,title:'Wall time',start,recurrence:{frequency:'weekly'}});"+
    "rt.kv.setItem(key,JSON.stringify(items))})"]);
  assert.equal(find('calendar','2024-11-03T01:40','due').dueAt,'2024-11-03T05:40:00.000Z');
  assert.equal(find('calendar','2024-11-03T01:45:30.005','due').dueAt,'2024-11-03T05:45:30.005Z');
  const old = write('reminder',{text:'Seven-day edge',date:'2024-10-27'});
  const oldItem = find('reminder',old,'due');
  const delayedAgain = alert('snooze',{id:oldItem.id,minutes:10080});
  now = '2024-11-09T07:30:00Z';
  assert(!find('reminder',old,'due'));
  now = '2024-11-11T07:30:00Z';
  assert.equal(find('reminder',old,'due').notifyAt,delayedAgain.notifyAt);
  assert(!find('reminder',fold,'due'));
  fail('snooze',{id:oldItem.id,minutes:15});
  alert('ack',{id:oldItem.id});
  alert('configure',{enabled:false});
  assert.equal(alert('due').count,0);
  run(['account','logout',...user]);
  for (const op of ['scan','status','due','configure','snooze','ack']) fail(op,{enabled:true});
  assert.equal(run(['account','status']).loggedIn,false);
  console.log(JSON.stringify({ok:true,calls,watch:{scans:2,emitted:1},fixtures:'isolated'}));
}

const temp = fs.realpathSync.native(os.tmpdir());
const home = fs.mkdtempSync(path.join(temp,'luna-alerts-'));
try {test(home);}
finally {
  assert.equal(path.dirname(home),temp);
  assert(/^luna-alerts-[A-Za-z0-9]{6}$/.test(path.basename(home)));
  fs.rmSync(home,{recursive:true,force:true});
}
