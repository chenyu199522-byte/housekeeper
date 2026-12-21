import {financeWrite} from './financeWriteQueue';
import {getCurrentUserSettings,getCurrentUserValue} from './currentUser';
import {storageSetBatch} from './storage';
import {isEncryptedSecret} from './secrets';
import {startActivity,finishActivity} from './assistantActivity';
import {CLOSE_TIME_ZONE,DAILY_EVENT,closeDate,closeKey,closeSchedule,closeState,closeUsage,shiftCloseDate,
  validPolicy,type ClosePolicy,type CloseState,type DailyNumbers,type DailyClose} from './dailyCloseState';

const active=new Map<string,Promise<void>>();
// Revoke outstanding sends synchronously, before waiting for the write queue.
const revocations=new Map<string,number>();
const errorAt=new Map<string,number>();
export const closeError=(id:string)=>errorAt.has(id);
export function yesterday(now=new Date()){
  return shiftCloseDate(closeDate(now),-1);
}
const announce=(id:string)=>window.dispatchEvent(new CustomEvent(DAILY_EVENT,{detail:id}));
async function store(id:string,s:CloseState){
  if(getCurrentUserSettings()?.id!==id)throw Error('当前资料已切换。');
  await storageSetBatch([[closeKey(id),JSON.stringify(s)]]);
  errorAt.delete(id);
  announce(id);
}
export async function setClosePolicy(id:string,policy:ClosePolicy){
  if(!validPolicy(policy))throw Error('请检查收尾时间和请求限额。');
  if(!policy.enabled||!policy.online)revocations.set(id,(revocations.get(id)??0)+1);
  await financeWrite(async()=>{
    const state=closeState(id);
    if(policy.enabled&&!state.policy.enabled)state.enabledOn=closeDate();
    if(!policy.enabled)delete state.enabledOn;
    state.policy={...policy};
    state.revision++;
    for(const row of state.rows) if(row.status==='sending'||row.status==='retry'){
      row.status='interrupted'; delete row.token;delete row.nextAttempt;
    }
    await store(id,state);
  });
}

export function closePrompt(n:DailyNumbers){
  // Explicit allowlist; no descriptions, identifiers, names, notes, or financial source material.
  const data={work:n.workMinutes,home:n.homeMinutes,sleep:n.sleepMinutes,unknown:n.unknownMinutes,
    net:n.net,living:n.living,hourly:n.hourly,currency:n.currency,
    pendingCount:n.pending,reviewCount:n.review,incomplete:n.warnings};
  if(data.currency!=='USD'||Object.entries(data).some(([k,v])=>k!=='currency'&&v!==null&&!Number.isFinite(v)))
    throw Error('统计值异常，已取消联网。');
  return '请用简体中文在100字以内总结当天。时间单位分钟，work 是出门至回家，home 是在家清醒，unknown 是未记录。net 为工作净收入，living 为生活支出，hourly 为净时薪。待核对和待入账是全量当前存量，不推断为当天新增。缺失值不可补全，不给投资或医疗建议，不声称已执行操作。不必逐项复述。只返回纯文本。'+JSON.stringify(data);
}
const sameInputs=(a:DailyNumbers,b:DailyNumbers)=>closePrompt(a)===closePrompt(b);
type Trigger=boolean|'local';
function due(state:CloseState,now:Date,date:string,manual:Trigger){
  if(manual)return date===yesterday(now);
  const p=state.policy;
  if(closeSchedule(state,now).date!==date)return false;
  const prev=state.rows.find(row=>row.date===date);
  if(!prev)return true;
  if(prev.status==='sending')return true; // Live calls are joined in runClose. A persisted, unowned request is interrupted.
  if(prev.status==='open')return !prev.nextAttempt||now.getTime()>=prev.nextAttempt;
  if(!p.online)return false;
  if(prev.status==='retry')return !!prev.nextAttempt&&now.getTime()>=prev.nextAttempt;
  if(prev.status==='offline')return navigator.onLine!==false;
  if(prev.status==='limited'&&prev.attempts===0){
    const spent=closeUsage(state,now);
    return spent.today<p.perDay&&spent.month<p.perMonth;
  }
  return false;
}

async function loadInputs(){
  const [{readLifeTime},drive]=await Promise.all([
    import('./lifeTime'),Promise.resolve().then(()=>window.katanos?.driveBackupStatus?.()).catch(()=>undefined)
  ]);
  const backup=!drive?'unknown':!drive.enabled?'paused':drive.runState==='failed'?'failed':drive.cloudState||'unknown';
  return {readLifeTime,backup};
}
function calculate(userId:string,date:string,{readLifeTime,backup}:Awaited<ReturnType<typeof loadInputs>>){
  const user=getCurrentUserValue();
  if(!user||user.id!==userId)throw Error('当前资料已切换。');
  const life=readLifeTime(user,1,date,CLOSE_TIME_ZONE);
  const records=user.bankImport?.records||[];
  const numbers:DailyNumbers={
    open:life.time.open,workMinutes:life.time.workMinutes,homeMinutes:life.time.homeMinutes,sleepMinutes:life.time.sleepMinutes,
    unknownMinutes:life.time.unknownMinutes,net:life.net,living:life.living,hourly:life.hourly,
    livingMinutes:life.livingMinutes,currency:'USD',
    review:records.filter(r=>r.state==='review').length,pending:records.filter(r=>r.state==='pending').length,
    warnings:life.warnings.length,
    backup,
  };
  return {numbers,apiKey:user.apiKey};
}
type Started={row:DailyClose;apiKey:string;revision:number;previousAttempt?:number};
async function execute(id:string,manual:Trigger,valid:()=>boolean){
  const epoch=revocations.get(id);
  const start=new Date(),current=()=>valid()&&epoch===revocations.get(id)&&getCurrentUserSettings()?.id===id;
  if(!current())return;
  const initial=closeState(id);
  const date=manual?yesterday(start):closeSchedule(initial,start).date;
  if(!date||!due(initial,start,date,manual))return;
  const inputs=await loadInputs();
  const job=await financeWrite(async():Promise<Started|undefined>=>{
    const now=new Date(),s=closeState(id);
    if(!current()||s.revision!==initial.revision||closeDate(start)!==closeDate(now)||!due(s,now,date,manual))return;
    // Read a single committed view after preceding profile and finance writes have settled.
    const {numbers,apiKey}=calculate(id,date,inputs);
    // Reject unexpected text in numeric fields before persisting or reserving a request.
    closePrompt(numbers);
    // A stale receipt may have been interrupted before a newer business day became due.
    for(const old of s.rows){
      if(old.date>=date)continue;
      if(old.status==='sending'||old.status==='retry'){
        old.status='interrupted';
        delete old.token;
      }
      delete old.nextAttempt;
    }
    const existing=s.rows.find(r=>r.date===date);
    const row:DailyClose={...numbers,task:'dailyClose',id:date,date,status:'local',checkedAt:now.toISOString(),
      attempts:existing?.attempts||0,attemptedAt:existing?.attemptedAt};
    s.rows=[row,...s.rows.filter(r=>r.date!==date)].slice(0,31);
    const shouldSend=manual!=='local'&&s.policy.enabled&&s.policy.online;
    const usage=closeUsage(s,now);
    if(row.open){
      row.status='open';
      row.nextAttempt=now.getTime()+15*60_000;
    }else if(existing?.status==='complete'&&sameInputs(existing,row)){
      row.status='complete';row.note=existing.note;row.attemptedAt=existing.attemptedAt;
    }else if(existing?.status==='sending'||existing?.status==='interrupted'){
      row.status='interrupted';
    }else if(existing?.status==='complete'||existing?.status==='changed'||existing?.status==='open'&&existing.attempts>0){
      row.status='changed';
    }else if(!shouldSend){
      row.status='local';
    }else if(!isEncryptedSecret(apiKey)||!window.katanos?.generateAI){
      row.status='noKey';
    }else if(navigator.onLine===false){
      row.status='offline';
    }else if(usage.today>=s.policy.perDay||usage.month>=s.policy.perMonth){
      row.status='limited';
    }else{
      row.status='sending';row.token=crypto.randomUUID();row.attemptedAt=now.getTime();row.attempts++;
      s.attempts=[...s.attempts.filter(t=>t>now.getTime()-63*86400000),now.getTime()];
    }
    await store(id,s);
    if(row.status==='sending'&&apiKey)return {row,apiKey,revision:s.revision,previousAttempt:existing?.attemptedAt};
  });
  if(!job||!current())return;
  const stillCurrent=(s:CloseState)=>s.policy.enabled&&s.policy.online&&s.revision===job.revision&&
    s.rows.some(r=>r.status==='sending'&&r.token===job.row.token);
  if(!stillCurrent(closeState(id)))return;
  // A reserved slot is durable before network I/O. Never retry an ambiguous delivery on our own.
  const input={apiKey:job.apiKey,prompt:closePrompt(job.row),language:'zh',dailyDigest:true};
  // Log only the permitted categories. The prompt, reservation token, provider
  // response and credential never enter the local activity record.
  const scope='发送范围为出门、在家清醒、睡眠和未记录时长，工作净收入、生活支出、净时薪和币种，以及待入账、待核对和不完整项数量。';
  const offlineBeforeLog=navigator.onLine===false;
  const eventId=offlineBeforeLog?undefined:await startActivity(id,{
    source:'api',module:'每日简报',action:'联网解读',summary:date+' 每日简报 · 第 '+job.row.attempts+' 次请求',details:scope,
  }).catch(()=>undefined);
  let outcome:'ok'|'cancelled'|'failed'|'uncertain'='cancelled';
  let note='本次未发送。';
  try{
    // Permission, owner, network and credentials may have changed during either
    // durable write. Only release a slot if the provider call never started.
    if(!current()||!stillCurrent(closeState(id)))return;
    const disconnected=offlineBeforeLog||navigator.onLine===false;
    const dispatch=!!eventId&&!disconnected&&getCurrentUserValue()?.apiKey===job.apiKey&&
      closeDate(new Date())===closeDate(start);
    if(dispatch)note='请求已发起，因资料或任务状态变化未采用结果。';
    const send=async()=>window.katanos!.generateAI!(input);
    const result=dispatch?await send().catch(()=>null):null;
    if(!current())return;
    await financeWrite(async()=>{
      const s=closeState(id);
      if(!current()||!stillCurrent(s))return;
      const row=s.rows.find(r=>r.token===job.row.token)!;
      delete row.token;
      const text=typeof result?.text==='string'?result.text.trim():'';
      const spent=closeUsage(s,new Date());
      if(!dispatch){
        if(s.attempts.at(-1)!==row.attemptedAt)throw Error('收尾额度记录已变动。');
        s.attempts.pop();
        row.attempts--;
        row.attemptedAt=job.previousAttempt;
        row.status=disconnected?'offline':'failed';
      }else if(result?.ok&&text&&text.length<=600&&!/sk-[A-Za-z0-9_-]{8,}/.test(text)){
        row.note=text;row.status='complete';
        s.lastSuccessAt=Date.now();
      }else if(result?.retryable&&row.attempts<3&&spent.today<s.policy.perDay&&spent.month<s.policy.perMonth){
        row.nextAttempt=Date.now()+row.attempts*15*60_000;
        row.status='retry';
      }else row.status='failed';
      if(dispatch){outcome='uncertain';note='已发起解读，本机回执待核实。';}
      await store(id,s);
      if(dispatch){
        outcome=row.status==='complete'?'ok':'failed';
        note=row.status==='complete'?'已保存解读。':row.status==='retry'?'服务限流，将按既定间隔重试。':'未取得有效解读。';
      }
    });
    if(!offlineBeforeLog&&!eventId)throw Error('无法记录简报请求，已停止发送。');
  }finally{
    if(eventId)await finishActivity(id,eventId,{status:outcome,details:scope+'\n'+note});
  }
}
export function runClose(id:string,manual:Trigger=false,valid=()=>true):Promise<void>{
  const existing=active.get(id);
  if(existing)return existing;
  const work=execute(id,manual,valid).catch(()=>{
    errorAt.set(id,Date.now());announce(id);
    throw Error('未完成本机收尾，请检查本机存储及当前资料后重试。');
  }).finally(()=>{active.delete(id);});
  active.set(id,work);
  return work;
}
export function startDailyClose(id:string,canRun=()=>true){
  let disposed=false;
  const check=()=>{
    if(disposed||!canRun()||Date.now()-(errorAt.get(id)||0)<300000)return;
    void runClose(id,false,()=>!disposed&&canRun()).catch(()=>{});
  };
  const delayed=window.setTimeout(check,8000);
  const timer=window.setInterval(check,60000);
  window.addEventListener('online',check);
  window.addEventListener('focus',check);
  return ()=>{disposed=true;window.clearTimeout(delayed);window.clearInterval(timer);
    window.removeEventListener('online',check);window.removeEventListener('focus',check);};
}
