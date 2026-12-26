'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {withRuntime,root}=require('./runtime.cjs');
const {createSyncStore,describeScope}=require('./sync-files.cjs');
const store=createSyncStore({root});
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
async function sync(argv){
  const args=[...argv];
  const action=args.shift()||'status';
  const expected=option(args,'--user');
  const pair=action==='create'||action==='join';
  const scope=pair||action==='scope'?option(args,'--scope'):undefined;
  if(pair||scope!==undefined)describeScope(scope);
  const folder=pair?option(args,'--folder'):undefined;
  const mirror=pair&&option(args,'--mirror',true);
  const automatic=pair&&(option(args,'--automatic',true)||mirror);
  const reviewId=action==='accept'?option(args,'--review-id'):undefined;
  if(action==='accept')check(option(args,'--confirm',true)&&/^[0-9a-f]{64}$/.test(reviewId||''),
    '请先询问用户。仅在同意用云端覆盖这次本机改动后指定 --review-id 和 --confirm。');
  if(['resolve-local','resolve','priority'].includes(action))check(option(args,'--confirm',true),'Review sync status and confirm with --confirm.');
  const deviceId=action==='priority'?option(args,'--device'):undefined;
  const revision=action==='priority'?option(args,'--revision'):undefined;
  const key=action==='review'?option(args,'--key'):undefined;
  const mode=action==='auto'?args.shift():undefined;
  check(action!=='auto'||mode==='on'||mode==='off','Use sync auto on|off --user <id>');
  check(!args.length&&['status','scope','create','join','disable','export-key','auto','run','due',
    'devices','priority','review','resolve','resolve-local','accept'].includes(action),
    'Use sync status|scope|create|join|auto|run|due|accept|devices|priority|review|resolve|resolve-local|disable|export-key. Create and join require --scope finance|journal|all.');
  const credentials=pair?await readCredentials(action==='join'):undefined;
  const resolution=action==='resolve'?await privateInput(1024*1024):undefined;
  if(action==='resolve')check(resolution&&typeof resolution.reviewId==='string'&&Array.isArray(resolution.choices)&&
    Object.keys(resolution).every(k=>['reviewId','choices'].includes(k))&&resolution.choices.every(choice=>
      choice&&typeof choice.key==='string'&&typeof choice.versionId==='string'&&
      Object.keys(choice).every(k=>['key','versionId'].includes(k))),'Supply reviewId and choices [{key,versionId}].');
  let pending,uid;
  // Use the same SQLite writer lock for cursor updates as for data changes.
  // A second CLI process cannot overwrite a cursor during finalization.
  const finish=payload=>withRuntime({write:true},async rt=>{
    check(rt.userId===uid,'Profile changed');
    return store.command(uid,'finish',payload);
  });
  try{
    const reply=await withRuntime({write:!['status','scope','export-key','review','devices'].includes(action)},async rt=>{
      uid=rt.userId;
      check((!expected&&['status','scope','due'].includes(action))||expected===uid,'Profile mismatch. Check status and supply --user <id>.');
      const invoke=(type,payload)=>{
        // Finalize the delivery cursor only after the SQLite transaction commits.
        if(type==='finish'&&!payload.error){pending=payload;return Promise.resolve({})}
        if(type==='exchange'&&resolution)payload={...payload,resolution:{...resolution,confirm:true}};
        return store.command(uid,type,payload);
      };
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
      if(action==='priority')return invoke('priority',{deviceId,revision,confirm:true});
      if(action==='review')return invoke('review',{key});
      if(['run','due','resolve-local','resolve','accept'].includes(action))
        return rt.bridge.runSync(uid,invoke,action!=='due',action==='resolve-local',reviewId);
      return invoke(action);
    });
    return {userId:uid,...(pending?await finish(pending):reply)};
  }catch(error){
    if(pending)await finish({...pending,error:'SQLite or delivery commit failed. Sync again.'}).catch(()=>{});
    throw error;
  }
}
async function opportunistic(){
  if(!fs.existsSync(path.join(root,'device-sync-v1')))return;
  const status=await sync(['status']);
  if(!status.enabled||!status.automatic)return;
  if(status.mirror&&status.role==='publisher')return sync(['run','--user',status.userId]);
  if(Date.parse(status.nextDue)>Date.now())return;
  return sync(['due','--user',status.userId]);
}
module.exports={sync,opportunistic,store};

