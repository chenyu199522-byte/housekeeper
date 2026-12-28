'use strict';
// Synthetic desktop-native bank posting. No Luna file-import receipts and no
// live accounts, bank clients, cross-host transport, network or scheduler.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const {COLLECTIONS,sealPortableBackup,verifyBackup} = require('./backup-format.mjs');
const temp = fs.realpathSync.native(os.tmpdir());
const root = fs.mkdtempSync(path.join(temp,'luna-desktop-bank-'));
const date = '2025-11-11', at = date+'T19:32:00Z', startDate = '2025-11-01';
const owner = 'source-user', accountId = 'local-account', sourceAccountId = 'mock-feed', sourceId = 'mock-id';
const key = JSON.stringify(['finances',sourceAccountId,sourceId]);
const ledgerId = id => 'bank-feed:'+id+':'+key;
const binding = {sourceAccountId,accountId,startDate};
const raw = {transaction_id:sourceId,account_id:sourceAccountId,pending:false,amount:15.02,iso_currency_code:'USD',
  date,posted_datetime:date,merchant_name:'Example Cafe',personal_finance_category_detailed:'other',
  personal_finance_category_primary:'dining_drinks'};
const source = {key,accountId:sourceAccountId,id:sourceId,date,postedDate:date,pending:false,cents:1502,
  direction:'outflow',description:raw.merchant_name,category:'other',kind:'expense',raw};
const fingerprint = JSON.stringify([source.accountId,source.id,source.pendingId,source.date,source.postedDate,
  source.pending,source.cents,source.direction,source.description,source.category,source.kind]);
const transaction = userId => ({id:ledgerId(userId),userId,category:'food',description:source.description,
  type:'expense',date,createdAt:at,sourceId:key,sourceType:'statement_import',amount:15.02,
  assetAccountId:accountId,assetDate:date,statementLines:[{key,fingerprint,amountCents:1502,date,accountId,merchant:source.description}]});
let calls=0;

async function fixture() {
  const tx = transaction(owner);
  const currentUser = {id:owner,username:'模拟银行资料',language:'zh',currency:'USD',
    financeAccounts:[{id:accountId,name:'Example debit',accountType:'debit',openingBalanceKnown:true,
      openingBalanceCents:102300,openingDate:startDate,active:true}],
    bankImport:{enabled:true,autoDiscover:true,bindings:[binding],rules:[],jobs:[],
      accounts:[{id:sourceAccountId,name:'Example debit',institution:'Example Bank',type:'debit',raw:{}}],
      records:[{key,source,state:'applied',transactionId:tx.id,applied:tx,observedAt:at}]}};
  const data = Object.fromEntries([...Object.keys(COLLECTIONS),'assistantArchive'].map(k=>[k,[]]));
  data.users.push(currentUser);
  data.transactions.push(tx);
  const backup = await sealPortableBackup({scope:'user',userId:owner,currentUser,data,extras:{}},'2.4.29');
  await verifyBackup(backup,{requireSeal:true});
  return Buffer.from(JSON.stringify(backup,null,2));
}

function device(name,id) {
  const home = path.join(root,name);
  fs.mkdirSync(home);
  const env = {LUNA_HOME:home,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
    TEMP:home,TMP:home,TMPDIR:home,TZ:'America/Los_Angeles'};
  for (const k of ['PATH','SystemRoot','WINDIR','LANG']) if (process.env[k]) env[k]=process.env[k];
  function run(args,body={}) {
    const n = ++calls;
    const proc = spawnSync(process.execPath,['--no-warnings',path.join(__dirname,'luna.cjs'),...args],
      {cwd:home,env,input:JSON.stringify(body),encoding:'utf8',timeout:45000,windowsHide:true});
    if (proc.error) throw proc.error;
    assert.equal(proc.status,0,n+' '+name+' '+args.slice(0,2).join(' ')+' '+proc.stderr.slice(0,240));
    const out = JSON.parse(proc.stdout);
    assert.equal(out.ok,true);
    return out;
  }
  const user = id || run(['init']).userId;
  const who = ['--user',user];
  const query = module => run(['query',...who],{query:{module}}).records;
  const sync = (op,args=[],body) => run(['sync',op,...who,...args],body);
  return {run,query,sync,user,who,db:path.join(home,'ledger.sqlite')};
}

function checkLedger(p) {
  const tx = transaction(p.user);
  const rows = p.query('transactions');
  assert.equal(rows.length,1);
  for (const field of ['id','sourceType','sourceId','amount','type','date','assetAccountId'])
    assert.equal(rows[0][field],tx[field],field);
  const status = p.run(['bank','status',...p.who,'--account',accountId]);
  assert.deepEqual(status.bindings,[binding]);
  assert.equal(status.records.length,1);
  assert.equal(status.records[0].sourceId,sourceId);
  assert.equal(status.records[0].ledgerId,tx.id);
  assert.equal(status.summary.appliedSources,1);
  assert.equal(status.summary.linkedExpenses,1);
  assert.equal(status.summary.linkedExpenseCents,1502);
  assert.equal(status.summary.netExpenseCents,1502);
  // The public query deliberately omits raw evidence and scheduling flags.
  // Check their exact retained values on these disposable fixtures only.
  const db = new DatabaseSync(p.db,{readOnly:true});
  try {
    const get = k=>JSON.parse(db.prepare('SELECT v FROM kv WHERE k=?').get(k).v);
    assert.deepEqual(get('chronos_transactions'),[tx]);
    const bank = get('chronos_current_user').bankImport;
    assert.equal(bank.enabled,false);
    assert.equal(bank.autoDiscover,false);
    assert.deepEqual(bank.controlJobs??[],[]);
    assert.deepEqual(bank.records,[{key,source,state:'applied',transactionId:tx.id,applied:tx,observedAt:at}]);
  } finally { db.close(); }
}

async function test() {
  const bytes = await fixture();
  const file = path.join(root,'桌面银行模拟.json');
  fs.writeFileSync(file,bytes,{flag:'wx'});
  const a = device('publisher',owner), b = device('receiver');
  assert.notEqual(a.user,b.user);
  const flags = ['--file',file,...a.who];
  const plan = a.run(['desktop-import','preview',...flags]);
  assert.equal(plan.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(plan.profiles[0].totals.expenseCents,1502);
  assert.equal(plan.profiles[0].nested.bankRecords,1);
  assert.equal(fs.existsSync(a.db),false);
  const pinned = [...flags,'--sha256',plan.sha256];
  const apply = ['desktop-import','apply',...pinned,'--confirm'];
  assert.equal(a.run(apply).written,1);
  assert.equal(a.run(['desktop-import','verify',...pinned]).verified,true);
  const again = a.run(apply);
  assert.equal(again.replayed,true);
  assert.equal(again.written,0);
  checkLedger(a);
  assert.equal(a.sync('status').enabled,false);
  console.log('PASS desktop-native posting, exact binding, receipt, replay and disabled bank automation');

  const folder = path.join(root,'temporary exchange');
  fs.mkdirSync(folder);
  const pair = ['--mirror','--scope','finance','--folder',folder];
  const auth = {account:'migration-bank',password:randomUUID()};
  const created = a.sync('create',pair,auth);
  assert.equal(created.automatic,false);
  assert.equal(b.sync('join',pair,{...auth,key:created.key}).automatic,false);
  assert.deepEqual(b.query('transactions'),[]);
  assert(a.sync('run').sent>0);
  assert(b.sync('run').received>0);
  checkLedger(b);
  b.sync('run');
  checkLedger(b);
  checkLedger(a);
  assert.deepEqual(fs.readFileSync(file),bytes);
  // Existing Luna records must survive a one-time, authenticated Windows intake.
  const dest=device('cloud');
  dest.run(['account','register',...dest.who],auth);
  const opts=['--folder',folder,...dest.who],credentials={...auth,key:created.key};
  const preview=dest.run(['cutover','preview',...opts],credentials);
  assert.equal(preview.canApply,true,JSON.stringify(preview.conflict));
  assert.equal(preview.counts.postedAdded,1);
  assert.equal(preview.after.expenseCents,1502);
  assert.deepEqual(dest.query('transactions'),[]);
  const commit=['cutover','apply',...opts,'--sha256',preview.sha256,'--confirm'];
  assert.equal(dest.run(commit,credentials).verified,true);
  assert.equal(dest.run(commit,credentials).written,0);
  assert.equal(dest.run(['cutover','verify',...opts],credentials).verified,true);
  checkLedger(dest);
  assert.equal(dest.sync('status').enabled,false);
  console.log(JSON.stringify({ok:true,calls,expenseCents:1502,postedPerProfile:1,repeatedPull:true,
    distinctOwners:true,automationEnabled:false,sourceUnchanged:true,transport:'same-machine simulation'}));
}

test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  assert.equal(path.dirname(root),temp);
  assert(/^luna-desktop-bank-[a-zA-Z0-9]{6}$/.test(path.basename(root)));
  fs.rmSync(root,{recursive:true,force:true});
});
