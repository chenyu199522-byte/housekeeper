#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {withRuntime,version,snapshot} = require('./runtime.cjs');
const commands = {
  status:[], capabilities:[], read:[], query:['query'], result:['batchId'], preview:['raw'],
  commit:['raw','baseRevision','planDigest'], 'undo-preview':['undo'], 'undo-commit':['undo','baseRevision','planDigest'],
};
const usage = [
  'init | status | capabilities',
  'query | read | preview | commit | result | undo-preview | undo-commit  --user <id>  < payload.json',
  'action <name> --source <stable-id> --user <id> [options] [--apply]',
  'backup <name> [--user <id>] | restore <name> <new-copy> [--user <id>]',
  'status | capabilities | query | read | result  [--copy <name>]',
  'account status | account register|login|logout --user <id>',
  'alerts status|scan|configure|due|ack|snooze --user <id>',
  'alerts watch --user <id> [--interval <seconds>] [--cycles <count>]',
  'sync status|create|join|run|auto|due|disable|export-key|resolve-local [options]',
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

async function autoBackup(result){
  if(!fs.existsSync(path.join(__dirname,'secure-backup.cjs')))return;
  try{
    const backup=await require('./secure-backup.cjs').autoBackup(result.userId);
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

async function main(action,args) {
  if (!action || action==='help' || action==='--help') return {usage};
  check(Number(process.versions.node.split('.')[0])>=24,'Use Node.js 24 or later.');
  if (action==='alerts') {
    const {alerts}=require('./alerts.cjs');
    if(args[0]==='watch') return watch(args.slice(1),alerts);
    return alerts(args,input);
  }
  if (action==='account')return require('./account.cjs').accountCommand(args,input);
  if (action==='secure-backup'){
    require('./runtime.cjs').checkSession();
    return require('./secure-backup.cjs').backupCommand(args);
  }
  if (action==='sync') {
    check(fs.existsSync(syncFile),'Sync is not included in this build.');
    const reply=await require(syncFile).sync(args);
    if(['run','due','resolve-local'].includes(args[0])&&!reply.skipped&&reply.received)await autoBackup(reply);
    return reply;
  }
  const user=take(args,'--user');
  const copy=take(args,'--copy');
  const apply=action==='action' && take(args,'--apply',true);
  const write=apply || action==='commit' || action==='undo-commit';
  if (copy!==undefined) check(['status','capabilities','query','read','result'].includes(action),'Copies are read-only.');
  if (action==='backup' || action==='restore') {
    check(args.length===(action==='backup'?1:2),'Check backup or restore arguments.');
    return snapshot(args[0],args[1],user);
  }
  if (action==='init') {
    check(args.length===0 && user===undefined,'Use init with no arguments.');
    return withRuntime({init:true}, async rt=>({...await rt.send('status'),existing:!rt.created}));
  }
  let payload;
  if (action!=='action') {
    check(Object.hasOwn(commands,action) && !args.length,'Use node luna.cjs help.');
    payload=await input();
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
    match(userId,user,action==='action');
    if (action==='action') {
      const {buildAction}=require('./actions.cjs');
      const raw=buildAction(args,{now:new Date(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
      const response=apply ? await rt.post(raw.batchId,raw.operations) : await rt.send('preview',{raw});
      return {userId,...response};
    }
    match(userId,payload.expectedUserId,user===undefined && !['status','capabilities'].includes(action));
    return {userId,...(copy!==undefined?{copy}:{}),...await rt.send(action,payload)};
  });
  // Synchronization owns its opt-in policy and interval. Never run it inside
  // this transaction, after a failed operation, on a copy, or during a preview.
  if (write && fs.existsSync(syncFile)) {
    try {
      const sync=await require(syncFile).opportunistic();
      if (sync!==undefined) result.sync=sync;
    } catch {
      result.sync={ok:false,error:'Local change saved. Check sync status and retry sync separately.'};
    }
  }
  if(write&&(result.applied>0||result.undone||(!result.sync?.skipped&&result.sync?.received)))await autoBackup(result);
  return result;
}

if (require.main===module) {
  if (process.platform!=='win32') process.umask(0o077);
  const [action,...args]=process.argv.slice(2);
  main(action,args).then(result=>{
    console.log(JSON.stringify({ok:true,version,action,...result}));
  }).catch(error=>{
    console.error(JSON.stringify({ok:false,version,action,error:error.message}));
    process.exitCode=1;
  });
}
