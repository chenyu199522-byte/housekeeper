'use strict';
// Luna owns one independent profile per directory. No desktop profile discovery.
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {DatabaseSync, backup} = require('node:sqlite');
const {version} = require('./release.json');
const requested = process.env.LUNA_HOME === undefined ? path.join(__dirname,'data') : path.resolve(process.env.LUNA_HOME);
// macOS may alias /var to /private/var. Keep the final directory's link check
// while using the same physical parent path as the sync transport.
const root = fs.existsSync(requested) && !fs.lstatSync(requested).isSymbolicLink()
  ? fs.realpathSync.native(requested) : requested;
const primary = path.join(root, 'ledger.sqlite');
const appId = 0x4c554e41;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = file => fs.lstatSync(file,{throwIfNoEntry:false});
const mutating = new Set(['commit', 'undo-commit']);
function check(ok, message) { if (!ok) throw Error(message); }
function identifier(name) {
  check(typeof name === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(name) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name), 'Use a short lowercase name, not a path.');
  return name;
}
function regular(file) {
  const s = stat(file);
  check(s?.isFile() && !s.isSymbolicLink() && s.nlink === 1, 'Expected a private, ordinary file: '+path.basename(file));
  return file;
}
function folder(dir, create=false) {
  if (create && !stat(dir)) fs.mkdirSync(dir, {mode:0o700,recursive:true});
  const s = stat(dir);
  check(s?.isDirectory() && !s.isSymbolicLink(), 'Missing or unsafe Luna directory. Use init for a new profile.');
  return dir;
}
function location(group,name,create=false) {
  identifier(name);
  return path.join(folder(path.join(root,group),create),name+'.sqlite');
}
function connect(file,write) {
  regular(file);
  for (const suffix of ['-wal','-shm','-journal']) if (stat(file+suffix)) regular(file+suffix);
  const db = new DatabaseSync(file,{readOnly:!write,allowExtension:false});
  try {
    db.exec('PRAGMA busy_timeout=15000; PRAGMA trusted_schema=OFF;');
    db.exec(write ? 'PRAGMA synchronous=FULL; BEGIN IMMEDIATE;' : 'PRAGMA query_only=ON; BEGIN;');
    return db;
  } catch (error) { db.close(); throw error; }
}
function validOwner(owner) {
  // The desktop also has earlier, non-UUID profile IDs. Never use these as paths.
  return typeof owner==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(owner)
    && !['constructor','prototype'].includes(owner);
}
function ownerOf(db) {
  const owner = db.prepare('SELECT owner FROM identity WHERE id=1').get()?.owner;
  check(validOwner(owner), 'Missing Luna profile.');
  const read = db.prepare('SELECT v FROM kv WHERE k=?');
  const current = read.get('chronos_current_user')?.v;
  const users = JSON.parse(read.get('chronos_users')?.v ?? 'null');
  check(Array.isArray(users) && users.length===1 && users[0]?.id===owner &&
    JSON.parse(current ?? 'null')?.id===owner, 'Profile mismatch.');
  return owner;
}
function checksum(db) {
  const h = createHash('sha256');
  for (const {k,v} of db.prepare('SELECT k,v FROM kv ORDER BY k').iterate()) h.update(JSON.stringify([k,v]));
  return h.digest('hex');
}
function validate(db) {
  check(db.prepare('PRAGMA application_id').get().application_id===appId &&
    db.prepare('PRAGMA user_version').get().user_version===1, 'Unexpected database or schema version.');
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok', 'SQLite integrity check failed.');
  check(db.prepare('SELECT sha FROM identity WHERE id=1').get()?.sha===checksum(db), 'Profile checksum mismatch.');
  return ownerOf(db);
}
function inspect(file) {
  const db = connect(file,false);
  try { return validate(db); } finally { db.close(); }
}
function temporary(dir) {
  const file = path.join(dir,'.luna-'+randomUUID()+'.sqlite');
  fs.closeSync(fs.openSync(file,'wx',0o600));
  return file;
}
function seedDatabase(db,id) {
  check(validOwner(id),'Unsupported desktop profile ID.');
  db.exec('PRAGMA application_id='+appId+'; PRAGMA user_version=1;'+
    'CREATE TABLE identity(id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, sha TEXT NOT NULL) STRICT;'+
    'CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT NOT NULL) STRICT;'+
    'CREATE TABLE audit(name TEXT PRIMARY KEY,value TEXT NOT NULL,sha TEXT NOT NULL) STRICT;');
  const profile = {id,username:'Luna',currency:'USD',language:'zh',
    modulesConfig:{archives:true,calendar:true,todo:true,journal:true,habits:true,finance:true,bookshelf:true,ubLedger:true}};
  const put = db.prepare('INSERT INTO kv(k,v) VALUES(?,?)');
  put.run('chronos_current_user', JSON.stringify(profile));
  put.run('chronos_users', JSON.stringify([profile]));
  db.prepare('INSERT INTO identity VALUES(1,?,?)').run(profile.id,checksum(db));
}
function initialize() {
  if (stat(primary)) return false;
  const temp = temporary(root);
  try {
    const db = connect(temp,true);
    try {
      seedDatabase(db,randomUUID());
      db.exec('COMMIT');
    } finally { db.close(); }
    inspect(temp);
    // Publish a complete database without replacing an existing or concurrently created one.
    try { fs.linkSync(temp,primary); }
    catch (error) { if (error.code==='EEXIST') return false; throw error; }
    return true;
  } finally { fs.unlinkSync(temp); }
}

function verifiedBridge() {
  const bundle = regular(path.join(__dirname,'bridge.cjs'));
  const expected = fs.readFileSync(regular(bundle+'.sha256'),'utf8').trim();
  check(expected===digest(fs.readFileSync(bundle))+'  bridge.cjs','Rebuild the Luna bridge. Its checksum does not match.');
  return bundle;
}
function attach(db,write,userId,bundle) {
  const select = db.prepare('SELECT v FROM kv WHERE k=?');
  const kv = {
    getItem:key=>select.get(String(key))?.v ?? null,
    setItem(key,value) {
      check(write,'Read-only command.');
      db.prepare('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)').run(String(key),String(value));
    },
    removeItem(key) {
      check(write,'Read-only command.');
      db.prepare('DELETE FROM kv WHERE k=?').run(String(key));
    },
    key:i=>db.prepare('SELECT k FROM kv ORDER BY k LIMIT 1 OFFSET ?').get(i)?.k ?? null,
    get length() { return db.prepare('SELECT count(*) AS n FROM kv').get().n; }
  };
  function capture(name,payload) {
    check(write,'Read-only command.');
    const raw=JSON.stringify(payload), sha=digest(raw);
    db.prepare('INSERT OR REPLACE INTO audit(name,value,sha) VALUES(?,?,?)').run(name,raw,sha);
    const saved=db.prepare('SELECT value,sha FROM audit WHERE name=?').get(name);
    check(saved.sha===sha && digest(saved.value)===sha,'Snapshot verification failed.');
    // Pre-write safety copies are separate from the assistant's replay/undo
    // receipts. Keep two verified generations instead of growing quadratically.
    if (name.startsWith('before-')) {
      db.exec("DELETE FROM audit WHERE rowid IN (SELECT rowid FROM audit WHERE name GLOB 'before-*' ORDER BY rowid DESC LIMIT -1 OFFSET 2)");
    }
    return {fileName:name,digest:sha};
  }
  const katanos = {
    assistantEntryBackup:async ({payload})=>capture('before-'+randomUUID(),payload),
    saveSnapshot:async payload=>capture('latest',payload),
  };
  const window = Object.assign(new EventTarget(), {localStorage:kv,katanos,crypto:globalThis.crypto});
  const previous = new Map();
  function detach() {
    delete require.cache[bundle];
    for (const [name,descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis,name,descriptor);
      else delete globalThis[name];
    }
  }
  let bridge;
  try {
    for (const [key,value] of Object.entries({window,localStorage:kv,katanos})) {
      previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
      Object.defineProperty(globalThis,key,{value,configurable:true});
    }
    bridge = require(bundle);
  } catch (error) { detach(); throw error; }

  async function send(action,payload={}) {
    check(!mutating.has(action)||write,'Read-only command.');
    check(!Object.hasOwn(payload,'expectedUserId') || payload.expectedUserId===userId,'Profile mismatch.');
    const result = await bridge.executeAssistantCommand(userId, {
      version:1,id:randomUUID(),action,expiresAt:new Date(Date.now()+60000).toISOString(),
      payload:{...payload,expectedUserId:userId},
    },undefined,'external');
    if (mutating.has(action)) {
      check(!result.warnings?.length,'Snapshot failed. Transaction rolled back.');
      const {batch} = await send('result',{batchId:result.batchId});
      check(batch?.batchId===result.batchId && Boolean(batch.undoneAt)===(action==='undo-commit'),
        'Commit receipt verification failed.');
      return {...result,targets:batch.targets};
    }
    return result;
  }
  async function query(module,filters={}) {
    const rows = [];
    for (;;) {
      const page = await send('query',{query:{...filters,module,offset:rows.length,limit:100}});
      rows.push(...page.records);
      if (rows.length>=page.total || !page.records.length) return rows;
    }
  }
  async function post(batchId,operations) {
    const p = await send('preview',{raw:{version:1,batchId,operations}});
    check(!p.operations.some(op=>op.matches?.length),'Possible duplicate. Review the preview.');
    if (!p.alreadyApplied && p.warnings?.length && operations.some(op=>op.module==='payroll'&&op.action==='shift')) {
      throw Error('班次尚未写入。' + p.warnings.join(' ') + ' 请先预览，确认后提交原预览。');
    }
    check(p.alreadyApplied || !p.warnings?.length,'Review the warnings without --apply, then use commit with that preview.');
    return send('commit',{raw:p.raw,baseRevision:p.baseRevision,planDigest:p.planDigest});
  }
  return {bridge,kv,send,query,post,detach};
}

// The browser adapter is global only for the lifetime of one transaction.
let active = false;
function requireLogin(db,userId){
  const row=db.prepare("SELECT v FROM kv WHERE k='luna_owner_auth_v1'").get();
  if(row){
    const state=JSON.parse(row.v);
    check(state?.owner===userId && state.loggedIn===true && (state.expiresAt===undefined||state.expiresAt>Date.now()),'请登录 Luna 账户 / Sign in with account login.');
  }
}
function checkSession(){
  if(!stat(primary))return;
  const db=connect(primary,false);
  try{requireLogin(db,validate(db))}finally{db.close()}
}
function open({write=false,copy,init=false,sessionCommand=false}={}) {
  check(!active,'Nested Luna sessions are not supported.');
  check(process.env.LUNA_HOME!=='','LUNA_HOME must name a private directory.');
  check(copy===undefined || (!init && !write),'Restored copies are read-only.');
  const bundle = verifiedBridge();
  folder(root,init);
  const created = init && initialize();
  if(copy!==undefined)checkSession();
  const file = copy===undefined ? primary : location('restored',copy);
  const db = connect(file,write);
  const priorZone=process.env.TZ;
  function resetZone(){
    if(priorZone===undefined)delete process.env.TZ;
    else process.env.TZ=priorZone;
  }
  try {
    const userId = validate(db);
    if(!sessionCommand&&copy===undefined)requireLogin(db,userId);
    const storedZone=db.prepare("SELECT v FROM kv WHERE k='luna_local_zone_v1'").get()?.v;
    if(storedZone){
      check(/^[A-Za-z][\w/+-]{0,79}$/.test(storedZone),'Invalid profile time zone.');
      process.env.TZ=new Intl.DateTimeFormat('en',{timeZone:storedZone}).resolvedOptions().timeZone;
    }
    const {detach,...methods} = attach(db,write,userId,bundle);
    active = true;
    let closed = false;
    function close(success=false) {
      if (closed) return;
      closed = true;
      try {
        if (success && write) {
          check(ownerOf(db)===userId,'Profile changed while committing.');
          db.prepare('UPDATE identity SET sha=? WHERE id=1').run(checksum(db));
        }
        db.exec(success ? 'COMMIT' : 'ROLLBACK');
      } finally {
        try { db.close(); } finally { detach(); resetZone(); active=false; }
      }
    }
    return {db,write,userId,created,close,...methods};
  } catch (error) { resetZone(); db.close(); throw error; }
}
async function withRuntime(options,callback) {
  const rt = open(options);
  try {
    const result = await callback(rt);
    rt.close(true);
    return result;
  } finally { rt.close(); }
}

async function snapshot(name,copy,expectedUserId) {
  check(process.env.LUNA_HOME!=='','LUNA_HOME must name a private directory.');
  folder(root);
  checkSession();
  const restore = copy!==undefined;
  const saved = location('snapshots',name,!restore);
  const target = restore ? location('restored',copy,true) : saved;
  check(!stat(target) && !stat(target+'.sha256'),'This name already exists.');
  const temp = temporary(path.dirname(target));
  let ownsChecksum = false;
  try {
    if (restore) {
      const sha = fs.readFileSync(regular(saved+'.sha256'),'utf8').trim();
      fs.copyFileSync(regular(saved),temp);
      check(digest(fs.readFileSync(temp))===sha,'Backup checksum mismatch.');
    } else {
      const source = connect(primary,false);
      try { validate(source); await backup(source,temp); } finally { source.close(); }
    }
    const userId = inspect(temp);
    check(expectedUserId===undefined || expectedUserId===userId,'Profile mismatch.');
    const sha256 = digest(fs.readFileSync(temp));
    if (!restore) {
      fs.writeFileSync(target+'.sha256',sha256+'\n',{flag:'wx',mode:0o600});
      ownsChecksum=true;
    }
    fs.linkSync(temp,target);
    ownsChecksum=false;
    return {userId,name,copy,sha256};
  } finally {
    if (ownsChecksum) fs.unlinkSync(target+'.sha256');
    fs.unlinkSync(temp);
  }
}
module.exports = {open,withRuntime,root,primary,version,identifier,snapshot,checkSession,connect,validate,inspect,regular,folder,location,temporary,checksum,
  seedDatabase,attach,verifiedBridge,validOwner};
