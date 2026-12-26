'use strict';
// The public CLI runs in two independent temporary homes. No real sender.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const cli=path.resolve(process.argv[2]||__dirname,'luna.cjs');
const tmp=fs.realpathSync(os.tmpdir());
const dir=fs.mkdtempSync(path.join(tmp,'hk-handoff-'));
const exchange=path.join(dir,'exchange');
const credentials={account:'test-handoff',password:randomUUID()};
let now='2026-10-01T23:30:00Z',calls=0;
function device(name){
  const home=path.join(dir,name);
  fs.mkdirSync(home,{mode:0o700});
  const env={TZ:'UTC',LUNA_HOME:home,HOME:dir,USERPROFILE:dir,TEMP:dir,TMP:dir,TMPDIR:dir};
  for(const k of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[k])env[k]=process.env[k];
  let id;
  function run(args,body={},reject=false){
    const clock='const D=Date;globalThis.Date=class extends D{static now(){return D.parse('+
      JSON.stringify(now)+')} constructor(...args){super(...(args.length?args:[Date.now()]))}}';
    const r=spawnSync(process.execPath,['--no-warnings','--import','data:text/javascript,'+encodeURIComponent(clock),
      cli,...args,...(id?['--user',id]:[])],{env,cwd:dir,input:JSON.stringify(body),encoding:'utf8',windowsHide:true,timeout:45000});
    calls++;
    if(r.error)throw r.error;
    assert.equal(r.status,reject?1:0,name+' '+args.slice(0,2).join(' ')+' '+r.stderr.slice(0,300));
    const result=JSON.parse(reject?r.stderr:r.stdout);
    assert.equal(result.ok,!reject);
    return result;
  }
  id=run(['init']).userId;
  const co=(op,body,reject)=>run(['coordination',op],body,reject);
  const alerts=(op,body)=>run(['alerts',op],body);
  return {run,co,alerts,
    elect:()=>run(['sync','priority','--device','self','--confirm']).deviceId,
    enroll:primaryId=>co('configure',{primaryId,confirm:true,rules:true,notices:true}),
    prefs:()=>run(['preferences','show']).preferences,
    set:(expectedRevision,value)=>run(['preferences','set'],{expectedRevision,rules:{sample:value}}),
    sync:()=>{const r=run(['sync','run']);assert.equal(r.conflicts,0);return r.coordination}};
}
try{
  fs.mkdirSync(exchange,{mode:0o700});
  const a=device('A'),b=device('B');
  const {key}=a.run(['sync','create','--scope','all','--folder',exchange],credentials);
  b.run(['sync','join','--scope','all','--folder',exchange],{...credentials,key});
  const first=a.elect();
  a.enroll(first);
  a.set(0,'original');
  for(const text of ['snoozed','expired']){
    a.run(['action','reminder','--source','handoff-'+text,'--text',text,'--date','2026-10-01','--apply']);
  }
  assert.equal(a.sync().published,true);
  b.sync();
  assert.equal(b.prefs().revision,0);
  b.enroll(first);
  for(const d of [a,b])d.alerts('configure',{enabled:true,timeZone:'UTC',dueTime:'09:00',leadMinutes:0,catchUpDays:0});
  const initial=a.alerts('due').items;
  assert.equal(initial.length,2);
  const event=initial.find(i=>i.title==='snoozed');
  const later=a.alerts('snooze',{id:event.id,notifyAt:event.notifyAt,minutes:60});
  const second=b.elect();
  b.enroll(second);
  const paused=b.sync();
  assert.equal(paused.needsReview,true);
  assert.equal(paused.published,false);
  const review=b.co('review');
  assert.equal(review.proposed.rules.sample,'original');
  assert.equal(review.current.revision,0);
  const approval={confirm:true,reviewId:review.reviewId};
  b.co('accept',approval,true);
  b.set(0,'local');
  b.co('accept',{...approval,choice:'previous'},true);
  assert.equal(b.prefs().rules.sample,'local');
  assert.equal(b.co('run').needsReview,true);
  const updated=b.co('review');
  assert.equal(updated.proposed.rules.sample,'original');
  const accepted=b.co('accept',{confirm:true,reviewId:updated.reviewId,choice:'previous'});
  assert.equal(accepted.published,true);
  assert.equal(accepted.changed,true);
  assert.equal(b.prefs().rules.sample,'original');
  assert.equal(b.co('run').published,true);
  console.log('PASS handoff pauses before replacing previous preferences, checks stale review, adopts previous rules',calls);

  now='2026-10-02T00:29:00Z';
  assert.equal(a.alerts('due').delegated,true);
  assert.equal(b.alerts('due').count,0);
  now='2026-10-02T00:31:00Z';
  const delivered=b.alerts('due');
  assert.equal(delivered.count,1);
  const [item]=delivered.items;
  assert.equal(item.deliveryToken,event.deliveryToken);
  assert.equal(item.notifyAt,later.notifyAt);
  assert.equal(b.alerts('due').items[0].id,item.id);
  b.alerts('ack',{id:item.id,notifyAt:item.notifyAt});
  assert.equal(b.alerts('due').count,0);
  a.set(1,'keep-local');
  a.enroll(a.elect());
  const next=a.co('review');
  assert.equal(next.needsReview,true);
  assert.equal(a.co('accept',{confirm:true,reviewId:next.reviewId,choice:'local'}).published,true);
  assert.equal(a.prefs().rules.sample,'keep-local');
  assert.equal(a.alerts('due').count,0);
  console.log('PASS snooze across midnight, unrelated stale reminder excluded, shared ack survives return, explicit local rules',calls);
}finally{
  if(path.dirname(dir)===tmp&&path.basename(dir).startsWith('hk-handoff-'))fs.rmSync(dir,{recursive:true,force:true});
}
