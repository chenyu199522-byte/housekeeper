import React, {useEffect, useRef, useState} from 'react';
import {Newspaper} from 'lucide-react';
import type {User} from '../types';
import {runClose,setClosePolicy} from '../services/dailyClose';
import {closeTiming,closeUsage,type ClosePolicy} from '../services/dailyCloseState';
import {isEncryptedSecret} from '../services/secrets';
import {useDailyBrief, statusText, when} from './useDailyBrief';
import LoginStart from './LoginStart';
import CalendarPopover from './CalendarPopover';
import './daily-brief.css';

export default function DailySettings({user}:{user:User;key?:string}) {
  const {state,error}=useDailyBrief(user.id);
  const [now,setNow]=useState(()=>new Date());
  const [busy,setBusy]=useState(false), [issue,setIssue]=useState('');
  const writing=useRef(false);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(new Date()),30000);
    return ()=>window.clearInterval(timer);
  },[]);
  if(!state)return <p role="alert">{error}</p>;
  const p=state.policy, row=state.rows[0];
  const clock=closeTiming(state,now), usage=closeUsage(state,now);
  const configured=isEncryptedSecret(user.apiKey)&&!!window.katanos?.generateAI;
  const change=async(patch:Partial<ClosePolicy>)=>{
    if(writing.current)return;
    writing.current=true;setBusy(true);setIssue('');
    try {await setClosePolicy(user.id,{...p,...patch});}
    catch {setIssue('设置没有保存，请检查本机存储后重试。');}
    finally {writing.current=false;setBusy(false);setNow(new Date());}
  };
  const update=async()=>{
    if(busy||row?.status==='sending')return;
    setBusy(true);setIssue('');
    try {await runClose(user.id,true);}
    catch {setIssue('本次汇总未完成，原有记录仍可查看。');}
    finally {setBusy(false);setNow(new Date());}
  };
  const count=(key:'perDay'|'perMonth',label:string,max:number)=>
    <label>{label}<select value={p[key]} disabled={busy} onChange={e=>void change({[key]:Number(e.target.value)})}>
      {Array.from({length:max},(_,i)=><option key={i} value={i+1}>{i+1} 次</option>)}
    </select></label>;
  return <section className="brief-settings" aria-label="每日简报设置">
    <div className="brief-row">
      <h3><Newspaper aria-hidden size={18}/>每日简报</h3>
      {p.enabled?<button type="button" className="brief-control" disabled={writing.current} onClick={()=>void change({enabled:false,online:false})}>一键暂停</button>:<span className="brief-muted">自动运行已关闭</span>}
    </div>
    <p className="brief-muted">下列选项即时生效。简报只读，按洛杉矶时间汇总前一天。</p>
    <div className="brief-row brief-section">
      <label><input type="checkbox" role="switch" checked={p.enabled} aria-disabled={writing.current}
        onChange={e=>void change(e.target.checked?{enabled:true}:{enabled:false,online:false})}/>本机生成</label>
      <div className="brief-row"><span>每天</span>
        <CalendarPopover kind="hour" lang="zh" placeholder="每天生成时间" allowClear={false}
          inputClassName="hk-wheel-date-trigger" disabled={busy} value={String(p.hour).padStart(2,'0') + ':00'}
          onChange={time => void change({hour:Number(time.slice(0,2))})}/>
      </div>
    </div>
    <p className="brief-muted">只在个人管家运行时执行，重新打开后只补最近一期。</p>
    <div className="brief-row brief-section">
      <label><input type="checkbox" role="switch" checked={p.online} aria-disabled={writing.current} disabled={!p.enabled||(!configured&&!p.online)}
        onChange={e=>void change({online:e.target.checked})}/>联网解读</label>
      <span className="brief-muted">{p.online?(configured?'已授权':'需重新保存密钥'):!p.enabled?'需先开启本机生成':!configured?'请先保存加密密钥':'未授权'}</span>
    </div>
    <p className="brief-muted">开启后向 OpenAI 发送时长、收支汇总及待处理数量，不发送日记、商家、账户或位置。失败时保留本机简报。</p>
    <details className="brief-details">
      <summary>调用预算 · 今日 {usage.today}/{p.perDay} 次 · 本月 {usage.month}/{p.perMonth} 次</summary>
      <div className="brief-row">{count('perDay','每天上限',3)}{count('perMonth','每月上限',93)}</div>
      <p className="brief-muted">仅统计简报请求，重试也计数。每次摘要最多 1,024 个字符，回复上限 384 个 token。费用以服务商账单为准。</p>
    </details>
    <div className="brief-status">
      <div className="brief-row">
        <span role="status">{row?statusText[row.status]:'尚未生成'}</span>
        <button type="button" className="brief-control" aria-disabled={busy||row?.status==='sending'} onClick={update}>
          {busy?'处理中…':p.online?'汇总并解读昨天':'本机汇总昨天'}
        </button>
      </div>
      <dl className="brief-list">
        <div><dt>上次本机汇总</dt><dd>{when(clock.lastLocalAt)}</dd></div>
        <div><dt>下次运行</dt><dd>{clock.nextAt?when(clock.nextAt):'已暂停'}</dd></div>
        {(p.online||clock.lastAttemptAt!=null)&&<>
          <div><dt>上次联网尝试</dt><dd>{when(clock.lastAttemptAt)}</dd></div>
          <div><dt>上次解读成功</dt><dd>{when(clock.lastSuccessAt)}</dd></div>
        </>}
      </dl>
    </div>
    {(error||issue)&&<p role="alert">{issue||error}</p>}
    <div className="brief-section"><LoginStart/></div>
  </section>;
}
