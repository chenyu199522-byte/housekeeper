'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { createHash, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { root, primary, connect, validate, regular, folder, location, temporary, identifier } = require('./runtime.cjs');

const home = path.join(root, 'secure-backup');
const keyFile = path.join(home, 'recovery.key');
const magic = Buffer.from('LUNA-BACKUP\x01', 'ascii');
const pattern = /^luna-[0-9a-f]{32}\.lunabak$/;
const token = () => randomBytes(16).toString('hex');
const hash = data => createHash('sha256').update(data).digest('hex');
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const failKey = 'Missing or invalid recovery key. Keep existing backups and use import-key with your saved key.';
function check(condition, message) { if (!condition) throw Error(message); }

function syncDir(dir) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function publish(dir, name, bytes) {
  const target = path.join(dir, name);
  const tmp = path.join(dir, '.writing-' + token());
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    check(!stat(target), 'Destination already exists. Nothing overwritten.');
    fs.renameSync(tmp, target);
    syncDir(dir);
    return target;
  } finally { if (stat(tmp)) fs.unlinkSync(tmp); }
}

// Serialize only backup workers, never the live database. SQLite releases a
// dead worker's transaction lock. Every waiter captures the latest committed
// ledger after it gets the lock, so a busy predecessor cannot hide later edits.
let chain = Promise.resolve();
function serialized(work, restoring = false) {
  const task = chain.then(async () => {
    check(process.env.LUNA_HOME !== '', 'Set a private LUNA_HOME.');
    folder(root, restoring);
    folder(home, true);
    const file = path.join(home, 'control.sqlite');
    if (!stat(file)) {
      try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    let db;
    for (let attempt = 0; ; attempt++) {
      try { db = connect(file, true); break; }
      catch (e) { if (e.errcode !== 5 || attempt >= 3) throw e; }
    }
    try {
      db.exec('CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL) STRICT');
      // Old Node 24 versions need a temporary plaintext SQLite file. No other
      // worker can have an active scratch file while this private lock is held.
      for (const name of fs.readdirSync(home)) {
        if (/^\.luna-[0-9a-f-]{36}\.sqlite$/.test(name)) fs.unlinkSync(regular(path.join(home, name)));
      }
      const get = k => db.prepare('SELECT v FROM settings WHERE k=?').get(k)?.v;
      const put = (k, v) => db.prepare('INSERT OR REPLACE INTO settings(k,v) VALUES (?,?)').run(k, v);
      const result = await work({ get, put });
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  });
  chain = task.catch(() => {});
  return task;
}

function verify(db, userId) {
  const owner = validate(db);
  check(!userId || userId === owner, 'Profile mismatch. Supply the original user ID.');
  // Ignore SQLite page layout and change counters when checking for a replay.
  const h = createHash('sha256').update(db.prepare('SELECT sha FROM identity WHERE id=1').get().sha);
  for (const { name, value, sha } of db.prepare('SELECT name,value,sha FROM audit ORDER BY name').iterate()) {
    check(hash(value) === sha, 'Audit record checksum mismatch.');
    // A successful replay refreshes only the timestamp in the derived latest
    // mirror. Validate it and include it in the encrypted image, but don't
    // evict a distinct version of the actual records just for this refresh.
    if (name !== 'latest') h.update(JSON.stringify([name, sha]));
  }
  return { owner, content: h.digest('hex') };
}

function verifyFile(file, userId) {
  const db = connect(file, false);
  try { return verify(db, userId); } finally { db.close(); }
}

async function capture(userId) {
  const db = connect(primary, false);
  try {
    const checked = verify(db, userId);
    if (typeof db.serialize === 'function') return { ...checked, bytes: Buffer.from(db.serialize()) };
    // Compatibility with earlier Node 24 releases without serialize().
    const file = temporary(home);
    try { await backup(db, file); return { ...checked, bytes: fs.readFileSync(file) }; }
    finally { fs.unlinkSync(file); }
  } finally { db.close(); }
}

function verifyImage(bytes, userId) {
  if (typeof DatabaseSync.prototype.deserialize === 'function') {
    const db = new DatabaseSync(':memory:', { allowExtension: false });
    try {
      db.deserialize(bytes);
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      return verify(db, userId);
    } finally { db.close(); }
  }
  const file = temporary(home);
  try { fs.writeFileSync(file, bytes); return verifyFile(file, userId); }
  finally { fs.unlinkSync(file); }
}

function keyString(key) { return 'LB1-' + key.toString('base64url'); }
async function suppliedKey() {
  check(!process.stdin.isTTY, 'Pass the saved JSON key on stdin.');
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    check(input.length <= 4096, 'Invalid key input.');
  }
  let parsed;
  try { parsed = JSON.parse(input.trim()); } catch { throw Error('Pass the saved JSON key on stdin.'); }
  check(typeof parsed?.key === 'string', failKey);
  const key = Buffer.from(parsed.key.slice(4), 'base64url');
  check(key.length === 32 && keyString(key) === parsed.key, failKey);
  return key;
}

function keyFor(control, owner, create = false) {
  const tag = control.get('keyTag');
  if (!stat(keyFile)) {
    check(create && !tag && !fs.readdirSync(home).some(f => pattern.test(f)), failKey);
    publish(home, 'recovery.key', randomBytes(32));
  }
  const s = fs.lstatSync(regular(keyFile));
  check(s.size === 32 && (process.platform === 'win32' || (s.mode & 0o777) === 0o600), failKey);
  const key = fs.readFileSync(keyFile);
  check(!tag || tag === hash(key), failKey);
  check(!control.get('owner') || control.get('owner') === owner, 'Backup profile mismatch.');
  if (!tag) {
    const files = fs.readdirSync(home).filter(f => pattern.test(f));
    if (files.length) readArchive(path.join(home, files[0]), key, owner, files[0]);
    control.put('owner', owner);
    control.put('keyTag', hash(key));
  }
  return key;
}

function encode(snapshot, key, name, created) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(magic);
  const header = Buffer.from(JSON.stringify({ name, created, content: snapshot.content, sha: hash(snapshot.bytes) }) + '\n');
  const body = [cipher.update(header), cipher.update(snapshot.bytes), cipher.final()];
  return Buffer.concat([magic, iv, cipher.getAuthTag(), ...body]);
}

function readArchive(file, key, userId, expectedName) {
  const source = fs.readFileSync(regular(file));
  const offset = magic.length;
  check(source.length > offset + 28 && source.subarray(0, offset).equals(magic), 'Invalid Luna backup.');
  const decipher = createDecipheriv('aes-256-gcm', key, source.subarray(offset, offset + 12));
  decipher.setAAD(magic);
  decipher.setAuthTag(source.subarray(offset + 12, offset + 28));
  let plain;
  try { plain = Buffer.concat([decipher.update(source.subarray(offset + 28)), decipher.final()]); }
  catch { throw Error('Wrong recovery key or damaged Luna backup.'); }
  const split = plain.indexOf(10);
  check(split > 0 && split < 1024, 'Invalid archive header.');
  const meta = JSON.parse(plain.subarray(0, split).toString());
  const bytes = plain.subarray(split + 1);
  check(pattern.test(meta.name) && (!expectedName || expectedName === meta.name) &&
    Number.isSafeInteger(meta.created) && meta.created > 0 && meta.sha === hash(bytes), 'Invalid archive content.');
  check(verifyImage(bytes, userId).content === meta.content, 'Backup content verification failed.');
  return { meta, bytes, digest: hash(source) };
}

function inventory(dir, key, userId) {
  const items = [];
  let unreadable = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!pattern.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const { meta, digest } = readArchive(file, key, userId, name);
      items.push({ ...meta, file, digest });
    } catch { unreadable++; } // Never delete an unverified or unrelated file.
  }
  return { items: items.sort((a, b) => b.created - a.created), unreadable };
}

function prune(dir, items, keep) {
  for (const item of items) {
    if (keep.some(k => k.name === item.name)) continue;
    check(hash(fs.readFileSync(regular(item.file))) === item.digest, 'Archive changed during retention.');
    fs.unlinkSync(item.file);
    syncDir(dir);
  }
}

function saveLocal(snapshot, key) {
  const { items, unreadable } = inventory(home, key, snapshot.owner);
  const created = items[0]?.content !== snapshot.content;
  if (created) {
    const name = 'luna-' + token() + '.lunabak';
    const stamp = Math.max(Date.now(), (items[0]?.created || 0) + 1);
    const file = publish(home, name, encode(snapshot, key, name, stamp));
    const { meta, digest } = readArchive(file, key, snapshot.owner, name);
    check(meta.content === snapshot.content, 'New backup differs from the live snapshot.');
    items.unshift({ ...meta, file, digest });
  }
  const keep = [items[0], items.find(i => i.content !== items[0].content)].filter(Boolean);
  // A crash may leave three valid generations. Prune only after a fresh readback.
  prune(home, items, keep);
  return { keep, created, unreadable };
}

function directory(input) {
  check(typeof input === 'string' && path.isAbsolute(input), 'Choose an existing absolute folder path.');
  folder(input);
  const dir = fs.realpathSync.native(input);
  const s = fs.lstatSync(dir, { bigint: true });
  return { dir, identity: String(s.dev) + ':' + String(s.ino) };
}
function inside(base, other) {
  const relative = path.relative(base, other);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}
function cloudPath(target) {
  check(/^Luna-[0-9a-f]{32}$/.test(target.name), 'Invalid backup destination.');
  const parent = directory(target.dir);
  const child = directory(path.join(parent.dir, target.name));
  check(parent.dir === target.dir && parent.identity === target.identity &&
    child.identity === target.child && path.dirname(child.dir) === parent.dir, 'Backup folder identity changed.');
  return child.dir;
}
function chooseCloud(control, input) {
  const parent = directory(input);
  const privateRoot = fs.realpathSync.native(root);
  check(!inside(parent.dir, privateRoot) && !inside(privateRoot, parent.dir), 'Keep cloud backup outside LUNA_HOME.');
  const id = 'mount-' + hash(parent.dir);
  let target;
  if (control.get(id)) {
    target = JSON.parse(control.get(id));
    cloudPath(target);
  } else {
    const name = 'Luna-' + token();
    const dir = path.join(parent.dir, name);
    fs.mkdirSync(dir, { mode: 0o700 });
    target = { ...parent, name, child: directory(dir).identity };
    cloudPath(target);
    control.put(id, JSON.stringify(target));
  }
  control.put('active', id);
}

function deliver(control, key, owner, keep) {
  const id = control.get('active');
  if (!id) return { enabled: false };
  try {
    const target = JSON.parse(control.get(id));
    const dir = cloudPath(target);
    const previous = JSON.parse(control.get('delivered-' + id) || '[]');
    const items = [];
    for (const item of previous) {
      check(pattern.test(item.name), 'Invalid saved delivery name.');
      const file = path.join(dir, item.name);
      if (!stat(file)) continue;
      const { digest } = readArchive(file, key, owner, item.name);
      check(digest === item.digest, 'Previously delivered backup changed.');
      items.push({ name: item.name, file, digest });
    }
    for (const item of keep) {
      const existing = items.find(i => i.name === item.name);
      if (existing) {
        check(existing.digest === item.digest, 'A different cloud file has this name.');
        continue;
      }
      // A process may have exited after publication but before the receipt.
      const file = path.join(cloudPath(target), item.name);
      if (!stat(file)) publish(cloudPath(target), item.name, fs.readFileSync(regular(item.file)));
      const saved = readArchive(file, key, owner, item.name);
      check(saved.digest === item.digest, 'Cloud directory readback failed.');
    }
    prune(cloudPath(target), items, keep);
    control.put('delivered-' + id, JSON.stringify(keep.map(({ name, digest }) => ({ name, digest }))));
    return { enabled: true, delivered: true, directory: dir, count: keep.length, cloudVerified: false };
  } catch {
    return { enabled: true, delivered: false, cloudVerified: false,
      error: 'Local backup saved. Verify the original mounted folder and retry secure-backup run.' };
  }
}

async function save(control, userId, {localOnly=false}={}) {
  const snapshot = await capture(userId);
  const key = keyFor(control, snapshot.owner, true);
  const { keep, created, unreadable } = saveLocal(snapshot, key);
  const cloud = localOnly ? {skipped:true} : deliver(control, key, snapshot.owner, keep);
  return { ok: true, userId, created, files: describe(keep), unreadable, cloud };
}

function describe(items) {
  return items.map(({ file, created }) => ({ file, createdAt: new Date(created).toISOString() }));
}
async function autoBackup(userId,options) {
  check(typeof userId === 'string' && userId, 'Missing backup user.');
  return serialized(control => save(control, userId,options));
}

function restore(file, name, userId, key) {
  check(path.isAbsolute(file), 'Supply an absolute encrypted archive path.');
  const { bytes, meta } = readArchive(file, key, userId);
  const target = location('restored', name, true);
  for (const ext of ['', '-wal', '-shm', '-journal']) check(!stat(target + ext), 'Choose a new copy name.');
  const temp = temporary(path.dirname(target));
  try {
    fs.writeFileSync(temp, bytes, { flush: true });
    check(verifyFile(temp, userId).content === meta.content, 'Restored data differs.');
    fs.linkSync(temp, target);
  } finally { fs.unlinkSync(temp); }
  syncDir(path.dirname(target));
  check(verifyFile(target, userId).content === meta.content && hash(fs.readFileSync(regular(target))) === meta.sha,
    'Restored file verification failed.');
  return { userId, copy: name, readOnly: true, sha256:meta.sha };
}

// Recovery is deliberately not an overwrite operation. An active account must
// re-authenticate on the new machine. No old devices, delivery hooks or shares.
function activate(copy,userId,sha) {
  check(/^[a-f0-9]{64}$/.test(sha),'Use the digest from the verified restore.');
  check(fs.readdirSync(root).every(name=>['secure-backup','restored'].includes(name)) &&
    fs.readdirSync(home).every(name=>/^control\.sqlite(?:-journal|-wal|-shm)?$/.test(name)),
    'Use a new empty recovery home. No existing database, settings or keys will be replaced.');
  const file=location('restored',copy);
  verifyFile(file,userId);
  const payload=fs.readFileSync(regular(file));
  check(hash(payload)===sha,'Recovery copy changed. Check the original restore.');
  const temp=temporary(root);
  let loginRequired=false;
  try {
    fs.writeFileSync(temp,payload,{flush:true});
    const db=connect(temp,true);
    try {
      validate(db);
      for(const key of ['luna_owner_auth_v1','luna_alerts_v1']){
        const row=db.prepare('SELECT v FROM kv WHERE k=?').get(key);
        if(!row)continue;
        const state=JSON.parse(row.v);
        if(key==='luna_owner_auth_v1'){state.loggedIn=false;loginRequired=true;delete state.expiresAt}
        else state.config.enabled=false;
        db.prepare('UPDATE kv SET v=? WHERE k=?').run(JSON.stringify(state),key);
      }
      db.prepare('DELETE FROM kv WHERE k=?').run('luna_coordination_v1');
      db.prepare('UPDATE identity SET sha=? WHERE id=1').run(require('./runtime.cjs').checksum(db));
      db.exec('COMMIT');
    } finally {db.close()}
    verifyFile(temp,userId);
    fs.linkSync(temp,primary);
  } finally {fs.unlinkSync(temp)}
  syncDir(root);
  verifyFile(primary,userId);
  return {userId,activated:true,loginRequired,alertsEnabled:false,syncEnabled:false,
    cloudEnabled:false,originalCopy:copy,newBackupKeyRequired:true};
}

async function backupCommand(argv) {
  const args = [...argv];
  const action = args.shift() || 'status';
  function take(name, required = true) {
    const pos = args.indexOf(name);
    if (pos < 0 && !required) return;
    check(pos >= 0 && args[pos + 1]?.trim() && !args[pos + 1].startsWith('--'), 'Supply ' + name);
    return args.splice(pos, 2)[1];
  }
  const userId = take('--user', action !== 'status');
  const mode = action === 'cloud' ? args.shift() : undefined;
  const file = action === 'restore' && take('--file');
  const copy = action === 'restore' && identifier(take('--copy'));
  if(action==='activate'){
    const source=identifier(take('--copy')), sha=take('--sha256');
    check(args.length===1 && args[0]==='--confirm','Check the isolated copy and add --confirm.');
    return serialized(()=>activate(source,userId,sha));
  }
  const dir = mode === 'on' && take('--folder');
  check(!args.length && ['run', 'status', 'export-key', 'import-key', 'restore', 'cloud'].includes(action) &&
    (action !== 'cloud' || ['on', 'off'].includes(mode)), 'Check secure-backup command syntax in BACKUP.md.');
  if (action === 'run') return autoBackup(userId);
  const supplied = (action === 'restore' || action === 'import-key') && await suppliedKey();
  if (action === 'restore') return serialized(() => restore(file, copy, userId, supplied), true);
  return serialized(async control => {
    const { owner } = verifyFile(primary, userId);
    if (action === 'status') {
      const active = control.get('active');
      const cloud = active ? JSON.parse(control.get(active)) : undefined;
      const response = { userId: owner, cloud: { enabled: !!active, folder: cloud?.dir, name: cloud?.name } };
      if (!stat(keyFile) && !control.get('keyTag')) return { ...response, ready: false, files: [] };
      const result = inventory(home, keyFor(control, owner), owner);
      return { ...response, ready: true, files: describe(result.items), unreadable: result.unreadable };
    }
    if (action === 'export-key') return { key: keyString(keyFor(control, owner)) };
    if (action === 'import-key') {
      check(!stat(keyFile) && control.get('owner') === owner && control.get('keyTag') === hash(supplied), failKey);
      publish(home, 'recovery.key', supplied);
      return { userId, imported: true };
    }
    if (mode === 'off') {
      control.put('active', '');
      return { userId, cloud: { enabled: false } };
    }
    chooseCloud(control, dir);
    return save(control, userId);
  });
}
module.exports = { autoBackup, backupCommand };
