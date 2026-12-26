import { formatWorkTime } from './calculations'
import { platformIncomeOf } from './income'
import type { DailyDraft, DailyRecord, RideSegment } from './types'

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const at = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3))
function check(ok: unknown, msg: string): asserts ok { if (!ok) throw Error(msg) }
function lengthOf(start: string, end: string) {
  check(typeof start === 'string' && typeof end === 'string' && clock.test(start) && clock.test(end) && start !== end,
    '行程时段需要明确的起止时刻 / Enter distinct HH:mm times')
  return (at(end) - at(start) + 1440) % 1440
}

export function checkRideSegments(row: DailyRecord) {
  const segments=row.rideSegments
  if (segments===undefined) return
  check(Array.isArray(segments) && segments.length>0 && segments.length<=1440, '平台分段记录无效')
  const seen=new Set<string>()
  let sum=0, minutes=0, through=0
  for (const s of segments) {
    check(s && typeof s.id==='string' && /^[\w.:-]{1,180}$/.test(s.id) && !seen.has(s.id) &&
      Object.keys(s).every(k=>['id','start','end','minutes','amountCents'].includes(k)) &&
      Number.isSafeInteger(s.amountCents) && s.amountCents>=0 && Number.isInteger(s.minutes) &&
      s.minutes>0 && s.minutes<1440, '请核对平台分段、来源和金额')
    const wall=lengthOf(s.start,s.end)
    check(at(s.start)>=through,'同平台行程时段重复，请核对原记录 / Overlapping sessions')
    through=at(s.start)+wall
    seen.add(s.id)
    sum+=s.amountCents
    minutes+=s.minutes
  }
  check(!row.isRestDay && !row.departureTime && !row.arrivalTime && row.weeklyCumulative===undefined &&
    row.weeklyDriverBalance===undefined && minutes===row.workMinutes && minutes<1440 &&
    Number.isSafeInteger(sum) && sum===Math.round(platformIncomeOf(row)*100),
    '分段与平台日报不符。请修改对应时段，不能直接覆盖总额 / Review the session totals')
}

type SessionInput = { start:string;end:string;amountCents:number;minutes?:number;replaceId?:string;previous?:RideSegment }
export function rideDraft(input:SessionInput, id:string, data:Partial<DailyDraft>, old?:DailyRecord) {
  check(input && typeof input==='object' && Object.keys(input).every(k=>['start','end','amountCents','minutes','replaceId','previous'].includes(k))
    && Object.keys(data).every(k=>['platform','date','segment','vehicleId'].includes(k)), '分时段登记不能同时修改其他日报信息')
  check(!old || !old.isRestDay && old.weeklyCumulative===undefined && old.weeklyDriverBalance===undefined,
    '周累计、司机余额或休息日需单独核对，未追加行程')
  const wall=lengthOf(input.start,input.end)
  const day=String(data.date)
  const begin=new Date(day+'T'+input.start+':00')
  const finish=new Date(day+'T'+input.end+':00')
  if (input.end<input.start) finish.setDate(finish.getDate()+1)
  check(input.minutes!==undefined || (finish.getTime()-begin.getTime()===wall*60000 &&
    begin.getHours()*60+begin.getMinutes()===at(input.start) && finish.getHours()*60+finish.getMinutes()===at(input.end) &&
    ![begin,finish].some(d=>d.getTimezoneOffset()!==new Date(d.getTime()+3600000).getTimezoneOffset())),
    '时钟变化，请提供实际净分钟 / Specify actual minutes')
  const minutes=input.minutes??wall
  // An ambiguous fall-back end can be its second occurrence. Never allow
  // more net time than the longest actual window on that date.
  const later = new Date(finish.getTime()+3600000)
  const extra = later.getHours()===finish.getHours() && later.getMinutes()===finish.getMinutes()?60:0
  check(begin.getHours()*60+begin.getMinutes()===at(input.start) &&
    finish.getHours()*60+finish.getMinutes()===at(input.end) &&
    minutes <= (finish.getTime()-begin.getTime())/60000+extra,
    '时间不存在或净分钟超过实际时段，请核对 / Invalid local time or net duration exceeds the window')
  check(Number.isInteger(minutes) && minutes>0 && minutes<1440 && Number.isSafeInteger(input.amountCents) && input.amountCents>=0,
    '请核对平台金额和实际净分钟')
  const segments: RideSegment[] = [...(old?.rideSegments||[])]
  if (old && !segments.length) {
    check(old.departureTime && old.arrivalTime && old.workMinutes>0, '原日报只有总数，请先核对已有时段，避免重复收入')
    segments.push({id:'original:'+old.id,start:old.departureTime,end:old.arrivalTime,
      minutes:old.workMinutes,amountCents:Math.round(platformIncomeOf(old)*100)})
  }
  if (input.replaceId!==undefined) {
    const current=segments.find(s=>s.id===input.replaceId)
    const prev=input.previous
    check(current && prev && prev.id===current.id && prev.amountCents===current.amountCents &&
      prev.start===current.start && prev.end===current.end && prev.minutes===current.minutes,
      '原时段已变化，请读回后再更正 / Check the original session')
    segments.splice(segments.indexOf(current),1)
    id=current.id
  } else check(input.previous===undefined,'请同时指定原时段 ID')
  segments.push({id,start:input.start,end:input.end,minutes,amountCents:input.amountCents})
  segments.sort((a,b)=>at(a.start)-at(b.start))
  return {date:data.date,platform:data.platform,vehicleId:old?.vehicleId??data.vehicleId,
    totalIncome:segments.reduce((n,s)=>n+s.amountCents,0)/100,rideSegments:segments,
    workTimeManuallyAdjusted:true,workTime:formatWorkTime(segments.reduce((n,s)=>n+s.minutes,0)),departureTime:'',arrivalTime:''}
}
