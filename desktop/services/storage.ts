/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { assertClassicProfile, createProfileStore, isProfileKey, partPrefix, storageEnvelope } from './profileStore';

import {previewSize} from './demoPreview';
// The production DB name never depends on a preference or an account.
const DB_NAME = typeof window!=='undefined' && window.katanos?.demoMode===true
  ? 'hk_ephemeral_preview_' + previewSize() : 'katanos_storage';
const STORE_NAME = 'kv';
const DB_VERSION = 1;
const MIGRATION_FLAG = 'katanos_idb_migrated_v1';

let dbPromise: Promise<IDBDatabase> | null = null;
let initPromise: Promise<void> | null = null;
let ready = false;
const idbAvailable = typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
let migrated = false;
let cache = new Map<string, string>();
let generation = 0;
let profileStore = createProfileStore();
let writeTail: Promise<void> | undefined;

// This token is local to the renderer. Never use it for cross-process concurrency control.
export const storageGeneration = (): number | undefined => (ready && idbAvailable ? generation : undefined);

// Track only requested keys. Unrelated saves must not invalidate lightweight projections.
const keyGenerations = new Map<string, number>();
export function storageKeyGeneration(key: string): number | undefined {
  if (!ready || !idbAvailable) return undefined;
  if (!keyGenerations.has(key)) keyGenerations.set(key, generation);
  return keyGenerations.get(key);
}

const openDb = () => {
  if (!idbAvailable) return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
};

const loadAllFromDb = (db: IDBDatabase) =>
  new Promise<Map<string, string>>((resolve, reject) => {
    const loaded = new Map<string, string>();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        if(typeof cursor.key!=='string'||typeof cursor.value!=='string'){ tx.abort(); return; }
        loaded.set(cursor.key,cursor.value);
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve(loaded);
    tx.onabort = () => reject(tx.error || new Error('数据库读取已取消。'));
  });

type Change = readonly [key: string, value: string | null];
type Row = [key:string, value:string];
type Cipher = (action:'read'|'write', rows:Row[]) => Promise<{protected:boolean; migrating?:boolean; rows:Row[]}>;
const encryptedPrefix = 'hkenc1:';
const maxBatchUnits = 7 * 1024 * 1024;
let cipherSeen = false;
let protectedWrites = false;
let legacyKeys: string[] = [];
const protectionError = () => new Error('本机资料保护校验失败，已停止写入。请检查保护设置。');
const hasCipher = () => typeof window !== 'undefined' &&
  typeof (window.katanos as {storageCipher?:Cipher}|undefined)?.storageCipher === 'function';

// The renderer never receives any encryption key. Values crossing service boundaries
// remain in their original logical format, including packed profiles and attachments.
async function transformRows(action:'read'|'write', input:Row[], expected?:boolean) {
  const cipher = (window.katanos as {storageCipher?:Cipher}|undefined)?.storageCipher;
  if (!cipher) {
    if (cipherSeen || expected || input.some(([,value])=>value.startsWith(encryptedPrefix))) throw protectionError();
    return {rows:input,protected:false,migrating:false};
  }
  cipherSeen=true;
  const output:Row[]=[];
  let start=0, mode=expected, migrating:boolean|undefined;
  do {
    let end=start, units=0;
    while(end<input.length && end-start<512){
      const [key,value]=input[end], size=key.length+value.length;
      if(end>start && units+size>maxBatchUnits) break;
      units+=size;
      end++;
    }
    // Include the empty batch to detect protection on a brand-new profile.
    let result:Awaited<ReturnType<Cipher>>;
    try { result=await cipher(action,input.slice(start,end)); }
    catch { throw protectionError(); }
    if(typeof result?.protected!=='boolean'||!Array.isArray(result.rows)||result.rows.length!==end-start)
      throw protectionError();
    mode??=result.protected;
    migrating??=result.migrating===true;
    if(mode!==result.protected||migrating!==(result.migrating===true))throw protectionError();
    for(const row of result.rows){
      const [key,value]=input[output.length];
      if(!Array.isArray(row)||row.length!==2||row[0]!==key||typeof row[1]!=='string')throw protectionError();
      if(action==='write'){
        if(value.startsWith(encryptedPrefix)||(mode?!row[1].startsWith(encryptedPrefix)||row[1]===encryptedPrefix:row[1]!==value))
          throw protectionError();
      } else if(row[1].startsWith(encryptedPrefix)||(!value.startsWith(encryptedPrefix)&&row[1]!==value)){
        throw protectionError();
      }
      output.push(row);
    }
    start=end;
  }while(start<input.length);
  return {rows:output,protected:mode===true,migrating:migrating===true};
}

function assertEqualRows(a:Map<string,string>, b:Map<string,string>) {
  if(a.size!==b.size)throw protectionError();
  for(const [key,value] of a)if(b.get(key)!==value)throw protectionError();
}

async function writeEntriesToDb(entries:readonly Change[]){
  if(!cipherSeen&&!hasCipher()&&!protectedWrites) return writeStoredRows(entries);
  const updates=entries.filter((row):row is Row=>row[1]!==null).map(([k,v]):Row=>[k,v]);
  // For a large, unprotected batch, recheck current mode without round-tripping
  // many megabytes of plaintext across IPC. Never reuse a stale mode flag.
  if(!protectedWrites&&updates.some(([,v])=>v.length>=65536)){
    const mode=await transformRows('read',[]);
    if(!mode.protected&&!mode.migrating&&!updates.some(([,v])=>v.startsWith(encryptedPrefix)))
      return writeStoredRows(entries);
  }
  const encoded=await transformRows('write',updates,protectedWrites?true:undefined);
  if(encoded.protected)protectedWrites=true;
  let index=0;
  await writeStoredRows(entries.map(row=>row[1]===null?row:encoded.rows[index++]));
}

// Verify round-trip conversion before touching the only durable copy. Compare
// the original physical rows again in the replacing transaction, then read back.
async function rewriteVerified(db:IDBDatabase, before:Map<string,string>, logical:Map<string,string>, target:boolean){
  const encoded=await transformRows('write',[...logical],target);
  const check=await transformRows('read',encoded.rows,target);
  assertEqualRows(logical,new Map(check.rows));
  const changes:Change[]=[...encoded.rows];
  for(const key of before.keys())if(!logical.has(key))changes.push([key,null]);
  await writeStoredRows(changes,before);
  const saved=await loadAllFromDb(db);
  assertEqualRows(new Map(encoded.rows),saved);
  const opened=await transformRows('read',[...saved],target);
  assertEqualRows(logical,new Map(opened.rows));
  protectedWrites=target;
}

function localCopies(keys:string[], values:Map<string,string>) {
  const copies=new Map<string,string>();
  for(const key of keys){
    const value=window.localStorage.getItem(key);
    if(value===null)continue;
    if(values.get(key)!==value)throw new Error('发现内容不一致的旧版资料，已保留两份记录。请先核对再启用高级保护。');
    copies.set(key,value);
  }
  return copies;
}

function removeLocalCopies(copies:Map<string,string>){
  if(!copies.size)return;
  const local=window.localStorage;
  for(const [key,value] of copies)if(local.getItem(key)!==value)throw new Error('迁移过程中旧版资料发生变化，未删除旧记录。');
  for(const key of copies.keys())local.removeItem(key);
  local.setItem(MIGRATION_FLAG,'1');
  migrated=true;
}

const writeStoredRows = async (entries: readonly Change[], baseline?:Map<string,string>) => {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    let cause: unknown;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(cause || tx.error || new Error('本地数据事务已取消，记录未保存。'));
    const stop=(error:unknown)=>{
      cause=error;
      try {tx.abort();} catch {reject(error);}
    };
    const write=()=>{
      try {
        for (const [key, value] of entries) {
          if (value === null) store.delete(key);
          else store.put(value, key);
        }
      } catch(error){stop(error);}
    };
    if(!baseline)return write();
    let count=0;
    const check=store.openCursor();
    check.onsuccess=()=>{
      const item=check.result;
      if(!item){
        if(count!==baseline.size)return stop(protectionError());
        return write();
      }
      if(typeof item.key!=='string'||!baseline.has(item.key)||baseline.get(item.key)!==item.value)return stop(protectionError());
      count++;
      item.continue();
    };
  });
};

async function initialize(migrateKeys: string[]) {
  if (!idbAvailable && typeof window !== 'undefined' && (window.katanos?.saveSnapshot||hasCipher())) {
    throw new Error('桌面数据库不可用。');
  }
  if (!idbAvailable && typeof window !== 'undefined') {
    for (const key of migrateKeys.filter(isProfileKey)) {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) assertClassicProfile(key,raw);
    }
  }
  if (idbAvailable) {
    const local = window.localStorage;
    migrated = local.getItem(MIGRATION_FLAG) === '1';
    const db=await openDb();
    const physical=await loadAllFromDb(db);
    const opened=await transformRows('read',[...physical]);
    const downgrade=!opened.protected&&[...physical.values()].some(raw=>raw.startsWith(encryptedPrefix));
    if(downgrade&&!opened.migrating)throw protectionError();
    protectedWrites=opened.protected;
    const loaded = new Map(opened.rows);
    const profiles = createProfileStore();
    const restored = await profiles.decode(loaded);
    const toMigrate: Change[] = [];
    for (const key of migrateKeys) {
      if (loaded.has(key)) continue;
      const value = local.getItem(key);
      if (value === null) continue;
      loaded.set(key, value);
      toMigrate.push([key, value]);
    }
    // Local imports and large existing desktop profiles must commit together.
    // Do not retire any source until every part and both references are durable.
    const legacy = window.katanos?.saveSnapshot ? [...loaded].filter(([key,raw]) =>
      isProfileKey(key) && !restored.has(key) && !toMigrate.some(([name]) => key === name) && raw.length >= 65536) : [];
    const copies=opened.protected?localCopies(migrateKeys,loaded):new Map(toMigrate as Row[]);
    const convert=downgrade||(opened.protected&&[...physical.values()].some(raw=>!raw.startsWith(encryptedPrefix)));
    if (toMigrate.length || legacy.length || convert) {
      await profiles.encode([...toMigrate,...legacy], async entries => {
        if(convert||(toMigrate.length&&hasCipher())){
          const logical=new Map(opened.rows);
          for(const [key,value] of entries)if(value===null)logical.delete(key);else logical.set(key,value);
          await rewriteVerified(db,physical,logical,opened.protected);
        } else if(toMigrate.length||entries.some(([,value])=>value?.startsWith(storageEnvelope))){
          await writeEntriesToDb(entries);
        }
      });
    }
    removeLocalCopies(copies);
    legacyKeys=[...migrateKeys];
    profileStore = profiles;
    // No partial records are visible if a read or migration aborts.
    cache = loaded;
    generation++;
  }
  ready = true;
}

export const initStorage = (migrateKeys: string[]) => {
  if (!initPromise) {
    initPromise = initialize(migrateKeys).catch((error) => {
      initPromise = null;
      const connection = dbPromise;
      dbPromise = null;
      void connection?.then(
        (db) => db.close(),
        () => {},
      );
      throw new Error(`无法读取本地数据库，已停止载入以保留原资料。请重新启动软件。${String(error)}`);
    });
  }
  return initPromise;
};

// Dedicated offline downgrade path, invoked before mounting the app. Restore
// the legacy v1 strings and retire just their referenced parts atomically.
export async function restoreClassicStorage() {
  if (ready || initPromise || !idbAvailable) throw new Error('必须在独立维护模式运行。');
  const db=await openDb();
  try {
    const profiles=createProfileStore();
    const stored=await loadAllFromDb(db);
    const opened=await transformRows('read',[...stored]);
    if(opened.protected||[...stored.values()].some(v=>v.startsWith(encryptedPrefix)))
      throw new Error('请先关闭高级保护并校验资料，再回退旧版本。');
    const loaded=new Map(opened.rows);
    const decoded=await profiles.decode(loaded);
    if (!decoded.size) return;
    const changes:Change[]=[...decoded];
    for(const id of profiles.keys()) changes.push([partPrefix+id,null]);
    await writeEntriesToDb(changes);
    const check=new Map((await transformRows('read',[...await loadAllFromDb(db)],false)).rows);
    for(const [key,value] of decoded) if(check.get(key)!==value) throw new Error('回退资料校验失败。');
  } finally { db.close(); dbPromise=null; }
}

export const storageGetRaw = (key: string): string | null => {
  if (idbAvailable && (ready || cache.has(key))) return cache.get(key) ?? null;
  return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
};

// Missing collections are empty. Corruption must never become an empty writable replacement.
export function readCollection<T>(key: string): T[] {
  const raw = storageGetRaw(key);
  if (raw === null) return [];
  try {
    const rows = JSON.parse(raw);
    if (Array.isArray(rows)) return rows;
  } catch {
    // JSON parse errors can contain excerpts from user records. Report the collection only.
  }
  throw new Error(`本地数据集合损坏，请从完整备份恢复：${key}`);
}

export const getStorageStatus = () => ({ ready, idbAvailable, migrated });

/** The web fallback is synchronous. Undo successful writes in reverse order to free quota first. */
export function writeLocalBatch(entries: readonly Change[]) {
  const local = window.localStorage;
  const previous: Change[] = [];
  const apply = ([key, value]: Change) => (value === null ? local.removeItem(key) : local.setItem(key, value));
  const rollback = () => {
    for (let i = previous.length - 1; i >= 0; i--) apply(previous[i]);
  };
  try {
    for (const entry of entries) {
      const prior = local.getItem(entry[0]);
      apply(entry);
      previous.push([entry[0], prior]);
    }
  } catch (error) {
    rollback();
    throw error;
  }
  return rollback;
}

const pending = new Set<Promise<void>>();
const failedRaw = new Map<string, unknown>();

function persist(entries: readonly Change[]) {
  // Compression happens before opening the transaction. Serialize only when
  // necessary so a later update cannot overtake a slow profile write.
  if (entries.some(([key]) => key.startsWith(partPrefix))) return Promise.reject(new Error('保留的存储键。'));
  const profile = entries.some(([key]) => isProfileKey(key));
  if (!idbAvailable || (!writeTail && !profile && !cipherSeen && !hasCipher())) return commitEntries(entries);
  return enqueue(()=>commitEntries(entries));
}

function enqueue(run:()=>Promise<void>){
  const task = writeTail ? writeTail.then(run,run) : run();
  writeTail = task;
  const clear = () => { if(writeTail === task) writeTail = undefined; };
  task.then(clear,clear);
  return task;
}

// Share the physical-write queue with business edits, including profile packing.
// The cache and generation remain unchanged: only the at-rest representation changes.
export function migrateStorageProtection(expected?:boolean):Promise<void>{
  return track(enqueue(async()=>{
    if(initPromise)await initPromise;
    if(!ready||!idbAvailable||!hasCipher()||failedRaw.size)throw protectionError();
    const db=await openDb();
    const physical=await loadAllFromDb(db);
    const opened=await transformRows('read',[...physical],expected);
    const copies=opened.protected?localCopies(legacyKeys,cache):new Map<string,string>();
    const logical=new Map(opened.rows);
    await rewriteVerified(db,physical,logical,opened.protected);
    removeLocalCopies(copies);
  }));
}

async function commitEntries(entries: readonly Change[]) {
  if (!entries.length) return;
  if (!ready && initPromise) await initPromise;
  if((cipherSeen||hasCipher())&&(!ready||!idbAvailable))throw protectionError();
  if (idbAvailable) {
    if (entries.some(([key]) => isProfileKey(key))) await profileStore.encode(entries,writeEntriesToDb);
    else await writeEntriesToDb(entries);
    generation++;
    for (const [key, value] of entries) {
      if (value === null) cache.delete(key);
      else cache.set(key, value);
      if (keyGenerations.has(key)) keyGenerations.set(key, generation);
    }
  } else {
    for(const [key,value] of entries) if (isProfileKey(key) && value!==null) assertClassicProfile(key,value);
    writeLocalBatch(entries);
  }
  for (const [key] of entries) failedRaw.delete(key);
}

function track(job: Promise<void>) {
  pending.add(job);
  const done = () => pending.delete(job);
  job.then(done, done);
  return job;
}

/** Copy the request synchronously. Cache and IDB must not observe different caller mutations. */
export const storageSetBatch = (entries: Array<[string, string]>): Promise<void> => {
  if (entries.some(([key, value]) => typeof key !== 'string' || !key || typeof value !== 'string')) {
    return Promise.reject(new TypeError('本地数据键和值必须是字符串。'));
  }
  return track(persist(entries.map(([key, value]): Change => [key, value])));
};

/** Compare inside the existing physical write queue. A failed merge can restore
 * missing keys as missing, without overwriting a later unrelated edit. */
export function storageCheckedBatch(entries:ReadonlyArray<readonly [string,string|null,string|null]>) {
  const changes=entries.map(([key,expected,value])=>({key,expected,value}));
  return track(enqueue(async()=>{
    if(!ready&&initPromise)await initPromise;
    if(changes.some(({key,expected})=>!key||key.startsWith(partPrefix)||storageGetRaw(key)!==expected))
      throw Error('预览后资料已变化，请先重新预览');
    await commitEntries(changes.map(({key,value})=>[key,value]));
  }));
}

function writeRaw(key: string, value: string | null) {
  // Record the outcome before removing the job from the close barrier. Legacy callers
  // have no promise to await, so a failed edit remains pending until a successful retry.
  const job = persist([[key, value]])
    .then(() => {
      if (idbAvailable) window.localStorage.removeItem(key);
    })
    .catch((error) => {
      failedRaw.set(key, error);
      throw error;
    });
  void track(job);
}

export const storageSetRaw = (key: string, value: string) => writeRaw(key, value);
export const storageRemoveRaw = (key: string) => writeRaw(key, null);

/** Wait for submitted writes. Rewriting cache here could roll back an in-flight transaction. */
export const flushStorage = async () => {
  while (pending.size) {
    const results = await Promise.allSettled([...pending]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  if (failedRaw.size) throw failedRaw.values().next().value;
};
