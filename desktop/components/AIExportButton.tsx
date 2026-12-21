import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {usePageOverlays} from './layout/pageOverlays';
import {ArrowUpRight, Check, Copy, FileDown, FolderOpen, HardDrive, LoaderCircle, ShieldCheck, X} from 'lucide-react';
import {backupService, type AIExportResult} from '../services/backup';
import {startActivity, finishActivity} from '../services/assistantActivity';
import {getCurrentUserSettings} from '../services/currentUser';
import type {User} from '../types';
import './ai-exchange.css';

type Props = {user: Pick<User,'id'|'username'>; disabled?: boolean; className?: string};
type PackageAction = 'folder'|'copyPrompt'|'chatgpt'|'copyFile'|'copyReading';
const notices: Record<PackageAction,string> = {
  folder: '已打开资源包所在文件夹。',
  copyFile: '已复制资源包文件，可粘贴到支持文件粘贴的应用。',
  copyReading: '已复制完整文字资料文件。',
  copyPrompt: '已复制分析说明。',
  chatgpt: '已打开 ChatGPT 并复制分析说明，文件仍保存在本机。',
};

export default function AIExportButton({user, disabled, className='ai-toolbar-action'}:Props) {
  const [owner, setOwner] = useState<string>();
  return <>
    <button type="button" className={className} aria-haspopup="dialog" disabled={disabled}
      onClick={()=>setOwner(user.id)}><FileDown aria-hidden="true" size={16}/>导出给 AI</button>
    {owner && owner===user.id && <AIExportDialog user={user} onClose={()=>setOwner(undefined)}/>}
  </>;
}

function AIExportDialog({user,onClose}: Props & {onClose:()=>void}) {
  const pageTarget = usePageOverlays();
  const id=useId();
  const ref=useRef<HTMLDialogElement>(null);
  const locked=useRef(false);
  const desktop=!!window.katanos?.exportAIReading;
  const [folder,setFolder]=useState('');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [result,setResult]=useState<AIExportResult>();
  useEffect(()=>{
    const dialog=ref.current;
    if(!dialog) return;
    dialog.showModal();
    let active=true;
    if(desktop && window.katanos?.getAppInfo) {
      void window.katanos.getAppInfo().then(info=>{
        const root=info?.userDataPath;
        if(active && root) setFolder(root.replace(/[/\\]+$/,'')+(root.includes('\\')?'\\':'/')+'ai-exports');
      }).catch(()=>{ /* The destination label still identifies the local folder. */ });
    }
    return ()=>{active=false;dialog.close()};
  },[desktop]);
  const close=()=>{if(!locked.current)onClose()};
  const run=async(action?:PackageAction)=>{
    if(locked.current || (!!result !== !!action))return;
    locked.current=true;
    setBusy(action?'正在准备…':'正在整理资料…');setError('');setMessage('');
    const verify=()=>{if(getCurrentUserSettings()?.id!==user.id)throw Error('当前个人资料已切换，请重新打开导出窗口。')};
    try {
      verify();
      const event=await startActivity(user.id,{source:'user',module:'助手文件',action:'导出',
        summary:action?'操作本机资料包':'生成本机资料包',risk:!action});
      let cancelled=false;
      try {
        verify();
        if(action) {
          if(!result?.path || !window.katanos?.aiPackageAction)throw Error('当前资源包无法打开。');
          await window.katanos.aiPackageAction(result.path,action);
          setMessage(notices[action]);
        } else {
          const saved=await backupService.exportAIReading(user.id);
          cancelled=!!saved.canceled;
          if(!cancelled)setResult(saved);
        }
      } catch(failure) {
        await finishActivity(user.id,event,{status:'failed'});
        throw failure;
      }
      await finishActivity(user.id,event,{status:cancelled?'cancelled':'ok'});
    }catch(failure){setError(failure instanceof Error ? failure.message : String(failure))}
    finally{locked.current=false;setBusy('')}
  };
  return createPortal(<dialog ref={ref} aria-labelledby={id} className="ai-exchange-dialog hk-export"
    onCancel={e=>{e.preventDefault();e.stopPropagation();close()}} onClick={e=>e.stopPropagation()}>
    <div className="ai-exchange-header">
      <div><h2 id={id}>{result?'资料已准备好':'导出给 AI'}</h2><p>{user.username} · 仅生成本机文件，不会自动上传</p></div>
      <button type="button" className="ai-icon-action" aria-label="关闭导出" onClick={close} disabled={!!busy}><X size={18}/></button>
    </div>
    <div className="ai-exchange-body">
      {!result ? <>
        <div className="hk-export-scope">
          <div><FileDown/><div><strong>当前用户的全部已保存资料</strong>
            <p>包含财务、工作收入、日记、日程、提醒、习惯、书架、档案等记录{desktop?'及已保存的嵌入附件':'。浏览器版只生成阅读文件，不单独打包附件'}。</p></div></div>
          <div><ShieldCheck/><div><strong>不包含</strong><p>系统保存的密码、API 密钥和旧保险库密文。</p></div></div>
          <div><HardDrive/><div><strong>保存位置</strong><p>{desktop ? folder || '个人管家数据目录中的 ai-exports 文件夹' : '浏览器下载位置'}</p></div></div>
        </div>
        <p className="hk-export-note">正文和附件可能含有个人信息，分享前请先检查。</p>
        <div className="ai-exchange-actions">
          <button type="button" className="ai-toolbar-action" onClick={close} disabled={!!busy}>取消</button>
          <button type="button" className="ai-primary-action" onClick={()=>void run()} disabled={!!busy}>
            <FileDown size={16}/>确认生成本机文件</button>
        </div>
      </> : <>
        <div className="ai-exchange-summary" role="status"><Check size={22}/><div>
          <strong>{result.path ? '资源包已生成' : '阅读资料已下载'}</strong>
          {result.path && <p>{result.recordCount ?? '全部'} 条顶层记录 · {result.attachmentCount ?? 0} 个本地附件</p>}
        </div></div>
        {result.path && <>
          <p className="ai-file-path">{result.path}</p>
          <div className="ai-exchange-actions">
            <button type="button" className="ai-primary-action" onClick={()=>void run('folder')} disabled={!!busy}><FolderOpen size={16}/>打开资源包</button>
            <button type="button" className="ai-toolbar-action" onClick={()=>void run('copyFile')} disabled={!!busy}><Copy size={16}/>复制上传文件</button>
            <button type="button" className="ai-toolbar-action" onClick={()=>void run('copyReading')} disabled={!!busy}><Copy size={16}/>复制文字资料文件</button>
            <button type="button" className="ai-toolbar-action" onClick={()=>void run('copyPrompt')} disabled={!!busy}><Copy size={16}/>复制分析说明</button>
            <button type="button" className="ai-toolbar-action" onClick={()=>void run('chatgpt')} disabled={!!busy}><ArrowUpRight size={16}/>打开 ChatGPT</button>
          </div>
          <p className="ai-help">如果对话不接收 ZIP，可使用文件夹中的「AI-全部资料.md」。外链图片和未保存的文件会在索引中标明。</p>
        </>}
        {!!result.warnings?.length && <details><summary>附件与阅读说明（{result.warnings.length}）</summary><ul>{result.warnings.map((warning, i)=><li key={i}>{warning}</li>)}</ul></details>}
        <div className="ai-exchange-actions"><button type="button" className="ai-toolbar-action" onClick={close} disabled={!!busy}>完成</button></div>
      </>}
      {busy && <p role="status" className="ai-exchange-status"><LoaderCircle size={16} className="animate-spin"/>{busy}</p>}
      {message && <p role="status" className="ai-exchange-status">{message}</p>}
      {error && <p role="alert" className="ai-exchange-error">{error}</p>}
    </div>
  </dialog>,pageTarget);
}
