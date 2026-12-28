'use strict';
// Both installer smoke tests use disposable profiles. Seed only the one-way
// pairing with the shared file protocol. The actual pull, backup and readback
// run inside the installed renderer and main process on both platforms.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {createSyncStore}=require('../electron/sync-files.cjs');

async function openPanel(page) {
  const click=button=>button.first().evaluate(el=>el.click());
  if(!await page.locator('.hk-settings-rail').count())
    await click(page.locator('.hk-sidebar-footer .hk-shell-control'));
  await click(page.locator('.hk-settings-rail nav button').filter({hasText:/自动备份|Auto Backup/i}));
  const panel=page.locator('.hk-sync');
  await panel.locator('.fb-pill').filter({hasText:/手动接收|Manual/}).waitFor({state:'attached'});
  return panel;
}

async function transactions(page,userId) {
  return page.evaluate(async id=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('katanos_storage');
      req.onupgradeneeded=()=>req.transaction.abort();
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    try {
      const raw=await new Promise((resolve,reject)=>{
        const req=db.transaction('kv','readonly').objectStore('kv').get('chronos_transactions');
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      });
      return JSON.parse(raw||'[]').map(row=>[row.id,row.userId===id,row.type,Math.round(row.amount*100)]).sort();
    } finally { db.close(); }
  },userId);
}

// Wait for a real renderer exchange. A settings change also emits this event,
// but only a completed check reports checkedProfile, including a no-op replay.
async function checked(page,userId,trigger) {
  await page.evaluate(id=>{
    window.__hkMirrorChecked=false;
    const completed=event=>{
      if(event.detail?.checkedProfile!==id)return;
      window.removeEventListener('katanos:device-sync',completed);
      window.__hkMirrorChecked=true;
    };
    window.addEventListener('katanos:device-sync',completed);
  },userId);
  await trigger();
  await page.waitForFunction(()=>window.__hkMirrorChecked);
  const status=await page.evaluate(id=>window.katanos.deviceSync(id,'status'),userId);
  assert(status.enabled&&status.loggedIn&&status.mirror&&status.role==='receiver'&&status.scope==='finance');
  assert(!status.hasPending);
  return status;
}

async function received(page,userId,status,generation,expected,replay=false) {
  assert.equal(status.generation,generation);
  assert.equal(status.conflicts,0,'Untouched local defaults must never pause a subsequent update');
  assert(!status.localReview&&!status.error&&!status.waiting&&status.lastReceivedAt);
  if(replay)assert.equal(status.received,0,'Unchanged update must not rewrite the ledger');
  else assert(status.received>0);
  assert.deepEqual(await transactions(page,userId),expected);
}

async function update(page,panel,userId,generation,expected,replay=false) {
  const update=panel.locator('.fb-schedule .fb-primary:not(:disabled)');
  const status=await checked(page,userId,()=>update.evaluate(button=>button.click()));
  await update.waitFor({state:'attached'});
  assert.equal(status.automatic,false);
  assert.equal(await panel.locator('[role=alert]').count(),0);
  await received(page,userId,status,generation,expected,replay);
}

async function editLocal(temp,data,userId,{cli,env}) {
  // Use the packaged assistant's preview + commit path, never edit storage directly.
  assert.equal(env.KATANOS_DATA_DIR,data);
  assert((await fs.realpath(cli)).toLowerCase().startsWith(temp.toLowerCase()+path.sep));
  const file=path.join(temp,'local-edit.json');
  await fs.writeFile(file,JSON.stringify({version:1,batchId:randomUUID(),operations:[
    {module:'transactions',action:'update',id:'meal-1',data:{amount:9.81}}
  ]}),{flag:'wx'});
  const result=await exec(process.execPath,[cli,'apply','--user',userId,'--file',file,
    '--root',path.join(data,'assistant-entry'),'--wait-seconds','25'],
    {env,cwd:temp,windowsHide:true,timeout:60000,maxBuffer:8e6});
  const saved=JSON.parse(result.stdout);
  assert.equal(saved.status,'committed');
  assert.equal(saved.applied,1);
}

module.exports=async function checkMirror(page,temp,data,userId,installed) {
  assert(/^(?:hk-mac-|housekeeper-win-)[\w-]+$/.test(path.basename(temp)));
  assert.equal(data,path.join(temp,'Test Profile'));
  assert.equal((await fs.realpath(data)).toLowerCase(),data.toLowerCase());
  assert.deepEqual(await transactions(page,userId),[]);
  const folder=path.join(temp,'QA mirror');
  await fs.mkdir(folder);
  const root=path.join(temp,'QA source');
  await fs.mkdir(root);
  const publisher=createSyncStore({root});
  const receiver=createSyncStore({root:data});
  assert(!(await receiver.command(userId,'status')).accountId);
  // No OS login, cloud storage or real account. Pairing UI is outside this test.
  const input={folder,account:'qa-'+randomUUID(),password:randomUUID(),mirror:true,scope:'finance',automatic:false};
  const {key}=await publisher.command('qa','create',input);
  const joined=await receiver.command(userId,'join',{...input,key});
  assert(joined.mirror&&!joined.automatic&&!joined.generation);
  const records=[['p/currency','USD']],expected=[];
  async function publish(id,cents) {
    records.push(['c/transactions/'+id,{id,userId:'@paired',type:'expense',amount:cents/100,
      description:'Demo',date:'2025-03-01',category:'food'}]);
    expected.push([id,true,'expense',cents]);
    const {token}=await publisher.command('qa','exchange',{scope:'finance',records});
    const result=await publisher.command('qa','finish',{token});
    assert.equal(result.generation,expected.length);
  }
  const panel=await openPanel(page);
  await publish('meal-1',427);
  assert.deepEqual(await transactions(page,userId),[]);
  await update(page,panel,userId,1,expected);
  return async restarted=>{
    const panel=await openPanel(restarted);
    assert.deepEqual(await transactions(restarted,userId),expected);
    await update(restarted,panel,userId,1,expected,true);
    await publish('meal-2',706);
    await update(restarted,panel,userId,2,expected);
    await update(restarted,panel,userId,2,expected,true);
    console.log('PASS installed one-way updates, restart and replay with zero conflicts');

    // The only click here enables automatic reception. No manual Update now,
    // mocked IPC, direct exchange or timer override on the receiver.
    await publish('meal-3',819);
    const toggle=panel.locator('.fb-schedule input[role=switch]:enabled');
    const enabled=await checked(restarted,userId,()=>toggle.evaluate(input=>input.click()));
    assert.equal(enabled.automatic,true);
    await received(restarted,userId,enabled,3,expected);
    const wake=event=>checked(restarted,userId,()=>restarted.evaluate(name=>window.dispatchEvent(new Event(name)),event));
    const detached=path.join(temp,'QA detached');
    await fs.rename(folder,detached);
    try {
      const offline=await wake('focus');
      assert(offline.automatic&&/Sync folder unavailable/.test(offline.error));
      assert.equal(offline.generation,3);
      assert.equal(offline.lastSuccess,enabled.lastSuccess);
      assert.deepEqual(await transactions(restarted,userId),expected);
    } finally { await fs.rename(detached,folder); }
    await publish('meal-4',136);
    await publish('meal-5',567);
    const caughtUp=await wake('online');
    assert(caughtUp.automatic);
    await received(restarted,userId,caughtUp,5,expected);
    const replay=await wake('online');
    assert(replay.automatic);
    await received(restarted,userId,replay,5,expected,true);
    assert.equal(replay.lastReceivedAt,caughtUp.lastReceivedAt);
    console.log('PASS installed automatic updates, unavailable mount, reconnect and replay');

    await editLocal(temp,data,userId,installed);
    const edited=expected.map(row=>row[0]==='meal-1'?[...row.slice(0,3),981]:row);
    assert.deepEqual(await transactions(restarted,userId),edited);
    await publish('meal-6',347);
    const verifyPause=async (page,status)=>{
      assert(status.enabled&&status.loggedIn&&status.automatic&&status.mirror&&status.role==='receiver');
      assert(!status.error&&!status.hasPending&&!status.waiting&&!status.noticePending);
      assert.equal(status.received,0);
      assert.equal(status.generation,5);
      assert.equal(status.lastReceivedAt,caughtUp.lastReceivedAt);
      assert(status.conflicts>0&&status.localReview?.count===status.conflicts);
      assert.equal(status.localReview.generation,6);
      assert.match(status.localReview.reviewId,/^[a-f0-9]{64}$/);
      assert.deepEqual(await transactions(page,userId),edited);
    };
    const held=await wake('online');
    await verifyPause(restarted,held);
    return async relaunched=>{
      // The persistent status alone cannot prove the relaunched app polled.
      // Require a *new* unattended exchange and the very same review challenge.
      await relaunched.waitForFunction(async ([id,before])=>{
        const s=await window.katanos.deviceSync(id,'status');
        return !!s.lastSuccess&&s.lastSuccess!==before;
      },[userId,held.lastSuccess],{polling:250});
      const again=await relaunched.evaluate(id=>window.katanos.deviceSync(id,'status'),userId);
      await verifyPause(relaunched,again);
      assert.equal(again.localReview.reviewId,held.localReview.reviewId);
      console.log('PASS local edit blocks automatic replacement before and after app restart');
    };
  };
};
