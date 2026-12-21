const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {sealJson,openJson,isSealed,protectionEnabled} = require('./protected-json.cjs');

async function atomicJson(file, data, {compact = false} = {}) {
  await fs.mkdir(path.dirname(file), {recursive:true});
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  const json = JSON.stringify(data, null, compact ? 0 : 2);
  try {
    const handle = await fs.open(tmp, 'wx');
    try { await handle.writeFile(json, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    if (await fs.readFile(tmp, 'utf8') !== json) throw new Error('备份写入校验失败。');
    await fs.rename(tmp, file);
  } finally { await fs.unlink(tmp).catch(()=>{}); }
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

const BACKUP_NAME = /^housekeeper-cloud-[\w.-]+\.json$/;
const DESTINATION_MARKER = '.housekeeper-backup-destination.json';

// No Google credentials are handled here. Drive for desktop owns cloud transport.
// A delivery receipt proves local handoff only, never remote upload.
function createDriveBridge(dataDir, appVersion) {
  const root = path.join(dataDir, 'cloud-backup');
  const configFile = path.join(root,'config.json');
  let queue = Promise.resolve();
  const serial = fn => { const task = queue.catch(()=>{}).then(fn); queue = task; return task; };
  const config = () => readJson(configFile, {enabled:false});
  const deliveryFile = path.join(root,'delivered.json');
  const errorFile = path.join(root,'error.json');
  const validTime = value => typeof value==='string' && Number.isFinite(Date.parse(value));
  const isDelivered = (c,name,receipt,staged) =>
    !!c.destinationId && receipt?.destinationId===c.destinationId &&
    receipt.fileName===name && validTime(receipt.deliveredAt) && !!receipt.digest &&
    (name!==staged?.fileName || receipt.digest===staged.digest);
  const outbox = path.join(root,'outbox');
  const pendingNames = async () => (await fs.readdir(outbox).catch(e=>{
    if(e.code==='ENOENT')return [];
    throw e;
  })).filter(n=>BACKUP_NAME.test(n)).sort();
  let active = null;
  const deliveryError = (message, state='action') => Object.assign(new Error(message),{driveState:state});
  const recorded = new WeakSet();
  async function recordError(error, kind='prepare') {
    // The autosave caller may also catch this same failure.
    if (recorded.has(error)) return;
    await atomicJson(errorFile,{message:String(error.message||error),at:new Date().toISOString(),
      attemptedAt:active?.at,kind,state:error.driveState||'failed'});
    if (error instanceof Error) recorded.add(error);
  }
  async function track(kind, work, keepPrepared=false) {
    active={kind,at:new Date().toISOString()};
    try { return await work(); }
    catch(error) { await recordError(error,kind); if(!keepPrepared) throw error; }
    finally { active=null; }
  }
  async function destination(c) {
    if (!c.syncDirectory || !path.isAbsolute(c.syncDirectory)) throw deliveryError('尚未配置 Google Drive 同步目录。');
    // Never recreate a missing mount or silently fall back to a different disk.
    let marker;
    try {
      marker=await readJson(path.join(c.syncDirectory,DESTINATION_MARKER),null);
      if (!marker) await fs.stat(c.syncDirectory);
    } catch (e) {
      if (['ENOENT','ENODEV','ENETUNREACH','EHOSTUNREACH'].includes(e.code))
        throw deliveryError('Google Drive 同步目录离线。请检查桌面客户端和原挂载位置，恢复后会自动重试。','offline');
      throw deliveryError('无法读取 Google Drive 同步目录的绑定标识，请检查原目录及访问权限。');
    }
    if (!marker || !c.destinationId || marker.id !== c.destinationId || marker.folderId !== c.folderId || marker.account !== c.account)
      throw deliveryError('Google Drive 同步目录标识不符。请核对原账户与目录，本地备份未覆盖。');
    return c.syncDirectory;
  }
  async function deliver(c) {
    if (!c.enabled || c.transport !== 'drive-desktop') return;
    const dir = await destination(c);
    const receipts = await readJson(deliveryFile,{files:{}});
    const names = await pendingNames();
    const staged = await readJson(path.join(root,'staged.json'),null);
    for (const name of names) {
      // Recheck the pause switch and target before each file.
      const latest = await config();
      if (!latest.enabled || latest.transport !== c.transport || latest.destinationId !== c.destinationId) return;
      if (isDelivered(c,name,receipts.files[name],staged)) continue;
      let bytes = await fs.readFile(path.join(root,'outbox',name));
      const stored = JSON.parse(bytes.toString('utf8'));
      const backup = openJson(stored);
      if (!backup.integrity || backup.scope !== 'all') throw new Error('同步队列必须是带校验的完整备份。');
      const {verifyBackup,hasProfileApiKey,sealPortableBackup} = await import('./backup-format.mjs');
      await verifyBackup(backup);
      if (name===staged?.fileName && backup.integrity.digest!==staged.digest)
        throw deliveryError('最新备份与本机队列摘要不符，请核对本机备份。');
      // Legacy outbox entries are immutable. Keep their local identity and
      // produce a verified portable copy in memory before writing any bytes.
      let exportDigest, publish = backup;
      if (hasProfileApiKey(backup)) {
        const portable = await sealPortableBackup(backup,backup.appVersion);
        if (backup.readingGuide?.timeZone) portable.readingGuide.timeZone=backup.readingGuide.timeZone;
        await verifyBackup(portable,{requireSeal:true});
        publish = portable;
        exportDigest = portable.integrity.digest;
      }
      // Reuse exactly the queued ciphertext. For a legacy queue or a redacted
      // copy, seal in memory before handing even the temporary file to Drive.
      const encrypted = isSealed(stored) || protectionEnabled('backup');
      if (publish !== backup || (encrypted && !isSealed(stored))) {
        const packed = sealJson(publish,'backup');
        if (encrypted && !isSealed(packed)) throw deliveryError('无法安全交付受保护的备份，请先解锁备份。');
        bytes = Buffer.from(JSON.stringify(packed,null,2));
      }
      function acceptExisting(existing) {
        if (!existing || existing.equals(bytes)) return;
        // A lost receipt may leave a valid ciphertext with a different IV.
        // Compare the complete authenticated contents without overwriting it.
        if (encrypted) {
          try {
            const prior = JSON.parse(existing.toString('utf8'));
            if (isSealed(prior) && JSON.stringify(openJson(prior)) === JSON.stringify(publish)) {
              bytes = existing;
              return;
            }
          } catch { /* Keep an unreadable or conflicting destination intact. */ }
        }
        throw deliveryError('同步目录存在同名但内容不同的备份，未覆盖。');
      }
      await destination(c);
      const target = path.join(dir,name);
      let existing;
      try {existing=await fs.readFile(target);} catch(e) {if(e.code!=='ENOENT')throw e;}
      acceptExisting(existing);
      if (!existing) {
        // A conflicting receipt requires reconciliation. Do not recreate a previously
        // handed-off file which may have been deliberately removed from Drive.
        if(receipts.files[name]?.destinationId===c.destinationId)
          throw deliveryError('本机回执与备份不符，请先在原同步目录核对文件。');
        // The closed, verified temporary file is renamed only after writing finishes.
        const tmp = path.join(dir,`.housekeeper-${crypto.randomUUID()}.tmp`);
        try {
          if (!encrypted && protectionEnabled('backup')) throw deliveryError('备份保护已变更，请重试交付。');
          const h = await fs.open(tmp,'wx');
          try {await h.writeFile(bytes);await h.sync();} finally {await h.close();}
          if (!(await fs.readFile(tmp)).equals(bytes)) throw new Error('同步目录写入校验失败。');
          const current = await config();
          if (!current.enabled || current.transport !== c.transport || current.destinationId !== c.destinationId) return;
          await destination(c);
          // A UUID backup name belongs to this serialized producer.
          try {existing=await fs.readFile(target);} catch(e) {if(e.code!=='ENOENT')throw e;}
          if (existing) {
            acceptExisting(existing);
          } else await fs.rename(tmp,target);
        } finally {await fs.unlink(tmp).catch(()=>{});}
      }
      if (!(await fs.readFile(target)).equals(bytes)) throw new Error('同步副本校验失败。');
      const receipt = {destinationId:c.destinationId,digest:backup.integrity.digest,exportDigest,
        fileName:name,sizeBytes:bytes.length,attemptedAt:active?.at,deliveredAt:new Date().toISOString()};
      receipts.files[name]=receipt;
      receipts.latest=receipt;
      await atomicJson(deliveryFile,receipts);
    }
    // A retry cannot repair a failed snapshot. A new successful stage clears it.
    if ((await readJson(errorFile,null))?.kind!=='prepare') await fs.unlink(errorFile).catch(()=>{});
  }
  async function prune(c) {
    const names = (await fs.readdir(path.join(root,'outbox'))).filter(n=>BACKUP_NAME.test(n)).sort().reverse();
    const receipts = await readJson(deliveryFile,{files:{}});
    // An offline Drive must not cause unsent generations to be discarded.
    for (const old of names.slice(10)) {
      if (c.transport === 'drive-desktop' && !isDelivered(c,old,receipts.files[old])) continue;
      await fs.unlink(path.join(root,'outbox',old)).catch(()=>{});
    }
    // Never delete anything from the Drive destination.
  }
  return {
    configureDesktop(syncDirectory) { return serial(async()=>{
      const c = await config();
      if (!c.folderId || !c.account) throw new Error('需要已有的云端账户和目标文件夹配置。');
      if (!path.isAbsolute(syncDirectory)) throw new Error('同步目录必须是绝对路径。');
      const dir = await fs.realpath(syncDirectory), local = path.resolve(dataDir);
      const relative = path.relative(local,dir);
      const reverse = path.relative(dir,local);
      if (!relative || (!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)) ||
          !reverse || (!reverse.startsWith('..'+path.sep)&&!path.isAbsolute(reverse)))
        throw new Error('同步目录必须与本地数据目录分开。');
      if (!(await fs.stat(dir)).isDirectory()) throw new Error('请选择已有同步文件夹。');
      const markerFile=path.join(dir,DESTINATION_MARKER);
      let marker=await readJson(markerFile,null);
      if (marker && (marker.folderId!==c.folderId||marker.account!==c.account||!marker.id)) throw new Error('同步目录已绑定其他云端目标。');
      if (!marker) {
        marker={id:crypto.randomUUID(),folderId:c.folderId,account:c.account};
        await atomicJson(markerFile,marker);
      }
      await atomicJson(configFile,{...c,transport:'drive-desktop',syncDirectory:dir,destinationId:marker.id,configuredAt:new Date().toISOString()});
      return this.status();
    }); },
    async status() {
      // Read local job evidence only. Listing this page must not probe or wake Drive.
      const c = await config();
      const desktop = c.transport==='drive-desktop';
      const [staged,uploaded,delivery,failure,names]=await Promise.all([
        readJson(path.join(root,'staged.json'),null), readJson(path.join(root,'uploaded.json'),null),
        readJson(deliveryFile,{files:{}}), readJson(errorFile,null), desktop ? pendingNames() : [],
      ]);
      const delivered = name => isDelivered(c,name,delivery.files[name],staged);
      const handedOff=desktop && !!staged && !!delivered(staged.fileName);
      // The heartbeat processes only the latest generation. Preserve digest-only
      // legacy suppression, but never treat it as remote verification.
      const legacyPending=!!staged && staged.digest!==uploaded?.digest;
      const unsent=names.filter(name=>!delivered(name)).length;
      const missingFile=desktop && !!staged && !handedOff && !names.includes(staged.fileName);
      const pendingCount=desktop ? unsent+Number(missingFile) : Number(legacyPending);
      const lastDelivery=desktop ? Object.entries(delivery.files).reduce((last,[name,row])=>
        delivered(name)&&(!last||Date.parse(row.deliveredAt)>Date.parse(last.deliveredAt)) ? row : last,null) : null;
      const lastDeliveredAt=lastDelivery?.deliveredAt||null;
      const lastUploadedAt=c.folderId && uploaded?.folderId===c.folderId && typeof uploaded.fileId==='string' &&
        uploaded.fileId.trim() && typeof uploaded.digest==='string' && uploaded.digest.trim() &&
        BACKUP_NAME.test(uploaded.fileName) && validTime(uploaded.uploadedAt) ? uploaded.uploadedAt : null;
      const expectedDigest = handedOff ? delivery.files[staged.fileName].exportDigest ?? staged.digest : staged?.digest;
      const verified=lastUploadedAt && staged && uploaded.fileName===staged.fileName &&
        uploaded.digest===expectedDigest && Date.parse(lastUploadedAt)>=Date.parse(staged.timestamp) &&
        (!desktop || Date.parse(lastUploadedAt)>=Date.parse(c.configuredAt));
      const cloudState=!staged ? 'none' : verified ? 'verified' :
        (desktop ? !handedOff : legacyPending) ? 'waiting' : 'unverified';
      const lastSuccessAt=desktop ? lastDeliveredAt : lastUploadedAt;
      // An empty polling tick never advances the recorded attempt or success.
      const events=[{kind:'prepare',at:staged?.timestamp},
        {kind:desktop?'handoff':'upload',at:lastDelivery?.attemptedAt||lastSuccessAt,fromReceipt:!lastDelivery?.attemptedAt},
        {kind:failure?.kind,at:failure?.attemptedAt||failure?.at,fromReceipt:!failure?.attemptedAt},active];
      const latest=events.reduce((last,next)=>validTime(next?.at)&&(!last||Date.parse(next.at)>=Date.parse(last.at))?next:last,null);
      const weakAck=!desktop && staged && !legacyPending && !verified;
      const runState=!c.folderId ? 'action' : !c.enabled ? 'paused' : active ? 'processing' :
        missingFile||weakAck ? 'action' :
        failure ? (failure.state==='offline'||failure.state==='action' ? failure.state : 'failed') :
        pendingCount ? 'queued' : 'idle';
      return {enabled:!!c.enabled,connected:!!c.folderId,account:c.account||'',folderUrl:c.folderUrl||'',
        transport:c.transport||'codex-heartbeat',syncDirectory:c.syncDirectory||'',
        needsFreshBackup:desktop&&(!staged||Date.parse(staged.timestamp)<Date.parse(c.configuredAt)),
        intervalHours:6,lastDeliveredAt,lastPreparedAt:staged?.timestamp||null,lastUploadedAt,
        lastAttemptAt:latest?.at||null,lastAttemptKind:latest?.kind||null,attemptFromReceipt:!!latest?.fromReceipt,
        lastSuccessAt,runState,cloudState,pending:pendingCount>0,pendingCount,
        error:missingFile?'本机队列缺少最近生成的备份文件，请先核对原文件。':
          weakAck?'旧上传回执缺少当前文件或目标凭据，请在原云端文件夹核对。':failure?.message||null};
    },
    setEnabled(enabled) { return serial(async()=>{
      const c = await config();
      if (enabled && !c.folderId) throw new Error('请先在 Codex 对话中连接 Google Drive 自动备份。');
      await atomicJson(configFile,{...c,enabled:enabled===true});
      return this.status();
    }); },
    retry() { return serial(async()=>{
      const c=await config();
      await track('handoff',()=>deliver(c));
      return this.status();
    }); },
    stage(payload, force=false) { return serial(async()=>{
      const c = await config();
      if (!c.enabled || !c.folderId) return {prepared:false};
      const last = await readJson(path.join(root,'staged.json'),null);
      const reconfigured=c.transport==='drive-desktop'&&last&&Date.parse(last.timestamp)<Date.parse(c.configuredAt);
      if (!force && !reconfigured && last && Date.now()-Date.parse(last.timestamp)<6*60*60*1000) {
        await track('handoff',()=>deliver(c),true);
        return {prepared:false};
      }
      const file = await track('prepare',async()=>{
        const {sealPortableBackup} = await import('./backup-format.mjs');
        if (payload.scope !== 'all') throw new Error('自动云备份必须包含全部个人资料。');
        const backup = await sealPortableBackup({...payload,timestamp:new Date().toISOString(),backupId:crypto.randomUUID()},appVersion);
        const fileName = `housekeeper-cloud-${backup.timestamp.replace(/[:.]/g,'-')}-${backup.backupId}.json`;
        const file = path.join(outbox,fileName);
        await atomicJson(file,sealJson(backup,'backup'));
        await atomicJson(path.join(root,'staged.json'),{fileName,timestamp:backup.timestamp,digest:backup.integrity.digest});
        await fs.unlink(errorFile).catch(()=>{});
        return file;
      });
      await track('handoff',()=>deliver(c),true);
      await prune(c);
      return {prepared:true,path:file};
    }); },
    recordError,
  };
}
module.exports = {atomicJson, readJson, createDriveBridge};
