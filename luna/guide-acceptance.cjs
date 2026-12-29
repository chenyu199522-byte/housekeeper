'use strict';
// Translate short requests to documented calls. Real assistant behavior is
// evaluated separately, this script verifies the observable software defaults.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const cli=path.resolve(__dirname,'luna.cjs');
const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'luna-new-user-'));
const env={LUNA_HOME:path.join(base,'empty'),HOME:base,USERPROFILE:base,TZ:'UTC',TEMP:base,TMP:base,TMPDIR:base};
for(const k of ['PATH','WINDIR','SystemRoot','LANG'])if(process.env[k])env[k]=process.env[k];
let calls=0;
function run(args,body={},reject=false){
  const r=spawnSync(process.execPath,['--no-warnings',cli,...args],{cwd:base,env,
    input:JSON.stringify(body),encoding:'utf8',windowsHide:true,timeout:30000});
  if(r.error)throw r.error;
  assert.equal(r.status,reject?1:0,'command '+ ++calls+' '+args[0]+' '+r.stderr.slice(0,280));
  return JSON.parse(reject?r.stderr:r.stdout);
}
try{
  const entry=run(['help']);
  const rules=run(['guide']);
  assert.equal(rules.rulesVersion,7);
  assert.ok(rules.rules.includes('sync primary --user ID'));
  assert.ok(rules.rules.includes('默认操作规范 v'+rules.rulesVersion));
  assert.ok(rules.rules.includes('cashTipIncome')&&rules.rules.includes('tipIncome'));
  assert.equal(rules.rules,fs.readFileSync(path.resolve(__dirname,entry.skill),'utf8'));
  assert(!fs.existsSync(env.LUNA_HOME));
  const home=run(['init']);
  assert.equal(home.profile.id,home.userId);
  assert.equal(home.profile.currency,'USD');
  const user=['--user',home.userId];
  const zone='America/Los_Angeles';
  run(['profile','set-zone',...user,'--zone','No/Zone'],{},true);
  run(['profile','set-zone',...user,'--zone',zone]);
  const s=run(['status']);
  assert.equal(s.profile.timeZone,zone);
  assert.equal(s.timeZone,zone);
  const today=s.localDate;
  const query=(module,q={},copy)=>run(['query',...user,...(copy?['--copy',copy]:[])],{query:{module,...q}}).records;
  const act=(id,cmd,fail=false)=>run(['action',...cmd,'--source',id,...user,'--apply'],{},fail);
  const json=(id,op)=>act(id,['json','--operations',JSON.stringify([op])]);
  const privateText='今天读了一本书。\nA & B < 3';
  act('missing',['补记','--content','没有目标'],true);
  const journal=act('diary',['日记','--content',privateText]).targets[0].id;
  const append=['补记','--content','明天继续。'];
  act('add',append);
  assert.equal(act('add',append).applied,0);
  const entryToday=query('journal',{date:today});
  assert.equal(entryToday.length,1);
  assert.equal(entryToday[0].id,journal);
  assert.equal(entryToday[0].mood,undefined);
  assert.equal(entryToday[0].content.split('明天继续。').length,2);
  assert(entryToday[0].content.includes('今天读了一本书。') && entryToday[0].content.includes('A & B < 3'));
  act('task',['便签','--text','下班取包裹']);
  assert.equal(query('todos')[0].text,'下班取包裹');
  const habit=act('habit',['习惯','--title','散步']).targets[0].id;
  act('log',['打卡','--title','散步']);
  act('skip',['更正打卡','--title','散步','--status','跳过']);
  json('rename',{module:'habits',action:'update',id:habit,data:{title:'午后散步'}});
  assert.deepEqual(query('habits')[0].skips,[today]);
  assert.equal(query('habits')[0].logs.length,0);
  act('wrong',['打卡','--title','散步'],true);
  act('event',['日程','--title','周会','--date','2026-01-05','--start','09:00','--end','10:00','--repeat','weekly','--count','2']);
  act('edit',['改期','--title','周会','--on','2026-01-05','--date','2026-01-06','--start','11:00','--end','11:30']);
  assert.equal(query('events',{date:'2026-01-06'}).length,1);
  assert.equal(query('events',{date:'2026-01-12'}).length,1);
  assert.equal(query('events',{date:'2026-01-05'}).length,0);
  const checking=act('checking',['账户','--type','debit','--name','Demo debit','--balance','1000','--date','2024-01-01']).targets[0].id;
  const credit=act('credit',['账户','--type','credit','--name','Demo credit','--limit','500','--balance','500','--date','2024-01-01']).targets[0].id;
  const lunch=['消费','--description','午饭','--amount','18.20'];
  act('unresolved',lunch,true);
  assert.equal(query('transactions').length,0);
  act('lunch',[...lunch,'--account',credit]);
  assert.equal(act('lunch',[...lunch,'--account',credit]).applied,0);
  act('payment',['还款','--from',checking,'--to',credit,'--amount','18.20']);
  assert.equal(query('transfers').length,1);
  const rows=query('transactions');
  assert.equal(rows.length,1);
  assert.equal(rows[0].date,today);
  assert.equal(rows[0].category,'food');
  assert.equal(query('accounts',{id:credit})[0].debtCents,0);
  assert.equal(query('accounts',{id:checking})[0].balanceCents,98180);
  assert.equal(run(['alerts','status',...user]).enabled,false);
  assert.equal(run(['sync','status',...user]).enabled,false);
  const backup=run(['secure-backup','status',...user]);
  assert.equal(backup.cloud.enabled,false);
  assert.equal(backup.files.length,2);
  const secret=run(['secure-backup','export-key',...user]);
  run(['secure-backup','restore','--file',backup.files[0].file,'--copy','independent',...user],{key:secret.key});
  assert.deepEqual(query('journal',{id:journal},'independent'),query('journal',{id:journal}));
  assert.equal(query('transactions',{},'independent').length,1);
  const prefs=['preferences','set',...user];
  const patch={expectedRevision:0,rules:{回复:'我只想听一句话。',优惠:'用过只回已记，别问渠道。'},
    defaults:{expenseAccountId:credit,habitId:habit},expenses:{午饭:{accountId:checking,category:'food'}}};
  assert.equal(run(['preferences','show',...user]).preferences.revision,0);
  run(prefs,{expectedRevision:0,defaults:{expenseAccountId:'wrong'}},true);
  run(prefs,{expectedRevision:0,defaults:{sync:true}},true);
  assert.equal(run(prefs,patch).changed,true);
  assert.equal(run(prefs,patch).changed,false);
  assert.equal(run(['status']).preferencesRevision,1);
  assert.equal(run(['guide']).preferences,undefined);
  assert.equal(run(['guide',...user]).preferences.rules.回复,patch.rules.回复);
  run(['guide','--user','wrong-profile'],{},true);
  run(prefs,{expectedRevision:0,rules:{回复:'别改我！'}},true);
  const laterLunch=[...lunch.slice(0,-1),'18.60'];
  const booked=act('usual',laterLunch);
  assert.equal(query('transactions',{id:booked.targets[0].id})[0].assetAccountId,checking);
  const explicit=act('different',[...lunch.slice(0,-1),'22','--account',credit]);
  assert.equal(query('transactions',{id:explicit.targets[0].id})[0].assetAccountId,credit);
  act('walk',['打卡']);
  assert.deepEqual(query('habits')[0].logs,[today]);
  const edited=run(prefs,{expectedRevision:1,rules:{回复:'只报金额',优惠:null},expenses:{午饭:null}});
  assert.equal(edited.preferences.rules.回复,'只报金额');
  assert(!('优惠' in edited.preferences.rules));
  assert.equal(act('usual',laterLunch).applied,0);
  act('usual',[...laterLunch,'--account',credit],true);
  act('usual',[...laterLunch.slice(0,-1),'26'],true);
  assert.equal(query('transactions').length,3);
  const newDefault=act('new-rule',[...lunch.slice(0,-1),'19']);
  assert.equal(query('transactions',{id:newDefault.targets[0].id})[0].assetAccountId,credit);
  const main=env.LUNA_HOME;
  env.LUNA_HOME=path.join(base,'neighbor');
  const neighbor=run(['init']);
  assert.deepEqual(run(['guide','--user',neighbor.userId]).preferences.rules,{});
  run(['preferences','show',...user],{},true);
  env.LUNA_HOME=main;
  const cleared=run(['preferences','reset',...user],{expectedRevision:2});
  assert.equal(cleared.preferences.revision,3);
  assert.deepEqual(cleared.preferences.rules,{});
  assert.equal(act('usual',laterLunch).applied,0);
  assert.equal(query('transactions',{id:booked.targets[0].id})[0].assetAccountId,checking);
  act('no-default',lunch,true);
  assert.equal(query('transactions').length,4);
  mixedDay();
  console.log(JSON.stringify({ok:true,calls,checks:['discovery','timezone','journal','append retry','note','habit correction','one meeting','expense and repayment','restore','opt-in only','editable preferences','per-user isolation','override','conflict','reset','mixed day and partial retry','Uber miles and time','platform and cash tips','business Sapphire','expense separate from monthly Uber Cash']}));
}finally{fs.rmSync(base,{recursive:true,force:true});}

function mixedDay(){
  env.LUNA_HOME=path.join(base,'mixed');
  const user=['--user',run(['init']).userId];
  run(['profile','set-zone',...user,'--zone','America/Los_Angeles']);
  const date=run(['status']).localDate;
  const read=(module,filter={})=>run(['query',...user],{query:{module,...filter}}).records;
  const apply=(id,args)=>run(['action',...args,...user,'--source',id,'--apply']);
  const op=operation=>['json','--operations',JSON.stringify([operation])];
  const card=(source,name)=>run(['card','add',...user,'--source',source,'--name',name,'--apply']).card;
  const business=card('setup-biz','大通商业蓝宝石卡');
  assert.equal(business.product,'sapphireBusiness');
  assert.ok(business.benefits.length && business.rewards.length && business.officialSources.length);
  const gold=card('setup-gold','Amex Gold');
  for(const [job,rate] of [['仓库','23'],['前台','19']])
    apply('setup-'+job,['payroll','--name',job,'--mode','hourly','--rate',rate,'--effective',date]);
  const habitId=apply('setup-walk',['习惯','--title','散步']).targets[0].id;
  run(['preferences','set',...user],{expectedRevision:0,defaults:{habitId},rules:{日记:'只回已记'}});
  assert.equal(run(['guide',...user]).preferences.defaults.habitId,habitId);
  assert.equal(read('payrollShifts').length,0);
  // “今天仓库上了 8 小时，Uber 跑了 3 小时 30 分，行驶 42 英里，赚了 70。
  //  打卡。日记写‘傍晚有风。’ 外卖金卡实扣 18.20，本月首次用金卡 Uber Cash 10。”
  const steps=[
    ['shift',['shift','--job','仓库','--hours','8','--date',date]],
    ['ride',op({module:'workIncome',action:'create',data:{date,platform:'uber',totalIncome:70,
      workTime:'3.30',workTimeManuallyAdjusted:true,drivingMiles:42}})],
    ['walk',['打卡','--date',date]],
    ['diary',['日记','--date',date,'--content','傍晚有风。']],
    ['meal',['消费','--date',date,'--account',gold.accountId,'--category','food','--description','外卖','--amount','18.20']],
  ];
  const perform=([part,args])=>apply('msg-91-'+part,args).applied;
  for(const step of steps)assert.equal(perform(step),1);
  const wallet=()=>read('walletCards',{date,id:gold.id})[0];
  const benefit=w=>w.benefits.find(b=>b.id==='uber-cash');
  const before=wallet(),item=benefit(before);
  assert.equal(item.amountCents,undefined);
  steps.push(['benefit',op({module:'flowNodes',action:'setBenefit',id:before.id,data:{date,
    product:before.product,benefitId:item.id,period:item.period,expectedRevision:before.revision,
    amountCents:1000,ownerConfirmed:true,reason:'本人确认本月首次用金卡 Uber Cash 10 美元'}})]);
  // A retry after interruption must complete just the missing step.
  assert.deepEqual(steps.map(perform),[0,0,0,0,0,1]);
  assert.deepEqual(steps.map(perform),[0,0,0,0,0,0]);
  assert.equal(benefit(wallet()).amountCents,1000);
  assert.equal(wallet().revision,before.revision+1);
  assert.deepEqual(read('journal',{date}).map(r=>r.content),['傍晚有风。']);
  assert.deepEqual(read('habits').map(h=>[h.id,h.logs]),[[habitId,[date]]]);
  assert.deepEqual(read('workIncome',{date}).map(r=>[r.platform,r.totalIncome,r.workMinutes,r.workMiles]),[['uber',70,210,42]]);
  const summary=read('workDaySummary',{date})[0];
  assert.equal(summary.hourlyGrossCents,18400);
  assert.equal(summary.platformRecordedCents,7000);
  assert.equal(summary.linkedPayReceivedCents,0);
  const tx=read('transactions',{date});
  assert.equal(tx.length,2);
  assert.equal(tx.filter(t=>t.sourceType==='uber_daily').length,1);
  assert.deepEqual(tx.filter(t=>t.type==='expense').map(t=>[t.assetAccountId,t.amount]),[[gold.accountId,18.2]]);
  // $90 in fares plus $15 paid either via the app or in cash.
  for(const [day,amounts,pending] of [
    ['2025-01-01',{totalIncome:105,tipIncome:15},105],
    ['2025-01-02',{totalIncome:90,cashTipIncome:15},90],
  ]){
    const report=op({module:'workIncome',action:'create',data:{date:day,platform:'uber',...amounts}});
    assert.equal(apply('tip-'+day,report).applied,1);
    assert.equal(apply('tip-'+day,report).applied,0);
    const cash=amounts.cashTipIncome||0;
    assert.deepEqual(read('workIncome',{date:day}).map(r=>[r.baseIncome,r.totalIncome,r.tipIncome,
      r.cashTipIncome||0,r.remainingSettlementUsd]),[[90,105,15,cash,pending]]);
    const total=read('workDaySummary',{date:day})[0];
    assert.deepEqual([total.combinedCents,total.cashTipsCents,total.platformOutstandingCents],[10500,cash*100,pending*100]);
    assert.deepEqual(read('transactions',{date:day}).map(t=>t.amount).sort((a,b)=>a-b),cash?[15,90]:[105]);
  }
}
