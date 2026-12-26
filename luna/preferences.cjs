'use strict';
// Local, per-profile data. The shared assistant never evaluates these strings.
// The only automatic defaults are explicit references to records in this profile.
const {isDeepStrictEqual}=require('node:util');
const key='luna_personal_rules_v1';
const groups=['rules','defaults','expenses'];
function check(ok,msg){if(!ok)throw Error(msg);}
const object=v=>!!v && typeof v==='object' && !Array.isArray(v);
const label=v=>typeof v==='string'&&v.trim()===v&&v.length&&v.length<=128&&!/[\x00-\x1f\x7f]/.test(v)&&!Object.hasOwn(Object.prototype,v)&&v!=='prototype';
function load(rt){
  const stored=rt.kv.getItem(key);
  if(stored===null)return {version:1,revision:0,rules:{},defaults:{},expenses:{}};
  const state=JSON.parse(stored);
  check(state.version===1&&Number.isSafeInteger(state.revision)&&groups.every(k=>object(state[k])),'个人偏好格式不可识别，请核对版本。');
  return state;
}
async function reference(rt,field,id){
  const module={expenseAccountId:'accounts',accountId:'accounts',category:'categories',habitId:'habits'}[field];
  check(module && label(id),'请使用有效的个人资料记录 ID。');
  const rows=await rt.query(module,{id});
  check(rows.length===1&&rows[0].active!==false&&!rows[0].deleted&&!rows[0].inFoldedGroup,
    '偏好对应的记录不存在或不可用，请指定其他记录。');
}
async function change(rt,action,body){
  const original=load(rt);
  if(action==='show')return {preferences:original};
  check(['set','reset'].includes(action)&&Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision>=0&&
    Object.keys(body).every(k=>k==='expectedRevision'||action==='set'&&groups.includes(k)),
    '请先读取 preferences show，再提供 expectedRevision 和需要改动的字段。');
  const next=structuredClone(original);
  for(const group of groups){
    if(action==='reset'){next[group]={};continue;}
    if(!Object.hasOwn(body,group))continue;
    check(object(body[group]),'偏好分组应为 JSON 对象。');
    for(const [name,value] of Object.entries(body[group])){
      check(label(name),'偏好名称无效。');
      if(value===null){delete next[group][name];continue;}
      if(group==='rules'){
        check(typeof value==='string'&&value.trim()&&value.length<=2000&&!value.includes('\0'),'请用简短文字说明偏好。');
      }else if(group==='defaults'){
        check(['expenseAccountId','habitId'].includes(name),'自定义文字偏好请放入 rules。');
        await reference(rt,name,value);
      }else{
        check(object(value)&&Object.keys(value).length&&Object.keys(value).every(k=>['accountId','category'].includes(k)),
          '每个消费描述可指定 accountId、category 或两者。');
        for(const [field,id] of Object.entries(value))await reference(rt,field,id);
      }
      next[group][name]=value;
    }
  }
  check(Buffer.byteLength(JSON.stringify(next))<=65536,'个人偏好不得超过 64 KiB。');
  // A retried patch may be a no-op. Never overwrite a conflicting change.
  if(isDeepStrictEqual(original,next))return {preferences:original,changed:false};
  check(body.expectedRevision===original.revision,'偏好已更新，请重新读取 preferences show，未覆盖。');
  next.revision++;
  rt.kv.setItem(key,JSON.stringify(next));
  const verified=load(rt);
  check(isDeepStrictEqual(verified,next),'个人偏好读回失败。');
  return {preferences:verified,changed:true};
}
async function applyDefaults(rt,action,get,args){
  if(action!=='expense'&&action!=='checkin')return;
  const {defaults,expenses}=load(rt);
  if(action==='checkin'){
    if(!get('id')&&!get('title')&&defaults.habitId){
      await reference(rt,'habitId',defaults.habitId);
      args.push('--id',defaults.habitId);
    }
    return;
  }
  const description=get('description')?.trim();
  const specific=Object.hasOwn(expenses,description)?expenses[description]:{};
  const account=specific.accountId??defaults.expenseAccountId;
  if(!get('card')&&!get('account')&&account){
    await reference(rt,'accountId',account);
    args.push('--account',account);
  }
  if(!get('category')&&specific.category){
    await reference(rt,'category',specific.category);
    args.push('--category',specific.category);
  }
}
module.exports={load,change,applyDefaults};
