'use strict';
// Accept one portable desktop export, never an autosave directory or an AI reading.
// Standalone packages ship the exact same five desktop modules beside this file.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const desktop = fs.existsSync(path.join(__dirname,'build.cjs')) ? '../desktop/electron' : '.';
const {isSealed,openPortable} = require(desktop+'/protected-json.cjs');
const {COLLECTIONS,hasProfileApiKey,verifyBackup} = require(desktop+'/backup-format.mjs');
const maxBytes = 256 * 1024 * 1024;
const fields = ['version','scope','userId','currentUser','data','extras','archivesVersion','schemaVersion',
  'backupFormatVersion','appVersion','timestamp','backupId','integrity','readingGuide','aiReadable'];
const collections = [...Object.keys(COLLECTIONS),'assistantArchive'];
const extras = ['weatherLocations','cloudBackups','appLocalStorage'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const known = (value, names) => record(value) && Object.keys(value).every(key=>names.includes(key));
const regular = stat => stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maxBytes;
const sameFile = (a,b) => regular(b) && ['dev','ino','size','mtimeMs','ctimeMs'].every(key=>a[key]===b[key]);

// Read, fingerprint and validate the same bounded byte sequence. Never expose
// filesystem paths or JSON.parse excerpts in CLI errors.
async function readSource(file) {
  const unavailable = '请选择本机独立的桌面备份普通文件（非链接，最大 256 MiB），读取期间请勿修改。';
  try {
    if (typeof file !== 'string' || !file.trim() || (process.platform==='win32' && /^[\\/]{2}/.test(file)))
      throw Error();
    const original = await fs.promises.lstat(file);
    if (!regular(original)) throw Error();
    const fd = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    try {
      if (!sameFile(original,await fd.stat())) throw Error();
      const bytes = Buffer.alloc(original.size);
      let offset = 0;
      while (offset < bytes.length) {
        const {bytesRead} = await fd.read(bytes,offset,bytes.length-offset,offset);
        if (!bytesRead) throw Error();
        offset += bytesRead;
      }
      if (!sameFile(original,await fd.stat()) || !sameFile(original,await fs.promises.lstat(file))) throw Error();
      return bytes;
    } finally { await fd.close(); }
  } catch { throw Error(unavailable); }
}

async function readDesktop(file,password) {
  const bytes = await readSource(file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); }
  catch { throw Error('桌面备份必须是完整的 UTF-8 JSON 文件。'); }
  const encrypted = !!isSealed(payload);
  if (encrypted) {
    if (!known(payload,['housekeeperEncryption','kind','wrapper','body']) ||
        payload.housekeeperEncryption !== 'housekeeper-aes256gcm-v1' || payload.kind !== 'backup' ||
        !known(payload.wrapper,['salt','wrapped']) || typeof payload.wrapper.salt !== 'string' ||
        typeof payload.wrapper.wrapped !== 'string' || typeof payload.body !== 'string')
      throw Error('加密格式不支持，请在桌面版重新导出完整备份。');
    if (!password) throw Error('该桌面备份受密码保护，请通过标准输入提供备份密码。');
    try { payload = await openPortable(payload,password); }
    catch { throw Error('备份密码错误或加密文件已损坏。'); }
  }
  if (!known(payload,fields) || payload.schemaVersion !== '2.0' || payload.archivesVersion !== 2 ||
      payload.backupFormatVersion !== 1 || !known(payload.integrity,['algorithm','digest']) ||
      typeof payload.appVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(payload.appVersion) ||
      typeof payload.backupId !== 'string' || !payload.backupId.trim() ||
      typeof payload.timestamp !== 'string' || !Number.isFinite(Date.parse(payload.timestamp)))
    throw Error('仅支持带完整校验的桌面 JSON 备份（schema 2.0，格式 1，档案 2）。');
  if (!known(payload.data,collections) || (payload.extras !== undefined &&
      (!known(payload.extras,extras) || !Object.values(payload.extras).every(record))))
    throw Error('桌面备份包含未知或无效的数据集合或附加设置。');
  // requireSeal also enforces strict amount, ID, debt-link and owner checks.
  // readingGuide is excluded from the desktop seal. Only data is authoritative.
  await verifyBackup(payload,{requireSeal:true});
  const current = payload.data.users.find(user=>user.id===payload.currentUser.id);
  if ((payload.userId != null && payload.userId !== current.id) || !isDeepStrictEqual(current,payload.currentUser))
    throw Error('桌面备份中当前资料与用户集合不一致，请重新完整导出。');
  if (hasProfileApiKey(payload)) throw Error('不接受含应用密钥的内部快照，请在桌面版导出可移植备份。');
  return {payload,sha256,protected:encrypted};
}

module.exports = {readDesktop};
