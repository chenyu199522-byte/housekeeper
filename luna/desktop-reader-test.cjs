'use strict';
// All files originate from synthetic records written in a fresh private folder.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash,randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {readDesktop} = require('./desktop-reader.cjs');
const desktop = fs.existsSync(path.join(__dirname,'build.cjs')) ? '../desktop/electron' : '.';
const {COLLECTIONS,sealBackup,sealPortableBackup} = require(desktop+'/backup-format.mjs');
const {createKeys,setProtection,sealJson} = require(desktop+'/protected-json.cjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t,scope='user') {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'luna-desktop-reader-'));
  const file = path.join(folder,'模拟备份.json');
  t.after(()=>{ if (fs.existsSync(file)) fs.unlinkSync(file); fs.rmdirSync(folder); });
  const user = {id:randomUUID(),username:'测试',currency:'USD',language:'zh'};
  const data = Object.fromEntries(Object.keys(COLLECTIONS).map(key=>[key,[]]));
  data.users = [user];
  if (scope==='all') {
    data.assistantArchive = [];
    data.users.push({id:randomUUID(),username:'Second',currency:'USD'});
    data.journal.push({id:'other-entry',userId:data.users[1].id,date:'2026-11-01',content:'模拟'});
  }
  data.transactions.push({id:'test-row',userId:user.id,amount:12.34,date:'2026-11-01',type:'expense'});
  const sample = {scope,userId:scope==='user'?user.id:null,currentUser:user,data,extras:{}};
  const payload = await sealPortableBackup(sample,'2.4.29');
  function write(value) {
    const bytes = Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value,null,2));
    fs.writeFileSync(file,bytes,{mode:0o600});
    return sha(bytes);
  }
  return {file,folder,write,payload,sample};
}

test('Desktop portable user/all JSON, exact source fingerprint and no writes',async t=>{
  for (const scope of ['user','all']) {
    const {file,write,payload} = await fixture(t,scope);
    const sha256 = write(payload);
    assert.deepEqual(await readDesktop(file),{payload,sha256,protected:false});
    assert.equal(sha(fs.readFileSync(file)),sha256);
  }
});

test('Desktop password export, wrong/missing password, local envelope and tamper refusal',async t=>{
  const {file,folder,write,payload} = await fixture(t,'all');
  const password = randomUUID()+' 密码';
  const keys = await createKeys(password);
  let locked,local;
  try {
    setProtection('advanced',keys);
    locked = sealJson(payload,'backup');
    local = sealJson(payload,'local');
  } finally { setProtection('free'); keys.key.fill(0); }
  const sha256 = write(locked);
  await assert.rejects(readDesktop(file),/密码/);
  await assert.rejects(readDesktop(file,'incorrect'),/密码/);
  assert.deepEqual(await readDesktop(file,password),{payload,sha256,protected:true});
  assert.equal(sha(fs.readFileSync(file)),sha256);
  assert.deepEqual(fs.readdirSync(folder),[path.basename(file)]);
  write({...locked,body:locked.body.slice(2)});
  await assert.rejects(readDesktop(file,password),/损坏/);
  write(local);
  await assert.rejects(readDesktop(file,password),/加密格式/);
});

test('Desktop seal, version, ownership, duplicate ID, links and exact money checks',async t=>{
  const {file,write,payload,sample} = await fixture(t);
  for (const [change,reason] of [
    [p=>{delete p.integrity;},/校验/],
    [p=>{p.schemaVersion='3.0';},/格式/],
    [p=>{p.data.transactions[0].amount=12.35;},/校验失败/],
    [p=>{p.data.transactions[0].amount=12.345;},/金额/],
    [p=>{p.data.transactions[0].userId='outsider';},/归属/],
    [p=>{p.data.transactions.push(p.data.transactions[0]);},/重复/],
    [p=>{p.data.transactions[0].repaymentDebtId='missing';},/关联/],
    [p=>{delete p.data.books;},/缺少/],
    [p=>{p.currentUser.__hkPackedProfile={};},/分块/],
  ]) {
    const bad = structuredClone(payload);
    change(bad);
    write(bad);
    await assert.rejects(readDesktop(file),reason);
  }
  for (const [change,reason] of [
    [p=>{p.data.unsupported=[];},/未知/],
    [p=>{p.currentUser={...p.currentUser,username:'different'};},/不一致/],
    [p=>{p.data.users[0].apiKey='placeholder';},/密钥/],
  ]) {
    const bad = structuredClone(sample);
    change(bad);
    write(await sealBackup(bad,'2.4.29'));
    await assert.rejects(readDesktop(file),reason);
  }
});

test('Invalid JSON, non-export, invalid UTF-8 and non-ordinary files do not expose excerpts',async t=>{
  const {file,folder,write,payload} = await fixture(t);
  await assert.rejects(readDesktop(folder),/普通文件/);
  write(Buffer.from('{"private-example":'));
  await assert.rejects(readDesktop(file),e=>e.message.includes('JSON') && !e.message.includes('private-example'));
  write(Buffer.from([0xff,0xfe]));
  await assert.rejects(readDesktop(file),/UTF-8/);
  write(payload.aiReadable);
  await assert.rejects(readDesktop(file),/校验/);
  write(payload);
  const alias = path.join(folder,'alias.json');
  fs.linkSync(file,alias);
  try { await assert.rejects(readDesktop(file),/普通文件/); }
  finally { fs.unlinkSync(alias); }
});
