'use strict';
// Opt-in companion messages in an authenticated full-scope room. Text preferences
// are inert. Device secrets and full notification text never leave the host.
const {withRuntime}=require('./runtime.cjs');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const prefs=require('./preferences.cjs');
const key='luna_coordination_v1';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const groups=['rules','defaults','expenses'];
const policy=rt=>JSON.parse(rt.kv.getItem(key)||'{"rules":false,"notices":false}');
const save=(rt,p)=>rt.kv.setItem(key,JSON.stringify(p));
function room(rt,fn){
  return require('./sync-client.cjs').store.command(rt.userId,'luna-coordination',fn);
}
function content(v){return Object.fromEntries(groups.map(group=>[group,v[group]]))}
function diff(current,next){
  const patch={expectedRevision:current.revision};
  for(const g of groups){
    patch[g]=Object.fromEntries([...new Set([...Object.keys(current[g]),...Object.keys(next[g])])].map(
      k=>[k,Object.hasOwn(next[g],k)?next[g][k]:null]));
  }
  return patch;
}
async function reconcile(rt,p,review=false,approval,choice){
  return room(rt,async space=>{
    check(p.space===space.spaceId && p.leader===space.leader && p.authority===space.revision,
      '主设备已变化。核对后重新选择规则共享和通知分工 / Reconfirm the primary.');
    const meta={primary:space.primary,leader:space.leader,rules:p.rules,notices:p.notices};
    if(!p.rules){
      check(approval===undefined,'规则共享已关闭，请重新核对 / Rules sharing is off.');
      return meta;
    }
    const current=prefs.load(rt), data=content(current), local=hash(data);
    const file=await space.message('preferences');
    const reviewId=hash([space.spaceId,space.revision,space.deviceId,current,file]);
    if(approval!==undefined)check(approval===reviewId,'预览已变化 / Review again');
    if(file)check(Number.isSafeInteger(file.revision)&&file.revision>=0&&groups.every(g=>file.data?.[g]&&
      typeof file.data[g]==='object'&&!Array.isArray(file.data[g])),'偏好格式错误');
    if(space.primary){
      // A newly elected device might never have received the previous rules.
      // Its own revision counter has no ordering relationship to the old one.
      const handoff=file&&file.authority!==space.revision&&!isDeepStrictEqual(data,file.data);
      let selected=current;
      if(handoff){
        const pending={...meta,needsReview:true,reviewId,changed:false,published:false,
          previousLeader:file.leader,choices:['previous','local']};
        if(review)return {...pending,current,proposed:file.data,sourceRevision:file.revision};
        if(approval===undefined)return pending;
        check(pending.choices.includes(choice),'请选择 previous 采用原主设备规则，或 local 发布本机规则。');
        if(choice==='previous')selected=(await prefs.change(rt,'set',diff(current,file.data))).preferences;
      }else check(approval===undefined,'没有待核对的主设备规则，请重新预览。');
      const packet={leader:space.leader,authority:space.revision,revision:selected.revision,data:content(selected)};
      if(!review){
        if(file?.authority===space.revision)check(file.revision<current.revision||hash(file)===hash(packet),
          '主设备偏好副本已变化。请先核对原资料。');
        if(hash(file)!==hash(packet))check(hash(await space.message('preferences',packet))===hash(packet),'偏好交付未核实');
      }
      return {...meta,revision:selected.revision,published:!review,changed:selected!==current,
        ...(handoff?{choice}:{})};
    }
    check(choice===undefined,'只有新主设备可以选择交接版本。');
    if(!file||file.leader!==p.leader||file.authority!==p.authority){
      check(approval===undefined,'等待主设备发布，请稍后重新预览。');
      return {...meta,waiting:true};
    }
    const incoming=hash(file.data);
    check(p.seen===undefined||file.revision>p.seen||(file.revision===p.seen&&incoming===p.remote),
      '收到旧版或冲突规则，本机偏好未改 / Stale preferences');
    if(review)return {...meta,reviewId,current,proposed:file.data,sourceRevision:file.revision};
    if(local!==incoming && !approval && (p.local!==local || (p.seen===undefined&&current.revision>0)))
      return {...meta,needsReview:true,reviewId,changed:false};
    const changed=local!==incoming && (await prefs.change(rt,'set',diff(current,file.data))).changed;
    save(rt,{...p,seen:file.revision,local:hash(content(prefs.load(rt))),remote:incoming});
    return {...meta,changed,revision:prefs.load(rt).revision,sourceRevision:file.revision};
  });
}
async function command(args,input){
  const [op,flag,user,...rest]=args;
  check(['configure','status','review','accept','run'].includes(op)&&user&&flag==='--user'&&!rest.length,
    'Use coordination configure|status|review|accept|run --user ID');
  const body=['configure','accept'].includes(op)?await input():{};
  return withRuntime({write:!['status','review'].includes(op)},async rt=>{
    check(user===rt.userId,'Profile mismatch');
    const old=policy(rt);
    if(op==='status')return {userId:user,...old};
    if(op==='configure'){
      check(body.confirm===true&&typeof body.rules==='boolean'&&typeof body.notices==='boolean'&&
        Object.keys(body).every(k=>['confirm','rules','notices','primaryId'].includes(k)),
        'Choose rules and notices explicitly, then confirm');
      const p={rules:body.rules,notices:body.notices};
      if(p.rules||p.notices)await room(rt,async s=>{
        check(body.primaryId===s.leader,'请核对 sync devices 返回的主设备编号 / Confirm the paired primary ID');
        Object.assign(p,{space:s.spaceId,leader:s.leader,authority:s.revision,
          local:hash(content(prefs.load(rt)))});
        if(!s.primary&&old.rules&&p.rules&&old.authority===s.revision)
          Object.assign(p,{seen:old.seen,remote:old.remote,local:old.local});
      });
      save(rt,p);
      return {userId:user,...p};
    }
    if(op==='accept')check(typeof body.reviewId==='string'&&body.confirm===true,'Review preferences first');
    check(old.rules||old.notices,'Cross-device coordination is off');
    return {userId:user,...await reconcile(rt,old,op==='review',body.reviewId,body.choice)};
  });
}
async function afterSync(userId){
  return withRuntime({write:true},async rt=>{
    check(rt.userId===userId,'Profile mismatch');
    const p=policy(rt);
    if(p.rules)return reconcile(rt,p);
  });
}
async function deliveries(rt,fn,action){
  const p=policy(rt);
  if(!p.notices)return fn(null);
  return room(rt,async s=>{
    check(p.space===s.spaceId,'通知空间不一致 / Wrong space');
    check(s.primary||action==='due','本机不负责通知 / This device does not deliver notifications');
    if(!s.primary)return {enabled:true,userId:rt.userId,delegated:true,leader:s.leader,count:0,items:[]};
    check(p.leader===s.leader&&p.authority===s.revision,'主设备发生变化，请重新确认通知权限');
    return fn(async (item,update)=>{
      const topic='delivery-'+hash([s.spaceId,item.deliveryToken]);
      const old=await s.message(topic);
      if(!update||old?.ackedAt)return old;
      const result=await s.message(topic,update);
      check(hash(result)===hash(update),'通知回执交付未核实');
      return result;
    });
  });
}
module.exports={command,afterSync,deliveries};
