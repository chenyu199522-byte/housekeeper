#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
// The original launcher is stable. An activated release has its own modules,
// while the default home must always stay anchored to the original location.
if (require.main===module && fs.existsSync(path.join(__dirname,'.luna-updates','catalog.sqlite'))) {
  try {
    const active=require('./update-slots.cjs').selected(__dirname);
    if(active!==__dirname){
      if(process.env.LUNA_HOME===undefined)process.env.LUNA_HOME=path.join(__dirname,'data');
      return require(path.join(active,'luna.cjs')).entry(__dirname);
    }
  } catch {
    console.error(JSON.stringify({ok:false,error:'Luna activation unavailable. Check UPDATE.md. No command retried.'}));
    process.exitCode=1;
    return;
  }
}
const {withRuntime,version,snapshot} = require('./runtime.cjs');
const commands = {
  status:[], capabilities:[], read:[], query:['query'], result:['batchId'], preview:['raw'],
  commit:['raw','baseRevision','planDigest'], 'undo-preview':['undo'], 'undo-commit':['undo','baseRevision','planDigest'],
};
const usage = [
  'update check|download | update install --version X.Y.Z --confirm | update rollback --confirm (see UPDATE.md)',
  'desktop-import preview --file <absolute JSON path> [--user <source ID>] (see DESKTOP-IMPORT.md)',
  'desktop-import apply|verify --file <absolute JSON path> --user <source ID> --sha256 <preview digest> [--confirm for apply]',
  'guide [--user <id>] | init | status | capabilities | profile set-zone --user <id> --zone <IANA zone>',
  'card add --user <id> --source <id> --name <product> [--type credit|debit] [--apply]',
  'query | read | preview | commit | result | undo-preview | undo-commit  --user <id>  < payload.json',
  'action <name> --source <stable-id> --user <id> [options] [--apply]',
  'backup <name> [--user <id>] | restore <name> <new-copy> [--user <id>]',
  'status | capabilities | query | read | result  [--copy <name>]',
  'account status | account register|login|logout --user <id>',
  'coordination status|configure|review|accept|run --user <id> (opt-in rule sharing and primary notifications)',
  'preferences show|set|reset --user <id>  (changes via JSON on stdin)',
  'offers use --user <id> --source <id> [--card <id>] [--merchant <name>] [--offer <id>] [--discount <fixed-value>] [--amount <sum>] [--date <day>] [--apply]',
  'offers preview --user <id> --card <wallet-id> < offers.json',
  'offers commit --user <id> --card <wallet-id> --revision <baseRevision> --digest <planDigest> < offers.json',
  'bank status --user <id> [--account <id>] | bank preview|commit --user <id> --account <local-id> --source-account <source-id> [--revision <baseRevision> --digest <planDigest>] < bank.json (Finances or Plaid GET/SYNC)',
  'bank review-preview|review-commit|rules-preview|rules-commit (see BANK.md)',
  'bank-preview --user <id> < batches.json  (offline simulation only)',
  'alerts status|scan|configure|due|ack|snooze --user <id>',
  'alerts watch --user <id> [--interval <seconds>] [--cycles <count>]',
  'cutover preview|apply|verify --user ID --folder DIR (one-time finance intake, see CUTOVER.md)',
  'sync create|join --mirror --user ID --folder DIR --scope finance|journal|all (Dot publishes, computer receives)',
  'sync accept --user ID --review-id ID --confirm (only after approval to overwrite local edits)',
  'relay-cycle publisher --user ID | receiver --folder DIR (both require --remote DIR and private stdin, see DAILY.md)',
  'sync daily|receipts --user ID (Pacific midnight, finance mirror publisher only, see DAILY.md)',
  'sync primary --user ID [--device windows|mac|luna|self|off|ID --confirm [--revision REV]] (two-way, no ledger entry)',
  'sync devices|review --user ID | sync priority --user ID --device self|<deviceId>|off --confirm | sync resolve --user ID --confirm < decisions.json',
  'sync scope [--scope finance|journal|all] | sync create|join --user <id> --folder <dir> --scope finance|journal|all',
  'sync status|create|join|run|auto|due|disable|export-key|resolve-local [options]',
  'secure-backup activate --user ID --copy name --sha256 digest --confirm (new recovery home only)',
  'secure-backup status|run|cloud|restore|export-key|import-key [options]',
];
const syncFile = path.join(__dirname,'sync-client.cjs');
function check(ok,message) { if (!ok) throw Error(message); }
function take(args,key,flag=false) {
  const index=args.indexOf(key);
  if (index===-1) return flag ? false : undefined;
  check(index===args.lastIndexOf(key),'Duplicate option: '+key);
  const value=args[index+1];
  if (!flag) check(value && !value.startsWith('--'),'Missing value: '+key);
  args.splice(index,flag?1:2);
  return flag || value;
}
async function input() {
  if (process.stdin.isTTY) return {};
  const chunks=[];
  let length=0;
  for await (const chunk of process.stdin) {
    length+=chunk.length;
    check(length<=10*1024*1024,'JSON input exceeds 10 MiB.');
    chunks.push(chunk);
  }
  const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)).trim();
  if (!text) return {};
  let body;
  try { body=JSON.parse(text); } catch { throw Error('Invalid JSON on stdin.'); }
  check(body && typeof body==='object' && !Array.isArray(body),'Expected a JSON object.');
  return body;
}
function match(userId,expected,required=true) {
  if (expected===undefined && !required) return;
  check(expected===userId,'Profile mismatch. Check status and supply --user or expectedUserId.');
}

async function autoBackup(result,options){
  if(!fs.existsSync(path.join(__dirname,'secure-backup.cjs')))return;
  try{
    const backup=await require('./secure-backup.cjs').autoBackup(result.userId,options);
    result.backup={ok:true,created:backup.created,copies:backup.files.length,cloud:backup.cloud};
  }catch{
    result.backup={ok:false,error:'Data saved. Backup failed. Check secure-backup status. Do not repeat the entry.'};
  }
}
// Foreground only. One JSON line per changed delivery, no network or daemon.
async function watch(args, alerts) {
  const user=take(args,'--user');
  const interval=take(args,'--interval')??'60';
  const cycles=take(args,'--cycles');
  check(user && !args.length,'Use alerts watch --user <id> [--interval <seconds>] [--cycles <count>].');
  check(/^[1-9]\d{0,4}$/.test(interval)&&Number(interval)<=86400,'--interval must be 1–86400 seconds.');
  check(cycles===undefined||/^[1-9]\d{0,5}$/.test(cycles),'--cycles must be 1–999999.');
  let previous=new Set(), scans=0, emitted=0;
  const {setTimeout:sleep}=require('node:timers/promises');
  do {
    const out=await alerts(['due','--user',user],input);
    scans++;
    if(!out.enabled)return {userId:user,enabled:false,scans,emitted};
    const current=new Set();
    for(const item of out.items) {
      const key=JSON.stringify([item.id,item.notifyAt]);
      current.add(key);
      if(previous.has(key))continue;
      const line=JSON.stringify({ok:true,version,action:'alerts',event:'pending',userId:user,item});
      if(!process.stdout.write(line+'\n'))await require('node:events').once(process.stdout,'drain');
      emitted++;
    }
    previous=current;
    if(scans===Number(cycles))break;
    await sleep(Number(interval)*1000);
  }while(true);
  return {userId:user,enabled:true,scans,emitted};
}

const skill='skills/housekeeper-luna/SKILL.md';
const onboarding={skill,guide:'node luna.cjs guide',rulesVersion:7,entrypoints:usage};
function describeCommands(rt,reply){
  // The shared bridge also serves desktop-only actions. Luna routes primary through sync.
  return {...reply,actions:reply.actions.filter(name=>Object.hasOwn(commands,name)),...profileInfo(rt)};
}
function profileInfo(rt){
  const profile=JSON.parse(rt.kv.getItem('chronos_current_user'));
  return {profile:{id:rt.userId,name:profile.username,currency:profile.currency||'USD',
    timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,zoneSource:rt.kv.getItem('luna_local_zone_v1')?'local-profile':'runtime'},
    preferencesRevision:require('./preferences.cjs').load(rt).revision,
    personalGuide:'node luna.cjs guide --user '+rt.userId,...onboarding};
}
async function main(action,args,installation) {
  if(action==='update')return require('./update.cjs').command(installation,args);
  if (action==='desktop-import') return require('./desktop-import.cjs').desktopImport(args,take,input);
  if (!action || action==='help' || action==='--help') return {usage,skill,guide:onboarding.guide};
  if (action==='guide') {
    const user=take(args,'--user');
    check(!args.length,'Use node luna.cjs guide [--user ID].');
    const guide={...onboarding,rules:fs.readFileSync(path.join(__dirname,skill),'utf8')};
    if(!user)return guide;
    return withRuntime({},async rt=>{
      match(rt.userId,user);
      return {...guide,...profileInfo(rt),preferences:require('./preferences.cjs').load(rt)};
    });
  }
  check(Number(process.versions.node.split('.')[0])>=24,'Use Node.js 24 or later.');
  if (action==='alerts') {
    const {alerts}=require('./alerts.cjs');
    if(args[0]==='watch') return watch(args.slice(1),alerts);
    const reply=await alerts(args,input);
    if(['ack','snooze'].includes(args[0])&&!reply.alreadyAcknowledged)
      await autoBackup(reply,{localOnly:true});
    return reply;
  }
  if (action==='coordination'){
    const reply=await require('./coordination.cjs').command(args,input);
    if(reply.changed)await autoBackup(reply);
    return reply;
  }
  if (action==='account')return require('./account.cjs').accountCommand(args,input);
  if (action==='secure-backup'){
    require('./runtime.cjs').checkSession();
    return require('./secure-backup.cjs').backupCommand(args);
  }
  if (action==='bank') {
    const reply=await require('./bank.cjs').bank(args,input);
    if(reply.applied>0)await afterWrite(reply);
    return reply;
  }
  if (action==='cutover'){
    const reply=await require('./cutover.cjs').cutover(args,input);
    if(reply.mode==='apply'&&!reply.replayed)await autoBackup(reply,{localOnly:true});
    return reply;
  }
  if(action==='relay-cycle'){
    const role=args.shift(),publisher=role==='publisher';
    const user=publisher?take(args,'--user'):undefined;
    const local=publisher?undefined:take(args,'--folder');
    const remote=take(args,'--remote'),rclone=take(args,'--rclone');
    check(!args.length&&remote&&(publisher?user:role==='receiver'&&local),
      'Use relay-cycle publisher --user ID or receiver --folder DIR with --remote DIR.');
    const credentials=await input();
    check(Object.keys(credentials).sort().join(',')==='account,key,password','Supply private pairing JSON on stdin.');
    const {runRelay}=require('./relay.cjs');
    const {sync}=require(syncFile);
    const who=['--user',user];
    let folder=local,daily;
    if(publisher){
      const status=await sync(['status',...who]);
      const verifier=await require('./sync-files.cjs').mirrorVerifier({...credentials,scope:'finance'});
      check(status.enabled&&status.loggedIn&&status.spaceId===verifier.spaceId&&status.mirror&&
        status.role==='publisher'&&status.scope==='finance'&&!status.automatic,'Check publisher pairing and daily mode.');
      folder=status.folder;
      daily=await sync(['daily',...who]);
    }
    const relay=op=>runRelay([op,'--folder',folder,'--remote',remote,'--scope','finance',
      ...(rclone?['--rclone',rclone]:[])],credentials);
    const transfer=await relay(publisher?'push':'pull');
    const reviews=await relay(publisher?'review-pull':'review-push');
    const receipts=await relay(publisher?'receipt-pull':'receipt-push');
    check([reviews,receipts].every(x=>x.generation===transfer.generation&&x.sha256===transfer.sha256),
      'Mirror changed during delivery. Retry the cycle.');
    const current=publisher?await sync(['receipts',...who]):null;
    if(current)check(current.generation===transfer.generation,'Publisher changed. Retry the cycle.');
    return {role,daily,transfer,reviewChanges:reviews.markers,receiptChanges:receipts.markers,
      acknowledged:current?.acknowledged,pendingReviews:current?.reviews};
  }
  if (action==='sync') {
    check(fs.existsSync(syncFile),'Sync is not included in this build.');
    const reply=await require(syncFile).sync(args);
    if(reply.mirror&&['create','join'].includes(args[0])&&reply.automatic){
      try{
        const initial=await require(syncFile).sync(['run','--user',reply.userId]);
        Object.assign(reply,initial);
        if(initial.received)await autoBackup(reply);
      }catch{reply.needsSync=true;reply.error='配对已完成，尚未收到或发布资料。请检查共享文件夹并重试同步。 / Paired. Check the shared folder and retry sync.'}
    }
    if(['run','due','resolve-local','resolve','accept'].includes(args[0])&&!reply.skipped){
      await coordinate(reply);
      if(reply.received||reply.coordination?.changed)await autoBackup(reply);
    }
    return reply;
  }
  const user=take(args,'--user');
  const copy=take(args,'--copy');
  if(action==='bank-preview') {
    check(user && !copy && !args.length,'Use bank-preview --user <id> with simulated data on stdin.');
    const body=await input();
    return withRuntime({},async rt=>{
      match(rt.userId,user);
      const simulation=await rt.bridge.simulateLunaBankImport(body);
      check(simulation?.persisted===false && simulation?.simulation===true,'Expected a read-only bank simulation.');
      return {...simulation,userId:rt.userId};
    });
  }
  if(action==='preferences'){
    const [op]=args;
    check(user&&!copy&&args.length===1&&['show','set','reset'].includes(op),'Use preferences show|set|reset --user ID.');
    const body=op==='show'?{}:await input();
    const result=await withRuntime({write:op!=='show'},async rt=>{
      match(rt.userId,user);
      return {userId:user,...await require('./preferences.cjs').change(rt,op,body)};
    });
    if(result.changed)await autoBackup(result);
    return result;
  }
  const offerUse=action==='offers'&&args[0]==='use';
  if(offerUse){check(user&&!copy,'Use offers use --user ID.');args.shift();}
  const offerImport=action==='offers'&&!offerUse;
  if(offerImport) {
    action=args.shift();
    check(user && copy===undefined && ['preview','commit'].includes(action),'Use offers preview|commit --user <id> --card <wallet-id>.');
  }
  if(action==='profile'){
    const zone=take(args,'--zone');
    check(user && !copy && zone && args.length===1 && args[0]==='set-zone' && /^[A-Za-z][\w/+-]{0,79}$/.test(zone),
      'Use profile set-zone --user <id> --zone <IANA zone>');
    const canonical=new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;
    return withRuntime({write:true},async rt=>{
      match(rt.userId,user);
      rt.kv.setItem('luna_local_zone_v1',canonical);
      return {userId:user,timeZone:canonical,effective:'next command',alertZone:'independent'};
    });
  }
  if(action==='card')check(user&&args.shift()==='add','Use card add --user <id>.');
  const apply=(action==='action'||action==='card'||offerUse) && take(args,'--apply',true);
  const write=apply || action==='commit' || action==='undo-commit';
  if (copy!==undefined) check(['status','capabilities','query','read','result'].includes(action),'Copies are read-only.');
  if (action==='backup' || action==='restore') {
    check(args.length===(action==='backup'?1:2),'Check backup or restore arguments.');
    return snapshot(args[0],args[1],user);
  }
  if (action==='init') {
    check(args.length===0 && user===undefined,'Use init with no arguments.');
    return withRuntime({init:true}, async rt=>({...describeCommands(rt,await rt.send('status')),existing:!rt.created}));
  }
  let payload;
  if (action!=='action' && action!=='card' && !offerUse) {
    if(offerImport) {
      const id=take(args,'--card');
      const proof=write?{baseRevision:take(args,'--revision'),planDigest:take(args,'--digest')}:{};
      check(id && !args.length,'Expected one explicit target --card <wallet-id>.');
      const packet=await input();
      const identity=JSON.stringify([packet.card?.ref,packet.generatedAt]);
      const batchId='card-offers-'+require('node:crypto').createHash('sha256').update(identity).digest('hex');
      const op={module:'flowNodes',action:'importCardOffers',id,data:{packet}};
      payload={raw:{version:1,batchId,operations:[op]},...proof};
    } else {
      check(Object.hasOwn(commands,action) && !args.length,'Use node luna.cjs help.');
      payload=await input();
    }
    check(Object.keys(payload).every(k=>k==='expectedUserId' || commands[action].includes(k)),
      'Unexpected payload field. Send only the assistant command payload.');
    if (write) {
      for (const key of ['baseRevision','planDigest']) {
        check(typeof payload[key]==='string' && /^[a-f0-9]{64}$/.test(payload[key]),'Supply the original preview '+key+'.');
      }
    }
  }
  const result = await withRuntime({write,copy},async rt=>{
    const {userId}=rt;
    match(userId,user,action==='action'||action==='card'||offerUse);
    if(offerUse)return {userId,...await require('./offer-use.cjs').useOffer(rt,args,apply)};
    if(action==='card')return {userId,...await require('./cards.cjs').addCard(rt,args,apply)};
    if (action==='action') {
      const {resolveAction}=require('./actions.cjs');
      const raw=await resolveAction(rt,args,{now:new Date(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
      const response=apply ? await rt.post(raw.batchId,raw.operations) : await rt.send('preview',{raw});
      return {userId,...response};
    }
    match(userId,payload.expectedUserId,user===undefined && !['status','capabilities'].includes(action));
    const reply=await rt.send(action,payload);
    return {userId,...(copy!==undefined?{copy}:{}),
      ...(['status','capabilities'].includes(action)?describeCommands(rt,reply):reply)};
  });
  // The original packet stays with the caller. A preview needs only its
  // target and summary, plus the two proofs for the unchanged file.
  if(offerImport)delete result.raw;
  // Synchronization owns its opt-in policy and interval. Never run it inside
  // this transaction, after a failed operation, on a copy, or during a preview.
  if(write)await afterWrite(result);
  return result;
}
async function coordinate(reply){
  if(reply.mirror||reply.conflicts||reply.error||reply.skipped)return;
  try {reply.coordination=await require('./coordination.cjs').afterSync(reply.userId)}
  catch {reply.coordination={needsReview:true,error:'Check coordination status. Data sync is separate.'}}
}
async function afterWrite(result) {
  if (fs.existsSync(syncFile)) {
    try {
      const sync=await require(syncFile).opportunistic();
      if (sync!==undefined) {result.sync=sync;await coordinate(sync)}
    } catch {
      result.sync={ok:false,error:'Local change saved. Check sync status and retry sync separately.'};
    }
  }
  if(result.applied>0||result.undone||(!result.sync?.skipped&&(result.sync?.received||result.sync?.coordination?.changed)))await autoBackup(result);
  return result;
}

function entry(installation) {
  if (process.platform!=='win32') process.umask(0o077);
  const [action,...args]=process.argv.slice(2);
  main(action,args,installation).then(result=>{
    console.log(JSON.stringify({ok:true,version,action,...result}));
  }).catch(error=>{
    console.error(JSON.stringify({ok:false,version,action,error:error.message,...error.clarification}));
    process.exitCode=1;
  });
}
module.exports={entry};
if(require.main===module)entry(__dirname);
