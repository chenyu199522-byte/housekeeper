import {useEffect, useState} from 'react';
import {closeError} from '../services/dailyClose';
import {closeState, CLOSE_TIME_ZONE, DAILY_EVENT, type CloseStatus} from '../services/dailyCloseState';

const stamp = new Intl.DateTimeFormat('zh-CN', {
  timeZone:CLOSE_TIME_ZONE, month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false,
});
export const when = (ms:number|null|undefined) => ms == null || !Number.isFinite(ms) ? '—' : stamp.format(ms);
export const statusText: Record<CloseStatus,string> = {
  local:'本机已生成', sending:'正在解读', complete:'解读完成', open:'等待记录闭合',
  offline:'离线，已保留本机简报', noKey:'未连接，已保留本机简报',
  failed:'解读失败，已保留本机简报', limited:'已达调用上限，跳过解读',
  changed:'记录已更新，未重复解读', interrupted:'解读结果未确认，已停止重发', retry:'服务繁忙，等待重试',
};

export function useDailyBrief(id:string) {
  const [,refresh] = useState(0);
  useEffect(()=>{
    const update = (ev:Event) => {
      if ((ev as CustomEvent).detail===id) refresh(n=>n+1);
    };
    window.addEventListener(DAILY_EVENT,update);
    return ()=>window.removeEventListener(DAILY_EVENT,update);
  },[id]);
  try {
    return {state:closeState(id),error:closeError(id)?'上次生成失败，请检查本机存储。':''};
  } catch {
    return {state:null,error:'简报记录读取失败，自动任务已停止。'};
  }
}
