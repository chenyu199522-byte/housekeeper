import { applyTimeUsageAction, applyTimeUsageCorrection, getTimeUsageSummary, type TimeUsageState, type TimeUsageAction } from './ub-ledger/timeUsage';
import type { UBState } from './ub-ledger/state';
import {validDate} from './ub-ledger/state';
import {changeArrivalPlan, type ArrivalPlan} from './ub-ledger/arrivalPlan';

export const timeFields = ['departedAt','arrivedAt','sleptAt','wokeAt'] as const;
export const arrivalPlanActions = ['scheduleArrival','rescheduleArrival','cancelArrival'] as const;
export const isArrivalPlanAction = (action:string):action is typeof arrivalPlanActions[number] =>
  arrivalPlanActions.some(value=>value===action);
function publicPlan(plan?:ArrivalPlan) {
  if(!plan) return undefined;
  const {id,at,status,reason}=plan;
  return {id,at,status,...(reason && {reason})};
}
const fieldForAction = {depart:'departedAt',arrive:'arrivedAt',sleep:'sleptAt',wake:'wokeAt'} as const;
export const timerLabels = {departedAt:'出门',arrivedAt:'到家',sleptAt:'睡觉',wokeAt:'起床'} as const;
export function timeUsageStatus(usage?: TimeUsageState) {
  const {phase,session,rest,canWake,needsCorrection}=getTimeUsageSummary(usage);
  return {id:'current',phase,canWake,needsCorrection,sessionId:session?.id,restId:rest?.id,
    workDate:session?.workDate,departedAt:session?.departedAt,arrivedAt:session?.arrivedAt,
    sleptAt:rest?.sleptAt,wokeAt:rest?.wokeAt,arrivalPlan:publicPlan(session?.arrivalPlan)};
}

// Validate the wall clock before conversion. A bare repeated hour has two possible instants.
function parseInstant(text:string) {
  const match=/^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(text);
  if(!match || !validDate(match[1])) throw new Error('请输入有效的本地日期和时间。');
  const [,day,h,m,s='00',fraction='',zone='']=match;
  const value=new Date(day+'T'+h+':'+m+':'+s+fraction+zone);
  if(!Number.isFinite(+value)) throw new Error('时间无效。');
  if(!zone) {
    if(value.getHours()!==Number(h)||value.getMinutes()!==Number(m)) throw new Error('该本地时间因夏令时跳时而不存在。');
    const tomorrow=new Date(value);
    tomorrow.setDate(tomorrow.getDate()+1);
    const fold=tomorrow.getTimezoneOffset()-value.getTimezoneOffset();
    const later=new Date(+value+fold*60000);
    if(fold>0 && later.getHours()===value.getHours() && later.getMinutes()===value.getMinutes() && later.getDate()===value.getDate())
      throw new Error('这个本地时间出现两次，请指定 UTC 偏移。');
  }
  return value.toISOString();
}

function instant(text:string,now:string) {
  const at=parseInstant(text);
  if(Date.parse(at)>Date.parse(now)) throw new Error('实际计时时间不能在未来。');
  return at;
}

export function plannedArrivalInstant(text:string,now:string) {
  const at=parseInstant(text);
  if(!(Date.parse(at)>Date.parse(now))) throw new Error('预计回家时间须晚于当前时间。');
  return at;
}

export function assistantTimeChange(state:UBState, action:string, id:string, data:Record<string,any>, now:string, newPlanId?:string) {
  let usage:TimeUsageState;
  let recordId=id;
  if(action==='record') {
    const kind:TimeUsageAction=data.kind;
    const at=instant(data.at,now);
    const before=getTimeUsageSummary(state.timeUsage,new Date(at));
    if(kind==='depart' && before.phase==='sleeping') throw new Error('缺少实际起床时间。请提供起床时间，再与出门一起提交。');
    if(kind!=='depart' && (data.vehicleId!==undefined || data.platform!==undefined)) throw new Error('仅出门可以指定车辆、平台。');
    if(data.mode!==undefined && kind!=='wake') throw new Error('独立补记仅适用于起床。');
    usage=applyTimeUsageAction(state,kind,{at,independentWake:data.mode==='independent',vehicleId:data.vehicleId,platform:data.platform},()=>id);
    if(kind==='arrive' || (kind==='sleep' && before.phase==='home')) recordId=before.session.id;
    if(kind==='wake' && data.mode!=='independent' && before.phase==='sleeping') recordId=before.rest.id;
  } else if(isArrivalPlanAction(action)) {
    if(!newPlanId) throw new Error('缺少预计回家的批次编号。');
    const at=action==='cancelArrival' ? undefined : plannedArrivalInstant(data.at,now);
    usage=changeArrivalPlan(state,id,action,{at,planId:data.planId},now,newPlanId);
  } else if(action==='update') {
    const patch=Object.fromEntries(Object.entries(data).map(([key,value])=>[key,instant(value,now)]));
    usage=applyTimeUsageCorrection(state,id,patch);
  } else throw new Error('不支持的时间使用操作。');
  const record=usage.sessions.find(r=>r.id===recordId) ?? usage.rests?.find(r=>r.id===recordId);
  if(!record) throw new Error('无法定位保存后的时间记录。');
  const fields = action==='record' ? [fieldForAction[data.kind as TimeUsageAction]] : timeFields.filter(k=>Object.hasOwn(data,k));
  const times = Object.fromEntries(fields.map(k=>[k,record[k]]));
  const previous = state.timeUsage?.sessions.find(r=>r.id===recordId) ?? state.timeUsage?.rests?.find(r=>r.id===recordId);
  // The binding and creation timestamp are internal. Plans are never actual timer events.
  const priorPlan=publicPlan(previous && 'arrivalPlan' in previous ? previous.arrivalPlan : undefined);
  const plan=publicPlan('arrivalPlan' in record ? record.arrivalPlan : undefined);
  const changedPlan:{arrivalPlan?:ReturnType<typeof publicPlan>}=plan ? {arrivalPlan:plan} : {};
  const before = {phase:getTimeUsageSummary(state.timeUsage).phase,...(priorPlan && {arrivalPlan:priorPlan}),
    times:Object.fromEntries(fields.map(k=>[k,previous?.[k] ?? null]))};
  const after = {phase:getTimeUsageSummary(usage).phase,times,...changedPlan};
  return {usage, result:{action:action==='record'?data.kind:action,record:{...record,...changedPlan},...changedPlan,times,phase:after.phase,before,after}};
}

const local=(value:string|null)=>value ? new Date(value).toLocaleString('zh-CN',{hour12:false}) : '未记录';
export function describeTimerStep(step:ReturnType<typeof assistantTimeChange>['result']) {
  if(isArrivalPlanAction(step.action) && step.arrivalPlan) {
    const at=local(step.arrivalPlan.at);
    if(step.action==='cancelArrival') return '已取消预计回家 '+at;
    const previous=step.action==='rescheduleArrival' && step.before?.arrivalPlan;
    return '预计回家 '+(previous ? local(previous.at)+' → ' : '')+at+' · 待执行';
  }
  return describeTimerChange(step.times,step.action==='update'?step.before?.times:undefined);
}

export function describeTimerChange(times:Record<string,string>,before?:Record<string,string|null>) {
  return Object.entries(times).map(([field,value])=>{
    const earlier=before && Object.hasOwn(before,field) ? local(before[field])+' → ' : '';
    return timerLabels[field]+' '+earlier+local(value);
  }).join('、');
}
