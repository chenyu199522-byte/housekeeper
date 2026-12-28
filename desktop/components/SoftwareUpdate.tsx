import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, Download, History, RefreshCw, RotateCw } from 'lucide-react';
import { flushPendingEdits } from '../services/pendingEdits';
import { flushStorage } from '../services/storage';
import { version } from '../package.json';
import './software-update.css';

type Status = SoftwareUpdateStatus;
type Label = [string,string];
const phases: Record<Status['phase'],Label> = {
  idle:['可随时手动检查新版本。','You can check for updates at any time.'],
  checking:['正在检查更新…','Checking for updates…'],
  available:['有新版本可用。','A new version is available.'],
  downloading:['正在下载更新','Downloading update'],
  ready:['已下载，重启即可安装。','Ready to install on restart.'],
  installing:['正在安装，请勿关闭电脑。','Installing. Keep your computer on.'],
  error:['更新未完成，请重试。','Update interrupted. Please try again.'],
  current:['已是最新版本。','You’re up to date.'],
  skipped:['已跳过此版本。','You skipped this version.'],
  deferred:['已保留下载，可随时重启安装。','Your download is saved. Restart to install when ready.'],
};
const messages: Record<string,Label> = {
  network:['无法连接 GitHub，请检查网络后重试。','Can’t reach GitHub. Check your connection and try again.'],
  storage:['无法写入，请检查可用磁盘空间和文件夹权限。','Check available disk space and folder permissions.'],
  trust:['更新验证失败，安装已停止。','Update verification failed. Installation stopped.'],
  incompatible:['此更新与当前数据格式不兼容。','This update is incompatible with your data format.'],
  busy:['另一个操作正在进行，请稍后重试。','Another task is running. Try again shortly.'],
  install:['安装未完成，请查看更新历史。','Installation did not finish. See update history.'],
  unconfigured:['此版本尚未配置更新验证。','Update verification is not configured in this build.'],
  platform:['当前安装方式不支持自动更新。','This installation does not support automatic updates.'],
  save:['更改尚未保存，已取消重启。请检查存储状态后重试。','Changes could not be saved. Restart canceled. Check storage and try again.'],
  request:['无法处理更新请求，请稍后重试。','The update request failed. Please try again shortly.'],
};
const results: Record<Status['history'][number]['result'],Label> = {
  installed:['已安装','Installed'], rollback:['已回滚','Rolled back'], failed:['失败','Failed'],
  skipped:['已跳过','Skipped'], downloaded:['已下载','Downloaded'],
};

export default function SoftwareUpdate({lang,dirty=false}:{lang:string;dirty?:boolean}) {
  const id=useId(), en=lang==='en';
  const t=(zh:string,english:string)=>en?english:zh;
  const [status,setStatus]=useState<Status>();
  const [failure,setFailure]=useState('');
  const [pending,setPending]=useState<SoftwareUpdateAction>();
  const busy=useRef(false), revision=useRef(0);

  // Status requests can overlap a click or a slow download. Never let a late
  // status response replace the result of a newer command.
  const refresh=useCallback(async()=>{
    if(document.hidden) return;
    const seq=++revision.current;
    try {
      const snapshot=await window.katanos!.softwareUpdate!('status');
      if(seq===revision.current){
        setStatus(snapshot);
        setFailure(prev=>prev==='read'?'':prev);
      }
    } catch {
      if(seq===revision.current) setFailure(prev=>prev||'read');
    }
  },[]);
  useEffect(()=>{
    void refresh();
    const poll=window.setInterval(refresh,1500);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      ++revision.current;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[refresh]);

  async function run(action:SoftwareUpdateAction){
    if(busy.current || (action==='install'&&dirty))return;
    busy.current=true;
    setPending(action);
    setFailure('');
    ++revision.current;
    try {
      if(action==='install'){
        try {
          await flushPendingEdits();
          await flushStorage();
        } catch {
          setFailure('save');
          return;
        }
      }
      const snapshot=await window.katanos!.softwareUpdate!(action);
      ++revision.current;
      setStatus(snapshot);
      setFailure('');
    } catch {
      setFailure('request');
    } finally {
      busy.current=false;
      setPending(undefined);
    }
  }

  const phase=status?.phase;
  const ready=phase==='ready'||phase==='deferred';
  const progress=Math.max(0,Math.min(100,Math.round(status?.progress||0)));
  const error=failure||(phase==='error'?(status.error||'request'):'');
  const blocked=!!pending||phase==='checking'||phase==='installing'||phase==='downloading';
  const notes=en?status?.notes?.en:status?.notes?.zh;
  const format=new Intl.DateTimeFormat(en?'en-US':'zh-CN',{dateStyle:'medium',timeStyle:'short'});
  return <section className="hk-software-update" aria-labelledby={id} data-phase={phase}>
    <header>
      <h2 id={id}>{t('软件更新','Software update')}</h2>
      <p>{t('从 GitHub Releases 获取个人管家正式版。','Get stable Housekeeper releases from GitHub.')}</p>
    </header>
    <div className="hk-update-panel">
      <dl>
        <div><dt>{t('当前版本','Current version')}</dt><dd>{status?.current||version}</dd></div>
        <div><dt>{t('最新版本','Latest version')}</dt><dd>{status?.latest||'—'}</dd></div>
      </dl>
      <div className="hk-update-summary">
        <span role="status">
          {phase==='current'&&<CheckCircle2 size={17} aria-hidden/>}
          {phase==='checking'&&<RefreshCw size={16} aria-hidden/>}
          {!error&&(phase?phases[phase][en?1:0]:t('正在读取状态…','Loading update status…'))}
          {phase==='downloading'&&' '+progress+'%'}
        </span>
        {error&&<p role="alert">{t(...(Object.hasOwn(messages,error)?messages[error]:messages.request))}</p>}
        {phase==='downloading'&&<progress value={progress} max={100} aria-label={t('下载进度','Download progress')}/>}
        {ready&&dirty&&<p>{t('请先保存设置更改，再重启安装。','Save your settings before restarting to install.')}</p>}
      </div>
      <div className="hk-update-actions">
        {ready&&<button type="button" data-update-action="install" data-primary disabled={blocked||dirty} onClick={()=>run('install')}>
          <RotateCw size={16} aria-hidden/>{t('重启并安装','Restart and install')}
        </button>}
        {phase==='available'&&<button type="button" data-update-action="download" data-primary disabled={blocked} onClick={()=>run('download')}>
          <Download size={16} aria-hidden/>{t('下载更新','Download update')}
        </button>}
        {phase==='ready'&&<button type="button" data-update-action="later" disabled={blocked} onClick={()=>run('later')}>{t('稍后安装','Install later')}</button>}
        {(ready||phase==='available')&&<button type="button" data-update-action="skip" disabled={blocked} onClick={()=>run('skip')}>{t('跳过此版本','Skip this version')}</button>}
        <button type="button" data-update-action="check" data-primary={!ready&&phase!=='available'} disabled={blocked} onClick={()=>run('check')}>
          <RefreshCw size={15} aria-hidden/>{t('检查更新','Check for updates')}
        </button>
      </div>
      <div className="hk-update-preference">
        <label>
          <input type="checkbox" role="switch" data-update-action="automatic" checked={!!status?.automatic}
            disabled={!status||!!pending||phase==='installing'} onChange={e=>run(e.currentTarget.checked?'enable':'disable')}/>
          {t('自动更新','Automatic updates')}
        </label>
        <p>{t('启动时和每天检查更新，在后台下载。由你决定何时安装。','Check at startup and daily, and download in the background. You choose when to install.')}</p>
      </div>
    </div>
    {notes&&<div className="hk-update-notes">
      <h3>{t('更新内容','Release notes')} {status.latest}</h3>
      <p translate="no" dir="auto">{notes}</p>
    </div>}
    <div className="hk-update-history">
      <h3><History size={17} aria-hidden/>{t('更新历史','Update history')}</h3>
      {status?.history.length?<ol>{status.history.map(({at,version,result},i)=>
        <li key={at+result+i}>
          <strong>{version}</strong><span>{results[result][en?1:0]}</span>
          <time dateTime={at}>{Number.isFinite(Date.parse(at))?format.format(new Date(at)):'—'}</time>
        </li>)}</ol>:<p>{t('暂无更新记录。','No updates recorded yet.')}</p>}
    </div>
  </section>;
}
