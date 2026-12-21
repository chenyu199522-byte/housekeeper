// Local only. Every manifest directly names all immutable blocks needed by its
// snapshot. There is no chain of deltas, no shared mutable catalog, and no GC.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {promisify} = require('node:util');
const zlib = require('node:zlib');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
const MIN = 64 * 1024, MAX = 512 * 1024;
const MAX_BYTES = 512 * 1024 * 1024;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const validHash = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
const normalized = p => process.platform === 'win32' ? p.toLowerCase() : p;

async function directory(dir, create = false) {
  if (create) {
    try { await fs.mkdir(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || normalized(await fs.realpath(dir)) !== normalized(dir))
    throw Error('备份路径必须是原目录中的普通文件夹');
}

async function ordinary(file, max = Number.MAX_SAFE_INTEGER) {
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > max || normalized(await fs.realpath(file)) !== normalized(file))
    throw Error('备份路径必须是原目录中的普通文件');
  const handle = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
      throw Error('备份文件在读取前已变化');
    const bytes = await handle.readFile();
    if (bytes.length !== before.size) throw Error('备份文件在读取时已变化');
    return bytes;
  } finally { await handle.close(); }
}

// A temporary file is durable and read back before atomic publication. For
// migrations validate the decoded candidate BEFORE replacing any old bytes.
async function publish(file, bytes, validate, immutable = false) {
  const tmp = path.join(path.dirname(file), '.housekeeper-' + crypto.randomUUID() + '.tmp');
  const handle = await fs.open(tmp, 'wx', 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    const candidate = await ordinary(tmp);
    if (!candidate.equals(bytes)) throw Error('备份写入校验失败');
    if (validate) await validate(candidate);
    if (!immutable) return await fs.rename(tmp, file);
    // A maintenance worker and a normal business save can discover the same
    // block concurrently. Link only if absent, then verify the winner as part
    // of full manifest reconstruction before either backup becomes visible.
    try { await fs.link(tmp, file); }
    catch (error) {
      if (error.code === 'EEXIST') return;
      if (!['EPERM','ENOTSUP','ENOSYS','EACCES','EXDEV'].includes(error.code)) throw error;
      // Removable volumes may not support hard links.
      try { await fs.lstat(file); }
      catch (e) { if (e.code !== 'ENOENT') throw e; await fs.rename(tmp,file); }
    }
  } finally { await fs.unlink(tmp).catch(() => {}); }
}

// Content-defined boundaries let an insertion near the front of a JSON file
// reuse later blocks. Hard size bounds include long runs of identical bytes.
const table = Uint32Array.from({length:256}, (_,i) => crypto.createHash('sha256').update(String(i)).digest().readUInt32LE());
function* chunks(raw) {
  let start = 0;
  while (start < raw.length) {
    const stop = Math.min(start + MAX, raw.length);
    let pos = Math.min(start + MIN, stop), rolling = 0;
    while (pos < stop) {
      rolling = (rolling << 1) + table[raw[pos++]];
      if (!(rolling & 0x1ffff)) break;
    }
    yield raw.subarray(start, pos);
    start = pos;
  }
}

function namespace(payload) {
  const when = Date.parse(payload.timestamp);
  if (!Number.isFinite(when)) throw Error('完整备份时间无效');
  // Monday 00:00 UTC starts an independent full set. Owners never share blocks.
  return hash(JSON.stringify([Math.floor((when + 3*86400000)/604800000),
    payload.currentUser.id, payload.data.users.map(u => u.id).sort()]));
}

async function parts(folder, group, create) {
  if (!validHash(group)) throw Error('备份分组无效');
  const root = path.join(folder, '.blocks-v1');
  await directory(root, create);
  const dir = path.join(root, group);
  await directory(dir, create);
  return dir;
}

async function pack(folder, raw, payload) {
  const group = namespace(payload), dir = await parts(folder, group, true);
  const manifest = {businessBackup:1, group, bytes:raw.length, sha256:hash(raw), digest:payload.integrity.digest, blocks:[]};
  let added = 0;
  const known = new Set((await fs.readdir(dir)));
  for (const block of chunks(raw)) {
    const id = hash(block), name = id + '.gz';
    if (!known.has(name)) {
      const encoded = await gzip(block, {level:6});
      await publish(path.join(dir, name), encoded, null, true);
      known.add(name);
      added += encoded.length;
    }
    manifest.blocks.push([id,block.length]);
  }
  return {bytes:Buffer.from(JSON.stringify(manifest)), added};
}

async function unpack(folder, manifest) {
  const {group, bytes, blocks, sha256, digest} = manifest;
  if (manifest.businessBackup !== 1 || !validHash(digest) || !validHash(sha256) ||
      !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_BYTES ||
      !Array.isArray(blocks) || !blocks.length || blocks.length > Math.ceil(bytes / MIN))
    throw Error('业务备份清单无效');
  const dir = await parts(folder, group, false);
  const output = [];
  let size = 0;
  for (const entry of blocks) {
    if (!Array.isArray(entry) || entry.length !== 2 || !validHash(entry[0]) ||
        !Number.isSafeInteger(entry[1]) || entry[1] < 1 || entry[1] > MAX || (size += entry[1]) > bytes)
      throw Error('业务备份分块无效');
    const encoded = await ordinary(path.join(dir, entry[0]+'.gz'), MAX+4096);
    const raw = await gunzip(encoded, {maxOutputLength:entry[1]});
    if (raw.length !== entry[1] || hash(raw) !== entry[0]) throw Error('业务备份分块校验失败');
    output.push(raw);
  }
  if (size !== bytes) throw Error('业务备份缺少分块');
  const raw = Buffer.concat(output, bytes);
  if (hash(raw) !== sha256) throw Error('业务备份原文校验失败');
  const payload = parse(raw);
  if (payload.integrity?.digest !== digest || namespace(payload) !== group) throw Error('备份归属或摘要不一致');
  return {raw,payload};
}

function parse(bytes) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw Error('业务备份 JSON 无效'); }
}

module.exports = {MAX_BYTES,directory,ordinary,publish,pack,unpack,parse};
