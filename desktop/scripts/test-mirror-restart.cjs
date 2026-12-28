'use strict';
// Both installer smoke tests use disposable profiles. Seed only the one-way
// pairing with the shared file protocol. The actual pull, backup and readback
// run inside the installed renderer and main process on both platforms.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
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

async function update(page,panel,userId,generation,expected,replay=false) {
  const update=panel.locator('.fb-schedule .fb-primary:not(:disabled)');
  await update.evaluate(button=>{
    // Wait for the completion event, including no-op pulls on an unchanged generation.
    window.__hkMirrorChecked=false;
    const completed=event=>{
      if(!event.detail?.checkedProfile)return;
      window.removeEventListener('katanos:device-sync',completed);
      window.__hkMirrorChecked=true;
    };
    window.addEventListener('katanos:device-sync',completed);
    button.click();
  });
  await page.waitForFunction(()=>window.__hkMirrorChecked);
  await update.waitFor({state:'attached'});
  const status=await page.evaluate(id=>window.katanos.deviceSync(id,'status'),userId);
  assert(status.enabled&&status.loggedIn&&status.mirror&&status.role==='receiver'&&status.scope==='finance');
  assert.equal(status.automatic,false);
  assert.equal(status.generation,generation);
  assert.equal(status.conflicts,0,'Untouched local defaults must never pause a subsequent update');
  assert(!status.localReview&&!status.error);
  assert.equal(await panel.locator('[role=alert]').count(),0);
  if(replay)assert.equal(status.received,0,'Unchanged update must not rewrite the ledger');
  else assert(status.received>0);
  assert.deepEqual(await transactions(page,userId),expected);
}

module.exports=async function checkMirror(page,temp,data,userId) {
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
  };
};
