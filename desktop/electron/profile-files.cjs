// This folder is a local mirror. User exports and sync payloads stay self-contained.
const fs = require('node:fs/promises');
const path = require('node:path');
const {atomicJson, readJson} = require('./backup-files.cjs');
const {sealJson, openJson, isSealed, protectionEnabled} = require('./protected-json.cjs');
const codec = () => import('./profile-storage.mjs');
const loadLocal = async (file, fallback) => {
  const raw = await readJson(file, undefined);
  return raw === undefined ? fallback : openJson(raw);
};
const PARTS = 'profile-parts-v1';
const compact = {compact:true};
const invalid = () => Error('无法确认个人资料分块，保留原始资料。');
async function partsDir(root,create) {
  const dir=path.join(root,PARTS);
  if(create) await fs.mkdir(dir,{recursive:true});
  const stat=await fs.lstat(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory()) throw invalid();
  return dir;
}
async function partFile(dir,key) {
  if(!/^[0-9a-f]{64}$/.test(key)) throw invalid();
  const file=path.join(dir,key+'.json');
  try {
    const stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1) throw invalid();
  } catch(e) { if(e.code!=='ENOENT')throw e; }
  return file;
}
async function readProfiles(root, defaults=false) {
  const meta=await loadLocal(path.join(root,'meta.json'),defaults?{}:null);
  const users=await loadLocal(path.join(root,'users.json'),defaults?[]:null);
  if(!meta&&!users)return null;
  if(!meta||!Array.isArray(users))throw invalid();
  const {unpackProfile}=await codec();
  const memo=new Map();
  const decode=async user=>{
    if(!user)return user;
    const key=JSON.stringify(user);
    if(!memo.has(key))memo.set(key,await unpackProfile(user,async id=>{
      const file=await partFile(await partsDir(root,false),id);
      return loadLocal(file,null);
    }));
    return memo.get(key);
  };
  const rows=[];
  for (const user of users)rows.push(await decode(user));
  return {users:rows,meta:{...meta,currentUser:await decode(meta.currentUser)}};
}

async function writeProfiles(root,users,meta,classic=false) {
  const {packProfile,unpackProfile,verifiedProfileKeys}=await codec();
  const memo=new Map(),live=new Set(),previous=new Set();
  // Only a previous, well-formed reference can authorize removal of a part.
  // Unknown files and interrupted migrations stay untouched.
  // Never overwrite a protected mirror whose key is missing or invalid.
  const old=await loadLocal(path.join(root,'users.json'),[]);
  const state=await loadLocal(path.join(root,'meta.json'),{});
  try {
    for (const user of [...old,state.currentUser]) {
      for (const id of await verifiedProfileKeys(user)) previous.add(id);
    }
  } catch {previous.clear();}
  const encode=async user=>{
    if(!user||classic)return user;
    const raw=JSON.stringify(user);
    if(memo.has(raw))return memo.get(raw);
    const {profile,blobs}=await packProfile(user);
    if(blobs.size) {
      const dir=await partsDir(root,true);
      for (const [key,body] of blobs) {
        const file=await partFile(dir,key);
        const saved=await readJson(file,undefined);
        if(saved!==undefined && openJson(saved)!==body)throw invalid();
        if(saved===undefined || (!isSealed(saved) && protectionEnabled()))
          await atomicJson(file,sealJson(body),compact);
        live.add(key);
      }
      // Decode the actual files, not the incoming buffers, before publishing.
      const check=await unpackProfile(profile,async id=>loadLocal(await partFile(dir,id),null));
      if(JSON.stringify(check)!==raw)throw invalid();
    }
    memo.set(raw,profile);
    return profile;
  };
  const rows=[];
  for(const user of users)rows.push(await encode(user));
  const currentUser=await encode(meta.currentUser);
  const savedUsers=sealJson(rows), savedMeta=sealJson({...meta,currentUser});
  await atomicJson(path.join(root,'users.json'),savedUsers,compact);
  await atomicJson(path.join(root,'meta.json'),savedMeta,compact);
  // Both references now point at durable files. Failure to reclaim stale data
  // must not invalidate a committed save.
  if(previous.size) {
    const dir=await partsDir(root,false).catch(()=>null);
    if(dir)for(const key of previous)if(!live.has(key)) {
      try {await fs.unlink(await partFile(dir,key));} catch { /* Safe to leave an orphan. */ }
    }
  }
}

async function restoreProfiles(root) {
  const existing=await readProfiles(root);
  if(!existing)return;
  await writeProfiles(root,existing.users,existing.meta,true);
  if(JSON.stringify(await readProfiles(root))!==JSON.stringify(existing))throw invalid();
}

// Called under the same migration lock as the two profile manifests. Each
// part is self-describing so a restart can resume a partially converted set.
async function migrateProfileParts(dataRoot) {
  const root=path.join(dataRoot,'katanos');
  let dir, changed=0;
  try { dir=await partsDir(root,false); }
  catch(error){ if(error.code==='ENOENT')return 0;throw error; }
  const {ordinary,publish}=require('./business-blocks.cjs');
  for(const name of await fs.readdir(dir)) {
    if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
    const file=await partFile(dir,name.slice(0,-5));
    const before=await ordinary(file);
    const saved=JSON.parse(before.toString('utf8')), body=openJson(saved);
    if(typeof body!=='string')throw invalid();
    if(isSealed(saved)===protectionEnabled())continue;
    const next=Buffer.from(JSON.stringify(sealJson(body)));
    await publish(file,next,async bytes=>{
      if(openJson(JSON.parse(bytes.toString('utf8')))!==body || !(await ordinary(file)).equals(before))throw invalid();
    });
    changed++;
  }
  return changed;
}

module.exports={writeProfiles,readProfiles,restoreProfiles,migrateProfileParts,PARTS};
