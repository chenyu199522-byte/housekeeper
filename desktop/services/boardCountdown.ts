import type {BoardCountdown} from '../types';

export const DAY = 86400000;
export const asDay = (y:number,m:number,d:number) => new Date(Date.UTC(y,m,d));
export const localDay = (d=new Date()) => asDay(d.getFullYear(),d.getMonth(),d.getDate());
export const isoDay = (d:Date) => d.toISOString().slice(0,10);
export const monthDay = (y:number,m:number,d:number) => asDay(y,m,Math.min(d,asDay(y,m+1,0).getUTCDate()));
export function targetTime(date:Date,time:string) {
    const [h,m]=(time||'00:00').split(':').map(Number);
    return new Date(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate(),h,m);
}
let formatter: Intl.DateTimeFormat | undefined;
let chinese: Intl.DateTimeFormat | undefined;
export function dateLabel(d: Date, lunar = false) {
    if (!Number.isFinite(+d)) return '—';
    if (!lunar) return isoDay(d).replaceAll('-', '.');
    chinese ??= new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
    return '农历 ' + chinese.format(d);
}
export function lunarParts(d:Date){
    formatter ??= new Intl.DateTimeFormat('en-u-ca-chinese',{year:'numeric',month:'numeric',day:'numeric',timeZone:'UTC'});
    const p=Object.fromEntries(formatter.formatToParts(d).map(v=>[v.type,v.value]));
    return {year:Number(p.relatedYear),month:p.month,day:Number(p.day)};
}
/** A recurring event with a time stays due for its target second, then rolls forward. */
export function nextOccurrence(entry: BoardCountdown, now: Date, today = localDay(now)): Date {
    const occurrence = nextDate(entry, today);
    if (entry.repeat === 'once' || !entry.time || +occurrence !== +today) return occurrence;
    return +now < +targetTime(occurrence, entry.time) + 1000
        ? occurrence
        : nextDate(entry, new Date(+today + DAY));
}
type LunarMonth={month:string;start:number;length:number};
const cache=new Map<number,LunarMonth[]>();
export function lunarMonths(year:number){
    const cached=cache.get(year);if(cached)return cached;
    let start=+asDay(year,0,1);
    start-=(lunarParts(new Date(start)).day-1)*DAY;
    const months:LunarMonth[]=[];
    for(let i=0;i<18;i++){
        const part=lunarParts(new Date(start));
        if(part.year>year)break;
        const length=lunarParts(new Date(start+29*DAY)).day===1?29:30;
        if(part.year===year)months.push({month:part.month,start,length});
        start+=length*DAY;
    }
    cache.set(year,months);return months;
}
export const lunarMonthName=(m:string)=>(m.endsWith('bis')?'闰':'')+['正','二','三','四','五','六','七','八','九','十','冬','腊'][parseInt(m)-1]+'月';
export const lunarDayName=(n:number)=>n===10?'初十':n===20?'二十':n===30?'三十':['初','十','廿'][Math.floor(n/10)]+'一二三四五六七八九'[n%10-1];
export const inLunarMonth=(m:LunarMonth,d:number)=>new Date(m.start+(Math.min(d,m.length)-1)*DAY);
export function nextDate(e:BoardCountdown,start:Date):Date{
    const base=new Date(e.date+'T00:00:00Z');
    if(!Number.isFinite(+base)||base>=start||e.repeat==='once')return base;
    const unit=e.repeat==='custom'?(e.intervalUnit??'daily'):e.repeat;
    const every=e.repeat==='custom'?Math.max(1,Math.min(999,Math.floor(e.interval||1))):1;
    if(unit==='daily'||unit==='weekly'){
        const step=every*(unit==='weekly'?7:1)*DAY;
        return new Date(+base+Math.ceil((+start-+base)/step)*step);
    }
    if(e.calendar==='lunar'){
        const a=lunarParts(base),b=lunarParts(start);
        if(unit==='yearly'){
            const annual=(year:number)=>{
                const months=lunarMonths(year);
                return inLunarMonth(months.find(v=>v.month===a.month)??months.find(v=>parseInt(v.month)===parseInt(a.month))!,a.day);
            };
            const year=a.year+Math.floor((b.year-a.year)/every)*every;
            const cur=annual(year);return cur>=start?cur:annual(year+every);
        }
        let offset=0;
        for(let year=every===1?b.year:a.year;;year++){
            for(const m of lunarMonths(year)){
                if(m.start<+base-(a.day-1)*DAY)continue;
                if(offset++%every!==0)continue;
                const d=inLunarMonth(m,a.day);if(d>=start)return d;
            }
        }
    }
    const month=base.getUTCMonth(),year=base.getUTCFullYear(),day=base.getUTCDate(),stride=every*(unit==='yearly'?12:1);
    const delta=(start.getUTCFullYear()-year)*12+start.getUTCMonth()-month;
    const m=month+Math.floor(delta/stride)*stride,cur=monthDay(year,m,day);
    return cur>=start?cur:monthDay(year,m+stride,day);
}
export function dueCountdown(entry:BoardCountdown,now:Date){
    const rule=entry.alert;if(!rule||!entry.date)return;
    const today=localDay(now), lead=rule.daysBefore*DAY;
    for(const offset of [-DAY,0]){
        const date=nextDate(entry,new Date(+today+lead+offset));
        const due=targetTime(new Date(+date-lead),rule.time);
        const elapsed=+now-+due,slot=Math.floor(elapsed/600000);
        if(elapsed>=0 && slot<rule.count && elapsed-slot*600000<60000)
            return {key:[entry.id,isoDay(date),rule.daysBefore,rule.time,slot].join('/'),date};
    }
}
