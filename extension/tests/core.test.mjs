import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {makeCard,makeOffer,serializePacket,extractDraft,offerRule,formValues} from '../core.mjs';
import {currentCard,emptyState,putCard,putOffer,markConfirmed,readState,saveState,key} from '../store.mjs';
import {demoCard,runDemoBatch,createDemoProvider,issuers} from '../providers.mjs';
import {reminderGroups} from '../reminders.mjs';

const card = {label:'日常消费',product:'sapphire'};
const fields = {
  merchant:'远山咖啡', title:'初夏回馈', category:'餐饮', start:'2027-06-01', end:'2027-06-30',
  kind:'fixed', reward:'5', min:'15.50', channel:'store', status:'available', terms:'门店可用'
};
test('MV3 restricts access to storage plus active tab injection and references packaged resources',()=>{
  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json',import.meta.url)));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions,['storage','activeTab','scripting','sidePanel']);
  for (const key of ['host_permissions','content_scripts','externally_connectable','optional_permissions']) {
    assert.equal(manifest[key],undefined);
  }
  assert.equal(manifest.action.default_popup,undefined);
  assert.equal(manifest.side_panel,undefined);
  assert.equal(manifest.background.service_worker,'background.mjs');
  for (const file of ['popup.html',manifest.background.service_worker,...Object.values(manifest.icons)]) {
    assert.ok(fs.statSync(new URL('../'+file,import.meta.url)).size);
  }
  assert.deepEqual([...new Set(Object.values(issuers).map(i=>new URL(i.url).hostname))].sort(),['www.chase.com','www.americanexpress.com','promotions.bankofamerica.com','online.citi.com','www.wellsfargo.com','www.usbank.com','www.paypal.com','www.capitalone.com','capitaloneshopping.com','www.kroger.com','www.heb.com','www.safeway.com'].sort());
});
test('stable card and offer UUIDs survive editing, JSON round trips and switching cards',()=>{
  const s = emptyState();
  putCard(s,card);
  const c = currentCard(s);
  const ref = c.ref;
  putOffer(c,fields);
  const id = c.offers[0].id;
  putOffer(c,{...fields,cap:'6.01'},id);
  putCard(s,{...card,label:'通勤卡'},ref);
  putCard(s,{label:'旅行卡',product:'amex'});
  putOffer(currentCard(s),fields);
  const saved = JSON.parse(JSON.stringify(s));
  assert.equal(saved.cards.length,2);
  assert.notEqual(saved.cards[1].ref,ref);
  assert.notEqual(saved.cards[1].offers[0].id,id);
  assert.equal(saved.cards[0].ref,ref);
  assert.equal(saved.cards[0].offers[0].id,id);
  assert.equal(saved.cards[0].offers[0].capCents,601);
  assert.equal(saved.cards[0].label,'通勤卡');
  assert.equal(saved.cards[0].offers.length,1);
  assert.throws(()=>putCard(s,card,saved.cards[1].offers[0].id));
});
test('fixed and rate values are represented in integer cents and basis points',()=>{
  const fixed = makeOffer(fields);
  assert.equal(fixed.minCents,1550);
  assert.equal(fixed.rewardCents,500);
  assert.equal(offerRule(fixed),'满 $15.50 返 $5');
  const rate = makeOffer({...fields,kind:'rate',reward:'7.25',min:'0',cap:'10'});
  assert.equal(rate.rateBps,725);
  assert.equal(rate.minCents,0);
  assert.equal(rate.rewardCents,undefined);
  assert.deepEqual(makeOffer(formValues(rate),rate.id),rate);
  assert.equal(offerRule(rate),'返 7.25% · 最高 $10');
});
test('unspecified category and channel stay optional across edits, reminders, receipts and v1 exports',()=>{
  const c={...makeCard(card),offers:[]};
  putOffer(c,fields);
  const id=c.offers[0].id;
  for(const blank of ['',undefined,'  ',null,'unknown']){
    const draft={...fields,channel:blank,category:' ',terms:'Spend $15.50, get $5 back',status:'enrolled'};
    putOffer(c,draft,id);
    const receipt={...c.offers[0],id:crypto.randomUUID(),channel:blank,category:''};
    const packet=JSON.parse(serializePacket(c,[receipt]));
    assert.equal(packet.version,1);
    assert.equal(packet.offers[0].id,id);
    for (const o of [c.offers[0],...packet.offers]) {
      assert.ok(!Object.hasOwn(o,'channel'));
      assert.ok(!Object.hasOwn(o,'category'));
      assert.equal(o.rewardCents,500);
    }
    assert.throws(()=>putOffer(c,{...draft,channel:''}),/已有/);
  }
  const groups=reminderGroups({cards:[c]},'2027-06-04');
  assert.equal([...groups.values()][0].offers[0].channel,'渠道待核对');
  putOffer(c,{...fields,channel:'online'},id);
  assert.equal(JSON.parse(serializePacket(c)).offers[0].channel,'online');
  assert.equal(c.offers[0].category,'餐饮');
  for(const invalid of [false,0,['online'],{},'web'])assert.throws(()=>makeOffer({...fields,channel:invalid}),/渠道/);
});
test('reject invalid dates, channels, amounts, status and sensitive input',()=>{
  for (const invalid of [{start:'2027-02-29'},{end:'2027-05-31'},{channel:'all'},
      {reward:'100.01',kind:'rate'},{reward:'0'},{min:'-1'},{cap:'1.001'},{status:'claimed'},
      {terms:'1111-2222-3333-4444'},{merchant:'x\u202ey'},{terms:'x'.repeat(801)},{title:'a@example.com'}]) {
    assert.throws(()=>makeOffer({...fields,...invalid}));
  }
  assert.throws(()=>makeCard({...card,label:'卡 0000'}));
  assert.throws(()=>makeCard({...card,product:'__proto__'}));
  assert.throws(()=>extractDraft('CVV: 000'));
  assert.throws(()=>extractDraft('１２３４ ５６７８ ９０１２ ３４５６'));
});
test('English and Chinese drafts stay unknown until manually confirmed',()=>{
  const draft = extractDraft('Blue Bean Spend $1,250.50, get $15 back in-store through 12/31/2027. Enrolled!');
  assert.equal(draft.merchant,'Blue Bean');
  assert.equal(draft.reward,'15');
  assert.equal(draft.min,'1250.50');
  assert.equal(draft.end,'2027-12-31');
  assert.equal(draft.channel,'store');
  assert.equal(draft.status,'unknown');
  const rate = extractDraft('远山咖啡 线上满 $10 返 5.25%，最高 $20。2027年3月1日 至 2027年3月31日，已领取');
  assert.equal(rate.merchant,'远山咖啡');
  assert.equal(rate.kind,'rate');
  assert.equal(rate.reward,'5.25');
  assert.equal(rate.cap,'20');
  assert.equal(rate.min,'10');
  assert.equal(rate.start,'2027-03-01');
  assert.equal(rate.end,'2027-03-31');
  assert.equal(rate.status,'unknown');
  const blank = extractDraft('Sample Store\nup to 10%');
  assert.equal(blank.channel,'');
  assert.equal(blank.cap,'');
});
test('per-card duplicate checks and repeated manual confirmations',()=>{
  const c = {...makeCard(card),offers:[]};
  putOffer(c,fields);
  assert.throws(()=>putOffer(c,{...fields,merchant:' 远山咖啡 '}),/已有/);
  putOffer(c,{...fields,channel:'online'});
  const ids = [c.offers[0].id,c.offers[0].id];
  markConfirmed(c,ids);
  markConfirmed(c,ids);
  assert.deepEqual(c.offers.map(o=>o.status),['enrolled','available']);
});
test('transfers use the v1 allowlist and contain one card, no demo or private metadata',()=>{
  const o = {...makeOffer(fields),source:{},usedOn:'2027-06-01',receipt:'private',extra:'hidden'};
  const c = {...makeCard(card),offers:[o],account:'private'};
  const packet = JSON.parse(serializePacket(c));
  assert.deepEqual(Object.keys(packet),['format','version','generatedAt','card','offers']);
  assert.equal(packet.format,'housekeeper.card-offers');
  assert.equal(packet.version,1);
  assert.equal(new Date(packet.generatedAt).toISOString(),packet.generatedAt);
  assert.deepEqual(packet.card,{ref:c.ref,...card});
  assert.deepEqual(packet.offers,[makeOffer(fields,o.id)]);
  assert.throws(()=>serializePacket(demoCard()));
  assert.throws(()=>serializePacket({...c,offers:[demoCard().offers[0]]}));
  assert.throws(()=>serializePacket({...c,offers:[o,o]}));
  assert.throws(()=>serializePacket({...c,offers:[]}));
  assert.throws(()=>serializePacket({...c,offers:new Array(501).fill(o)}));
});
test('one partial demo failure, selective retry, no duplicate request after success',async()=>{
  const demo = demoCard();
  const provider = createDemoProvider();
  const first = await runDemoBatch(demo,['cafe','fuel','hotel','cafe'],provider);
  assert.deepEqual(first.map(r=>r.ok),[true,false,true]);
  const retry = await runDemoBatch(demo,['cafe','fuel','hotel'],provider);
  assert.deepEqual(retry.map(r=>[r.id,r.ok]),[['fuel',true]]);
  assert.deepEqual(await runDemoBatch(demo,['fuel','cafe'],provider),[]);
  const c = {...makeCard(card),offers:[makeOffer(fields)]};
  await assert.rejects(runDemoBatch(c,[c.offers[0].id],provider));
  assert.equal(c.offers[0].status,'available');
});
test('wrong, missing, repeated or failed receipts never enroll new items',async()=>{
  const demo = demoCard();
  const stub = {enroll:async ({ref,id})=>({ref,id,ok:true,receipt:'shared'})};
  const result = await runDemoBatch(demo,['cafe','fuel'],stub);
  assert.deepEqual(result.map(r=>r.ok),[true,false]);
  for (const enroll of [()=>undefined,()=>{throw Error();},()=>({id:'fuel',ref:'other',ok:true,receipt:'wrong'})]) {
    assert.equal((await runDemoBatch(demo,['fuel'],{enroll}))[0].ok,false);
    assert.equal(demo.offers[1].status,'available');
  }
});
test('storage revision guard prevents overwriting another window or failed saves',async()=>{
  let data = {}, fail = false;
  globalThis.chrome = {storage:{local:{
    async get(){return structuredClone(data);},
    async set(change){if(fail) throw Error('quota'); data = structuredClone(change);}
  }}};
  if (!navigator.locks) Object.defineProperty(navigator,'locks',{value:{request:(_key,fn)=>fn()}});
  assert.deepEqual(await readState(),emptyState());
  const saved = await saveState(0,s=>putCard(s,card));
  assert.equal(data[key].revision,1);
  await assert.rejects(saveState(0,s=>s.cards.pop()),/另一个窗口/);
  fail = true;
  await assert.rejects(saveState(1,s=>s.cards.pop()),/quota/);
  assert.deepEqual(await readState(),saved);
});


test('points pass through with terms and no invented dollar value',()=>{
  const values={...fields,kind:'points',category:'积分',title:'',reward:'',cap:'',terms:'Earn 4X points'};
  for(const invalid of [{terms:''},{reward:'1'},{cap:'10'}])assert.throws(()=>makeOffer({...values,...invalid}));
  const offer=makeOffer(values);
  assert.equal(formValues(offer).kind,'points');
  assert.match(offerRule(offer),/积分/);
  const result=JSON.parse(serializePacket({...makeCard(card),offers:[offer]}));
  assert.equal(result.offers[0].terms,values.terms);
  assert.equal(result.offers[0].rewardCents,undefined);
  assert.equal(result.offers[0].rateBps,undefined);
  assert.equal(result.offers[0].capCents,undefined);
});
