import React,{useEffect,useState} from 'react';
import type {BankImportState} from '../services/bankImportState';
import {bankRunStatus, BANK_RUN_EVENT,type BankFileStatus} from '../services/bankRunStatus';

const labels={unavailable:'暂时无法读取',paused:'已暂停',processing:'处理中',failed:'扫描失败',queued:'等待处理',
  retryable:'等待重试',rejected:'文件待检查',interrupted:'等待恢复',unverified:'回执待核实',committed:'已保存',idle:'等待收件'};
const when=(at:string|null)=>at?<time dateTime={at}>{new Date(at).toLocaleString('zh-CN',{hour12:false})}</time>:'暂无记录';

export function BankOperationStatus({userId,state,onPath}:{key?:string;userId:string;state:BankImportState;onPath:(path:string)=>void}) {
  const [file,setFile]=useState<BankFileStatus>(),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
  const [offline,setOffline]=useState(navigator.onLine===false),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const network=()=>setOffline(navigator.onLine===false);
    const progress=(e:Event)=>{
      const detail=(e as CustomEvent).detail;
      if(detail?.userId!==userId)return;
      if(typeof detail.failed==='boolean')setFailed(detail.failed);
      setRevision(n=>n+1);
    };
    window.addEventListener(BANK_RUN_EVENT,progress);
    window.addEventListener('online',network);window.addEventListener('offline',network);
    return ()=>{window.removeEventListener(BANK_RUN_EVENT,progress);window.removeEventListener('online',network);window.removeEventListener('offline',network);};
  },[userId]);
  useEffect(()=>{
    let live=true;
    const read=async()=>{
      try{
        const current=await window.katanos?.bankImportStatus?.();
        if(live){setFile(current);if(current?.root)onPath(current.root);}
      }catch{if(live)setFile(undefined);}
      finally{if(live)setLoading(false);}
    };
    void read();return ()=>{live=false;};
  },[revision,userId,onPath]);
  const run=bankRunStatus(state,file,!offline,failed);
  return <section className="bank-run" aria-label="本机导入状态">
    <div><strong>本机导入 · {loading?'读取中':labels[run.status]}</strong>
      <button type="button" className="bank-batch-toggle" disabled={loading}
        onClick={()=>{setLoading(true);setRevision(n=>n+1);}}>刷新状态</button></div>
    {!loading&&<>
      <dl>
        <div><dt>最近尝试</dt><dd>{when(run.lastAttemptAt)}</dd></div>
        <div><dt>上次成功保存</dt><dd>{when(run.lastSuccessAt)}</dd></div>
        <div><dt>来源抓取时间</dt><dd>{when(run.sourceFetchedAt)}</dd></div>
      </dl>
      <small>{run.problem&&run.problem+'。'}{run.nextStep}</small>
      {run.lastSuccessStatus==='needs_review'&&<small>上次已保存的批次当时仍有待核对或待入账项。</small>}
      {run.historyIncomplete&&<small>部分作业或回执无法核实，仅显示可验证的记录。</small>}
      <small>{offline?'设备离线，已有的本机文件仍可处理。':'银行连接状态由来源方提供。'}{run.waiting!=null&&' 待接收 '+run.waiting+' · 已接收待收尾 '+run.claimed}</small>
    </>}
  </section>;
}
