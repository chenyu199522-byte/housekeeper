'use strict';
// Exchange only this synthetic fixture between CI jobs. Both file commands use
// the desktop backup implementation and run with just Node 22 and the checkout.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { folderBackups } = require('../electron/backup-files.cjs');
const { version } = require('../package.json');
const filename = 'katanos-backup-migration.json';
const {createKeys,setProtection,isSealed,openPortable}=require('../electron/protected-json.cjs');
const fixturePassword='Migration sample 模拟资料';
const date = '2026-03-08'; // local business date at the US daylight saving boundary
const userId = 'migration-fixture';
const secret = 'fixture-value-never-export';

async function sample(source) {
  const { COLLECTIONS } = await import('../electron/backup-format.mjs');
  const avatar = 'data:image/webp;base64,' + await fs.readFile(path.join(__dirname,'../electron/housekeeper.webp'),'base64');
  assert(avatar.length > 1024); // exercise the local image store after restore
  const debit = {id:'debit',name:'测试 Checking',accountType:'debit',active:true,openingBalanceCents:125075,openingDate:date};
  const card = {id:'credit',name:'旅行 Travel',accountType:'credit',active:true,openingBalanceCents:300000,
    openingDate:date,creditLimitCents:300000,bankSynced:true,bankExpectedSourceIds:['source-card']};
  const profile = {
    id:userId, username:'跨平台 Migration', language:'zh',currency:'USD',theme:'graphite',avatar,apiKey:secret,
    backupSettings:{enabled:true,interval:'24h',scope:'all',retentionMode:'count',retentionValue:3,
      folderPath:source==='win32' ? 'C:\\HK Test\\模拟备份' : '/Users/fixture/HK Test/模拟备份'},
    dashboardLayout:{version:'1',widgets:[{id:'clock',enabled:false,order:1},{id:'financeOverview',enabled:true,order:0}]},
    financeAccounts:[debit,card],
    bankImport:{enabled:false,bindings:[{sourceAccountId:'source-card',accountId:card.id,startDate:date}],
      accounts:[{id:'source-card',name:card.name,institution:'Sample Bank',type:'credit',raw:{}}],
      rules:[],records:[],jobs:[]},
    cardFlow:{nodes:[],edges:[],records:[],hiddenAccountIds:[],walletProfiles:[
      {nodeId:'account:credit',revision:1,last4:'0042',memo:'联名卡 · Travel'}]},
    rewardAssets:{accounts:[{accountId:card.id,unit:'UR',opening:{amount:1200,date}}],
      changes:[{id:'use',accountId:card.id,date,amount:-300,note:'兑换 Redeemed'}],vouchers:[]},
  };
  const data = Object.fromEntries(Object.keys(COLLECTIONS).map(key => [key,[]]));
  data.assistantArchive = [];
  data.users = [profile,{id:'second-user',username:'Second profile',language:'en',currency:'USD',apiKey:secret}];
  data.todos = [{id:'task',userId,text:'试用 Test 🍎',color:'blue',x:18,y:24,isCompleted:false,createdAt:'2026-03-08T09:30:00.000Z'}];
  data.journal = [{id:'entry',userId:'second-user',date,content:'Café · 第二份资料\n🌎'}];
  data.transactions = [
    {id:'purchase',userId,amount:41.69,type:'expense',category:'dining',description:'餐厅 Dinner',
      sourceType:'manual',date,assetAccountId:card.id,assetDate:'2026-03-09'},
    {id:'pay',userId,amount:1234.56,type:'income',category:'salary',description:'Payroll 工资',
      sourceType:'manual',incomeClass:'labor',incomeType:'salary',date,assetAccountId:debit.id},
  ];
  return {scope:'all',userId:null,currentUser:profile,data,extras:{}};
}

async function withHistory(run) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'hk-migration-'));
  try { return await run(folderBackups(temp)); }
  finally { await fs.rmdir(temp); }
}

async function exportFixture(dir) {
  const { sealPortableBackup } = await import('../electron/backup-format.mjs');
  const copy = await sealPortableBackup(await sample(process.platform),version);
  assert(!JSON.stringify(copy).includes(secret),'Export included a profile API key');
  await fs.mkdir(dir,{recursive:true});
  await withHistory(history=>history.write(dir,filename,copy));
  const keys=await createKeys(fixturePassword);
  const encrypted=path.join(dir,'protected');
  await fs.mkdir(encrypted,{recursive:true});
  try {
    setProtection('standard',keys);
    await withHistory(history=>history.write(encrypted,filename,copy));
  } finally {
    setProtection('free');
    keys.key.fill(0);
  }
  console.log('PASS portable export',process.platform,process.arch,filename);
}

async function importFixture(dir) {
  const { verifyBackup } = await import('../electron/backup-format.mjs');
  const names = (await fs.readdir(dir)).filter(name=>name.startsWith('katanos-backup-'));
  assert.deepEqual(names,[filename],'Use a dedicated migration fixture directory');
  const copy = await withHistory(async history=>{
    const entry = (await history.list(dir)).find(row=>row.name===filename);
    assert(entry,'Backup was absent from the verified folder history');
    return history.read(entry.path);
  });
  await verifyBackup(copy,{requireSeal:true});
  const encrypted=JSON.parse(await fs.readFile(path.join(dir,'protected',filename),'utf8'));
  assert(isSealed(encrypted));
  await assert.rejects(openPortable(encrypted,'incorrect fixture password'));
  assert.deepEqual(await openPortable(encrypted,fixturePassword),copy);
  console.log('PASS password-protected backup and rejection of incorrect password');
  assert.equal(copy.scope,'all');
  assert.equal(copy.appVersion,version);
  const source = copy.currentUser.backupSettings.folderPath.startsWith('C:') ? 'win32' : 'darwin';
  if(process.env.HK_MIGRATION_SOURCE) assert.equal(source==='win32'?'Windows':'macOS',process.env.HK_MIGRATION_SOURCE);
  const expected = await sample(source);
  for (const user of expected.data.users) delete user.apiKey;
  assert.deepEqual(copy.data,expected.data,'Restored collections differ from source');
  assert.deepEqual(copy.currentUser,expected.currentUser,'Active profile changed');
  assert.deepEqual(copy.extras,{});
  assert(!JSON.stringify(copy).includes(secret));
  const invalid = structuredClone(copy);
  invalid.data.transactions[0].amount += 1;
  await assert.rejects(verifyBackup(invalid,{requireSeal:true}),/校验失败/);
  console.log('PASS portable import',source,'to',process.platform,process.arch,'including tamper rejection');
  return copy;
}

// Read from the packaged renderer after the normal recovery and restart paths.
// Resolve content-addressed profile parts using the same decoder as the app.
async function readPage(page) {
  await page.locator('[data-hk-language-switch]').waitFor({state:'attached'});
  const rows = new Map(await page.evaluate(async () => {
    const request = indexedDB.open('katanos_storage');
    const db = await new Promise((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
      request.onupgradeneeded=()=>request.transaction.abort();
    });
    try {
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('kv','readonly');
        const cursor=tx.objectStore('kv').openCursor();
        const out=[];
        cursor.onsuccess=()=>{
          const item=cursor.result;
          if(!item)return;
          if (item.key.startsWith('hk:profile-part:1:') || ['chronos_current_user','chronos_users',
            'chronos_transactions','chronos_todos','chronos_journal'].includes(item.key)) out.push([item.key,item.value]);
          item.continue();
        };
        tx.oncomplete=()=>resolve(out);
        tx.onabort=()=>reject(tx.error);
      });
    } finally { db.close(); }
  }));
  const {unpackProfile}=await import('../electron/profile-storage.mjs');
  const decode=key=>JSON.parse((rows.get(key) || '[]').replace(/^HK-profile\/1:/,''));
  const unpack=profile=>unpackProfile(profile,id=>rows.get('hk:profile-part:1:'+id));
  return { current:await unpack(decode('chronos_current_user')),
    users:await Promise.all(decode('chronos_users').map(unpack)),
    transactions:decode('chronos_transactions'), todos:decode('chronos_todos'), journal:decode('chronos_journal') };
}

async function restorePage(page,dir) {
  const copy=await importFixture(path.resolve(dir));
  const buffer=await fs.readFile(path.resolve(dir,filename));
  assert.deepEqual(JSON.parse(buffer.toString('utf8')),copy,'Fixture changed before restore');
  const empty=await readPage(page);
  assert(empty.users.length===1 && empty.current.username==='我的资料' && !empty.transactions.length &&
    !empty.todos.length && !empty.journal.length,'Use a fresh and isolated KATANOS_DATA_DIR');
  const click=locator=>locator.first().evaluate(button=>button.click());
  await click(page.locator('.hk-sidebar-footer .hk-shell-control'));
  await click(page.locator('.hk-settings-rail nav button').filter({hasText:/自动备份|Auto Backup/i}));
  // Only full backups accept JSON. The finance-only picker accepts .hkfin.
  const picker='input[type=file][accept*="application/json"]';
  const panel=page.locator('.hk-fb').filter({has:page.locator(picker)});
  const protectedTest=process.env.HK_PROTECTED_TEST==='1';
  await panel.locator(picker).setInputFiles({name:filename,mimeType:'application/json',
    buffer:protectedTest?await fs.readFile(path.resolve(dir,'protected',filename)):buffer});
  if(protectedTest) {
    const dialog=page.locator('dialog[open].hk-backup-password');
    const password=dialog.locator('input[type=password]');
    await password.fill('incorrect fixture password');
    await click(dialog.locator('button[type=submit]'));
    await dialog.locator('[role=alert]').waitFor();
    assert.deepEqual(await readPage(page),empty,'Invalid password changed the destination');
    await password.fill(fixturePassword);
    await click(dialog.locator('button[type=submit]'));
  }
  await panel.locator('dialog[open] .fb-confirm-info small').filter({hasText:/完整性校验通过|Checksum verified/}).waitFor();
  await Promise.all([
    page.waitForEvent('framenavigated',frame=>frame===page.mainFrame()),
    click(panel.locator('dialog[open] .fb-confirm')),
  ]);
  await page.waitForLoadState('domcontentloaded');
  console.log('PASS Settings > Backup > Restore from file');
}

async function verifyPage(page) {
  const state=await readPage(page);
  const {data,currentUser}=await sample('darwin');
  await page.locator('[data-hk-language-switch] [lang=zh][data-current=true]').waitFor({state:'attached'});
  await page.getByText(currentUser.username,{exact:true}).first().waitFor({state:'attached'});
  assert.equal(state.current.id,userId);
  assert.equal(state.users.length,2);
  assert.equal(state.users.find(row=>row.id==='second-user').language,'en');
  for(const user of [state.current,state.users.find(row=>row.id===userId)]){
    assert.equal(user.username,currentUser.username);
    assert.equal(user.avatar,currentUser.avatar,'Embedded image changed');
    assert(!user.apiKey && !user.backupSettings?.folderPath && !user.backupSettings?.enabled);
    assert.deepEqual(user.dashboardLayout,currentUser.dashboardLayout);
    assert.deepEqual(user.financeAccounts,currentUser.financeAccounts);
    assert.deepEqual(user.bankImport.bindings,currentUser.bankImport.bindings);
    assert.deepEqual(user.cardFlow.walletProfiles,currentUser.cardFlow.walletProfiles);
    assert.deepEqual(user.rewardAssets,currentUser.rewardAssets);
  }
  assert.deepEqual(state.transactions,data.transactions);
  assert.equal(state.transactions.reduce((sum,row)=>sum+(row.type==='income'?1:-1)*Math.round(row.amount*100),0),119287);
  assert.deepEqual(state.journal,data.journal);
  assert.equal(state.todos[0].text,data.todos[0].text);
  assert.equal(state.todos[0].userId,userId);
  console.log('PASS actual profile, avatar, card, bank, points, net $1,192.87 and bilingual records');
}

module.exports={restorePage,verifyPage};
if(require.main===module) {
  const [action,folder,...rest]=process.argv.slice(2);
  assert(['export','import'].includes(action)&&folder&&!rest.length,'Usage: node scripts/test-migration.cjs export|import <dir>');
  (action==='export'?exportFixture:importFixture)(path.resolve(folder)).catch(error=>{
    console.error(error.message);
    process.exitCode=1;
  });
}
