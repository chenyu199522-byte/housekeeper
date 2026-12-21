const path = require('node:path');
const fs = require('node:fs/promises');
const {sealJson, openJson, isSealed, protectionEnabled} = require('./protected-json.cjs');
const {MAX_BYTES,directory,ordinary,publish,pack,unpack,parse} = require('./business-blocks.cjs');

const FILE = /^before-[a-f0-9]{64}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.json$/;
const MIN_BYTES = 256 * 1024;
const serial = new Map(), skipped = new Map();

function exclusive(root, fn) {
  const base = path.resolve(root);
  const pending = (serial.get(base) || Promise.resolve()).catch(() => {}).then(() => fn(base));
  serial.set(base,pending);
  return pending.finally(() => { if (serial.get(base) === pending) serial.delete(base); });
}

async function location(base, create) {
  await directory(base,create);
  const folder = path.join(base,'backups');
  await directory(folder,create);
  return folder;
}

async function decode(folder, bytes) {
  const saved = parse(bytes);
  if (isSealed(saved)) {
    const payload = openJson(saved);
    await verified(payload);
    return {payload,raw:Buffer.from(JSON.stringify(payload))};
  }
  return saved?.businessBackup === undefined ? {payload:saved,raw:bytes} : unpack(folder,saved);
}

function readBusinessBackup(root, name) {
  return exclusive(root, async base => {
    if (typeof name !== 'string' || !FILE.test(name)) throw Error('备份凭据无效');
    const folder = await location(base,false);
    const {payload} = await decode(folder,await ordinary(path.join(folder,name)));
    return payload;
  });
}

async function verified(payload) {
  if (payload?.scope !== 'all' || payload.schemaVersion !== '2.0' || !payload.integrity?.digest)
    throw Error('必须使用完整且校验一致的原始备份');
  await (await import('./backup-format.mjs')).verifyBackup(payload);
}

async function store(folder, file, raw, payload, original = null) {
  // The reassembly limit is a guard against corrupted compressed data. Larger
  // plain backups retain their original, self-contained storage format.
  // Never put plaintext chunks in the shared block store for protected backups.
  const packed = protectionEnabled('backup')
    ? {bytes:Buffer.from(JSON.stringify(sealJson(payload,'backup'))),added:0}
    : raw.length >= MIN_BYTES && raw.length <= MAX_BYTES ? await pack(folder,raw,payload) : {bytes:raw,added:0};
  await publish(file,packed.bytes,async bytes => {
    const rebuilt = await decode(folder, bytes);
    if (!rebuilt.raw.equals(raw)) throw Error('备份写入校验失败');
    await verified(rebuilt.payload);
    if (original) await unchanged(file,original);
  });
  return packed.added + packed.bytes.length;
}

function writeBusinessBackup(root, name, sealed) {
  return exclusive(root,async base => {
    if (typeof name !== 'string' || !FILE.test(name)) throw Error('备份凭据无效');
    const folder = await location(base,true), file = path.join(folder,name);
    const raw = Buffer.from(JSON.stringify(sealed));
    try { await fs.lstat(file); throw Error('备份已存在'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await store(folder,file,raw,sealed);
  });
}

const signature = stat => [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
async function unchanged(file, original) {
  const current = await fs.lstat(file);
  if (!current.isFile() || current.isSymbolicLink() || signature(current) !== original)
    throw Error('备份文件已变化，取消维护');
}

// Convert only recognised, sealed, complete files. Legacy JSON and packed
// snapshots coexist during upgrades, interruptions, and a downgrade export.
// Rechecking small file metadata avoids reparsing every historical backup.
function maintainBackups(root, {limit=1,mode='pack'}={}) {
  return exclusive(root, async base => {
    if (!['pack','restore'].includes(mode) || !Number.isSafeInteger(limit) || limit < 1)
      throw Error('无效的备份维护请求');
    const result = {processed:0, failed:0, remaining:0, sourceBytes:0, storedBytes:0};
    if (protectionEnabled('backup')) {
      if (mode === 'restore') throw Error('备份保护已开启，不能还原到旧版格式。');
      return result;
    }
    let folder;
    try { folder = await location(base,false); }
    catch (e) { if (e.code === 'ENOENT') return result; throw e; }
    let attempted = 0;
    const entries = await fs.readdir(folder,{withFileTypes:true});
    for (const entry of entries) {
      if (!FILE.test(entry.name)) continue;
      if (!entry.isFile()) { result.failed++; continue; }
      const file = path.join(folder,entry.name);
      let token;
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink()) throw Error('备份必须是普通文件');
        if (mode === 'pack' && (stat.size < MIN_BYTES || stat.size > MAX_BYTES)) continue;
        token = signature(stat);
        if (mode === 'pack' && skipped.get(file) === token) continue;
        if (attempted >= limit) { result.remaining++; continue; }
        attempted++;
        const input = await ordinary(file);
        const value = parse(input);
        if (isSealed(value)) {
          if (mode === 'restore') throw Error('受保护的备份不能直接用于旧版本。');
          skipped.set(file,token);
          attempted--;
          continue;
        }
        if (mode === 'restore') {
          if (value?.businessBackup === undefined) { attempted--; continue; }
          const {raw,payload} = await unpack(folder,value);
          await verified(payload);
          await publish(file,raw,() => unchanged(file,token));
          result.storedBytes += raw.length;
          skipped.delete(file);
        } else {
          if (value?.businessBackup !== undefined) { skipped.set(file,token); attempted--; continue; }
          await verified(value);
          result.storedBytes += await store(folder,file,input,value,token);
        }
        result.sourceBytes += input.length;
        result.processed++;
      } catch {
        // Never replace an invalid file. A changed file can be retried on a
        // later pass. One damaged snapshot cannot starve subsequent entries.
        if (mode === 'pack' && token) skipped.set(file,token);
        result.failed++;
      }
    }
    return result;
  });
}

module.exports = {writeBusinessBackup, readBusinessBackup, maintainBackups};
