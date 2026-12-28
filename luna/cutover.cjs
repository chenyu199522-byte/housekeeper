'use strict';
const path=require('node:path');
const {withRuntime}=require('./runtime.cjs');
const {authorize}=require('./account.cjs');
const {store}=require('./sync-client.cjs');
const {accountName,readVerifiedMirror,describeScope}=require('./sync-files.cjs');
const {plan,stamp,hash,totals}=require('./cutover-plan.cjs');
const scope='finance',scopeKeys=describeScope(scope);
const receiptKey='luna_finance_cutover_v1';
const check=(v,msg)=>{if(!v)throw Error(msg)};
function option(args,key,flag=false){
  const i=args.indexOf(key);
  if(i<0)return;
  check(flag||args[i+1]&&!args[i+1].startsWith('--'),'Missing '+key);
  return flag?!!args.splice(i,1):args.splice(i,2)[1];
}
// Supply an in-memory transport for one SQLite transaction. It cannot join,
// change cursors or send a packet to the ordinary publishing space.
async function project(rt,fn=()=>[]){
  let records;
  await rt.bridge.runSync(rt.userId,async(action,payload)=>{
    if(action==='status')return {enabled:true,loggedIn:true,scope,scopeKeys};
    if(action==='exchange'){
      records=payload.records;
      return {token:'intake',changes:fn(records)};
    }
    check(action==='finish','Unexpected sync operation');
    return {};
  },true);
  check(records,'No finance projection');
  return records;
}
async function cutover(args,input){
  const action=args.shift(),user=option(args,'--user'),folder=option(args,'--folder');
  const write=action==='apply',pin=option(args,'--sha256'),confirm=option(args,'--confirm',true);
  check(user&&folder&&path.isAbsolute(folder)&&!args.length&&['preview','apply','verify'].includes(action)&&
    (write?confirm&&/^[a-f0-9]{64}$/.test(pin):!confirm&&!pin),
    'cutover preview|apply|verify --folder ABSOLUTE_DIR --user ID (apply requires --confirm --sha256 PREVIEW_HASH)');
  const credentials=await input();
  check(['account','password','key'].every(k=>typeof credentials[k]==='string')&&Object.keys(credentials).length===3,
    'Supply the private account, password and intake key via stdin.');
  const source=await readVerifiedMirror(folder,{...credentials,scope});
  check(!source.empty&&source.scope===scope,'Empty or incompatible Windows mirror');
  return withRuntime({write},async rt=>{
    check(rt.userId===user&&rt.kv.getItem('luna_owner_auth_v1'),'请核对资料并登录同一账户 / Register or sign in to this profile first.');
    await authorize(rt,credentials); // check, never bind or refresh a session
    const status=await store.command(user,'status');
    check(!status.enabled||status.loggedIn&&status.account===accountName(credentials.account)&&
      status.mirror&&status.role==='publisher'&&status.scope===scope&&!status.automatic&&
      status.spaceId!==source.spaceId&&!status.hasPending&&!status.conflicts,
      '请先核对云端同步身份和范围，使用独立的手动发布空间 / Check publisher, pending changes and scope. Use a separate manual publisher.');
    const sourceId=hash([source.spaceId,source.publisherId,source.generation,source.digest]);
    const local=await project(rt),base=stamp(local);
    const info={userId:user,scope,generation:source.generation,sourceId,published:false,mode:action};
    const receipt=JSON.parse(rt.kv.getItem(receiptKey)||'null');
    if(receipt){
      check(receipt.sourceId===sourceId,'首次切换已经完成，不接受另一份镜像 / This profile already completed intake.');
      check(!write||pin===receipt.sha256,'Receipt mismatch');
      const verified=base===receipt.output;
      check(action!=='verify'||verified,'导入后财务数据已经改变 / Finance changed since intake.');
      return {...info,written:0,replayed:true,sha256:receipt.sha256,verified,changedSinceIntake:!verified,
        current:totals(new Map(local))};
    }
    check(action!=='verify','No committed intake to verify.');
    let result;
    try{
      result=plan(local,source.records);
      rt.bridge.validateFinanceCutover(user,scopeKeys,result.changes);
    }catch(error){
      if(write||!['BANK_CONFLICT','CUTOVER_CONFLICT'].includes(error.code))throw error;
      return {...info,canApply:false,conflict:{reason:error.reason,reference:error.ref},
        before:totals(new Map(local)),windows:totals(new Map(source.records)),written:0};
    }
    const sha256=hash(['finance-intake-v1',user,sourceId,base,result.output]);
    const report={...info,...result.report,sha256,canApply:true};
    if(!write)return {...report,written:0};
    check(pin===sha256,'预览已变化，请重新核对 / Preview changed. Review both sides again.');
    const latest=await readVerifiedMirror(folder,{...credentials,scope});
    check(latest.generation===source.generation&&latest.digest===source.digest,'Windows mirror changed. Preview again.');
    if(result.changes.length)await project(rt,records=>{
      check(stamp(records)===base,'Cloud projection changed');
      return result.changes;
    });
    check(stamp(await project(rt))===result.output,'财务读回不一致，已撤销 / Readback mismatch. Rolled back.');
    rt.kv.setItem(receiptKey,JSON.stringify({sourceId,sha256,output:result.output}));
    return {...report,written:result.changes.length,verified:true,replayed:false};
  });
}
module.exports={cutover};
