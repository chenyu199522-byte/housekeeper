'use strict';
// No sync provider, saved credentials, bank or production profile is consulted.
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const {plan}=require('./cutover-plan.cjs');
const parent=fs.realpathSync.native(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(parent,'hk-intake-'));
const dir=name=>{const file=path.join(tmp,name);fs.mkdirSync(file);return file};
const auth={account:'intake-test',password:randomUUID()};
const flags=folder=>['--mirror','--folder',folder,'--scope','finance'];
let calls=0;
function device(name){
  const home=dir(name),env={LUNA_HOME:home,USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home,
    TZ:'America/Los_Angeles',TEMP:home,TMP:home,TMPDIR:home};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[k])env[k]=process.env[k];
  function go(args,input={},fail=false,tool='luna.cjs'){
    calls++;
    const child=spawnSync(process.execPath,['--no-warnings',path.join(__dirname,tool),...args],{
      cwd:home,windowsHide:true,encoding:'utf8',env,input:JSON.stringify(input),timeout:45000});
    if(child.error)throw child.error;
    assert.equal(child.status,fail?1:0,name+' '+args.slice(0,2).join(' ')+' '+child.stderr.slice(0,280));
    const reply=JSON.parse(fail?child.stderr:child.stdout);
    assert.equal(reply.ok,!fail);
    return reply;
  }
  const who=['--user',go(['init']).userId];
  const act=(source,...args)=>go(['action',...args,...who,'--source',source,'--apply']);
  const day=(date,amount,source)=>act(source,'json','--operations',JSON.stringify([{module:'workIncome',action:'create',
    data:{date,platform:'uber',totalIncome:amount,workTime:'3.00',workTimeManuallyAdjusted:true}}]));
  const query=module=>go(['query',...who],{query:{module}}).records;
  const sync=(name,args=[],params)=>go(['sync',name,...who,...args],params);
  const fingerprint=()=>createHash('sha256').update(fs.readFileSync(path.join(home,'ledger.sqlite'))).digest('hex');
  const pair=folder=>({...auth,key:sync('create',flags(folder),auth).key});
  const transfer=(op,folder,remote,creds)=>go([op,'--folder',folder,'--remote',remote,'--scope','finance'],creds,false,'relay.cjs');
  return {go,who,act,day,query,sync,fingerprint,pair,transfer};
}
function test(){
  const windows=device('windows'),cloud=device('cloud'),receiver=device('receiver');
  const source=dir('source'),remote=dir('transfer'),local=dir('intake'),publisher=dir('publisher');
  const a=windows.pair(source),b=cloud.pair(publisher);
  const account=d=>d.act('card-demo','account','--type','debit','--name','Test debit','--balance','500','--date','2025-07-01').targets[0].id;
  const id=account(windows);
  assert.equal(account(cloud),id);
  const expense=(d,source,amount)=>d.act(source,'expense','--account',id,'--amount',amount,
    '--description',source,'--category','food','--date','2025-08-01');
  expense(windows,'windows-only','4.27');
  expense(cloud,'cloud-only','7.06');
  windows.day('2025-08-01',37,'day-win');
  cloud.day('2025-08-02',43,'day-cloud');
  const send=()=>{
    windows.sync('run');
    windows.transfer('push',source,remote,a);
    cloud.transfer('pull',local,remote,a);
  };
  send();
  const intake=(op,pin,creds=a,fail=false,d=cloud)=>d.go(['cutover',op,...d.who,'--folder',local,
    ...(pin?['--confirm','--sha256',pin]:[])],creds,fail);
  const old=cloud.fingerprint();
  intake('preview',null,{...a,password:randomUUID()},true);
  intake('preview',null,b,true);
  const first=intake('preview');
  assert.equal(first.canApply,true,JSON.stringify(first.conflict));
  assert.equal(first.counts.daysAdded,1);
  assert.equal(first.after.incomeCents,8000);
  assert.equal(first.after.expenseCents,1133);
  assert.equal(cloud.fingerprint(),old);
  const conflict=device('conflict');
  conflict.pair(dir('conflict-out'));
  conflict.day('2025-08-01',38,'other-claim');
  const frozen=conflict.fingerprint();
  const diff=intake('preview',null,a,false,conflict);
  assert.equal(diff.canApply,false);
  assert.equal(diff.conflict.reason,'different-same-work-day');
  intake('apply',first.sha256,a,true,conflict);
  assert.equal(conflict.fingerprint(),frozen);
  expense(cloud,'later','0.82');
  intake('apply',first.sha256,a,true);
  const second=intake('preview');
  expense(windows,'last','2.05');
  send();
  intake('apply',second.sha256,a,true);
  const review=intake('preview');
  assert.equal(review.after.transactions,6);
  const ok=intake('apply',review.sha256);
  assert.equal(ok.verified,true);
  assert.equal(ok.backup.ok,true);
  assert.equal(ok.backup.created,true);
  assert.equal(ok.backup.cloud.skipped,true);
  assert.equal(ok.published,false);
  assert.equal(intake('verify').verified,true);
  assert.equal(intake('apply',review.sha256).written,0);
  assert.equal(windows.day('2025-08-01',37,'day-win').applied,0);
  assert.equal(cloud.day('2025-08-01',37,'day-win').applied,0);
  assert.equal(expense(cloud,'windows-only','4.27').applied,0);
  assert.equal(cloud.query('workIncome').length,2);
  const daily=cloud.query('transactions').filter(t=>t.sourceType==='uber_daily');
  assert.equal(new Set(daily.map(t=>t.sourceId)).size,2);
  assert.equal(cloud.sync('status').automatic,false);
  cloud.sync('run');
  const target=dir('receiver-local'),out=dir('outbound');
  cloud.transfer('push',publisher,out,b);
  receiver.transfer('pull',target,out,b);
  receiver.sync('join',flags(target),b);
  receiver.sync('run');
  assert.equal(receiver.sync('run').received,0);
  const values=p=>p.query('transactions').map(t=>[t.date,t.amount,t.id]).sort();
  assert.deepEqual(values(receiver),values(cloud));
  assert.deepEqual(receiver.query('workIncome').map(r=>r.totalIncome).sort(),[37,43]);
  expense(cloud,'after','5.20');
  assert.equal(intake('apply',review.sha256).changedSinceIntake,true);
  intake('verify',null,a,true);
  assert.equal(values(cloud).length,7);
  assert.equal(values(windows).length,3);
  const tx=date=>[['p/currency','USD'],['c/transactions/1',{id:'1',type:'expense',date,amount:1}]];
  assert.equal(plan(tx('2025-04-04'),tx('2025-04-03')).report.after.transactions,2);
  assert.throws(()=>plan(tx('2025-04-03'),tx('2025-04-03')),/transaction-identity/);
  const packet=(prefix,id,data)=>[['p/currency','USD'],[prefix+encodeURIComponent(id),{...data,id}]];
  const payment=id=>packet('u/financeAccountTransfers/',id,{fromAccountId:'a',toAccountId:'b',date:'2025-04-03',amountCents:3840});
  const cost=id=>packet('c/transactions/','assistant:luna-'+id,{assetAccountId:'a',type:'expense',date:'2025-04-03',amount:27.90,description:'Dinner'});
  const card=id=>packet('u/financeAccounts/',id,{accountType:'debit',name:'Example',openingBalanceCents:50000});
  assert.throws(()=>plan(payment('a'),payment('b')),/possible-duplicate-payment/);
  const bank=payment('c');
  Object.assign(bank[1][1],{date:'2025-04-02',fromDate:'2025-04-02',toDate:'2025-04-03',sourceKeys:['debit','credit']});
  for(const sides of [[payment('b'),bank],[bank,payment('b')]])
    assert.throws(()=>plan(...sides),/possible-duplicate-payment/);
  assert.throws(()=>plan(cost('a'),cost('b')),/possible-manual-duplicate/);
  const posting=cost('posting');
  Object.assign(posting[1][1],{sourceType:'statement_import',sourceId:'demo',date:'2025-03-26',assetDate:'2025-04-01'});
  for(const sides of [[posting,cost('cash')],[cost('cash'),posting]])
    assert.throws(()=>plan(...sides),/possible-manual-duplicate/);
  assert.equal(plan([['p/currency','USD']],[...cost('a'),cost('b')[1]]).report.after.transactions,2);
  assert.throws(()=>plan(card('a'),card('b')),/possible-duplicate-account/);
  console.log('PASS isolated Windows intake, publisher, receiver, approvals, stale plans, duplicates and amounts. CLI calls:',calls);
}
try{test()}finally{fs.rmSync(tmp,{recursive:true,force:true})}
