const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {folderBackups,queuedBackups,backupDirectory,atomicJson}=require('./backup-files.cjs');
const protection=require('./protected-json.cjs');

async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hk-folders-'));
  const data=path.join(root,'profile'),dir=path.join(root,'Test Drive','备份 folder');
  await fs.mkdir(data);
  await fs.mkdir(dir,{recursive:true});
  t.after(async()=>{
    protection.setProtection('free');
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^hk-folders-[a-zA-Z0-9]+$/);
    await fs.rm(root,{force:true,recursive:true});
  });
  const {COLLECTIONS,sealPortableBackup}=await import('./backup-format.mjs');
  const user={id:'test-user',username:'Sample'};
  async function sample(scope){
    const entries=Object.fromEntries(Object.keys(COLLECTIONS).map(k=>[k,[]]));
    entries.users=[user];
    if(scope==='all')entries.users.push({id:'test-user-2',username:'Example'});
    return sealPortableBackup({scope,userId:scope==='user'?user.id:null,currentUser:user,data:entries},'1.0.1');
  }
  return {root,data,dir,store:folderBackups(data),sample};
}
test('current and all profiles, verified history, no cross-file restore or rotation',async t=>{
  const {data,dir,store,sample}=await fixture(t);
  const first=await sample('user'),second=await sample('all');
  const a=await store.write(dir,'katanos-backup-first.json',first);
  const b=await store.write(dir,'katanos-backup-second.json',second);
  await assert.rejects(store.write(dir,'katanos-backup-first.json',second));
  await assert.rejects(store.write(dir,'../katanos-backup-other.json',first));
  await assert.rejects(store.write(dir,'katanos-backup-bad.json',{...first,backupId:'changed'}));
  await assert.rejects(store.read(a.path));
  const bad=path.join(dir,'katanos-backup-bad.json');
  await atomicJson(bad,{...first,backupId:'changed'});
  await atomicJson(path.join(dir,'housekeeper-cloud-test.json'),second);
  const list=await store.list(dir);
  assert.equal(list.length,2);
  assert.equal(list.find(v=>v.path===a.path).userId,'test-user');
  assert.equal(list.find(v=>v.path===b.path).scope,'all');
  assert.deepEqual(await store.read(a.path),first);
  assert.deepEqual(await store.read(b.path),second);
  await fs.writeFile(a.path,'{}');
  await assert.rejects(store.read(a.path));
  assert.equal(await store.remove(a.path),false);
  assert.equal(await store.remove(bad),false);
  assert.equal(await store.remove(b.path),true);
  assert.equal((await store.list(dir)).length,0);
  await assert.rejects(backupDirectory(data,data));
});
test('missing removable folder is not silently recreated',async t=>{
  const {data,dir,store,sample}=await fixture(t);
  await fs.rmdir(dir);
  await assert.rejects(store.write(dir,'katanos-backup-missing.json',await sample('user')));
  await assert.rejects(backupDirectory(dir,data));
  await assert.rejects(fs.stat(dir));
});
test('password-protected backups remain encrypted through history reads',async t=>{
  const {dir,store,sample}=await fixture(t);
  const secret='example-only';
  protection.setProtection('standard',await protection.createKeys(secret));
  const all=await sample('all');
  const row=await store.write(dir,'katanos-backup-encrypted.json',all);
  assert.equal((await store.list(dir))[0].scope,'all');
  const raw=await store.read(row.path);
  assert(protection.isSealed(raw));
  await assert.rejects(protection.openPortable(raw,'incorrect'));
  assert.deepEqual(await protection.openPortable(raw,secret),all);
});
test('old Drive job stays local and the latest pending copy can be saved explicitly',async t=>{
  const {data,dir,sample}=await fixture(t);
  const root=path.join(data,'cloud-backup'),out=path.join(root,'outbox');
  const q=queuedBackups(data);
  assert.equal((await q.status()).pendingCount,0);
  await assert.rejects(q.latest());
  const old='housekeeper-cloud-01.json', recent='housekeeper-cloud-02.json';
  const payload=await sample('all');
  await atomicJson(path.join(out,old),await sample('all'));
  await atomicJson(path.join(out,recent),payload);
  await atomicJson(path.join(root,'config.json'),{transport:'drive-desktop',enabled:true,destinationId:'demo',syncDirectory:dir});
  await atomicJson(path.join(root,'staged.json'),{digest:payload.integrity.digest,fileName:recent});
  const status=await q.status();
  assert.equal(status.enabled,false);
  assert.equal(status.pendingCount,2);
  assert.deepEqual(await q.latest(),{name:recent,data:payload});
  assert.deepEqual(await fs.readdir(dir),[]);
  await atomicJson(path.join(root,'delivered.json'),{files:{[old]:{fileName:old,destinationId:'demo',deliveredAt:payload.timestamp,digest:'test'}}});
  assert.equal((await q.status()).pendingCount,1);
  await atomicJson(path.join(out,recent),{...payload,timestamp:'invalid'});
  await assert.rejects(q.latest());
  assert.equal((await fs.readdir(out)).length,2);
});
