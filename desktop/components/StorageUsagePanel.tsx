import React, {useEffect, useState} from 'react';

type Stats = Awaited<ReturnType<NonNullable<NonNullable<Window['katanos']>['storageStats']>>>;
function size(bytes:number) {
  if (bytes < 1000) return bytes+' B';
  if (bytes < 1e6) return (bytes/1000).toFixed(1)+' KB';
  return (bytes/1e6).toFixed(2)+' MB';
}
const phase = {
  waiting:'等待空闲时整理历史备份', working:'正在整理历史备份',
  done:'本次备份整理已完成', attention:'部分备份未能整理，已保留原文件',
};

export default function StorageUsagePanel() {
  const load=window.katanos?.storageStats;
  const [data,setData]=useState<Stats>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState(false);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    if (!load) return;
    let live=true;
    setBusy(true);
    setError(false);
    load().then(value=>{if(live)setData(value);})
      .catch(()=>{if(live)setError(true);})
      .finally(()=>{if(live)setBusy(false);});
    return ()=>{live=false;};
  },[load,revision]);
  if (!load) return null;
  const rows: [string, number][] = data ? [
    ['本地资料镜像',data.profiles+data.modules+data.parts],
    ['资料与设置',data.profiles],['图片与银行回执分块',data.parts],['账本、日记等模块',data.modules],
    ['操作前备份',data.bankBackups+data.assistantBackups],
    ['银行导入',data.bankBackups],['助手操作',data.assistantBackups],
  ] : [];
  return <section aria-label="本机存储" className="p-6 bg-white/5 rounded-2xl border border-white/10 space-y-3">
    <div className="flex items-center justify-between gap-3">
      <h4 className="font-bold text-white">本机存储</h4>
      <button type="button" disabled={busy} onClick={()=>refresh(value=>value+1)}
        className="text-sm rounded-xl bg-white/10 text-slate-200 px-3 py-2 disabled:opacity-50">
        {busy?'正在统计…':error?'重新统计':'刷新'}
      </button>
    </div>
    {error && <p role="alert" className="text-sm text-rose-300">无法读取最新占用，请重试。</p>}
    {data && <><dl className="text-sm space-y-1.5">
      {rows.map(([name,value],index)=><div key={name} className={'flex justify-between gap-4 '+(
        index===0||index===4?'pt-2 font-medium text-white':'pl-4 text-slate-300')}>
        <dt>{name}</dt><dd className="tabular-nums whitespace-nowrap">{size(value)}</dd>
      </div>)}
    </dl>
    <p role="status" className="text-xs text-slate-300">{phase[data.phase]} · 已整理 {data.processed} 份</p></>}
    <p className="text-xs text-slate-400 leading-relaxed">统计本机所有资料的镜像和操作前备份。共享内容只计一次，不含应用数据库、缓存、升级备份和云端文件。</p>
  </section>;
}
