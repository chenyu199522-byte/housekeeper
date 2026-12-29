const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {atomicJson} = require('./backup-files.cjs');
const {writeBusinessBackup,readBusinessBackup} = require('./business-backups.cjs');
const {archiveDuplicate, receiptExists} = require('./control-receipts.cjs');
const {appVersionDefault,coded,checkVersions,errorCode,externalPermitted,externalFailure}=require('./control-errors.cjs');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ACTIONS = ['status', 'capabilities', 'primary', 'query', 'read', 'preview', 'commit', 'result', 'undo-preview', 'undo-commit'];
const MAX_BYTES = 10 * 1024 * 1024;

async function ensureDirectory(dir) {
  await fs.mkdir(dir, {recursive: true});
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('助手目录必须是普通文件夹');
}

async function ordinaryFile(file, maxBytes = MAX_BYTES) {
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) throw new Error('助手请求文件无效或超过 10 MB');
  const handle = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (opened.ino !== before.ino || opened.dev !== before.dev || !opened.isFile()) throw new Error('助手请求文件在读取前已变化');
    const bytes = await handle.readFile();
    if (bytes.length > maxBytes) throw new Error('助手请求文件超过 10 MB');
    return {bytes,receivedAt:opened.mtimeMs};
  } finally { await handle.close(); }
}

/** File-only control channel. It never accepts executable code, paths or raw DB writes. */
function createAssistantControl(root, {execute, ready = () => true,appVersion=appVersionDefault,currentUser=()=>undefined, onRejected, externalAllowed}) {
  const base = path.join(root, 'control');
  const folders = Object.fromEntries(['requests', 'processing', 'responses', 'processed'].map(name => [name, path.join(base, name)]));
  let serial = Promise.resolve(), timer;
  const init = async () => { for (const dir of [root, base, ...Object.values(folders)]) await ensureDirectory(dir); };
  const run = async () => {
    // During cold start the renderer has no owner yet. Only reject requests
    // in that state, so a locked launch cannot strand a command until unlock.
    if (!ready() && externalPermitted(externalAllowed)) return;
    await init();
    for (const entry of await fs.readdir(folders.requests, {withFileTypes: true})) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || !UUID.test(entry.name.slice(0, -5))) continue;
      // A recovered request with the same ID must be handled before the new copy.
      try { await fs.access(path.join(folders.processing, entry.name)); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await fs.rename(path.join(folders.requests, entry.name), path.join(folders.processing, entry.name));
      }
    }
    for (const entry of await fs.readdir(folders.processing, {withFileTypes: true})) {
      if (!ready() && externalPermitted(externalAllowed)) return;
      if (!entry.isFile() || !entry.name.endsWith('.json') || !UUID.test(entry.name.slice(0, -5))) continue;
      const id = entry.name.slice(0, -5), file = path.join(folders.processing, entry.name);
      const userId=currentUser();
      if (await archiveDuplicate(folders,id)) {
        onRejected?.(userId, {code:'duplicate'});
        continue;
      }
      let digest, result, action, receivedAt, dispatched=false;
      try {
        const {bytes,receivedAt:mtime} = await ordinaryFile(file);
        receivedAt=mtime;
        digest = crypto.createHash('sha256').update(bytes).digest('hex');
        const command = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
        if (!command||typeof command!=='object'||command.id!==id)throw coded('invalid_request','助手命令格式无效');
        if(ACTIONS.includes(command.action)) action=command.action;
        if(!externalPermitted(externalAllowed,receivedAt)) throw externalFailure(false);
        checkVersions(command,appVersion);
        if(!ACTIONS.includes(command.action))throw coded('unsupported_action','助手操作不受支持');
        if (!command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload)) throw new Error('助手命令参数无效');
        if(userId&&command.payload.expectedUserId&&command.payload.expectedUserId!==userId)throw coded('profile_mismatch','命令目标与当前资料不一致');
        const expires = Date.parse(command.expiresAt);
        if(!Number.isFinite(expires)||expires>Date.now()+10*60000)throw coded('invalid_request','助手命令有效期无效');
        if(expires<Date.now())throw coded('expired_request','助手命令已过期，请先检查结果');
        if(!externalPermitted(externalAllowed,receivedAt)) throw externalFailure(false);
        if(!ready())return;
        dispatched=true;
        const value=await execute(command,digest);
        if(!externalPermitted(externalAllowed,receivedAt)) throw externalFailure(true);
        if(userId!==currentUser())throw coded('profile_mismatch','助手处理期间个人资料已变化');
        result = {id,digest,action,appVersion,userId,ok:true,result:value,at:new Date().toISOString()};
      } catch (error) {
        const blocked=error?.code==='external_locked'||error?.code==='external_lock_changed'||!externalPermitted(externalAllowed,receivedAt);
        if(blocked) error=externalFailure(dispatched);
        result = {id,digest,action,appVersion,userId:blocked?undefined:userId,ok:false,errorCode:errorCode(error),error:String(error.message||error),at:new Date().toISOString()};
        if (!dispatched) onRejected?.(userId,{action,code:result.errorCode});
      }
      // Once issued, an acknowledgement is immutable even if someone reuses its ID.
      if (!await receiptExists(path.join(folders.responses, entry.name))) await atomicJson(path.join(folders.responses, entry.name), result);
      await fs.rename(file, path.join(folders.processed, `${id}-${crypto.randomUUID()}.json`));
    }
  };
  const scan = () => { const next = serial.catch(() => {}).then(run); serial = next; return next; };
  return {
    folders, scan,
    start() {
      if (!timer) {
        timer = setInterval(() => void scan().catch(() => {}), 1000);
        timer.unref?.();
        void scan().catch(() => {});
      }
    },
    stop() { clearInterval(timer); timer = null; },
  };
}

function installAssistantEntryIPC({ipcMain, getWindow, root, appVersion, externalAllowed}) {
  const pending = new Map();
  let ownerId = null;
  const authorize = event => {
    const win = getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      throw new Error('助手请求必须来自软件主窗口');
  };
  const cancel = () => {
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error('当前个人资料或窗口已变化，请重新操作')); }
    pending.clear();
  };
  const request = (command, digest) => new Promise((resolve, reject) => {
    const win = getWindow(), userId = ownerId;
    if (!userId || !win || win.isDestroyed()) return reject(new Error('软件尚未打开个人资料'));
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('助手处理尚无回执，请查询批次结果后再决定是否重试')); }, 120000);
    pending.set(id, {resolve, reject, timer, userId, sender: win.webContents});
    // The file envelope's minimum-version check has already passed. Renderer operations use protocol v1.
    const operation=command.version===2?{...command,version:1}:command;
    win.webContents.send('katanos:assistantEntryRequest', {id, userId, command:operation, digest});
  });
  const control = createAssistantControl(root, {
    appVersion,externalAllowed,currentUser:()=>ownerId,
    ready: () => !!ownerId && !!getWindow() && !getWindow().isDestroyed(),
    execute: request,
    // One-way notice only. No request ID, payload, exception text or callable operation.
    onRejected(userId, rejection) {
      const win=getWindow();
      if (!userId || userId!==ownerId || !win || win.isDestroyed()) return;
      try { win.webContents.send('katanos:assistantEntryRequest',{userId,rejection}); }
      catch { /* A closing renderer cannot receive notices. Preserve the rejection receipt. */ }
    },
  });
  if(!externalPermitted(externalAllowed)) control.start();
  ipcMain.handle('katanos:assistantEntryReady', (event, userId) => {
    authorize(event);
    if (userId !== null && (typeof userId !== 'string' || !userId.trim())) throw new Error('助手资料编号无效');
    if (ownerId !== userId) cancel();
    ownerId = userId;
    if (userId || !externalPermitted(externalAllowed)) control.start(); else control.stop();
    return true;
  });
  ipcMain.handle('katanos:assistantEntryReply', (event, reply) => {
    authorize(event);
    const task = pending.get(reply?.id);
    if (!task) return false;
    clearTimeout(task.timer); pending.delete(reply.id);
    if (task.userId !== ownerId || task.sender !== event.sender) task.reject(new Error('助手处理期间个人资料已变化'));
    else if (reply.error) task.reject(new Error(String(reply.error)));
    else task.resolve(reply.result);
    return true;
  });
  ipcMain.handle('katanos:assistantEntryBackup', async (event, input) => {
    authorize(event);
    if (!/^[a-f0-9]{64}$/.test(input?.key || '') || input?.payload?.scope !== 'all') throw new Error('助手保存前需要完整备份与批次校验');
    const userId = ownerId;
    if (!userId || input.payload.currentUser?.id !== userId) throw new Error('助手备份与当前个人资料不一致');
    const {sealBackup} = await import('./backup-format.mjs');
    const sealed = await sealBackup(input.payload, appVersion);
    const fileName = `before-${input.key}-${crypto.randomUUID()}.json`;
    await writeBusinessBackup(root, fileName, sealed);
    if (ownerId !== userId) throw new Error('助手保存前当前资料已变化');
    return {fileName, digest: sealed.integrity.digest};
  });
  ipcMain.handle('katanos:assistantUndoRow', async (event, input) => {
    authorize(event);
    const userId=ownerId;
    const permitted=['todos','checklists','journal','books','habits'];
    if(!userId || input?.userId!==userId || !permitted.includes(input?.collection) ||
       typeof input.id!=='string' || !input.id || input.id.length>160 ||
       !/^before-[a-f0-9]{64}-[a-f0-9-]{36}\.json$/.test(input.fileName) || !/^[a-f0-9]{64}$/.test(input.digest))
      throw new Error('原操作备份或撤回目标无效。');
    const saved=await readBusinessBackup(root,input.fileName);
    await (await import('./backup-format.mjs')).verifyBackup(saved);
    if(userId!==ownerId || saved.currentUser?.id!==userId || saved.integrity?.digest!==input.digest)
      throw new Error('无法确认原操作的备份和个人资料。');
    const rows=saved.data[input.collection].filter(row=>row.userId===userId && row.id===input.id);
    if(rows.length>1) throw new Error('备份中同一记录出现多次，不能确定原值。');
    return rows[0]??null;
  });
  return {control, dispose() { control.stop(); ownerId = null; cancel(); }};
}

module.exports = {createAssistantControl, installAssistantEntryIPC};
