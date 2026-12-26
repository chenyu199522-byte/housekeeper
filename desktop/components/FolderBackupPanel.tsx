import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ArchiveRestore, CalendarClock, CheckCircle2, ChevronDown, CircleAlert, Download,
  FileClock, FolderOpen, FolderSync, HardDriveDownload, History, RefreshCw, ShieldCheck,
} from 'lucide-react';
import type { BackupSettings } from '../types';
import { backupService, type BackupFileInfo } from '../services/backup';
import { db, type BackupPayload } from '../services/db';
import { COLLECTIONS, verifyBackup } from '../electron/backup-format.mjs';
import { readProtectedBackup } from './Protection';
import { deviceSyncBusy, planRestore, restoreWithoutSync, syncEvent, type RestorePlan } from '../services/deviceSync';
import './folder-backup.css';

type Props = {
  userId: string;
  lang: string;
  saved?: BackupSettings;
  draft?: BackupSettings;
  dirty: boolean;
  saving: boolean;
  onChange: (settings: BackupSettings) => void;
};
type Candidate = { payload: BackupPayload; name: string; plan?:RestorePlan };
type Notice = { text: string; failed?: boolean };
type Previous = { count: number; folder: string };
type Job = 'select' | 'write' | 'read' | 'restore' | 'export';

function formatTime(value: number | string, en: boolean) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(en ? 'en-US' : 'zh-CN', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : '—';
}

function formatSize(size: number) {
  if (!Number.isFinite(size) || size < 0) return '—';
  return size < 1024 * 1024 ? Math.ceil(size / 1024) + ' KB' : (size / (1024 * 1024)).toFixed(1) + ' MB';
}

function NumberOption({ label, unit, value, max, onChange }: {
  label: string; unit: string; value: number; max: number; onChange: (value: number) => void;
}) {
  const [empty, setEmpty] = useState(false);
  return <label className="fb-number">
    <span>{label}</span>
    <span className="fb-field">
      <input aria-label={label} type="number" inputMode="numeric" min={1} max={max} step={1}
        value={empty ? '' : value} onBlur={() => setEmpty(false)}
        onKeyDown={event => { if (['e', 'E', '-', '+', '.'].includes(event.key)) event.preventDefault(); }}
        onChange={event => {
          const input = event.currentTarget;
          setEmpty(input.value === '');
          if (input.value && Number.isFinite(input.valueAsNumber))
            onChange(Math.min(max, Math.max(1, Math.floor(input.valueAsNumber))));
        }} />
      <small>{unit} · 1–{max}</small>
    </span>
  </label>;
}

function fileContents(file: File) {
  return new Promise<unknown>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(Error('read'));
    reader.onload = () => {
      try { resolve(JSON.parse(String(reader.result))); }
      catch (error) { reject(error); }
    };
    reader.readAsText(file);
  });
}

function RestoreDialog({ candidate, en, busy, onCancel, onConfirm }: {
  candidate: Candidate; en: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const { payload, name } = candidate;
  const paired=candidate.plan?.paired||[];
  const [confirmed,setConfirmed]=useState(false);
  const scoped = payload.scope === 'user';
  const profile = payload.currentUser?.username || payload.data?.users?.[0]?.username;
  return <dialog className="fb-dialog" ref={dialog} aria-labelledby={heading} aria-busy={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h3 id={heading}><ArchiveRestore size={19} />{en ? 'Restore this backup?' : '确认恢复这份备份？'}</h3>
    <div className="fb-confirm-info">
      <strong translate="no">{name}</strong>
      <span>{formatTime(payload.timestamp!, en)}</span>
      <span>{scoped ? (en ? 'One profile' : '单个用户') : (en ? 'All profiles' : '所有资料')}
        {scoped && typeof profile === 'string' && <bdi translate="no"> · {profile}</bdi>}</span>
      <small><ShieldCheck size={15} />{payload.integrity
        ? (en ? 'Checksum verified' : '完整性校验通过')
        : (en ? 'Legacy format without a checksum' : '旧版格式，无完整性校验码')}</small>
    </div>
    <p>{scoped
      ? (en ? 'Restoring replaces data for the profile in this file. Other profiles are kept.'
        : '将覆盖文件中对应用户的资料，其他用户的资料保留。')
      : (en ? 'This backup can replace data and settings for every profile on this device.'
        : '这份备份可能覆盖本机所有用户的资料和设置。')}</p>
    {!!paired.length&&<div className="fb-confirm-info">
      <strong>{en?'Save the pairing keys and folders first':'请先保存配对密钥和目录'}</strong>
      {paired.map(({id,folder})=><small key={id} translate="no">
        {payload.data?.users?.find(profile=>profile.id===id)?.username||id} · <bdi>{folder}</bdi>
      </small>)}
      <p>{en?'Restoring signs these profiles out before replacing data. Account links and shared history are kept. Sign back in with the original account, password and pairing key. Missing records in this backup will not count as deletions.':
        '恢复前以上资料会在本机退出同步。账户绑定和共享历史会保留。请使用原账户、密码和配对密钥重新登录，旧备份缺少的记录不会被视为删除。'}</p>
      <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
        {' '}{en?'I saved the keys and agree to sign out':'我已保存密钥，同意在本机退出同步'}</label>
    </div>}
    <p className="fb-warning">{en
      ? 'This cannot be undone. Back up any changes you need first. The app will reload after recovery.'
      : '恢复无法撤销。请先备份需要保留的改动，成功后将重新加载。'}</p>
    <div className="fb-actions">
      <button type="button" autoFocus disabled={busy} onClick={onCancel}>{en ? 'Cancel' : '取消'}</button>
      <button className="fb-confirm" type="button" disabled={busy||!!paired.length&&!confirmed} onClick={onConfirm}>
        {busy ? (en ? 'Restoring…' : '正在恢复…') : (en ? 'Confirm and restore' : '确认覆盖并恢复')}
      </button>
    </div>
  </dialog>;
}

export default function FolderBackupPanel({ userId, lang, saved, draft, dirty, saving, onChange }: Props) {
  const en = lang === 'en';
  const settings = backupService.normalizeSettings(draft);
  const current = backupService.normalizeSettings(saved);
  const { folderPath, scope } = current;
  const native = window.katanos;
  const demo = native?.demoMode === true;
  const heading = useId();
  const input = useRef<HTMLInputElement>(null);
  const token = useRef(0);
  const inProgress = useRef(false);
  const [job, setJob] = useState<Job>();
  const [notice, setNotice] = useState<Notice>();
  const [legacy, setLegacy] = useState<Previous>();
  const [candidate, setCandidate] = useState<Candidate>();
  const [history, setHistory] = useState<BackupFileInfo[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [limit, setLimit] = useState(5);
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [last, setLast] = useState(current);
  const [syncing,setSyncing] = useState(deviceSyncBusy);
  useEffect(() => {
    const update=()=>setSyncing(deviceSyncBusy());
    window.addEventListener(syncEvent,update);
    return ()=>window.removeEventListener(syncEvent,update);
  },[]);
  const disabled = demo || saving || !!job || !!candidate;
  const folderChanged = folderPath !== settings.folderPath;
  const oldInterval = !settings.intervalHours && (settings.interval === '30m' || settings.interval === 'monthly');
  const hours = settings.intervalHours ?? (settings.interval === 'weekly' ? 168 : parseInt(settings.interval, 10) || 24);

  useEffect(() => {
    const invalidate = () => { token.current++; setCandidate(undefined); };
    const off = native?.onLockChange?.(state => { if (state.locked) invalidate(); });
    return () => { token.current++; off?.(); };
  }, [native, userId]);

  useEffect(() => {
    if (demo || !native?.driveBackupStatus) return;
    let active = true;
    native.driveBackupStatus().then(status => {
      if (!active) return;
      const count = status.pendingCount ?? (status.pending ? 1 : 0);
      if (count || status.syncDirectory) setLegacy({ count, folder: status.syncDirectory || '' });
    }).catch(() => {
      if (active) setNotice({ failed: true, text: en ? 'Could not check the old queue.' : '旧版备份队列暂时无法读取。' });
    });
    return () => { active = false; };
  }, [demo, native, en]);

  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.userId === userId && detail.folderPath === folderPath && detail.scope === scope)
        setRefresh(value => value + 1);
    };
    window.addEventListener('katanos:backup-status', update);
    return () => window.removeEventListener('katanos:backup-status', update);
  }, [userId, folderPath, scope]);

  useEffect(() => {
    setLimit(5);
    setHistory([]);
    setNotice(undefined);
  }, [userId, folderPath, scope]);

  useEffect(() => {
    if (demo) return;
    const profile = db.profile.getCurrentUser();
    const persisted = backupService.normalizeSettings(profile?.id === userId ? profile.backupSettings : saved);
    setLast(persisted.folderPath === folderPath && persisted.scope === scope
      ? persisted : backupService.normalizeSettings(saved));
    if (!folderPath || folderChanged) return;
    let active = true;
    setLoading(true);
    setHistoryError(false);
    backupService.getBackupHistory(folderPath, userId)
      .then(files => { if (active) setHistory(files); })
      .catch(() => { if (active) { setHistory([]); setHistoryError(true); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [folderPath, folderChanged, scope, saved, refresh, userId, demo]);

  function change(patch: Partial<BackupSettings>) {
    const next = { ...settings, ...patch };
    if (next.folderPath !== folderPath || next.scope !== scope) {
      next.lastBackupAt = null;
      next.lastBackupStatus = null;
    }
    setNotice(undefined);
    onChange(next);
  }

  async function run(kind: Job, action: (active: () => boolean) => Promise<void>) {
    if (inProgress.current || demo || saving) return;
    inProgress.current = true;
    const id = ++token.current;
    setJob(kind);
    setNotice(undefined);
    try { await action(() => id === token.current); }
    catch {
      if (id !== token.current) return;
      const messages: Record<Job, string> = {
        select: en ? 'Could not open the folder picker.' : '无法打开文件夹选择器。',
        write: en ? 'Backup failed. Check that the drive is online and the folder is writable.' : '备份失败，请检查磁盘是否在线、文件夹是否可写。',
        read: en ? 'Unable to validate this backup. Choose an intact backup file.' : '文件无法读取或未通过校验，请选择完整的备份文件。',
        restore: candidate?.plan?.paired.length
          ? (en ? 'Restore failed. Check the backup and pairing status before retrying.' : '恢复失败，请核对备份和配对状态后重试。')
          : (en ? 'Restore failed. Check the file and profile before retrying.' : '恢复失败，请核对文件和用户资料后重试。'),
        export: en ? 'Could not save the copy. The original queue is unchanged.' : '另存失败，原队列保持不变。',
      };
      setCandidate(undefined);
      setNotice({ failed: true, text: messages[kind] });
    } finally {
      inProgress.current = false;
      setJob(undefined);
    }
  }

  const chooseFolder = () => run('select', async active => {
    const path = await backupService.selectBackupFolder();
    if (active() && path && path !== settings.folderPath) change({ folderPath: path });
  });

  const backUp = () => run('write', async active => {
    if (dirty || !folderPath) return;
    const result = await backupService.triggerBackupNow(userId, current);
    if (!active()) return;
    setRefresh(value => value + 1);
    if (!result.success) throw Error('failed');
    setNotice({ text: en ? 'Backup saved to the selected folder.' : '备份已写入所选文件夹。' });
  });

  const inspect = (name: string, read: () => Promise<unknown>, listed?: BackupFileInfo) => run('read', async active => {
    const contents = await read();
    if (!active()) return;
    const payload: BackupPayload | undefined = await readProtectedBackup(contents);
    if (payload === undefined || !active()) return;
    if (!payload?.data || typeof payload.data !== 'object' || Array.isArray(payload.data) ||
        !Object.keys(COLLECTIONS).some(key => Array.isArray(payload.data?.[key])) ||
        !payload.timestamp || !Number.isFinite(Date.parse(payload.timestamp)))
      throw Error('format');
    if (listed && (listed.scope !== payload.scope || !payload.integrity ||
        (listed.scope === 'user' && payload.userId !== userId))) throw Error('scope');
    await verifyBackup(payload);
    const plan=await planRestore(userId,db.restoreProfileIds(payload));
    if (active()) setCandidate({ name, payload, plan });
  });

  const restore = () => run('restore', async () => {
    if (!candidate) return;
    await restoreWithoutSync(userId,candidate.plan,candidate.payload);
    window.location.reload();
  });

  const exportQueue = () => run('export', async active => {
    const result = await native!.exportQueuedBackup();
    if (active() && !result.canceled) setNotice({ text: en
      ? 'Saved the latest copy. The old queue is unchanged.'
      : '已另存最新一份，原队列保持不变。' });
  });

  return <section className="hk-fb" aria-labelledby={heading}>
    <header className="fb-row">
      <h3 id={heading}><FolderSync size={20} />{en ? 'Folder backups' : '文件夹备份'}</h3>
      <span className="fb-pill" data-enabled={!dirty && !!folderPath && current.enabled}>
        {dirty ? (en ? 'Unsaved' : '待保存') : !folderPath ? (en ? 'Not configured' : '未配置')
          : current.enabled ? (en ? 'Scheduled' : '已启用') : (en ? 'Paused' : '已暂停')}
      </span>
    </header>
    <fieldset disabled={disabled} className="fb-settings">
      <div className="fb-destination fb-row">
        <div>
          <small>{en ? 'Destination' : '备份位置'}</small>
          {settings.folderPath
            ? <strong translate="no" dir="ltr">{settings.folderPath}</strong>
            : <strong>{en ? 'Choose a folder on this computer' : '请选择本机可访问的文件夹'}</strong>}
        </div>
        <button type="button" disabled={!native?.selectBackupFolder} onClick={chooseFolder}>
          <FolderOpen size={16}/>{settings.folderPath ? (en ? 'Change folder' : '更换文件夹') : (en ? 'Choose folder' : '选择文件夹')}
        </button>
      </div>
      <p>{en ? 'Use a local, removable or mounted cloud drive. Housekeeper writes a file here. Cloud syncing is handled by your drive client.'
        : '支持本地硬盘、移动盘或已挂载的云盘。管家只写入文件，云端同步由对应的网盘客户端完成。'}</p>
      <div className="fb-grid">
        <div className="fb-scope">
          <span>{en ? 'Include' : '备份范围'}</span>
          <div role="group" aria-label={en ? 'Backup scope' : '备份范围'}>
            {(['user', 'all'] as const).map(value => <button type="button" key={value}
              aria-pressed={settings.scope === value} onClick={() => change({ scope: value })}>
              {value === 'user' ? (en ? 'Current profile' : '当前用户') : (en ? 'All profiles' : '所有资料')}
            </button>)}
          </div>
        </div>
        {oldInterval ? <div className="fb-number">
          <span>{en ? 'Schedule' : '备份间隔'}</span>
          <button type="button" onClick={() => change({ intervalHours: settings.interval === '30m' ? 1 : 168 })}>
            {backupService.getIntervalLabel(settings.interval, lang)} · {en ? 'Use hours' : '改用小时'}
          </button>
        </div> : <NumberOption label={en ? 'Interval' : '备份间隔'} unit={en ? 'hours' : '小时'} value={hours}
          max={168} onChange={intervalHours => change({ intervalHours })} />}
        {settings.retentionMode === 'days' ? <div className="fb-number">
          <span>{en ? 'Retention' : '保留期限'}</span>
          <button type="button" onClick={() => change({ retentionMode: 'count', retentionValue: 10 })}>
            {settings.retentionValue} {en ? 'days · Use copies' : '天 · 改按份数'}
          </button>
        </div> : <NumberOption label={en ? 'Keep latest' : '保留最近'} unit={en ? 'copies' : '份'} max={100}
          value={settings.retentionValue} onChange={retentionValue => change({ retentionMode: 'count', retentionValue })} />}
      </div>
      <div className="fb-row fb-schedule">
        <label>
          <input type="checkbox" role="switch" checked={settings.enabled} disabled={!settings.folderPath && !settings.enabled}
            onChange={event => change({ enabled: event.target.checked })} />
          <span>{en ? 'Automatic backups' : '启用自动备份'}</span>
        </label>
        <label>
          <input type="checkbox" checked={settings.runOnStartup} disabled={!settings.enabled}
            onChange={event => change({ runOnStartup: event.target.checked })} />
          {en ? 'Back up on startup if overdue' : '启动时补做已到期的备份'}
        </label>
      </div>
      <p>{en ? 'Schedules run while the app is open and unlocked. Older copies in the same scope are pruned after a successful write.'
        : '应用运行且解锁时执行计划。新备份写入成功后，按保留规则清理同一范围的旧备份。'}</p>
    </fieldset>
    {dirty && <p className="fb-warning">{en ? 'Select Save Changes to apply these settings before backing up.' : '请先点「保存更改」使设置生效，再执行备份。'}</p>}
    <div className="fb-row fb-status">
      <div><small><CalendarClock size={14}/>{en ? 'Last successful backup' : '上次成功备份'}</small>
        <strong>{last.lastBackupAt ? formatTime(last.lastBackupAt, en) : (en ? 'No backup yet' : '暂无备份')}</strong>
        {last.lastBackupStatus === 'failed' && <p className="fb-warning">{en ? 'Last attempt failed' : '最近一次尝试失败'}</p>}
      </div>
      <button type="button" className="fb-primary" onClick={backUp}
        disabled={disabled || dirty || !folderPath || !native?.writeBackupFile}>
        <HardDriveDownload size={16}/>{job === 'write' ? (en ? 'Backing up…' : '备份中…') : (en ? 'Back up now' : '立即备份')}
      </button>
    </div>
    {notice && <p role={notice.failed ? 'alert' : 'status'} className={notice.failed ? 'fb-warning' : 'fb-ok'}>
      {notice.failed ? <CircleAlert size={15}/> : <CheckCircle2 size={15}/>}{notice.text}
    </p>}
    <section className="fb-history">
      <div className="fb-row">
        <h4><History size={17}/>{en ? 'Backup history' : '备份历史'}</h4>
        <div className="fb-actions">
          <button type="button" disabled={disabled || !folderPath || folderChanged || loading} onClick={() => setRefresh(value => value + 1)}>
            <RefreshCw size={14}/>{en ? 'Refresh' : '刷新'}
          </button>
          <button type="button" disabled={disabled || syncing} onClick={() => input.current?.click()}>
            <ArchiveRestore size={15}/>{en ? 'Restore from file' : '从文件恢复'}
          </button>
          <input type="file" hidden accept=".json,application/json" ref={input} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void inspect(file.name, () => fileContents(file));
          }}/>
        </div>
      </div>
      <p>{en ? 'Only backups of this profile and all-profile backups in the saved folder are shown.'
        : '仅列出已保存目录中属于当前用户或覆盖所有资料的备份。'}</p>
      {folderChanged ? <p>{en ? 'Save the new destination to load its history.' : '保存新位置后再读取该目录的历史。'}</p>
        : loading ? <p>{en ? 'Reading files…' : '读取中…'}</p>
        : historyError ? <p className="fb-warning">{en ? 'Cannot read this folder. Check the drive.' : '无法读取文件夹，请检查磁盘连接。'}</p>
        : !history.length ? <p>{en ? 'No matching backups. You can still choose a file.' : '暂无符合范围的备份，仍可手动选择文件恢复。'}</p>
        : <ul>{history.slice(0, limit).map(file => <li key={file.path} className="fb-row">
          <div className="fb-file"><FileClock size={17}/><div>
            <strong translate="no" title={file.name}>{file.name}</strong>
            <small>{formatTime(file.mtime, en)} · {formatSize(file.size)} · {file.scope === 'all'
              ? (en ? 'All profiles' : '所有资料') : (en ? 'Current profile' : '当前用户')}</small>
          </div></div>
          <button type="button" disabled={disabled || syncing || !native?.readListedBackup}
            onClick={() => inspect(file.name, () => native!.readListedBackup(file.path), file)}>
            {en ? 'Restore' : '恢复'}
          </button>
        </li>)}</ul>}
      {!folderChanged && !loading && history.length > limit &&
        <button type="button" onClick={() => setLimit(value => value + 10)}>
          <ChevronDown size={14}/>{en ? 'Show more' : '显示更多'} · {history.length - limit}
        </button>}
    </section>
    {legacy && <aside className="fb-legacy">
      <div className="fb-row">
        <h4>{en ? 'Previous backup location' : '旧版备份位置'}</h4>
        {!!legacy.count && <button type="button" disabled={disabled || !native?.exportQueuedBackup} onClick={exportQueue}>
          <Download size={14}/>{en ? 'Save latest copy' : '另存最新备份'}
        </button>}
      </div>
      {legacy.folder && <p translate="no">{legacy.folder}</p>}
      <p>{en ? 'Automatic delivery has stopped. Pending copies: ' : '旧版自动交付已停用，待交付 '}{legacy.count}
        {en ? '.' : ' 份。'}{!folderPath && (en ? ' Choose a folder above to resume scheduled backups.' : '如需继续自动备份，请在上方重新选择文件夹。')}</p>
    </aside>}
    {candidate && <RestoreDialog candidate={candidate} en={en} busy={job === 'restore' || syncing}
      onCancel={() => setCandidate(undefined)} onConfirm={restore}/>}
  </section>;
}
