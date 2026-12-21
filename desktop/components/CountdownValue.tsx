import React from 'react';
import type {BoardCountdown} from '../types';
import {DAY,monthDay,targetTime} from '../services/boardCountdown';
import {useCountdownTick} from './useCountdownClock';
export {useOccurrenceClock} from './useCountdownClock';

export const formats=['秒','分','时','天','时分秒','天时分秒','周','年月天','百分率'];
export default function CountdownValue({entry,format,day,end}:{entry:BoardCountdown;format:string;day:Date;end:Date}){
    const precise=['秒','分','时','时分秒','天时分秒','百分率'].includes(format);
    const start=day;
    const until=precise ? +targetTime(end,entry.time) : 0;
    const from=format==='百分率' ? +new Date((entry.progressStart||entry.date)+'T00:00:00') : 0;
    const allDayToday=!entry.time && +end===+day && format!=='百分率';
    const value=useCountdownTick(precise && !allDayToday && Number.isFinite(until), now=>{
        if(format==='百分率')return until<=from?(now>=until?100:0):Math.min(100,Math.max(0,Math.floor(100*(now-from)/(until-from))));
        const seconds=Math.trunc((until-now)/1000);
        if(format!=='分' && format!=='时')return seconds;
        // Preserve the overdue sign while updating only when the displayed whole unit changes.
        const unit=format==='分'?60:3600;
        const whole=Math.floor(Math.abs(seconds)/unit)*unit;
        return seconds<0?-Math.max(1,whole):whole;
    });
    if(!Number.isFinite(+end)||!Number.isFinite(until)||!Number.isFinite(from))return <>—</>;
    if(format==='百分率')return <>{value}<small>%</small></>;
    let past=end<start,parts:[number,string][];
    if(precise){
        if(allDayToday)return <>今天</>;
        const delta=value;
        past=delta<0;
        const s=Math.abs(delta),h=Math.floor(s/3600);
        if(format==='秒')parts=[[s,'秒']];
        else if(format==='分')parts=[[Math.floor(s/60),'分']];
        else if(format==='时')parts=[[h,'时']];
        else{
            parts=format==='天时分秒'?[[Math.floor(h/24),'天'],[h%24,'时']]:[[h,'时']];
            parts.push([Math.floor(s/60)%60,'分'],[s%60,'秒']);
            while(parts.length>1 && parts[0][0]===0)parts.shift();
        }
    }else{
        if(+start===+end)return <>今天</>;
        const [a,b]=past?[end,start]:[start,end],days=Math.round((+b-+a)/DAY);
        if(format==='总天数'||format==='天')parts=[[days,'天']];
        else if(format==='周')parts=[[Math.round(days*10/7)/10,'周']];
        else if(format==='周和天')parts=[[Math.floor(days/7),'周'],[days%7,'天']];
        else{
            const y=a.getUTCFullYear(),m=a.getUTCMonth(),d=a.getUTCDate();
            let months=(b.getUTCFullYear()-y)*12+b.getUTCMonth()-m;
            if(monthDay(y,m+months,d)>b)months--;
            parts=[[Math.floor(months/12),'年'],[months%12,'月'],[Math.round((+b-+monthDay(y,m+months,d))/DAY),'天']];
        }
        parts=parts.filter(([n])=>n>0);
    }
    return <>{past&&<small>已过 </small>}{parts.map(([n,u])=><React.Fragment key={u}>{n}<small>{u}</small></React.Fragment>)}</>;
}
