'use strict';
// No runtime, home directory, bank, database, filesystem or network is needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mergeBank} = require('./cutover-bank.cjs');
const buildKey = (source, id) => JSON.stringify(['finances', source, id]);
const date = '2026-01-02', at = n => '2026-01-0' + n + 'T17:00:00Z';
const account = id => ({id, accountType:'credit', name:'Sample', openingDate:'2026-01-01',
  openingBalanceCents:0, active:true});
const accountKey = id => 'u/financeAccounts/' + encodeURIComponent(id);
const transactionKey = id => 'c/transactions/' + encodeURIComponent(id);
const bank = pairs => new Map(pairs).get('p/bankImport');
const ledger = pairs => pairs.filter(([key]) => key.startsWith('c/transactions/')).map(([,tx]) => tx);
const reject = (a,b,reason) => assert.throws(() => mergeBank(a,b), {code:'BANK_CONFLICT', reason});
function fixture({id='cloud-account', sourceId='demo-bank', observations=[], fetched=2, snapshot}={}) {
  const card = account(id);
  if (snapshot) {
    card.bankSynced = true;
    card.bankSnapshots = [{sourceAccountId:sourceId, provider:'finances', currency:'USD', institution:'Test',
      accountType:'credit', observedAt:at(fetched), ...snapshot}];
  }
  const state = {bindings:[{accountId:id, sourceAccountId:sourceId, startDate:card.openingDate}],
    accounts:[{id:sourceId, institution:'Test', name:card.name, type:'credit', raw:{account_id:sourceId}, observedAt:at(fetched)}],
    records:[], jobs:[], rules:[], lastFetchedAt:at(fetched)};
  const pairs = [['p/bankImport', state], [accountKey(id), card]];
  for (const {key, pending=false, pendingId, cents=1275, when=date, direction='outflow', status} of observations) {
    const source = {key:buildKey(sourceId,key), accountId:sourceId, id:key, date:when,
      pending, cents, direction, description:'Example', category:'dining', kind:'expense',
      ...(pendingId && {pendingId}), ...(!pending && {postedDate:when}),
      raw:{account_id:sourceId, transaction_id:key, date:when, amount:(direction === 'outflow' ? cents : -cents)/100,
        merchant_name:'Example', personal_finance_category_primary:'dining_drinks',
        personal_finance_category_detailed:'dining', iso_currency_code:'USD', pending,
        ...(pendingId && {pending_transaction_id:pendingId}), ...(!pending && {posted_datetime:when})}};
    const record = {key:source.key, source, state:status || (pending ? 'pending' : 'applied'), observedAt:at(fetched)};
    state.records.push(record);
    if (record.state!=='applied') continue;
    const txId = 'bank-feed:@paired:' + source.key;
    const fingerprint = JSON.stringify([sourceId,key,pendingId,when,when,pending,cents,direction,'Example','dining','expense']);
    const tx = {id:txId, userId:'@paired', type:direction==='outflow'?'expense':'income', amount:cents/100,
      date:when, assetDate:when, sourceType:'statement_import', sourceId:source.key, category:'food',
      assetAccountId:id, description:'Example', createdAt:at(fetched),
      statementLines:[{key:source.key, accountId:id, fingerprint, date:when, amountCents:cents, merchant:'Example'}]};
    pairs.push([transactionKey(txId), tx]);
    record.transactionId = tx.id;
    record.applied = structuredClone(tx);
  }
  return pairs;
}
const hold = {key:'1', pending:true};
const posted = {key:'2', pendingId:'1', cents:1575};
test('verified hold → posting with tip, local account alias, source-preserving replay and reverse order', () => {
  const a = fixture({observations:[hold]});
  const b = fixture({id:'other', observations:[posted], fetched:3});
  const originals = structuredClone([a,b]);
  const result = mergeBank(a,b);
  assert.deepEqual([a,b], originals);
  assert.deepEqual(result.desktop, []);
  assert.equal(result.accountIds.get('other'),'cloud-account');
  assert.equal(result.counts.holdsReplaced,1);
  assert.equal(result.counts.postedAdded,1);
  const state = bank(result.cloud);
  assert.deepEqual(state.records.map(r=>r.state),['replaced','applied']);
  assert.equal(state.records[1].source.accountId,'demo-bank');
  assert.equal(state.records[1].applied.assetAccountId,'cloud-account');
  assert.equal(ledger(result.cloud)[0].statementLines[0].accountId,'cloud-account');
  assert.equal(ledger(result.cloud)[0].amount,15.75);
  for (const next of [a,b]) {
    const again = mergeBank(result.cloud,next);
    assert.deepEqual(again.cloud,result.cloud);
    assert.equal(again.counts.postedAdded,0);
    assert.equal(again.counts.holdsReplaced,0);
  }
  const reverse = mergeBank(b,a).cloud;
  assert.equal(ledger(reverse).length,1);
  assert.equal(bank(reverse).records.find(r=>r.source.id==='1').state,'replaced');
});
test('same source ID can post but cannot downgrade, direct replay writes zero', () => {
  const a = fixture({observations:[hold]});
  const b = fixture({observations:[{key:'1',cents:1200}],fetched:4});
  assert.deepEqual(mergeBank(a,b).cloud,b);
  assert.deepEqual(mergeBank(b,a).cloud,b);
  assert.deepEqual(mergeBank(b,b).cloud,b);
});
test('same amount distinct trusted source keys and same numeric bank ID on separate sources stay distinct', () => {
  const a = fixture({observations:[{key:'7'}]});
  const b = fixture({observations:[{key:'7'}, {key:'8'}],fetched:3});
  const c = fixture({id:'another',sourceId:'different',observations:[{key:'7',when:'2026-01-04'}]});
  reject(a,c,'possible-duplicate-account');
  bank(a).accounts[0].raw.mask=bank(b).accounts[0].raw.mask='1000';
  bank(c).accounts[0].raw.mask='2000';
  const merged = mergeBank(mergeBank(a,b).cloud,c);
  assert.equal(ledger(merged.cloud).length,3);
  assert.equal(bank(merged.cloud).records.length,3);
  assert.equal(new Set(ledger(merged.cloud).map(tx=>tx.id)).size,3);
  assert.deepEqual(mergeBank(merged.cloud,c).cloud,merged.cloud);
});
test('manual IDs require identical data and nonnumeric identities', () => {
  const a = [[accountKey('x'),account('x')]], b = [[accountKey('3'),account('3')]];
  assert.deepEqual(mergeBank(a,a).cloud,a);
  reject(a,b,'possible-duplicate-account');
  const c = [[accountKey('3'), {...account('3'),name:'Another account'}]];
  assert.deepEqual(mergeBank(a,c).cloud,[...a,...c]);
  reject(b,b,'numeric-account');
  reject(a,[[accountKey('x'),{...account('x'),name:'Renamed'}]],'account-details');
});
test('the newer bank fact survives a later fetch of an older statement, in either direction',()=>{
  const stale=fixture({fetched:5,snapshot:{currentCents:5000,currentUpdatedAt:at(2),
    statement:{updatedAt:at(2),remainingDueCents:5000}}});
  const paid=fixture({fetched:4,snapshot:{currentCents:0,currentUpdatedAt:at(4),
    statement:{updatedAt:at(4),remainingDueCents:0}}});
  for(const [a,b] of [[stale,paid],[paid,stale]]){
    const [snapshot]=new Map(mergeBank(a,b).cloud).get(accountKey('cloud-account')).bankSnapshots;
    assert.equal(snapshot.currentCents,0);
    assert.equal(snapshot.statement.remainingDueCents,0);
  }
});
test('source identity, altered money or date, duplicate successor and competing ownership stop safely', () => {
  const a = fixture({observations:[posted]});
  reject(a,fixture({sourceId:'different'}),'different-source');
  reject(a,fixture({observations:[{...posted,cents:999}]}),'source-conflict');
  reject(a,fixture({observations:[{...posted,when:'2026-01-04'}]}),'source-conflict');
  reject(a,fixture({observations:[{...posted,key:'3'}]}),'multiple-successors');
  reject(a,fixture({observations:[{...hold,direction:'inflow'}]}),'hold-direction');
  const altered = structuredClone(a);
  ledger(altered)[0].category = 'changed';
  reject(a,altered,'modified-ledger');
  const forged = structuredClone(a);
  bank(forged).records[0].source.raw.transaction_id = 'other';
  reject([],forged,'source-evidence');
  const local = fixture();
  bank(local).enabled = true;
  reject(a,local,'local-automation');
  const conflict = fixture({observations:[{...posted,status:'review'}]});
  reject(a,conflict,'source-conflict');
});
test('newer observation does not regress a fresher balance, statement or current value', () => {
  const initial = {balanceUpdatedAt:at(3),availableCents:5000,currentCents:500,currentUpdatedAt:at(3),
    statement:{updatedAt:at(2),dueDate:'2026-01-10',remainingDueCents:500,status:'unpaid'}};
  const a = fixture({fetched:3,snapshot:initial});
  const b = fixture({fetched:4,snapshot:{balanceUpdatedAt:at(2),availableCents:6000,currentCents:400,currentUpdatedAt:at(2),
    statement:{updatedAt:at(4),status:'paid'}}});
  const result = mergeBank(a,b);
  const merged = new Map(result.cloud).get(accountKey('cloud-account')).bankSnapshots[0];
  assert.equal(result.counts.snapshotsUpdated,1);
  assert.equal(merged.currentCents,500);
  assert.equal(merged.availableCents,5000);
  assert.deepEqual(merged.statement,{updatedAt:at(4),status:'paid',dueDate:'2026-01-10'});
  assert.deepEqual(mergeBank(result.cloud,a).cloud,result.cloud);
  assert.deepEqual(mergeBank(result.cloud,b).cloud,result.cloud);
  reject(a,fixture({fetched:3,snapshot:{...initial,availableCents:6001}}),'snapshot-clock');
  reject(a,fixture({fetched:4,snapshot:{...initial,currentCents:501}}),'balance-clock');
});
test('alias remaps local card, payment and transfer references only, never raw or free text', () => {
  const a = fixture(), b = fixture({id:'alt'});
  const transaction = {id:'m',assetAccountId:'alt',description:'alt',sourceDetails:{accountId:'alt'}};
  b.push([transactionKey('m'),transaction], ['p/cardFlow',{nodes:[{id:'account:alt',accountId:'alt'}],hiddenAccountIds:['alt']}],
    ['p/financeModules.points',{accountId:'alt'}],['u/financeAccountTransfers/t',{fromAccountId:'alt'}],
    ['p/rewardAssets',{accounts:[{accountId:'alt'},{accountId:'program:alt'}],changes:[{accountId:'alt'}]}],
    ['c/financeRecurring/r',{paymentAccountId:'alt'}]);
  const result = new Map(mergeBank(a,b).desktop);
  assert.deepEqual(result.get(transactionKey('m')),{...transaction,assetAccountId:'cloud-account'});
  assert.equal(result.get('p/financeModules.points').accountId,'alt');
  assert.deepEqual(result.get('p/rewardAssets'),{accounts:[{accountId:'cloud-account'},{accountId:'program:alt'}],changes:[{accountId:'cloud-account'}]});
  assert.deepEqual(result.get('p/cardFlow'),{nodes:[{id:'account:cloud-account',accountId:'cloud-account'}],hiddenAccountIds:['cloud-account']});
  assert.equal(result.get('c/financeRecurring/r').paymentAccountId,'cloud-account');
  assert.equal(result.get('u/financeAccountTransfers/t').fromAccountId,'cloud-account');
});
