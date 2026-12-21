import {storageGetRaw} from './storage';
import {validDate} from './localDate';

export type ClosePolicy={
  enabled:boolean; hour:number; online:boolean; perDay:number; perMonth:number;
};
export const initialPolicy:ClosePolicy={enabled:false,hour:9,online:false,perDay:1,perMonth:31};
export type CloseStatus='local'|'open'|'offline'|'sending'|'complete'|'limited'|'interrupted'|'failed'|'noKey'|'changed'|'retry';
export interface DailyNumbers {
  open:boolean; workMinutes:number; homeMinutes:number; sleepMinutes:number; unknownMinutes:number;
  net:number|null; living:number|null; hourly:number|null; livingMinutes:number|null; currency:string;
  pending:number; review:number; warnings:number; backup:string;
}
export interface DailyClose extends DailyNumbers {
  task:'dailyClose'; id:string; date:string; status:CloseStatus; checkedAt:string; note?:string;
  token?:string; attemptedAt?:number; nextAttempt?:number; attempts:number;
}
export type CloseState={
  version:1;policy:ClosePolicy;rows:DailyClose[];attempts:number[];revision:number;
  enabledOn?:string;lastSuccessAt?:number;
};
export const closeKey=(id:string)=>'housekeeper_daily_v1:'+id;
export const DAILY_EVENT='katanos:daily-close';
export const CLOSE_TIME_ZONE='America/Los_Angeles';
const businessClock=new Intl.DateTimeFormat('en-US',{
  timeZone:CLOSE_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',
});
function localHour(date:Date){
  const p=Object.fromEntries(businessClock.formatToParts(date).map(part=>[part.type,part.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour;
}
export function closeDate(date=new Date()){return localHour(date).slice(0,10);}
export function shiftCloseDate(day:string,days:number){
  return new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
}

// Find the first real hour at or after a Los Angeles wall time. In spring 02:00
// moves to 03:00, and in autumn only the first occurrence of 01:00 is due.
export function closeHour(day:string,hour=0){
  const target=day+'T'+String(hour).padStart(2,'0');
  const base=Date.parse(day+'T00:00:00Z');
  let lo=hour,hi=hour+24;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(localHour(new Date(base+mid*3600000))<target)lo=mid+1;
    else hi=mid;
  }
  return base+lo*3600000;
}

// One most recent scheduled slot, even if the computer was off for several days.
// Never backfill a slot from before the user enabled the task.
export function closeSchedule(state:CloseState,now:Date){
  const {hour,enabled}=state.policy;
  if(!enabled)return {date:null,nextAt:null};
  const today=closeDate(now);
  const before=now.getTime()<closeHour(today,hour);
  const slot=before?shiftCloseDate(today,-1):today;
  const target=shiftCloseDate(slot,-1);
  const date=(state.enabledOn&&slot<state.enabledOn)||state.rows.some(r=>r.date>target)?null:target;
  return {date,nextAt:closeHour(shiftCloseDate(slot,1),hour)};
}

export function closeTiming(state:CloseState,now=new Date()){
  const {date,nextAt}=closeSchedule(state,now);
  const target=state.rows.find(r=>r.date===date);
  let next=nextAt;
  if(date&&nextAt){
    if(!target)next=now.getTime();
    else if(target.nextAttempt&&(target.status==='open'||target.status==='retry'&&state.policy.online))
      next=Math.min(nextAt,Math.max(now.getTime(),target.nextAttempt));
  }
  return {
    lastAttemptAt:state.attempts.at(-1)??null,lastSuccessAt:state.lastSuccessAt??null,nextAt:next,
    lastLocalAt:state.rows.length?Date.parse(state.rows[0].checkedAt):null,
  };
}

export function validPolicy(p:ClosePolicy){
  return !!p&&typeof p.enabled==='boolean'&&typeof p.online==='boolean'&&
    Number.isInteger(p.hour)&&p.hour>=0&&p.hour<24&&Number.isInteger(p.perDay)&&p.perDay>=1&&p.perDay<=3&&
    Number.isInteger(p.perMonth)&&p.perMonth>=1&&p.perMonth<=93;
}
export function closeState(userId:string):CloseState{
  const raw=storageGetRaw(closeKey(userId));
  if(raw===null)return {version:1,policy:{...initialPolicy},rows:[],attempts:[],revision:0};
  try{
    const data:CloseState=JSON.parse(raw);
    if(data.version===1&&validPolicy(data.policy)&&Number.isSafeInteger(data.revision)&&data.revision>=0&&
      (data.enabledOn===undefined||validDate(data.enabledOn))&&
      (data.lastSuccessAt===undefined||Number.isSafeInteger(data.lastSuccessAt))&&
      Array.isArray(data.attempts)&&data.attempts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000)&&
      Array.isArray(data.rows)&&data.rows.length<=31&&data.rows.every(r=>r?.id===r.date&&validDate(r.date)&&
        (r.task===undefined||r.task==='dailyClose')&&(r.open===undefined||typeof r.open==='boolean')&&
        Number.isFinite(Date.parse(r.checkedAt))&&Number.isInteger(r.attempts)&&r.attempts>=0)&&
      new Set(data.rows.map(r=>r.date)).size===data.rows.length){
      for(const row of data.rows){row.task='dailyClose';row.open??=false;}
      return data;
    }
  }catch{ /* Corrupt limits must not silently grant another request. */ }
  throw Error('本机收尾记录无法读取，自动任务已停止。');
}

// Restore never imports this device's permission, and invalidates pending completions.
// Keep the spent request slots even if the records were restored to an earlier date.
export function resetCloseOnRestore(id:string):[string,string][]{
  const key=closeKey(id);
  if(storageGetRaw(key)===null)return [];
  const s=closeState(id);
  return [[key,JSON.stringify({version:1,attempts:s.attempts,rows:[],policy:{...initialPolicy},revision:s.revision+1})]];
}
export function closeUsage(state:CloseState,now:Date){
  let today=0,month=0;
  const day=closeDate(now);
  for(const t of state.attempts){
    const d=closeDate(new Date(t));
    if(d.slice(0,7)===day.slice(0,7))month++;
    if(d===day)today++;
  }
  return {today,month};
}
