'use strict';
// End-to-end CLI checks, using disposable local replicas. No production profile,
// actual bank connection, cloud provider, task scheduler or existing pairing.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const temp=fs.realpathSync.native(os.tmpdir());
const root=fs.mkdtempSync(path.join(temp,'luna-mirror-'));
const date='2025-03-01';
const secret=()=>randomBytes(24).toString('hex');
let calls=0,profiles=0;
function replica(group,name){
  const home=path.join(group,name);
  fs.mkdirSync(home);
  profiles++;
  const env={LUNA_HOME:home,USERPROFILE:home,HOME:home,TEMP:home,TMP:home,TMPDIR:home,TZ:'America/Los_Angeles'};
  for(const key of ['PATH','SystemRoot','WINDIR','LANG'])if(process.env[key])env[key]=process.env[key];
  function run(args,body,fail=false){
    calls++;
    const proc=spawnSync(process.execPath,['--no-warnings',path.resolve(__dirname,'luna.cjs'),...args],{
      cwd:home,env,encoding:'utf8',input:body?JSON.stringify(body):'',timeout:45000,windowsHide:true,
    });
    if(proc.error)throw proc.error;
    const label='Call '+calls+' '+name+' '+args.slice(0,2).join(' ');
    assert.equal(proc.status,fail?1:0,label+' '+proc.stderr.slice(0,350));
    const out=JSON.parse(fail?proc.stderr:proc.stdout);
    assert.equal(out.ok,!fail,label);
    return out;
  }
  const user=run(['init']).userId;
  const who=['--user',user];
  const sync=(op='run',options=[],body,fail=false)=>run(['sync',op,...who,...options],body,fail);
  const status=()=>sync('status');
  const query=module=>run(['query',...who],{query:{module}}).records;
  const write=(source,op,data)=>run(['action',op,...who,'--source',source,'--apply',
    ...Object.entries(data).flatMap(([key,value])=>['--'+key,String(value)])]);
  function undo(batchId){
    const undo={batchId,reason:'Duplicate entry in fixture'};
    const {baseRevision,planDigest}=run(['undo-preview',...who],{undo});
    assert.equal(run(['undo-commit',...who],{undo,baseRevision,planDigest}).undone,true);
  }
  const account=()=>write('primary-card','account',{name:'Example debit',type:'debit',date,balance:'1000'}).targets[0].id;
  const spend=(source,account,amount,description)=>write(source,'expense',{account,amount,description,date,category:'food'});
  const entries=()=>query('transactions').map(t=>[t.id,t.description,Math.round(t.amount*100)]).sort();
  const notes=()=>query('journal').map(n=>n.id).sort();
  const accept=(reviewId,fail=false,confirm=true)=>sync('accept',['--review-id',reviewId,...(confirm?['--confirm']:[])],null,fail);
  assert.equal(status().enabled,false);
  return {user,who,run,sync,status,query,write,undo,account,spend,entries,notes,accept};
}
function group(name){
  const dir=path.join(root,name);
  const folder=path.join(dir,'private replica');
  fs.mkdirSync(folder,{recursive:true});
  const make=id=>replica(dir,id);
  const credentials={account:'mirror-'+name,password:secret()};
  function pair(peer,key,{scope='finance',mirror=true,automatic=mirror,auth=credentials,fail=false}={}){
    return peer.sync(key?'join':'create',['--scope',scope,'--folder',folder,...(mirror?['--mirror']:[]),...(automatic?['--automatic']:[])],
      key?{...auth,key}:auth,fail);
  }
  return {make,pair,credentials,folder};
}
function edit(peer,id){
  const op={module:'transactions',action:'update',id,data:{description:'Adjusted lunch',amount:19.45}};
  assert.equal(peer.write('lunch-correction','json',{operations:JSON.stringify([op])}).applied,1);
}

function assertRole(peer,role,scope='finance'){
  const info=peer.status();
  assert.equal(info.mirror,true);
  assert.equal(info.scope,scope);
  assert.equal(info.role,role);
  assert.equal(info.automatic,true);
  return info;
}
function paused(peer){
  const {localReview}=peer.sync();
  assert(localReview?.count>0,'Receiver edits must require review');
  assert.match(localReview.reviewId,/^[a-f0-9]{64}$/);
  assert(localReview.generation!=null);
  return localReview;
}
function pending(cloud,item){
  const {localReviews}=cloud.sync();
  assert(Array.isArray(localReviews));
  assert(localReviews.some(r=>r.reviewId===item.reviewId&&r.count===item.count&&r.generation===item.generation));
  assert(!JSON.stringify(localReviews).includes('ONLY_LOCAL_'),'local record content exposed to publisher');
}
function finance(){
  const {make,pair,credentials}=group('finance');
  const cloud=make('publisher'),pc=make('windows-fixture'),mac=make('mac-fixture');
  const {key}=pair(cloud);
  assert(key);
  assertRole(cloud,'publisher');
  for(const options of [
    {mirror:false},{scope:'journal'},{scope:'all'},
    {auth:{...credentials,account:'not-paired'}},{auth:{...credentials,password:secret()}}
  ])pair(pc,key,{...options,fail:true});
  pair(pc,randomBytes(32).toString('base64url'),{fail:true});
  assert.equal(pc.run(['account','status']).registered,false);
  assert.equal(pc.status().enabled,false);
  for(const peer of [pc,mac]){
    pair(peer,key);
    assertRole(peer,'receiver');
  }
  cloud.run(['sync','run',...pc.who],null,true);
  // No explicit publisher sync or manual upload between an action and the
  // receiver's first read. Only the caller's normal action hook may publish.
  const card=cloud.account();
  const before=cloud.status().generation;
  const meal=cloud.spend('lunch',card,'18.20','Lunch');
  const id=meal.targets[0].id;
  const generation=cloud.status().generation;
  assert(generation!=null&&generation!==before);
  const expected=[[id,'Lunch',1820]];
  assert.equal(cloud.spend('lunch',card,'18.20','Lunch').applied,0);
  for(const peer of [pc,mac]){
    peer.sync();
    assert.equal(peer.status().generation,generation);
    assert.deepEqual(peer.entries(),expected);
    assert.equal(peer.query('accounts')[0].balanceCents,98180);
    peer.sync();
    assert.deepEqual(peer.entries(),expected);
    assert.equal(peer.run(['result',...peer.who],{batchId:meal.batchId}).batch.targets[0].id,id);
  }
  // Updates and deletions are visible even when a receiver missed a generation.
  const local=pc.write('personal','journal',{date,content:'Private note on receiver'}).targets[0].id;
  const diary=cloud.write('cloud-note','journal',{date,content:'Private note on publisher'}).targets[0].id;
  edit(cloud,id);
  const changed=cloud.status().generation;
  assert.notEqual(changed,generation);
  const corrected=[[id,'Adjusted lunch',1945]];
  const bad=cloud.spend('mistake',card,'27.70','Accidental entry');
  pc.sync();
  assert.equal(pc.entries().length,2);
  assert.deepEqual(mac.entries(),expected);
  cloud.undo(bad.batchId);
  for(const peer of [pc,mac]){
    peer.sync();
    assert.deepEqual(peer.entries(),corrected);
    assert.equal(peer.query('accounts')[0].balanceCents,98055);
  }
  assert.deepEqual(pc.notes(),[local]);
  assert.deepEqual(cloud.notes(),[diary]);
  assert.deepEqual(mac.notes(),[]);
  // Leave the local edit alone. Neither receiver nor publisher may treat
  // polling, a missing confirmation, or an answer for another peer as consent.
  pc.spend('local-one',card,'2.71','ONLY_LOCAL_PAYMENT');
  const untouched=pc.entries();
  assert.equal(untouched.length,2);
  const first=paused(pc);
  pending(cloud,first);
  assert.equal(paused(pc).reviewId,first.reviewId);
  cloud.accept(first.reviewId,true,false);
  mac.accept(first.reviewId,true);
  assert.deepEqual(cloud.entries(),corrected);
  assert.deepEqual(mac.entries(),corrected);
  assert.deepEqual(pc.entries(),untouched);
  // A later publisher generation invalidates the old approval.
  cloud.spend('evening',card,'11.50','Evening meal');
  const authoritative=cloud.entries();
  assert.equal(authoritative.length,2);
  assert(!JSON.stringify(authoritative).includes('ONLY_LOCAL_'));
  cloud.accept(first.reviewId,true);
  const newer=paused(pc);
  assert.notEqual(newer.reviewId,first.reviewId);
  assert.notEqual(newer.generation,first.generation);
  assert.deepEqual(pc.entries(),untouched);
  mac.sync();
  assert.deepEqual(mac.entries(),authoritative);
  pending(cloud,newer);
  cloud.accept(newer.reviewId);
  // Simulate a race between approval and the receiver's next fetch. An old
  // decision must not discard the newly created local entry.
  pc.spend('local-two',card,'3.41','ONLY_LOCAL_SECOND');
  const raced=paused(pc);
  assert.notEqual(raced.reviewId,newer.reviewId);
  assert.equal(pc.entries().length,3);
  assert.deepEqual(cloud.entries(),authoritative);
  pending(cloud,raced);
  cloud.accept(raced.reviewId);
  pc.sync();
  assert.deepEqual(pc.entries(),authoritative);
  assert.deepEqual(pc.notes(),[local]);
  assert.deepEqual(cloud.notes(),[diary]);
  assert.deepEqual(mac.notes(),[]);
  pc.sync();
  assert.deepEqual(pc.entries(),authoritative);
  bank(cloud,[pc,mac]);
  assert.deepEqual(pc.notes(),[local]);
  assert.deepEqual(cloud.notes(),[diary]);
}

function bank(cloud,peers){
  const account=cloud.write('credit-bank','account',{name:'Example Card',type:'credit',date,balance:'1000',limit:'1000'}).targets[0].id;
  const source='bank-demo';
  const hold={account_id:source,transaction_id:'pending-1',date:'2025-03-10',amount:41.69,iso_currency_code:'USD',
    pending:true,merchant_name:'Example Cafe',name:'Example Cafe',personal_finance_category_primary:'dining_drinks',
    personal_finance_category_detailed:'dining_drinks_restaurants',personal_finance_category_confidence_level:'HIGH'};
  const settled={...hold,transaction_id:'posted-1',pending_transaction_id:'pending-1',pending:false,posted_datetime:'2025-03-11T10:00:00Z'};
  function submit(row,hour){
    const data={export_schema_version:'1.0',fetched_at:'2025-04-01T'+hour+':00:00Z',
      source:{name:'Finances',dataset:'transactions',coverage:{is_complete_for_query:true}},
      scope:{start_date:'2025-03-01',end_date:'2025-03-31',filter_field:'date',inclusive:true,returned_rows:1,has_more:false},
      accounts:[{account_id:source,type:'credit',institution_name:'Example Bank',name:'Credit',mask:'0061'}],transactions:[row]};
    const flags=[...cloud.who,'--account',account,'--source-account',source];
    const p=cloud.run(['bank','preview',...flags],data);
    return cloud.run(['bank','commit',...flags,'--revision',p.baseRevision,'--digest',p.planDigest],data);
  }
  const status=peer=>peer.run(['bank','status',...peer.who,'--account',account]);
  const count=cloud.entries().length;
  assert.equal(submit(hold,'01').ledgerAdded,0);
  for(const peer of peers){
    peer.sync();
    assert.equal(status(peer).summary.pendingExpenseCents,4169);
    assert.equal(peer.entries().length,count);
  }
  assert.equal(submit(settled,'02').ledgerAdded,1);
  assert.equal(submit(settled,'02').applied,0);
  for(const peer of peers){
    peer.sync();
    peer.sync();
    const result=status(peer);
    assert.equal(result.summary.pending,0);
    assert.equal(result.summary.linkedExpenseCents,4169);
    assert.equal(result.summary.replaced,1);
    const ledgerId='bank-feed:'+peer.user+':'+JSON.stringify(['finances',source,'posted-1']);
    assert.equal(result.records.find(r=>r.sourceId==='posted-1').ledgerId,ledgerId);
    const rows=peer.entries();
    assert.equal(rows.length,count+1);
    assert.equal(rows.filter(([id,,amount])=>id===ledgerId&&amount===4169).length,1);
  }
  const unknown={...settled,pending_transaction_id:undefined,transaction_id:'buy',amount:11,personal_finance_category_primary:'other',personal_finance_category_detailed:'other'};
  submit(unknown,'03');
  submit({...unknown,transaction_id:'cycle',amount:-19},'04');
  const store={...unknown,transaction_id:'store',amount:5000,merchant_name:'Example Superstore',name:'Example Superstore',
    personal_finance_category_primary:'shopping',personal_finance_category_detailed:'shopping_superstores'};
  submit(store,'05');
  submit({...store,transaction_id:'other-store'},'06');
  const records=status(cloud).records;
  const evidenceDigest=id=>records.find(r=>r.sourceId===id).evidenceDigest;
  const flags=[...cloud.who,'--account',account,'--source-account',source];
  const data={requestId:'mirror-review',decisions:[
    {sourceId:'buy',evidenceDigest:evidenceDigest('buy'),action:'apply',confirmedKind:'expense',category:'food',projectId:'project:personal',reason:'Confirmed purchase'},
    {sourceId:'cycle',evidenceDigest:evidenceDigest('cycle'),action:'ignore',confirmedCycle:true,reason:'Confirmed funds cycle'},
    {sourceId:'store',evidenceDigest:evidenceDigest('store'),action:'ignore',confirmedCycle:true,reason:'Confirmed superstore funds cycle'}]};
  const plan=cloud.run(['bank','review-preview',...flags],data);
  const commit=()=>cloud.run(['bank','review-commit',...flags,'--revision',plan.baseRevision,'--digest',plan.planDigest],data);
  assert.equal(commit().ledgerAdded,1);
  assert.equal(commit().applied,0);
  for(const peer of peers){
    assert(peer.sync().received>0);
    assert.equal(peer.sync().received,0);
    const received=status(peer);
    assert.equal(received.records.find(r=>r.sourceId==='cycle').state,'ignored');
    const ignored=received.records.find(r=>r.sourceId==='store');
    assert.equal(ignored.kind,'expense');
    assert.equal(ignored.description,'Example Superstore');
    assert.equal(ignored.amountCents,500000);
    assert.equal(ignored.sourceCategory,'shopping_superstores');
    assert.equal(ignored.state,'ignored');
    assert.equal(ignored.ledgerId,undefined);
    assert.equal(received.records.find(r=>r.sourceId==='other-store').state,'review');
    assert.equal(received.records.find(r=>r.sourceId==='buy').ledgerId,'bank-feed:'+peer.user+':'+JSON.stringify(['finances',source,'buy']));
    assert.equal(received.summary.linkedExpenseCents,5269);
    assert.equal(peer.entries().length,count+2);
  }
}
function scoped(scope){
  const {make,pair}=group(scope);
  const cloud=make('source'),receiver=make('target');
  const {key}=pair(cloud,null,{scope});
  pair(receiver,key,{scope});
  assertRole(cloud,'publisher',scope);
  assertRole(receiver,'receiver',scope);
  const card=cloud.account();
  const local=scope==='journal'?receiver.write('private-checking','account',{
    name:'Private local debit',date,type:'debit',balance:'101'}).targets[0].id:undefined;
  const note=cloud.write('first-entry','journal',{date,content:'Original note'}).targets[0].id;
  cloud.spend('breakfast',card,'16.35','Breakfast');
  receiver.sync();
  assert.deepEqual(receiver.notes(),[note]);
  if(scope==='journal'){
    assert.deepEqual(receiver.entries(),[]);
    assert.deepEqual(receiver.query('accounts').map(r=>r.id),[local]);
  }else assert.deepEqual(receiver.entries(),cloud.entries());
  cloud.write('append-note','journal-append',{id:note,content:'New paragraph'});
  receiver.sync();
  assert.match(receiver.query('journal')[0].content,/New paragraph/);
  if(scope==='journal'){
    assert.deepEqual(receiver.query('accounts').map(r=>r.id),[local]);
    assert.deepEqual(cloud.query('accounts').map(r=>r.id),[card]);
  }
}
function legacy(){
  const {make,pair}=group('legacy');
  const cloud=make('source'),receiver=make('target');
  const {key}=pair(cloud,null,{mirror:false});
  pair(receiver,key,{fail:true});
  assert.equal(receiver.status().enabled,false);
  pair(receiver,key,{mirror:false});
  assert.equal(receiver.status().automatic,false);
  assert(!receiver.status().mirror);
}

function initial(){
  const {make,pair,credentials,folder}=group('existing');
  const receiver=make('already-in-use'),cloud=make('new-publisher');
  receiver.run(['account','register',...receiver.who],credentials);
  const oldCard=receiver.write('existing-card','account',{name:'Old checking',type:'debit',date,balance:'300'}).targets[0].id;
  receiver.spend('original',oldCard,'12.25','ONLY_LOCAL_ORIGINAL');
  const before=receiver.entries();
  const {key}=pair(cloud);
  pair(receiver,key);
  // An empty publisher must never erase the first receiver's own history.
  cloud.sync();
  receiver.sync();
  assert.deepEqual(receiver.entries(),before);
  assert.deepEqual(cloud.entries(),[]);
  const card=cloud.account();
  cloud.spend('first-import',card,'32.75','Publisher entry');
  const first=paused(receiver);
  pending(cloud,first);
  assert.deepEqual(receiver.entries(),before);
  assert.equal(cloud.entries().length,1);
  // The user can explicitly confirm on this receiver as well as in the cloud.
  receiver.accept(first.reviewId);
  assert.deepEqual(receiver.entries(),cloud.entries());
  assert.deepEqual(receiver.query('accounts').map(a=>a.id),[card]);
  // Reproduce a stale sync folder by copying back its own previous generation.
  const files=fs.readdirSync(folder,{recursive:true}).filter(name=>path.basename(name)==='latest.hkm');
  assert.equal(files.length,1);
  const file=path.join(folder,files[0]);
  const earlier=fs.readFileSync(file);
  cloud.spend('second-import',card,'10.22','Next generation');
  receiver.sync();
  const latest=fs.readFileSync(file);
  assert(!earlier.equals(latest));
  const newest=receiver.entries();
  assert.equal(newest.length,2);
  try{
    fs.writeFileSync(file,earlier);
    receiver.sync('run',[],null,true);
    assert.deepEqual(receiver.entries(),newest);
  }finally{fs.writeFileSync(file,latest);}
  receiver.sync();
  assert.deepEqual(receiver.entries(),newest);
}

function onRequest(){
  const {make,pair,credentials,folder}=group('on-request');
  const cloud=make('source'),pc=make('auto-receive'),manual=make('manual-receive');
  cloud.run(['account','register',...cloud.who],credentials);
  const card=cloud.account();
  cloud.spend('initial',card,'11.50','Existing expense');
  const created=pair(cloud,null,{automatic:false});
  const dir=path.join(folder,'Housekeeper-Mirror-'+created.spaceId);
  assert.equal(created.automatic,false);
  assert.equal(created.generation,0);
  assert.equal(pair(pc,created.key).waiting,true);
  const entry=cloud.spend('new',card,'12.34','Wait for an explicit request');
  assert(!entry.sync);
  assert.equal(cloud.sync('due').skipped,true);
  assert.deepEqual(fs.readdirSync(dir),['pair']);
  assert.equal(pc.sync().waiting,true);
  assert.deepEqual(pc.entries(),[]);
  const sent=cloud.sync();
  assert(sent.sent>0);
  assert.equal(cloud.status().automatic,false);
  assert.equal(cloud.sync().sent,0);
  pc.sync();
  const original=cloud.entries();
  assert.equal(original.length,2);
  assert.deepEqual(pc.entries(),original);
  assert.equal(pair(manual,created.key,{automatic:false}).automatic,false);
  assert.equal(manual.sync('due').skipped,true);
  assert.deepEqual(manual.entries(),[]);
  manual.sync();
  assert.deepEqual(manual.entries(),original);
  cloud.spend('after',card,'14.80','Do not auto-publish after a one-time request');
  pc.sync();
  assert.deepEqual(pc.entries(),original);
  assert.equal(cloud.sync('auto',['on']).automatic,true);
  cloud.spend('explicit-auto',card,'6.00','Authorized automatic update');
  pc.sync();
  assert.equal(pc.entries().length,4);
  assert.deepEqual(manual.entries(),original);
  assert.equal(manual.status().automatic,false);
}

function simultaneous(){
  const {make,pair,credentials}=group('simultaneous');
  const cloud=make('source'),left=make('receiver-left'),right=make('receiver-right');
  // Start from a non-empty cloud profile so successful pairing must publish
  // and receive in the create/join commands, without a manual sync run.
  cloud.run(['account','register',...cloud.who],credentials);
  const card=cloud.account();
  cloud.spend('first',card,'16.40','Publisher lunch');
  const original=cloud.entries();
  const {key,generation}=pair(cloud);
  assert(generation>0);
  for(const peer of [left,right]){
    assert.equal(pair(peer,key).generation,generation);
    assert.deepEqual(peer.entries(),original);
    peer.sync('resolve-local',['--confirm'],null,true);
  }
  left.spend('left',card,'4.20','ONLY_LOCAL_LEFT');
  right.spend('right',card,'5.20','ONLY_LOCAL_RIGHT');
  const one=paused(left),two=paused(right);
  assert.notEqual(one.reviewId,two.reviewId);
  const reviews=cloud.sync().localReviews;
  assert.deepEqual(reviews.map(r=>r.reviewId).sort(),[one.reviewId,two.reviewId].sort());
  assert(!JSON.stringify(reviews).includes('ONLY_LOCAL_'));
  cloud.accept(one.reviewId);
  left.sync();
  assert.deepEqual(left.entries(),original);
  assert.equal(paused(right).reviewId,two.reviewId);
  assert(right.entries().some(([,description])=>description==='ONLY_LOCAL_RIGHT'));
  assert.deepEqual(cloud.entries(),original);
  pending(cloud,two);
  cloud.accept(two.reviewId);
  right.sync();
  assert.deepEqual(right.entries(),original);
  assert.equal(cloud.sync().localReviews.length,0);
  // Opting out of automatic publication must leave the old generation usable.
  cloud.sync('auto',['off']);
  assert.equal(cloud.status().automatic,false);
  cloud.spend('second',card,'7.80','Unpublished at first');
  left.sync();
  assert.deepEqual(left.entries(),original);
  cloud.sync('auto',['on']);
  cloud.sync();
  left.sync();
  assert.deepEqual(left.entries(),cloud.entries());
  assert.equal(left.entries().length,2);
}

function daily(){
  const {pacificDay}=require('./sync-client.cjs');
  for(const [utc,day] of [
    ['2026-03-08T07:59:59Z','2026-03-07'],['2026-03-08T08:00:00Z','2026-03-08'],
    ['2026-03-09T07:00:00Z','2026-03-09'],['2026-11-01T07:00:00Z','2026-11-01'],
    ['2026-11-02T07:59:59Z','2026-11-01'],['2026-11-02T08:00:00Z','2026-11-02']
  ])assert.equal(pacificDay(Date.parse(utc)),day);
  const {make,pair,folder,credentials}=group('daily');
  const cloud=make('cloud'),pc=make('receiver');
  const deny=peer=>peer.sync('daily',[],null,true);
  deny(cloud);
  const {key}=pair(cloud,null,{automatic:false});
  deny(cloud);
  const card=cloud.account();
  cloud.spend('example',card,'12.34','DAY_ONE');
  pair(pc,key,{automatic:true});
  deny(pc);
  fs.renameSync(folder,folder+'-offline');
  deny(cloud);
  fs.renameSync(folder+'-offline',folder);
  assert.equal(cloud.status().lastDaily,undefined);
  const first=cloud.sync('daily');
  assert.equal(first.generation,1);
  assert.equal(first.skipped,false);
  assert(first.sent>0);
  assert.equal(first.lastDaily,first.day);
  assert.deepEqual(cloud.sync('receipts').acknowledged,[]);
  const remote=path.join(root,'private-handoff'),staging=path.join(root,'staged');
  for(const p of [remote,staging])fs.mkdirSync(p);
  const cycle=(sender=false)=>cloud.run(['relay-cycle',...(sender?['publisher',...cloud.who]:
    ['receiver','--folder',staging]),'--remote',remote],{...credentials,key});
  assert.equal(cycle(true).transfer.sent,1);
  assert.equal(cycle(true).transfer.sent,0);
  assert.equal(cycle().transfer.received,1);
  assert.equal(cycle().transfer.received,0);
  const other=make('separate');
  other.sync('join',['--scope','finance','--mirror','--folder',staging,'--automatic'],{...credentials,key});
  assert.deepEqual(other.entries(),cloud.entries());
  assert.equal(cycle().receiptChanges,1);
  assert.equal(cycle().receiptChanges,0);
  assert.deepEqual(cycle(true).acknowledged,[other.status().deviceId]);
  assert.equal(pc.sync('due').generation,1);
  assert.equal(pc.sync().received,0);
  assert.deepEqual(cloud.sync('receipts').acknowledged,[other.status().deviceId,pc.status().deviceId].sort());
  assert.deepEqual(pc.entries(),cloud.entries());
  cloud.spend('later',card,'9.87','DAY_TWO');
  const retry=cloud.sync('daily');
  assert.equal(retry.sent,0);
  assert.equal(retry.skipped,true);
  assert.equal(retry.generation,1);
  assert.equal(pc.entries().length,1);
  // Only the disposable local fixture's success date is moved back.
  const stateDir=path.join(path.dirname(folder),'cloud','device-sync-v1');
  const stateFile=path.join(stateDir,fs.readdirSync(stateDir).find(x=>x.endsWith('.json')));
  const state=JSON.parse(fs.readFileSync(stateFile));
  fs.writeFileSync(stateFile,JSON.stringify({...state,lastDaily:'2001-01-01'}));
  assert.equal(cloud.sync('daily').generation,2);
  assert.deepEqual(cloud.sync('receipts').acknowledged,[]);
  assert.equal(pc.sync('due').generation,2);
  assert.deepEqual(pc.entries(),cloud.entries());
  assert.equal(pc.entries().length,2);
  assert.equal(pc.sync('due').received,0);
  edit(pc,pc.entries()[0][0]);
  assert(pc.sync('due').localReview);
  assert.deepEqual(cloud.sync('receipts').acknowledged,[]);
  cloud.sync('auto',['on']);
  deny(cloud);
  const journal=group('daily-journal');
  const author=journal.make('author');
  journal.pair(author,null,{automatic:false,scope:'journal'});
  deny(author);
  console.log(JSON.stringify({ok:true,isolated:true,calls,profiles,checks:['Pacific DST','wrong role or scope',
    'empty source','offline retry','same-day skip','missed days','automatic receive','authenticated receipts','local pause']}));
}
try{
  if(process.argv[2]==='--daily-only')daily();
  else {
  finance();
  const financeCalls=calls;
  scoped('journal');
  scoped('all');
  legacy();
  initial();
  simultaneous();
  onRequest();
  console.log(JSON.stringify({ok:true,calls,financeCalls,profiles,isolated:true,checks:[
    'mirror identity','wrong account/key/scope','publisher action push','two receivers','replay',
    'edit and undo','local review','stale generation','late edit','confirmed overwrite','private data retained',
    'pending to posted','confirmed purchase','confirmed cycles','unreviewed sibling retained','bank replay zero',
    'journal only','all data','legacy isolation','first pull','receiver confirmation','stale folder',
    'explicit automatic pairing','simultaneous reviews','pause automatic publishing',
    'manual pairing does not transfer records','one-time publish stays manual','separate receiving switch'
  ]}));
  }
}
finally{
  assert.equal(path.dirname(root),temp);
  assert(/^luna-mirror-[a-zA-Z0-9]{6}$/.test(path.basename(root)));
  fs.rmSync(root,{recursive:true,force:true});
}
