import React, {useCallback,useEffect,useRef,useState} from 'react';
import {db} from '../services/db';
import {financeWrite} from '../services/financeWriteQueue';
import {flushPendingEdits} from '../services/pendingEdits';

type Status = Awaited<ReturnType<NonNullable<Window['katanos']>['driveBackupStatus']>>;
const when=(value?:string|null)=>value&&Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '暂无记录';
const phases={prepare:'本机生成',handoff:'交付同步目录',upload:'云端上传'};
const activity={paused:'已暂停',processing:'处理中',offline:'同步目录离线',action:'待本人处理',
  failed:'上次操作失败',queued:'等待重试',idle:'当前无待办'};
function cloudLabel(s:Status){
  if(s.cloudState==='verified')return '本次云端已验证';
  if(!s.lastPreparedAt)return '尚未生成，尚未确认上传';
  if(s.cloudState==='waiting'||(!s.cloudState&&s.pending)){
    return s.transport==='drive-desktop'?'尚未确认交付，云端尚未验证':'有新备份待上传，云端尚未验证';
  }
  return '云端尚未验证';
}
export default function DriveBackupPanel() {
  const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const version=useRef(0),running=useRef(false);
  const refresh=useCallback(async()=>{
    const request=++version.current;
    try {
      const next=await window.katanos!.driveBackupStatus();
      if(request===version.current){
        setStatus(next);setUnavailable(false);
        // The native failure replaces this action's transient IPC error. After
        // an automatic recovery it must not reappear beneath the new receipt.
        if(next.error)setError('');
      }
    } catch {if(request===version.current)setUnavailable(true);}
  },[]);
  useEffect(()=>{
    void refresh();
    const timer=window.setInterval(()=>{if(!running.current)void refresh();},15000);
    return ()=>{version.current++;window.clearInterval(timer);};
  },[refresh]);
  const act=async(work:()=>Promise<unknown>)=>{
    if(running.current)return;
    running.current=true;version.current++;
    setBusy(true);setError('');
    try {await work();}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally {await refresh();running.current=false;setBusy(false);}
  };
  const desktop=status?.transport==='drive-desktop';
  const processing=busy||status?.runState==='processing';
  const disabled=processing||unavailable;
  const state=processing?'处理中':status?.runState&&activity[status.runState];
  return <section aria-label="Google Drive 自动上传" className="p-6 bg-white/5 rounded-2xl border border-white/10 space-y-3">
    <div className="flex items-center justify-between gap-3"><h4 className="font-bold text-white">Google Drive 自动上传</h4>
      <button disabled={disabled||!status?.connected} aria-pressed={status?.enabled||false} onClick={()=>act(()=>window.katanos!.setDriveBackupEnabled(!status?.enabled))} className={`px-3 py-2 rounded-xl disabled:opacity-40 ${status?.enabled?'bg-emerald-500/20 text-emerald-300':'bg-white/10 text-slate-300'}`}>{unavailable||!status?'状态未知':status.enabled?'已开启':'已关闭'}</button></div>
    {unavailable?<p role="alert" className="text-sm text-rose-300">暂时无法读取备份状态，将自动重试。</p>:
      !status?<p role="status">正在读取备份状态…</p>:<>
    <p className="text-sm text-slate-300">{status.connected?status.account:'在 Codex 对话中连接 Google Drive 后启用。'}</p>
    <p role="status" className="text-sm text-white">{state}{!processing&&` · ${cloudLabel(status)}`}
      {status.pending&&desktop&&` · 待交付 ${status.pendingCount??1} 份`}</p>
    <div className="text-xs text-slate-300 space-y-1 tabular-nums">
      <p>最近尝试{status.lastAttemptKind&&`（${phases[status.lastAttemptKind]}）`}　{when(status.lastAttemptAt)}{status.attemptFromReceipt&&'（仅有回执时间）'}</p>
      <p>本机生成　{when(status.lastPreparedAt)}</p>
      {desktop&&<p>最近成功交给 Google Drive　{when(status.lastSuccessAt??status.lastDeliveredAt)}</p>}
      <p>云端验证历史　{when(status.lastUploadedAt)}</p>
      {desktop&&<p className="break-all">同步目录　{status.syncDirectory||'未配置'}</p>}
    </div>
    <p className="text-xs text-slate-400 leading-relaxed">{desktop
      ?'软件运行期间每 6 小时生成完整备份，交给 Google Drive 客户端自动上传，无需 AI 参与。启动和恢复联网后自动检查并补送。本地保留最近 10 份和未交付的备份，云端历史不会自动删除。'
      :'软件运行并保存数据时，每 6 小时准备一份完整备份。上传和核验依赖 Codex 自动任务运行。'}备份包含所有个人资料、已保存业务数据和设置。</p>
    {desktop&&<p className="text-xs text-slate-300">已送入目录不等于云端已完成。桌面客户端不向本应用提供云端回执，请在 Google Drive 客户端查看进度，在云端原文件夹核对备份。</p>}
    </>}
    <div className="flex flex-wrap gap-3">
      {desktop&&status?.enabled&&status.pending&&<button disabled={disabled}
        onClick={()=>act(()=>window.katanos!.retryDriveBackup())}
        className="px-3 py-2 rounded-xl bg-white/10 text-white text-sm disabled:opacity-40">重试交付</button>}
      <button disabled={disabled||!status?.enabled} className="px-3 py-2 rounded-xl bg-primary text-white text-sm disabled:opacity-40" onClick={()=>act(async()=>{
        await flushPendingEdits();const payload=await financeWrite(async()=>db.createFullBackupPayload());
        const result=await window.katanos!.prepareDriveBackup(payload);if(!result.prepared)throw new Error('自动上传已关闭，未生成备份。');
      })}>立即准备云备份</button>
      {status?.folderUrl&&<button onClick={()=>window.katanos?.openExternal(status.folderUrl)} className="text-sm text-indigo-300">打开备份文件夹</button>}
    </div>
    {!unavailable&&(status?.error||error)&&<p role="alert" className="text-sm text-rose-300">{status?.error||error}</p>}
    <p className="text-xs text-slate-400">把完整 JSON 发到对话里即可读取档案、UB、日程和财务。文件附有中文数据目录；外部图片仅保留链接，系统加密 API 密钥换电脑需重新填写。</p>
  </section>;
}
