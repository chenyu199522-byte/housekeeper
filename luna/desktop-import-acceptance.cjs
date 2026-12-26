'use strict';
// Offline only. A disposable Luna ledger supplies the same collection rows used
// by the desktop services. The desktop serializer writes the export under test.
// This does not exercise the Electron UI, production files or a cross-host link.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const temp = fs.realpathSync.native(os.tmpdir());
const root = fs.mkdtempSync(path.join(temp, 'luna-desktop-'));
const date = '2025-02-19';
const note = '仅供模拟的日记，保留正文。';
const otherMarker = 'SECOND_PROFILE_ONLY';
const extrasMarker = 'DO_NOT_RESTORE_DESKTOP_SETTINGS';
let calls = 0;

function sandbox(name) {
  const home = path.join(root, name);
  fs.mkdirSync(home);
  const env = {LUNA_HOME:home, HOME:home, USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home,
    TEMP:home, TMP:home, TMPDIR:home, TZ:'America/Los_Angeles'};
  for (const k of ['PATH','SystemRoot','WINDIR','LANG']) if (process.env[k]) env[k] = process.env[k];
  function run(args, payload = {}, reject = false) {
    const label = ++calls + ' ' + name + ' ' + args.slice(0,2).join(' ');
    const r = spawnSync(process.execPath, ['--no-warnings',path.join(__dirname,'luna.cjs'),...args], {
      input:JSON.stringify(payload), env, cwd:home, encoding:'utf8', windowsHide:true, timeout:45000,
    });
    if (r.error) throw r.error;
    assert.equal(r.status, reject ? 1 : 0, label + ' ' + r.stderr.slice(0,200));
    const out = JSON.parse(reject ? r.stderr : r.stdout);
    assert.equal(out.ok, !reject, label);
    if (args[0] === 'desktop-import') {
      for (const text of [note,otherMarker,extrasMarker,payload.password].filter(Boolean))
        assert(!(r.stdout + r.stderr).includes(text), label + ' exposed private content');
    }
    return out;
  }
  const query = (user,module,copy) => run(['query','--user',user,...(copy ? ['--copy',copy] : [])],{query:{module}}).records;
  return {run, query, home, db:path.join(home,'ledger.sqlite')};
}

const meal = ['action','expense','--source','legacy-lunch','--amount','18.20','--date',date,
  '--category','food','--description','模拟午餐','--account','card-1','--apply'];

function seed(collections) {
  const p = sandbox('synthetic source');
  const {userId,localDate} = p.run(['init']);
  const who = ['--user',userId];
  const action = (source,...args) => p.run(['action',...args,...who,'--source',source,'--apply']);
  const create = (source,module,data,id) => action(source,'json','--operations',JSON.stringify([{module,action:'create',id,data}]));
  const base = {openingDate:'2025-01-01',openingBalanceKnown:true};
  create('bank','accounts',{...base,name:'模拟借记卡',accountType:'debit',openingBalanceCents:100000},'bank-1');
  create('card','accounts',{...base,name:'模拟信用卡',accountType:'credit',openingBalanceCents:50000,creditLimitCents:50000},'card-1');
  action('salary','income','--date',date,'--amount','103.04','--category','salary','--description','模拟工资','--account','bank-1');
  p.run([...meal,...who]);
  action('repay','transfer','--date',date,'--from','bank-1','--to','card-1','--amount','7.02');
  create('ride','workIncome',{date,platform:'uber',totalIncome:70,departureTime:'18:30',arrivalTime:'20:30'});
  create('points','pointAccounts',{code:'hyatt',points:1234,date:localDate});
  action('entry','journal','--content',note,'--date',date);
  const habit = action('walk','habit','--title','散步').targets[0].id;
  action('walk-done','checkin','--id',habit,'--date',localDate,'--status','done');
  // Read only our own freshly made fixture. Do not use a derived AI reading as data.
  const db = new DatabaseSync(p.db,{readOnly:true});
  let data;
  try {
    const get = db.prepare('SELECT v FROM kv WHERE k=?');
    data = Object.fromEntries([...Object.keys(collections),'assistantArchive'].map(key => {
      const kv = 'chronos_' + key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase());
      return [key,JSON.parse(get.get(kv)?.v ?? '[]')];
    }));
  } finally { db.close(); }
  const expected = {};
  for (const module of ['accounts','transactions','transfers','journal','habits','workIncome','pointAccounts'])
    expected[module] = p.query(userId,module);
  assert.equal(expected.transactions.length,3);
  assert.equal(expected.accounts.find(a=>a.id==='bank-1').balanceCents,109602);
  assert.equal(expected.accounts.find(a=>a.id==='card-1').debtCents,1118);
  assert.equal(expected.transfers[0].amountCents,702);
  assert.equal(expected.workIncome[0].totalIncome,70);
  assert.equal(expected.pointAccounts[0].points,1234);
  assert(expected.journal[0].content.includes(note));
  assert.deepEqual(expected.habits[0].logs,[localDate]);
  return {userId,data,expected};
}

async function test() {
  const {COLLECTIONS, sealPortableBackup, verifyBackup, canonical} = await import('./backup-format.mjs');
  const {userId,data,expected} = seed(COLLECTIONS);
  const who = ['--user',userId];
  const other = {id:'older-user-02',username:'模拟乙',currency:'USD',language:'zh'};
  const extras = {cloudBackups:{['chronos_cloud_backup_'+userId]:{folderPath:extrasMarker,enabled:true}}};
  const both = structuredClone(data);
  both.users.unshift(other);
  both.transactions.push({id:'other-expense',userId:other.id,type:'expense',date,amount:999.99,
    category:'food',description:otherMarker,sourceType:'manual'});
  // Deliberately select a profile other than the desktop's current user.
  const backup = await sealPortableBackup({scope:'all',userId:null,currentUser:other,data:both,extras},'2.4.29');
  await verifyBackup(backup,{requireSeal:true});
  const file = path.join(root,'模拟桌面备份 all.json');
  const original = Buffer.from(JSON.stringify(backup,null,2));
  fs.writeFileSync(file,original,{flag:'wx'});
  const digest = sha(original);
  const p = sandbox('import destination');
  const source = ['--file',file];
  const pinned = [...source,...who,'--sha256',digest];
  const apply = ['desktop-import','apply',...pinned,'--confirm'];
  const verify = ['desktop-import','verify',...pinned];
  const preview = p.run(['desktop-import','preview',...source]);
  assert.equal(preview.sha256,digest);
  assert.equal(preview.needsSelection,true);
  assert.equal(preview.written,0);
  assert.equal(preview.profiles.length,2);
  const profile = preview.profiles.find(v=>v.userId===userId);
  assert.equal(profile.counts.transactions,3);
  assert.equal(profile.nested.accounts,2);
  assert.equal(profile.nested.transfers,1);
  assert.equal(profile.nested.workDays,1);
  assert(profile.nested.assistantEntries>0);
  assert(profile.omitted.includes('extras'));
  assert.equal(profile.totals.incomeCents,17304);
  assert.equal(profile.totals.expenseCents,1820);
  assert.equal(preview.profiles.find(v=>v.userId===other.id).totals.expenseCents,99999);
  p.run(['desktop-import','preview',...source,'--user','missing-profile'],{},true);
  p.run(['desktop-import','apply',...source,'--sha256',digest,'--confirm'],{},true);
  p.run(['desktop-import','apply',...source,...who,'--confirm'],{},true);
  p.run(['desktop-import','apply',...pinned],{},true);
  p.run(['desktop-import','apply',...source,...who,'--sha256',sha(Buffer.concat([original,Buffer.from(' ')])),'--confirm'],{},true);
  assert.equal(fs.existsSync(p.db),false);

  // Test both a broken seal and invalid data with an otherwise matching digest.
  function rejectFixture(name,change,reseal) {
    const copy = structuredClone(backup);
    change(copy);
    if (reseal) {
      const {integrity,readingGuide,...body} = copy;
      integrity.digest = sha(canonical(body));
    }
    const target = path.join(root,name+'.json');
    const bytes = JSON.stringify(copy);
    fs.writeFileSync(target,bytes,{flag:'wx'});
    p.run(['desktop-import','preview','--file',target,...who],{},true);
    p.run(['desktop-import','apply','--file',target,...who,'--sha256',sha(bytes),'--confirm'],{},true);
    assert.equal(fs.existsSync(p.db),false);
  }
  rejectFixture('changed',x=>x.data.transactions[0].amount+=1,false);
  rejectFixture('duplicate',x=>x.data.transactions.push(x.data.transactions[0]),true);
  rejectFixture('precision',x=>x.data.transactions[0].amount=1.001,true);
  rejectFixture('wrong-owner',x=>x.data.transactions[0].userId='missing-profile',true);
  console.log('PASS sealed 2.4.29 multi-profile preview, amounts, selection, SHA pin, confirmation, malformed inputs');

  const occupied = sandbox('other existing ledger');
  const previous = occupied.run(['init']).userId;
  const before = fs.readFileSync(occupied.db);
  occupied.run(apply,{},true);
  assert.equal(occupied.run(['status']).userId,previous);
  assert.deepEqual(fs.readFileSync(occupied.db),before);

  // A portable desktop backup uses its own envelope, distinct from .lunabak.
  const protectedJson = require('./protected-json.cjs');
  const single = Object.fromEntries(Object.keys(both).map(k=>[k,[]]));
  single.users = [other];
  single.transactions = [both.transactions.at(-1)];
  const payload = await sealPortableBackup({scope:'user',userId:other.id,currentUser:other,data:single,extras:{}},'2.4.29');
  const secret = {password:randomUUID()};
  const keys = await protectedJson.createKeys(secret.password);
  let bytes;
  try {
    protectedJson.setProtection('standard',keys);
    bytes = Buffer.from(JSON.stringify(protectedJson.sealJson(payload,'backup')));
  } finally {
    protectedJson.setProtection('free');
    keys.key.fill(0);
  }
  assert(!bytes.includes(otherMarker));
  const encrypted = path.join(root,'模拟桌面加密.json');
  fs.writeFileSync(encrypted,bytes,{flag:'wx'});
  const isolated = sandbox('encrypted input');
  const inspect = ['desktop-import','preview','--file',encrypted];
  const exact = ['--file',encrypted,'--user',other.id,'--sha256',sha(bytes),'--zone','America/New_York'];
  const migrate = ['desktop-import','apply',...exact,'--confirm'];
  isolated.run(inspect,{},true);
  isolated.run(migrate,{password:randomUUID()},true);
  const planned = isolated.run([...inspect,'--zone','America/New_York'],secret);
  assert.equal(planned.protected,true);
  assert.equal(planned.sha256,sha(bytes));
  assert.equal(fs.existsSync(isolated.db),false);
  assert.equal(isolated.run(migrate,secret).written,1);
  isolated.run(['desktop-import','verify',...exact],secret);
  const info = isolated.run(['status']);
  assert.equal(info.userId,other.id);
  assert.equal(info.profile.timeZone,'America/New_York');
  assert.equal(info.profile.zoneSource,'local-profile');
  const rows = isolated.query(other.id,'transactions');
  assert.equal(rows.length,1);
  assert.equal(rows[0].description,otherMarker);
  assert.equal(rows[0].amount,999.99);
  assert.deepEqual(fs.readFileSync(encrypted),bytes);
  console.log('PASS occupied destination refused, encrypted single-user export, stdin password and legacy profile ID');

  const first = p.run(apply);
  assert.equal(first.written,1);
  assert.equal(first.sha256,digest);
  assert.equal(first.verified,true);
  assert.equal(first.backup.ok,true);
  assert.deepEqual(first.profiles,[profile]);
  assert.equal(p.run(['status']).userId,userId);
  assert.equal(p.run(['sync','status',...who]).enabled,false);
  assert.equal(p.run(['alerts','status',...who]).enabled,false);
  p.run(['query','--user',other.id],{query:{module:'transactions'}},true);
  const imported = fs.readFileSync(p.db);
  for (const text of [otherMarker,extrasMarker]) assert(!imported.includes(text));
  const checked = p.run(verify);
  assert.equal(checked.verified,true);
  assert.equal(checked.changedSinceImport,false);
  assert.deepEqual(checked.profiles,[profile]);
  const replay = p.run(apply);
  assert.equal(replay.written,0);
  assert.equal(replay.replayed,true);
  p.run(['desktop-import','apply',...source,'--user',other.id,'--sha256',digest,'--confirm'],{},true);
  assert.deepEqual(fs.readFileSync(p.db),imported);
  function checkRows(device,copy) {
    for (const [module,rows] of Object.entries(expected))
      assert.deepEqual(device.query(userId,module,copy),rows,module+' IDs, amounts, provenance and content');
  }
  checkRows(p);
  assert.equal(p.run([...meal,...who]).applied,0);
  assert.deepEqual(p.query(userId,'transactions'),expected.transactions);
  console.log('PASS import, verify, source replay, exact identities, transfer, journal, habits, work and points');

  p.run(['secure-backup','run',...who]);
  const status = p.run(['secure-backup','status',...who]);
  assert.equal(status.cloud.enabled,false);
  const recovery = sandbox('read-only restore');
  const {key} = p.run(['secure-backup','export-key',...who]);
  const restored = recovery.run(['secure-backup','restore',...who,'--file',status.files[0].file,'--copy','audit'],{key});
  assert.equal(restored.readOnly,true);
  checkRows(recovery,'audit');
  assert.equal(fs.existsSync(recovery.db),false);
  console.log('PASS encrypted backup and independent read-only recovery with full fixture readback');

  // Only this disposable pair sees this temporary directory. No network provider.
  const receiver = sandbox('simulated receiver');
  const id = receiver.run(['init']).userId;
  const folder = path.join(root,'private transport');
  fs.mkdirSync(folder);
  const pair = ['--mirror','--scope','finance','--folder',folder];
  const credentials = {account:'fixture-mirror',password:randomUUID()};
  const created = p.run(['sync','create',...who,...pair],credentials);
  assert.equal(created.automatic,false);
  const joined = receiver.run(['sync','join','--user',id,...pair],{...credentials,key:created.key});
  assert.equal(joined.automatic,false);
  assert.deepEqual(receiver.query(id,'transactions'),[]);
  assert(p.run(['sync','run',...who]).sent>0);
  assert(receiver.run(['sync','run','--user',id]).received>0);
  receiver.run(['sync','run','--user',id]);
  const summary = rows => rows.map(t=>[t.id,t.type,Math.round(t.amount*100),t.assetAccountId]).sort();
  assert.deepEqual(summary(receiver.query(id,'transactions')),summary(expected.transactions));
  assert.deepEqual(receiver.query(id,'accounts'),expected.accounts);
  assert.deepEqual(receiver.query(id,'transfers'),expected.transfers);
  assert.deepEqual(receiver.query(id,'journal'),[]);
  console.log('PASS on-demand finance mirror, repeat pull, journal excluded (same machine only)');

  p.run(['action','expense',...who,'--source','after-import','--date',date,'--account','bank-1',
    '--amount','1.09','--category','food','--description','模拟新支出','--apply']);
  p.run(verify,{},true);
  const stale = p.run(apply);
  assert.equal(stale.written,0);
  assert.equal(stale.replayed,true);
  assert.equal(stale.changedSinceImport,true);
  assert.equal(stale.verified,false);
  assert.equal(p.query(userId,'transactions').length,4);
  assert.equal(recovery.query(userId,'transactions','audit').length,3);
  assert.deepEqual(fs.readFileSync(file),original);
  console.log(JSON.stringify({ok:true,calls,synthetic:true,sourceUnchanged:true,network:false}));
}

test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  assert.equal(path.dirname(root),temp);
  assert(/^luna-desktop-[a-zA-Z0-9]{6}$/.test(path.basename(root)));
  fs.rmSync(root,{recursive:true,force:true});
});
