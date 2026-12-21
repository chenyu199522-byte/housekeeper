import React, {useState} from 'react';
import {Newspaper, ChevronRight} from 'lucide-react';
import type {User} from '../types';
import type {DailyClose} from '../services/dailyCloseState';
import {runClose} from '../services/dailyClose';
import {Button,Modal} from './ub/UI';
import {useDailyBrief, statusText, when} from './useDailyBrief';
import './daily-brief.css';

const usd=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'USD',currencyDisplay:'narrowSymbol'});
const money=(v:number|null)=>v===null?'—':usd.format(v);
const duration=(n:number|null)=>n===null?'—':Math.floor(n/60)+' 小时'+(n%60?' '+n%60+' 分钟':'');
const drive:Record<string,string>={folderSaved:'已写入文件夹',folderFailed:'写入文件夹失败',folderScheduled:'已设置定时备份',paused:'已暂停',none:'未上传',waiting:'等待上传',failed:'上传失败',unverified:'未获云端确认',verified:'云端已验证'};

function RecordView({row}:{row:DailyClose}) {
  const covered=row.workMinutes+row.homeMinutes+row.sleepMinutes;
  return <>
    <dl className="brief-values">
      <div><dt>税前工作净收入</dt><dd>{money(row.net)}</dd></div>
      <div><dt>已记生活开销</dt><dd>{money(row.living)}</dd></div>
      <div><dt>在家清醒</dt><dd>{covered?duration(row.homeMinutes):'—'}</dd></div>
    </dl>
    {row.open?<p className="brief-hint">跨夜记录尚未闭合，以上为暂计。补齐后可重新汇总。</p>:
      !!row.warnings&&<p className="brief-hint">部分记录不完整。空缺表示没有足够数据。</p>}
    {row.status==='complete'&&row.note&&<section className="brief-note"><h3>联网解读</h3><p>{row.note}</p></section>}
    <p className="brief-stamp" role="status">{statusText[row.status]??'状态未知'} · {when(Date.parse(row.checkedAt))} 汇总</p>
    <details className="brief-details">
      <summary>时间与收尾明细</summary>
      <dl className="brief-list">
        <div><dt>出门在外</dt><dd>{covered?duration(row.workMinutes):'—'}</dd></div>
        <div><dt>睡眠</dt><dd>{covered?duration(row.sleepMinutes):'—'}</dd></div>
        <div><dt>{row.open?'尚未结算的时段':'未记录'}</dt><dd>{duration(row.unknownMinutes)}</dd></div>
        <div><dt>净时薪</dt><dd>{money(row.hourly)}</dd></div>
        <div><dt>生活开销折合工时</dt><dd>{duration(row.livingMinutes)}</dd></div>
        <div><dt>银行待核对 · 汇总时存量</dt><dd>{row.review} 笔</dd></div>
        <div><dt>待入账 · 汇总时存量</dt><dd>{row.pending} 笔</dd></div>
        <div><dt>备份 · 汇总时状态</dt><dd>{drive[row.backup]??'未知'}</dd></div>
      </dl>
    </details>
  </>;
}

export default function DailyBrief({user}:{user:User;key?:string}) {
  const [open,setOpen]=useState(false),[date,setDate]=useState('');
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const {state,error}=useDailyBrief(user.id);
  const latest=state?.rows[0], row=state?.rows.find(r=>r.date===date)??latest;
  const refresh=async()=>{
    if(busy||!state||latest?.status==='sending')return;
    setBusy(true);setFailed(false);
    try {await runClose(user.id,'local');setDate('');}
    catch {setFailed(true);}
    finally {setBusy(false);}
  };
  return <>
    <button type="button" className="brief-entry" aria-haspopup="dialog" onClick={()=>{setDate('');setOpen(true);}}>
      <Newspaper aria-hidden size={16}/>每日简报
      <span>{error?'请检查':latest?latest.date.slice(5).replace('-','/')+' · '+statusText[latest.status]:state?.policy.enabled?'等待首次汇总':'尚未生成'}</span>
      <ChevronRight aria-hidden size={15}/>
    </button>
    {open&&<Modal title="每日简报" onClose={()=>setOpen(false)}>
      <section className="brief-view">
        {row&&<div className="brief-row">
          <label>历史简报
            <select aria-label="历史简报" value={row.date} onChange={e=>setDate(e.target.value)}>
              {state?.rows.map(r=><option key={r.date} value={r.date}>{r.date}{r===latest?' · 最近':''}</option>)}
            </select>
          </label>
          <span className="brief-muted">保留最近 31 份</span>
        </div>}
        {row?<RecordView row={row}/>:!error&&<div className="brief-empty">
          <h3>昨天的时间和收支</h3>
          <p>先在本机汇总一次，看看工作净收入、生活开销和在家清醒时间。无需联网。</p>
        </div>}
        {(error||failed)&&<p role="alert">{error||'汇总失败，请稍后重试。'}</p>}
        <div className="brief-row brief-foot">
          <span className="brief-muted">{state?.policy.enabled?'每日自动汇总已开启':'自动汇总可在「设置 → 系统」开启'} · 洛杉矶时间</span>
          <Button disabled={!state} aria-disabled={busy||latest?.status==='sending'} onClick={refresh}>{busy?'正在汇总…':'本机汇总昨天'}</Button>
        </div>
      </section>
    </Modal>}
  </>;
}
