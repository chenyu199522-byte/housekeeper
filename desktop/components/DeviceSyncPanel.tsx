import React,{useEffect,useId,useRef,useState} from 'react';
import {ArrowLeftRight,CloudDownload,Copy,Eye,EyeOff,FolderOpen,KeyRound,RefreshCw,ShieldCheck} from 'lucide-react';
import {
  changeSync,deviceSyncBusy,isSyncScope,pairingKey,syncEvent,syncReady,syncScopes,syncStatus,
  setPrimaryDevice,suggestedSyncAccount,syncDevices,syncProfileName,type SyncDevices,type SyncScope,type SyncStatus,
} from '../services/deviceSync';
import './folder-backup.css';
import './device-sync.css';

type Props={userId:string;lang:string;locked?:boolean};
type Mode='create'|'join'|'receive'|'resolve'|'disable';

function dateText(value:string|undefined,en:boolean) {
  if (!value||!Number.isFinite(Date.parse(value))) return '—';
  return new Date(value).toLocaleString(en?'en-US':'zh-CN',{dateStyle:'medium',timeStyle:'short'});
}

function localizedError(message:string|undefined,en:boolean) {
  if (!message) return '';
  const parts=message.split(' / ');
  return parts.length===2 ? parts[en?1:0] : message;
}

const modules:Record<string,[string,string]>={
  events:['日程','Calendar'],todos:['提醒事项','Reminders'],checklists:['清单','Checklists'],
  habits:['习惯','Habits'],journal:['日记','Journal'],books:['图书','Books'],archives:['档案','Archives'],
  archiveCatalogs:['档案分类','Archive categories'],assistantArchive:['助手归档','Assistant archive'],
  assistantEntries:['助手操作','Assistant activity'],bankRewards:['银行活动','Bank offers'],
  ubLedger:['工作账本','Work ledger'],transactions:['财务流水','Transactions'],financeDebts:['债务','Debts'],
  financeRecurring:['长期订阅','Subscriptions'],financeBudgets:['预算','Budgets'],financeGoals:['目标','Goals'],
  financeAccounts:['资产账户','Accounts'],financeAccountTransfers:['转账','Transfers'],
  financeReminders:['财务提醒','Finance reminders'],financeCategoryDefinitions:['收支分类','Finance categories'],
  financeProjects:['项目','Projects'],financeStatementImports:['账单导入','Statement imports'],
  calendarCategories:['日历分类','Calendar categories'],journalMoods:['心情','Moods'],
  'reminderBoard.countdowns':['倒计时','Countdowns'],'financeModules.tax':['税表','Tax forms'],
  'financeModules.points':['积分','Points'],'financeModules.planner':['申请规划','Application planning'],
  workIncome:['工作收入','Work income'],rewardAssets:['积分与里程','Points and miles'],
  cardFlow:['卡夹','Wallet'],bankImport:['银行导入','Bank imports'],currency:['货币','Currency'],
  financeReminderDismissals:['已读提醒','Dismissed reminders'],transactionDisplay:['流水显示','Transaction display'],
  financeCategories:['收支类别','Finance categories'],moduleData:['模块记录','Module records'],
  uberProjectId:['平台项目','Platform project'],uberExchangeRate:['平台汇率','Platform exchange rate'],
  'reminderBoard.countdownCategories':['倒计时分类','Countdown categories'],
};
function conflictText(key:string,en:boolean) {
  const [group,name,id]=key.split('/');
  if (!['c','u','p'].includes(group)||!Object.hasOwn(modules,name)) return key;
  const label=modules[name][en?1:0];
  if (!id||id==='%40') return label;
  try { return label+' · '+decodeURIComponent(id); } catch { return key; }
}

export default function DeviceSyncPanel({userId,lang,locked=false}:Props) {
  const en=lang==='en';
  const t=(zh:string,english:string)=>en?english:zh;
  const id=useId();
  const bridge=window.katanos;
  const unavailable=!!(locked||bridge?.demoMode||!bridge?.deviceSync||!bridge?.chooseSyncFolder);
  const [state,setState]=useState<SyncStatus>();
  const [devices,setDevices]=useState<SyncDevices>();
  const [devicesUnavailable,setDevicesUnavailable]=useState(false);
  const [busy,setBusy]=useState(deviceSyncBusy);
  const [doing,setDoing]=useState(false);
  const [mode,setMode]=useState<Mode>();
  const [heldReview,setHeldReview]=useState('');
  const [scope,setScope]=useState<SyncScope>();
  const [folder,setFolder]=useState('');
  const [account,setAccount]=useState('');
  const [authReady,setAuthReady]=useState(false);
  const [mismatch,setMismatch]=useState(false);
  const password=useRef<HTMLInputElement>(null);
  const repeated=useRef<HTMLInputElement>(null);
  const keyInput=useRef<HTMLInputElement>(null);
  const [shown,setShown]=useState('');
  const [automatic,setAutomatic]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const generation=useRef(0);
  const pending=useRef(false);
  const disabled=busy||doing||unavailable;
  const signedIn=state&&syncReady(state);
  const receiving=state?.mirror&&state.role==='receiver';
  const firstSetup=!!state&&!unavailable&&!state.enabled&&!state.loggedIn&&!state.accountId&&
    !state.spaceId&&!state.needsScope&&!state.mirror;
  const review=receiving&&signedIn?state.localReview:undefined;
  const receivedAt=state?.lastReceivedAt;
  const canExport=signedIn||state?.needsScope&&state.canExportKey===true;
  const requiredScope=state?.needsScope?'all':state?.scope;
  const scopeValid=isSyncScope(scope)&&(requiredScope===undefined||scope===requiredScope);
  const clearCredentials=()=>{
    for (const field of [password,repeated,keyInput]) if (field.current) field.current.value='';
    setAuthReady(false);setMismatch(false);
  };
  const close=()=>{
    clearCredentials();setMode(undefined);setScope(undefined);setAccount('');setFolder('');setAutomatic(false);setError('');
  };
  const failed=t('操作未完成，请核对同步范围、账户、密码、原配对密钥和共享文件夹。',
    'Could not complete the operation. Check the sync scope, account, password, original pairing key and shared folder.');
  const accountName=account.normalize('NFKC').trim().toLowerCase();
  const accountValid=/^[\p{L}\p{N}@.+_-]{3,80}$/u.test(accountName);
  function validateCredentials() {
    const value=password.current?.value||'';
    const length=[...value].length;
    const other=repeated.current?.value||'';
    setMismatch(mode==='create'&&!!other&&other!==value);
    setAuthReady(!!value.trim()&&length>=12&&length<=128&&
      (mode==='create'?value===other:!!keyInput.current?.value.trim()));
  }

  useEffect(()=>{
    const token=++generation.current;
    let request=0;
    pending.current=false;
    close();setState(undefined);setDevices(undefined);setDevicesUnavailable(false);
    setDoing(false);setCopied(false);setShown('');setHeldReview('');
    if (unavailable) return;
    function refresh() {
      const serial=++request;
      setBusy(deviceSyncBusy());
      if (deviceSyncBusy()) return;
      const current=()=>generation.current===token&&serial===request;
      syncStatus(userId).then(async status=>{
        if (!current()) return;
        setState(status);
        if (!syncReady(status)||status.mirror||!status.deviceId) {
          setDevices(undefined);setDevicesUnavailable(false);
          return;
        }
        const list=await syncDevices(userId,status).catch(()=>undefined);
        if (current()) {setDevices(list);setDevicesUnavailable(!list);}
      }).catch(()=>{if (current()) {setDevices(undefined);setError(failed);}});
    }
    refresh();
    window.addEventListener(syncEvent,refresh);
    window.addEventListener('focus',refresh);
    return ()=>{
      generation.current++;
      window.removeEventListener(syncEvent,refresh);
      window.removeEventListener('focus',refresh);
    };
  },[userId,unavailable,lang]);

  useEffect(()=>{
    if (!shown&&!copied) return;
    const hide=()=>{setShown('');setCopied(false);};
    const timer=window.setTimeout(hide,60000);
    window.addEventListener('blur',hide);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('blur',hide);};
  },[shown,copied]);

  useEffect(()=>{
    const node=dialog.current;
    if (!mode||!node) return;
    const reviewChanged=()=>{
      if (mode==='resolve'&&!pending.current&&deviceSyncBusy()) {
        close();
        setError(t('同步状态已更新，请重新核对冲突。','Sync status changed. Review the conflicts again.'));
      }
    };
    node.showModal();
    window.addEventListener(syncEvent,reviewChanged);
    return ()=>{window.removeEventListener(syncEvent,reviewChanged);node.close();};
  },[mode]);

  async function run(job:(active:()=>boolean)=>Promise<void>) {
    if (disabled||pending.current) return;
    const token=generation.current;
    const active=()=>generation.current===token;
    pending.current=true;setDoing(true);setError('');setCopied(false);setShown('');
    try { await job(active); }
    catch (cause) {
      if (active()&&mode==='receive') {
        // Joining can succeed even if the first pull cannot read the cloud
        // file or create a backup. Preserve the pairing for a manual retry.
        const paired=await syncStatus(userId).catch(()=>undefined);
        if (active()&&paired?.mirror&&syncReady(paired)) {
          close();setState(paired);
          setError(localizedError(paired.error,en)||(automatic&&paired.automatic?
            t('已连接，首次更新未完成。请检查文件夹后点“立即更新”。',
              'Connected, but the first update did not finish. Check the folder and select Update now.'):
            t('已连接，请核对自动接收开关。','Connected. Check the automatic updates setting.')));
          return;
        }
      }
      if (active()) setError(cause instanceof Error&&/scope mismatch|same explicit sync scope/i.test(cause.message)?
        t('同步范围与原空间不一致。请在第一台设备上查看同步范围，再选择相同的一项。',
          'Scope mismatch. Check the sync scope on the first device and choose the same one here.'):
        cause instanceof Error&&/mirror mode mismatch/i.test(cause.message)?
          t('请用“从 Dot 接收”加入单向空间，并核对配对密钥。','Use Receive from Dot for one-way spaces and check your pairing key.'):
        review?t('本机或云端记录已变化，请重新核对后再确认。','Records have changed. Review the current versions before confirming.'):failed);
    }
    finally { if (active()) {pending.current=false;setDoing(false);} }
  }
  function submit(action:Parameters<typeof changeSync>[1],payload?:unknown) {
    void run(async active=>{
      const next=await changeSync(userId,action,payload);
      if (!active()) return;
      setState(next);
      if (next.automatic||!next.localReview) setHeldReview('');
      if ((mode==='create'||mode==='join'||mode==='receive')&&(!syncReady(next)||next.scope!==scope)) {setError(next.error||failed);return;}
      close();
    });
  }
  const primaryLabel=t('主账本','Primary ledger');
  function selectPrimary(deviceId:string) {
    if (!state||!devices) return;
    void run(async active=>{
      const verified=await setPrimaryDevice(userId,state,devices,deviceId).catch(()=>undefined);
      if (!active()) return;
      if (verified) setDevices(verified);
      else setError(t('未确认切换成功。请核对最新的主账本和共享文件夹后重试。',
        'Could not verify the change. Check the current primary ledger and shared folder before retrying.'));
    });
  }
  function deviceLabel(value:string) {
    const names={windows:'Windows',mac:'Mac',linux:'Linux',luna:t('云端 Luna','Cloud Luna')};
    const kind=devices?.deviceKinds?.[value];
    const suffix=devices?.devices.some(other=>other!==value&&other.startsWith(value.slice(0,8)))?value:value.slice(0,8);
    return [kind&&names[kind],value===devices?.deviceId&&t('本机','This device'),suffix].filter(Boolean).join(' · ');
  }
  function keepLocal() {
    if (!review) return;
    void run(async active=>{
      // A Dot approval can arrive on the next poll. Persist the pause before
      // collapsing the review so it also holds when this panel is closed.
      const next=await changeSync(userId,'configure',{automatic:false}).catch(()=>undefined);
      if (!active()) return;
      if (next) setState(next);
      if (!next||next.automatic!==false||!syncReady(next)||!next.mirror) {
        setError(t('未能确认自动接收已关闭。请检查开关后重试，Dot 的确认仍可能生效。',
          'Could not verify that automatic updates are off. Check the switch and try again. Dot approvals may still take effect.'));
        return;
      }
      if (next.localReview?.reviewId===review.reviewId) setHeldReview(review.reviewId);
    });
  }
  function confirm() {
    if (!mode||disabled) return;
    if (mode==='resolve'||mode==='disable') {submit(mode);return;}
    if (!scopeValid||!folder||!accountValid||!authReady) return;
    submit(mode==='receive'?'join':mode,{folder,automatic,scope,account:accountName,
      password:password.current?.value,...(mode==='receive'?{mirror:true}:{}),
      ...(mode!=='create'?{key:keyInput.current?.value.trim()}:{})});
    clearCredentials();
  }
  const choose=()=>run(async active=>{
    const path=await bridge!.chooseSyncFolder!(userId);
    if (active()) setFolder(path||'');
  });
  const showOrCopy=(copy:boolean)=>run(async active=>{
    const secret=await pairingKey(userId);
    if (!active()) return;
    if (copy) {
      await navigator.clipboard.writeText(secret);
      if (active()) setCopied(true);
    } else setShown(secret);
  });
  const warning=localizedError(error||(state?.needsScope?undefined:state?.error),en);
  const conflicts=state?.conflicts||0;
  const details=state?.details||[];
  const conflictList=<>
    {details.length<conflicts&&<p>{en?`Showing ${details.length} of ${conflicts} conflicts. Confirming applies to all ${conflicts}.`:
      `这里只列出 ${details.length} 条。确认后将处理全部 ${conflicts} 条冲突。`}</p>}
    <ul className="sync-conflicts">{details.map((line,i)=><li key={i}>{conflictText(line,en)}</li>)}</ul>
  </>;
  const create=t('创建同步账户','Create sync account');
  const join=t('登录并加入','Sign in and join');
  const receive=t('从 Dot 接收','Receive from Dot');
  const disable=t('停用并退出','Disable and sign out');
  const resolve=t('采用本机版本','Use this device’s version');
  const keyLabel=t('配对密钥','Pairing key');
  const scheduleLabel=receiving||mode==='receive'?t('自动接收','Receive automatically'):t('每分钟自动同步','Sync automatically every minute');
  const receiveAction=automatic?t('确认并接收','Confirm and receive'):t('仅配对','Pair only');
  const sendingHint=t('自动发送由 Dot 控制。你可以让 Dot 只在你说“同步”时发送，电脑自动接收。',
    'Dot controls sending. You can ask Dot to send only when you say “sync” and let this computer receive automatically.');
  const folderLabel=t('选择同步文件夹','Choose sync folder');
  const scopeLabel=t('同步范围','Sync scope');
  const names={
    finance:t('财务与工作','Finance and work'),
    journal:t('日记与心情','Journal and moods'),
    all:t('全部支持的模块','All supported modules'),
  };
  const descriptions={
    finance:t('同步账本、工作收入、银行、卡夹、订阅、积分及关联记录。',
      'Sync transactions, work income, bank records, cards, subscriptions, points and related records.'),
    journal:t('仅同步日记和心情记录。','Sync only journal entries and moods.'),
    all:t('包含上述两项，以及日程、待办、习惯、图书、档案和跨模块记录。',
      'Sync finance, work, journal, moods, calendar, tasks, habits, books, archives and cross-module records.'),
  };
  const legacy=t('旧版同步已暂停。原空间包含全部模块，需明确选择全部支持的模块并重新登录才能继续。',
    'Sync is paused. This older space contains all modules. Select All supported modules and sign in again to continue.');

  return <section className="hk-fb hk-sync" aria-labelledby={id} translate="no">
    <div className="fb-row"><h3 id={id}>{receiving?<><CloudDownload size={18}/>{receive}</>:<><ArrowLeftRight size={18}/>{t('跨设备同步','Device sync')}</>}</h3>
      <span className="fb-pill" data-enabled={!!signedIn}>
        {unavailable?t('不可用','Unavailable'):busy?t('处理中','Working'):review&&state?.automatic?t('待核对','Needs review'):state?.needsScope||review?t('已暂停','Paused'):signedIn?
          (receiving?(state.automatic?t('自动接收','Automatic'):t('手动接收','Manual')):
            state.automatic?t('自动同步','Automatic'):t('手动同步','Manual')):state?.accountId?t('已退出','Signed out'):state?t('已关闭','Off'):'—'}
      </span>
    </div>
    {!firstSetup&&<p>{receiving?t('以 Dot 的记录为准。本机修改不会上传，更新前会先备份。有本机改动时会暂停，等你核对。',
      'Dot provides the records. This device backs up before updating. Local edits stay here and pause updates for review.'):
      t('每个空间只同步所选范围。系统密钥和设备设置留在本机。',
      'Each space syncs only its chosen modules. System keys and device settings stay on this device.')}</p>}
    {!unavailable&&state?.needsScope&&<p className="fb-warning" role="status">{legacy}</p>}
    {!unavailable&&!state?.needsScope&&isSyncScope(state?.scope)&&<div className="fb-row">
      <span>{scopeLabel}</span><strong>{names[state.scope]}</strong>
    </div>}
    {!unavailable&&state?.account&&<div className="fb-row"><span>{t('同步账户','Sync account')}</span>
      <strong><bdi>{state.account}</bdi></strong></div>}
    {unavailable?<p>{bridge?.demoMode?t('体验模式不会连接同步文件夹。','Demo mode never connects to a sync folder.'):
      t('请在已解锁的桌面版中设置同步。','Set up sync in the unlocked desktop app.')}</p>:
      signedIn?<>
      {!receiving&&devices&&devices.deviceId===state.deviceId&&<div className="sync-primary">
        <div className="fb-row">
          <label htmlFor={id+'-primary'}>{primaryLabel}</label>
          <select id={id+'-primary'} disabled={disabled} aria-describedby={id+'-priority-help'}
            value={devices.priority.conflicts?'':devices.priority.deviceId??'off'}
            onChange={e=>selectPrimary(e.target.value)}>
            {!!devices.priority.conflicts&&<option value="" disabled>{t('请重新选择','Choose again')}</option>}
            {devices.devices.map(value=><option key={value} value={value}>{deviceLabel(value)}</option>)}
            <option value="off">{t('不指定主账本','No preference')}</option>
          </select>
        </div>
        <p id={id+'-priority-help'}>{t('Dot 优先在所选设备记账。切换后各端仍可双向同步，有冲突的账目会保留待核对。',
          'Dot records on the selected device first. All devices can still sync both ways. Conflicting entries stay available for review.')}</p>
        {!!devices.priority.conflicts&&<p role="alert" className="fb-warning">{t('多台设备同时更改了主账本，请重新选择。',
          'Several devices changed the primary ledger at once. Choose again.')}</p>}
      </div>}
      {!receiving&&devicesUnavailable&&<p role="alert" className="fb-warning">
        {t('暂时无法核对主账本。请检查共享文件夹后重新打开设置。',
          'Unable to check the primary ledger. Check your shared folder and reopen settings.')}</p>}
      {receiving&&!warning&&!review&&!busy&&!doing&&<div className="sync-receipt" role="status">
        {state.waiting?t('已连接。文件夹里还没有可接收的版本，请检查 Dot 是否已发布、文件是否已传到这台电脑。',
          'Connected. Waiting for the first records. Check that Dot published them and the files reached this device.'):
          !state.generation?t('已配对，尚未接收记录。请先让 Dot 发布，再把加密文件传到下方文件夹。',
            'Paired. No records received yet. Ask Dot to publish, then transfer the encrypted files to the folder below.'):
          state.received===0?t('上次检查时，文件夹里没有新版本。本机记录未更改。',
            'The last check found no new version in this folder. Local records stayed unchanged.'):
          t('已接收下方版本。若 Dot 有更新，请先确认新文件已传到本机。',
            'Received the version below. If Dot has newer records, check that the files reached this device.')}
      </div>}
      {review&&<div className="fb-confirm-info sync-warning" role="alert">
        <strong>{en?`Review ${review.count} local difference${review.count===1?'':'s'}`:`请核对本机的 ${review.count} 条不同记录`}</strong>
        <p>{en?`Cloud version ${review.generation} will replace local records in the selected scope after a local backup.`:
          `确认后将先在本机备份，再用云端第 ${review.generation} 版覆盖所选范围内的本机记录。`}</p>
        {state.noticePending&&<p>{t('差异通知尚未写入共享文件夹，可在此核对或稍后更新。',
          'The review notice could not reach the shared folder. Review here or try updating later.')}</p>}
        <p id={id+'-hold'}>{state.automatic?
          t('Dot 确认后，下次自动检查会应用该版本。选“暂时保留”可关闭自动接收。',
            'The next automatic check will apply the version approved by Dot. Keep for now turns off automatic updates.'):
          t('自动接收已关闭。只有点“立即更新”或重新开启自动接收，才会应用 Dot 已确认的版本。',
            'Automatic updates are off. To apply a version approved by Dot, select Update now or turn automatic updates back on.')}</p>
        <div className="fb-actions">
          {!state.automatic&&heldReview===review.reviewId?<button type="button" disabled={disabled} onClick={()=>setHeldReview('')}>
            {t('重新核对','Review again')}</button>:<>
            <button type="button" disabled={disabled} aria-describedby={id+'-hold'} onClick={keepLocal}>{t('暂时保留','Keep for now')}</button>
            <button type="button" disabled={disabled||!review.reviewId} onClick={()=>submit('sync',{mirrorReviewId:review.reviewId})}>
              {t('确认用云端覆盖','Confirm cloud replacement')}</button>
          </>}
        </div>
      </div>}
      <div className="fb-destination">
        <small>{t('共享文件夹','Shared folder')}</small><strong dir="ltr">{state.folder}</strong>
        <div className="sync-stats">
          {receiving?<>
            <div><small>{t('上次更新','Last update')}</small><strong>{state.generation?dateText(receivedAt,en):t('尚未接收','No updates yet')}</strong></div>
            <div><small>{t('已接收的云端版本','Received cloud version')}</small><strong>{state.generation||'—'}</strong></div>
          </>:<>
            <div><small>{t('上次成功','Last success')}</small><strong>{state.lastSuccess?dateText(state.lastSuccess,en):t('尚未同步','Not synced yet')}</strong></div>
            {state.automatic&&<div><small>{t('下次同步','Next sync')}</small><strong>{dateText(state.nextDue,en)}</strong></div>}
            {state.lastSuccess&&<div><small>{t('上次同步记录','Last sync')}</small><strong>{t('发送','Sent')} {state.sent??0} · {t('接收','Received')} {state.received??0}</strong></div>}
          </>}
        </div>
      </div>
      <div className="fb-row fb-schedule"><label><input type="checkbox" role="switch" checked={state.automatic}
        disabled={disabled} onChange={e=>submit('configure',{automatic:e.target.checked})}/>{scheduleLabel}</label>
        <div className="fb-actions"><button type="button" className="fb-primary" disabled={disabled} onClick={()=>submit('sync')}>
          <RefreshCw size={15}/>{receiving?t('立即更新','Update now'):t('立即同步','Sync now')}</button>
          <button type="button" disabled={disabled} onClick={()=>{setShown('');setMode('disable');}}>{disable}</button></div>
      </div>
      <p>{receiving?(state.automatic?
        t('自动接收会在打开并解锁、恢复联网、切回窗口时和每分钟检查一次。关闭后仍可手动更新。',
          'Automatic checks run on unlocked launch, reconnect, window focus and every minute. You can still update manually when off.'):
        t('点“立即更新”接收一次，或开启自动接收。','Select Update now to receive once, or turn on automatic updates.')):
        t('开启后，解锁或恢复联网时检查并补同步。其他设备需连接同一共享文件夹。停用会保留共享历史。',
        'Automatic sync checks for changes on unlock or reconnect. Other devices need the same shared folder. Disabling keeps shared history.')}</p>
      {!receiving&&conflicts>0&&<div className="fb-confirm-info sync-warning" role="alert">
        <strong>{en?`${conflicts} conflicting records`:`${conflicts} 条记录有冲突`}</strong>
        <p>{t('两边版本都已保留。本次暂缓接收更新，请先核对冲突记录。','Both versions are kept. Incoming changes are paused until the conflicts are resolved.')}</p>
        {conflictList}
        <button type="button" disabled={disabled||!details.length} onClick={()=>setMode('resolve')}>{resolve}</button>
      </div>}
      </>:state&&<>
        {firstSetup&&<div className="sync-primary">
          <div className="fb-row fb-schedule">
            <div><h4>{primaryLabel}</h4><small><bdi>{syncProfileName(userId)}</bdi></small></div>
            <label><input type="checkbox" role="switch" checked={!!state.localPrimary} disabled={disabled}
              aria-describedby={id+'-local-help'}
              onChange={e=>submit('local-primary',{confirm:true,localPrimary:e.target.checked})}/>
              {t('优先使用此设备','Prefer this device')}</label>
          </div>
          <p id={id+'-local-help'}>{t('当前资料尚未配对。此选择仅保存在本机，创建双向同步空间时生效。加入已有空间会沿用该空间的设置。',
            'This profile is unpaired. Your choice stays on this device and applies when you create a two-way space. Joining an existing space keeps its setting.')}</p>
        </div>}
        {state.accountId&&<p>{t('这份资料已绑定同步账户。请用原账户、密码和配对密钥重新登录。',
          'This profile is linked. Sign in again with its original account, password and pairing key.')}</p>}
        {!state.mirror&&<div className={firstSetup?'sync-choice sync-two-way':''}>
          {firstSetup&&<div><h4>{t('多台设备都要编辑','Edit on multiple devices')}</h4>
            <p>{t('第一台设备创建同步账户，其他设备登录加入。双向同步后，可在这里或通过 Dot 切换主账本。',
              'Create a sync account on the first device and join on the others. With two-way sync, you can switch the primary ledger here or through Dot.')}</p></div>}
          <div className="fb-actions">
            {!state.accountId&&!state.needsScope&&<button type="button" className="fb-primary" disabled={disabled}
              onClick={()=>{setAccount(suggestedSyncAccount(userId));setMode('create');}}><KeyRound size={15}/>{create}</button>}
            <button type="button" className={state.accountId?'fb-primary':''} disabled={disabled}
              onClick={()=>{setShown('');setAccount(state.account||'');setMode('join');}}>{join}</button>
          </div>
        </div>}
        {!state.needsScope&&(!state.accountId||receiving)&&<div className={firstSetup?'sync-choice':'fb-actions'}>
          {firstSetup&&<div><h4>{t('由 Dot 记，电脑接收','Record with Dot')}</h4>
            <p>{t('以 Dot 为准，选“从 Dot 接收”。此模式仅单向接收，不能切换主账本。',
              'Choose Receive from Dot for one-way updates. You cannot switch the primary ledger in this mode.')}</p></div>}
          <button type="button" className={firstSetup?'':'fb-primary'} disabled={disabled}
            onClick={()=>{setShown('');setAccount(state.account||'');setMode('receive');}}><CloudDownload size={15}/>{receive}</button>
        </div>}
      </>}
    {!unavailable&&canExport&&<>
      <div className="fb-row"><h4><KeyRound size={16}/>{keyLabel}</h4>
        <div className="fb-actions"><button type="button" disabled={disabled} onClick={()=>shown?setShown(''):void showOrCopy(false)}>
          {shown?<EyeOff size={15}/>:<Eye size={15}/>}{shown?t('隐藏密钥','Hide key'):t('显示密钥','Show key')}</button>
          <button type="button" disabled={disabled} onClick={()=>void showOrCopy(true)}><Copy size={15}/>{copied?t('已复制','Copied'):t('复制密钥','Copy key')}</button></div>
      </div>
      {shown&&<code dir="ltr" className="sync-secret">{shown}</code>}
      <p>{t('仅在自己的另一台设备上输入密钥。复制后请清理剪贴板，切勿将密钥存入共享文件夹。','Enter the key only on your other device. Clear the clipboard after copying. Keep the key out of the shared folder.')}</p>
    </>}
    {!!warning&&!mode&&<p role="alert" className="fb-warning">{warning}</p>}
    {mode&&!unavailable&&<dialog ref={dialog} className="fb-dialog hk-sync-dialog" aria-labelledby={id+'-title'}
      onCancel={event=>{event.preventDefault();if(!doing)close();}}>
      <h3 id={id+'-title'}><ShieldCheck size={18}/>{mode==='create'?create:mode==='join'?join:mode==='receive'?receive:mode==='disable'?disable:resolve}</h3>
      {mode==='disable'?<p>{t('请先保存配对密钥。停用会退出同步账户并清除本机密钥，共享历史和账户绑定会保留。重新登录需要原账户、密码和密钥。',
        'Save your pairing key first. Signing out removes it from this device. Your account link and shared history stay intact. You need the original account, password and key to sign in again.')}</p>:mode==='resolve'?<>
        <p>{t('用本机版本解决上次发现的以下冲突。其他设备再次同步后会采用此版本，未冲突的记录仍会正常合并。',
          'Use this device’s version for the conflicts listed below. Other devices apply that choice on their next sync. Other records still merge normally.')}</p>
        {conflictList}
      </>:<>
        <p>{mode==='receive'?t('先让 Dot 在 Luna 创建单向空间，选相同范围，输入同步账户、密码和配对密钥。选择接收加密文件的本机文件夹。配对不会自动连接网盘。',
          'Ask Dot to create a one-way space in Luna. Match its scope and enter the sync credentials. Choose the local folder that receives encrypted files. Pairing does not connect a cloud drive.'):
          mode==='create'?t('在第一台设备选择专用文件夹。创建后保存配对密钥，其他设备需用同一账户、密码和密钥登录。',
          'Choose a dedicated folder on your first device. Save the pairing key. Other devices require the same account, password and key.'):
          t('选择第一台设备使用的同一共享文件夹，再输入那台设备上的配对密钥。',
          'Select the same shared folder as the first device and enter its pairing key.')}</p>
        {mode!=='receive'&&<p>{t('账户只在配对设备之间验证，无第三方认证服务器，也不验证邮箱。请单独保存密码和密钥。',
          'Only paired devices verify the account. There is no third-party authentication server or email verification. Keep the password and key safe.')}</p>}
        <fieldset className="sync-scope" disabled={disabled}>
          <legend>{scopeLabel}</legend>
          {mode!=='receive'&&<p>{state?.needsScope?legacy:t('创建后范围固定，所有设备必须选择相同的范围。',
            'The scope is fixed when you create a space. Choose the same scope on every device.')}</p>}
          {syncScopes.map(option=><label key={option} data-selected={scope===option}>
            <input type="radio" name={id+'-scope'} value={option} checked={scope===option} required
              disabled={requiredScope!==undefined&&requiredScope!==option}
              aria-label={names[option]} aria-describedby={id+'-'+option} onChange={()=>setScope(option)}/>
            <span>{names[option]}<small id={id+'-'+option}>{descriptions[option]}</small></span>
          </label>)}
        </fieldset>
        <label>{t('同步账户','Sync account')}<input className="sync-secret" value={account} disabled={disabled}
          readOnly={!!(state?.accountId&&state.account)} onChange={e=>setAccount(e.target.value)}
          autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!!account&&!accountValid}
          aria-describedby={id+'-account'}/></label>
        <small id={id+'-account'}>{t('3–80 个字符，支持中文、英文、数字或邮箱，不区分大小写。','Use 3–80 letters or numbers, or an email address. Case does not matter.')}</small>
        <label>{t('同步密码','Sync password')}<input ref={password} className="sync-secret" type="password" autoComplete="off"
          aria-describedby={id+'-password'} disabled={disabled} onChange={validateCredentials}/></label>
        <small id={id+'-password'}>{t('12–128 个字符，不能全为空格。','Use 12–128 characters, including a non-space character.')}</small>
        {mode==='create'?<label>{t('确认密码','Confirm password')}<input ref={repeated} className="sync-secret" type="password" autoComplete="off"
          aria-invalid={mismatch} disabled={disabled} onChange={validateCredentials}/></label>:
          <label>{keyLabel}<input ref={keyInput} className="sync-secret" type="password" autoComplete="off" dir="ltr"
            maxLength={1024} disabled={disabled} onChange={validateCredentials}/></label>}
        {mismatch&&<p role="alert" className="fb-warning">{t('两次输入的密码不一致。','Passwords do not match.')}</p>}
        <div className="fb-confirm-info"><bdi dir="ltr">{folder||t('未选择文件夹','No folder selected')}</bdi>
          <button type="button" disabled={disabled} onClick={()=>void choose()}><FolderOpen size={15}/>{folderLabel}</button>
        </div>
        {mode==='receive'?<>
        <label className="sync-auto"><input type="checkbox" role="switch" disabled={disabled} checked={automatic}
          aria-describedby={id+'-receive'} onChange={e=>setAutomatic(e.target.checked)}/>{scheduleLabel}</label>
        <small id={id+'-receive'}>{sendingHint}</small>
        <div className="fb-confirm-info sync-warning" id={id+'-replace'}>
          <strong>{automatic?t('配对后立即接收一次，之后自动检查更新。',
            'Receive once after pairing, then check for updates automatically.'):
            t('仅配对，不读取或更改账本。需要时点“立即更新”。',
              'Pair only. No records are read or changed until you select Update now or enable automatic updates.')}</strong>
          <p>{en?`When received, Dot’s version replaces local records in ${scope?names[scope]:'the selected scope'}. A local backup is made first. Local edits pause replacement for review and never upload. Device settings and other data stay unchanged.`:
            `接收时，Dot 将覆盖本机的${scope?'「'+names[scope]+'」':'所选范围'}记录。覆盖前先备份，发现本机独有修改时暂停询问。本机修改不上传，设备设置和范围外数据不变。`}</p>
          <p>{t('有差异时会发送加密核对请求给 Dot，包含条数和版本等信息，不含记录内容。',
            'If there are differences, Dot gets an encrypted review request with a count and version. It contains no record content.')}</p>
        </div></>:<>
        <p>{t('请自行在每台设备上连接这个文件夹。资料敏感，请限制访问。传输取决于设备在线及文件夹同步进度。同步前请单独备份。',
          'Connect the folder on each device yourself. Restrict access to this sensitive data. Delivery depends on connectivity and folder sync. Keep a separate backup.')}</p>
        <label className="sync-auto"><input type="checkbox" disabled={disabled} checked={automatic}
          onChange={e=>setAutomatic(e.target.checked)}/>{scheduleLabel}</label>
        </>}
      </>}
      {error&&<p role="alert" className="fb-warning">{warning}</p>}
      <div className="fb-actions"><button type="button" disabled={doing} onClick={close}>{t('取消','Cancel')}</button>
        <button type="button" className={mode==='resolve'||mode==='disable'?'fb-confirm':'fb-primary'}
          disabled={disabled||(mode==='resolve'?(!conflicts||!details.length):mode==='disable'?!signedIn:(!scopeValid||!folder||!accountValid||!authReady))}
          aria-describedby={mode==='receive'?id+'-replace':undefined} onClick={confirm}>
          {mode==='create'?create:mode==='join'?join:mode==='receive'?receiveAction:mode==='disable'?t('确认退出','Confirm sign out'):t('确认采用本机版本','Confirm local version')}
        </button>
      </div>
    </dialog>}
  </section>;
}
