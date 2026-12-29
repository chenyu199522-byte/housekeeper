'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {withRuntime,root}=require('./runtime.cjs');
const {createSyncStore,describeScope}=require('./sync-files.cjs');
const store=createSyncStore({root,deviceKind:'luna'});
const check=(v,msg)=>{if(!v)throw Error(msg)};
function option(args,key,flag=false){
  const i=args.indexOf(key);
  if(i<0)return flag?false:undefined;
  check(i===args.lastIndexOf(key),'Duplicate '+key);
  if(flag){args.splice(i,1);return true}
  check(args[i+1]&&!args[i+1].startsWith('--'),'Missing '+key);
  return args.splice(i,2)[1];
}
async function privateInput(max){
  check(!process.stdin.isTTY,'Use a private JSON input stream.');
  const chunks=[];
  let length=0;
  for await(const chunk of process.stdin){
    length+=chunk.length;
    check(length<max,'Input too large');
    chunks.push(chunk);
  }
  const input=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)).trim();
  try{return JSON.parse(input)}catch{throw Error('Expected private JSON on stdin.')}
}
async function readCredentials(join){
  const body=await privateInput(4096);
  if(body){
    if(typeof body.account==='string' && typeof body.password==='string' &&
       (join?typeof body.key==='string':!Object.hasOwn(body,'key')) &&
       Object.keys(body).every(k=>['account','password','key'].includes(k)))return body;
  }
  throw Error('Provide account and password on stdin, plus key when joining.');
}
const pacific=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
function pacificDay(instant){
  const parts=Object.fromEntries(pacific.formatToParts(instant).map(x=>[x.type,x.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
// Read and change the same encrypted preference as the desktop device picker.
// Device discovery is not a presence check, and this operation never posts a row.
async function primary(invoke,target,revision){
  const state=await invoke('status');
  check(state.enabled&&state.loggedIn&&!state.mirror&&!state.needsScope,
    '请先登录双向同步账户 / Sign in to a paired two-way space first.');
  let view=await invoke('devices');
  const aliases=['windows','mac','luna','linux'];
  if(target!==undefined){
    const {priority,devices,deviceKinds}=view;
    check(!priority.conflicts||revision===priority.revision,
      '主账本选择冲突，请核对后提供最新 --revision / Review conflicting selections and supply the current --revision.');
    check(revision===undefined||revision===priority.revision,'主账本设置已变更 / Primary selection changed.');
    const matches=aliases.includes(target)?devices.filter(id=>deviceKinds[id]===target):[];
    const selected=target==='self'?view.deviceId:target==='off'?null:
      (aliases.includes(target)?(matches.length===1?matches[0]:undefined):target);
    check(selected===null||devices.includes(selected),
      '设备未配对或同类设备有多台，请用确切设备编号 / Specify one known device ID. Check sync devices.');
    const saved=await invoke('priority',{deviceId:selected??'off',revision:priority.revision,confirm:true});
    view=await invoke('devices');
    check(view.priority.deviceId===selected&&!view.priority.conflicts&&
      view.priority.revision===saved.priority.revision,
      '主账本已变化，请重新核对 / Check the primary again before recording.');
  }
  const {accountId,spaceId,scope,automatic}=state;
  const {deviceId,conflicts}=view.priority;
  const kind=view.deviceKinds[deviceId]||null;
  const reason=conflicts?'conflict':!deviceId?'unassigned':!kind?'unknown-device':null;
  const execution=reason?'pause':deviceId===view.deviceId?'local':'remote';
  return {paired:true,automatic,accountId,spaceId,scope,...view,
    route:{deviceId,kind,execution,reason,online:null,recorded:false}};
}
async function sync(argv,afterWrite=false){
  const args=[...argv];
  const action=args.shift()||'status';
  const expected=option(args,'--user');
  const pair=action==='create'||action==='join';
  const scope=pair||action==='scope'?option(args,'--scope'):undefined;
  if(pair||scope!==undefined)describeScope(scope);
  const folder=pair?option(args,'--folder'):undefined;
  const mirror=pair&&option(args,'--mirror',true);
  const automatic=pair&&option(args,'--automatic',true);
  const reviewId=action==='accept'?option(args,'--review-id'):undefined;
  if(action==='accept')check(option(args,'--confirm',true)&&/^[0-9a-f]{64}$/.test(reviewId||''),
    '请先询问用户。仅在同意用云端覆盖这次本机改动后指定 --review-id 和 --confirm。');
  if(['resolve-local','resolve','priority'].includes(action))check(option(args,'--confirm',true),'Review sync status and confirm with --confirm.');
  const selection=action==='priority'||action==='primary';
  const deviceId=selection?option(args,'--device'):undefined;
  const revision=selection?option(args,'--revision'):undefined;
  if(action==='primary'){
    const confirmed=option(args,'--confirm',true);
    check(deviceId!==undefined?confirmed:(!confirmed&&revision===undefined),
      'Use sync primary --user ID [--device windows|mac|luna|self|off|ID --confirm [--revision REV]].');
  }
  const key=action==='review'?option(args,'--key'):undefined;
  const mode=action==='auto'?args.shift():undefined;
  check(action!=='auto'||mode==='on'||mode==='off','Use sync auto on|off --user <id>');
  check(!args.length&&['status','scope','create','join','disable','export-key','auto','run','due','daily','receipts',
    'devices','primary','priority','review','resolve','resolve-local','accept'].includes(action),
    'Use sync status|scope|create|join|auto|run|due|daily|receipts|accept|devices|primary|priority|review|resolve|resolve-local|disable|export-key. Create and join require --scope finance|journal|all.');
  const credentials=pair?await readCredentials(action==='join'):undefined;
  const resolution=action==='resolve'?await privateInput(1024*1024):undefined;
  if(action==='resolve')check(resolution&&typeof resolution.reviewId==='string'&&Array.isArray(resolution.choices)&&
    Object.keys(resolution).every(k=>['reviewId','choices'].includes(k))&&resolution.choices.every(choice=>
      choice&&typeof choice.key==='string'&&typeof choice.versionId==='string'&&
      Object.keys(choice).every(k=>['key','versionId'].includes(k))),'Supply reviewId and choices [{key,versionId}].');
  let pending,uid,day;
  // Use the same SQLite writer lock for cursor updates as for data changes.
  // A second CLI process cannot overwrite a cursor during finalization.
  const finish=payload=>withRuntime({write:true},async rt=>{
    check(rt.userId===uid,'Profile changed');
    return store.command(uid,'finish',payload);
  });
  try{
    // 'devices' and 'primary' may update the local membership/history cache.
    // Serialize these refreshes with exchange/finish, even on a preference read.
    const write=!['status','scope','export-key','review','receipts'].includes(action);
    const reply=await withRuntime({write},async rt=>{
      uid=rt.userId;
      check((!expected&&['status','scope','due'].includes(action))||expected===uid,'Profile mismatch. Check status and supply --user <id>.');
      const invoke=(type,payload)=>{
        // Finalize the delivery cursor only after the SQLite transaction commits.
        if(type==='finish'&&!payload.error){pending=payload;return Promise.resolve({})}
        if(type==='exchange'&&day)payload={...payload,daily:day};
        if(type==='exchange'&&resolution)payload={...payload,resolution:{...resolution,confirm:true}};
        return store.command(uid,type,payload);
      };
      if(action==='daily'){
        // Keep check and exchange under the same writer lock. A crashed finish can
        // be retried against the signed snapshot without advancing it twice.
        const s=await invoke('status');
        check(s.enabled&&s.loggedIn&&s.mirror&&s.role==='publisher'&&s.scope==='finance'&&!s.automatic,
          '需要已配对的财务发布端，关闭每次写入后发送 / Pair a finance publisher with per-write sync off.');
        day=pacificDay(Date.now());
        if(s.lastDaily && s.lastDaily>=day)return {...s,skipped:true,sent:0};
        return rt.bridge.runSync(uid,invoke,true);
      }
      if(action==='scope'){
        const current=await invoke('status');
        const options=(scope?[scope]:['finance','journal','all']).map(name=>({scope:name,...describeScope(name)}));
        return {readOnly:true,enabled:current.enabled,boundScope:current.scope,needsScope:!!current.needsScope,
          fixed:true,options,excluded:['passwords','device settings','API keys','notification receipts','external files']};
      }
      if(pair){
        const bind=await require('./account.cjs').authorize(rt,credentials);
        const result=await invoke(action,{folder,automatic,scope,...(mirror?{mirror:true}:{}),...credentials});
        bind();
        return result;
      }
      if(action==='auto')return invoke('configure',{automatic:mode==='on'});
      if(action==='primary')return primary(invoke,deviceId,revision);
      if(action==='priority')return invoke('priority',{deviceId,revision,confirm:true});
      if(action==='review')return invoke('review',{key});
      if(afterWrite&&action==='run'){
        // Recheck the opt-in after acquiring the writer lock.
        const status=await invoke('status');
        if(!status.enabled||!status.automatic||status.mirror&&status.role!=='publisher')
          return {...status,skipped:true};
      }
      if(['run','due','resolve-local','resolve','accept'].includes(action))
        return rt.bridge.runSync(uid,invoke,action!=='due',action==='resolve-local',reviewId);
      return invoke(action);
    });
    const result=pending?await finish(pending):reply;
    if(action==='daily'){
      check(!result.waiting&&result.generation>0&&result.lastDaily>=day,'尚无有效镜像，稍后重试 / No usable snapshot. Retry later.');
      return {day,lastDaily:result.lastDaily,generation:result.generation,skipped:!!result.skipped,
        sent:result.sent||0,reviews:result.localReviews?.length||0};
    }
    return {userId:uid,...result};
  }catch(error){
    if(pending)await finish({...pending,error:'SQLite or delivery commit failed. Sync again.'}).catch(()=>{});
    throw error;
  }
}
async function opportunistic(){
  if(!fs.existsSync(path.join(root,'device-sync-v1')))return;
  const status=await sync(['status']);
  if(!status.enabled||!status.automatic)return;
  if(!status.mirror||status.role==='publisher')return sync(['run','--user',status.userId],true);
  if(Date.parse(status.nextDue)>Date.now())return;
  return sync(['due','--user',status.userId]);
}
module.exports={sync,opportunistic,store,pacificDay};

