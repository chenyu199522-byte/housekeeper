'use strict';
// Both sides have already passed syncReplica.load(). Work on detached projections
// only. The desktop replica remains responsible for restoring local owner IDs,
// checking the final ledger and preserving device-local automation settings.
const { isDeepStrictEqual: same } = require('node:util');
const BANK = 'p/bankImport';
const ACCOUNT = 'u/financeAccounts/';
const TX = 'c/transactions/';
const bankKey = (account, id) => JSON.stringify(['finances', account, id]);
const txKey = id => TX + encodeURIComponent(id);
const validId = id => typeof id === 'string' && !!id.trim();
const omit = (obj, fields) => Object.fromEntries(Object.entries(obj).filter(([key]) => !fields.includes(key)));
function check(ok, reason) {
  if (!ok) throw Object.assign(Error('核对银行账户、原始流水或快照后再试 / Bank cutover paused (' + reason + ')'),
    {code: 'BANK_CONFLICT', reason});
}
function index(items, key, reason) {
  const result = new Map();
  for (const row of items ?? []) {
    const id = key(row);
    check(validId(id) && !result.has(id), reason);
    result.set(id, row);
  }
  return result;
}
function clock(value) {
  if (value === undefined) return -Infinity;
  check(typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value)), 'invalid-observation-time');
  return Date.parse(value);
}
function identity(a, b) {
  check(a.accountType === b.accountType &&
    a.institution?.trim().toLowerCase() === b.institution?.trim().toLowerCase() &&
    (!a.mask || !b.mask || a.mask === b.mask) &&
    (!a.persistentId || !b.persistentId || a.persistentId === b.persistentId),
  'account-identity');
}
function sourceIdentity(a) {
  return {institution: a.institution, accountType: a.type === 'credit' ? 'credit' : 'debit',
    mask: a.raw?.mask, persistentId: a.raw?.persistent_account_id};
}
function statement(old, next) {
  if (!Object.hasOwn(next, 'statement')) return old.statement;
  if (!Object.hasOwn(old, 'statement')) return next.statement;
  const a = old.statement, b = next.statement;
  const ta = clock(a?.updatedAt ?? old.observedAt), tb = clock(b?.updatedAt ?? next.observedAt);
  // A previous cutover may already have supplemented the same bank statement
  // with older, compatible due-date fields that are missing on this device.
  if (ta === tb) check(same(a, b) || (a && b && same(a, {...a, ...b})), 'statement-clock');
  if (tb <= ta) return a;
  if (!a || !b || ['statementDate', 'dueDate'].some(field => b[field] != null && b[field] !== a[field])) return b;
  // As in financeBankSync, keep facts for the same statement only. A newly
  // supplied payment status invalidates an older remaining amount and vice versa.
  const merged = {...a, ...b};
  if (Object.hasOwn(b, 'status') && b.status !== a.status && !Object.hasOwn(b, 'remainingDueCents')) {
    delete merged.remainingDueCents;
    delete merged.remainingDueUpdatedAt;
  }
  if (Object.hasOwn(b, 'remainingDueCents') && b.remainingDueCents !== a.remainingDueCents && !Object.hasOwn(b, 'status')) {
    delete merged.status;
    delete merged.statusUpdatedAt;
  }
  return merged;
}
function snapshot(a, b) {
  identity(a, b);
  check((a.canonicalSourceAccountId || a.sourceAccountId) ===
        (b.canonicalSourceAccountId || b.sourceAccountId), 'snapshot-account');
  const ta = clock(a.observedAt), tb = clock(b.observedAt);
  if (same(a,b)) return a;
  if (tb < ta) return snapshot(b, a);
  const result = {...a, ...b};
  // A fetch made today can contain a balance last updated yesterday. Use
  // each fact's own bank clock, independently of the statement and fetch.
  for (const [prefix, fields] of [
    ['balance', ['availableCents', 'limitCents', 'pendingCents']],
    ['current', ['currentCents']]
  ]) {
    const observed = prefix + 'ObservedAt', updated = prefix + 'UpdatedAt';
    const factTime = s => clock(s[updated] ?? s[observed] ?? s.balanceUpdatedAt ?? s.observedAt);
    const before = factTime(a), after = factTime(b);
    if (after === before) {
      for (const key of fields) if (Object.hasOwn(a, key) && Object.hasOwn(b, key))
        check(a[key] === b[key], ta === tb ? 'snapshot-clock' : 'balance-clock');
    }
    if (after < before || !fields.some(key => Object.hasOwn(b, key))) {
      for (const key of [...fields, observed, updated]) {
        if (Object.hasOwn(a, key)) result[key] = a[key];
        else delete result[key];
      }
    } else if (!Object.hasOwn(b, updated)) delete result[updated];
  }
  if (Object.hasOwn(a, 'statement') || Object.hasOwn(b, 'statement')) result.statement = statement(a, b);
  if (ta === tb) check(same(result, a), 'snapshot-clock');
  return result;
}
function accounts(pairs, bank) {
  const local = new Map();
  for (const [key, row] of pairs) if (key.startsWith(ACCOUNT)) {
    check(validId(row?.id) && key === ACCOUNT + encodeURIComponent(row.id), 'account-key');
    local.set(row.id, row);
  }
  const sources = index(bank?.accounts, a => a.id, 'duplicate-account-source');
  const bindings = index(bank?.bindings, b => b.sourceAccountId, 'duplicate-binding');
  const ids = new Map(), persistent = new Map();
  for (const [id, row] of local) {
    const snapshots = index(row.bankSnapshots, s => s.sourceAccountId, 'duplicate-snapshot');
    for (const [sourceId, s] of snapshots) {
      const binding = bindings.get(sourceId);
      check(s.provider === 'finances' && s.currency === 'USD' && s.accountType === row.accountType &&
        validId(s.institution) && validId(s.observedAt) && binding?.accountId === id &&
        (s.canonicalSourceAccountId || sourceId) === (binding.canonicalSourceAccountId || sourceId), 'snapshot-binding');
      clock(s.observedAt);
      if (sources.has(sourceId)) identity(s, sourceIdentity(sources.get(sourceId)));
      if (s.persistentId) persistent.set(sourceId, s.persistentId);
    }
  }
  for (const [sourceId, binding] of bindings) {
    const id = binding.accountId, source = sources.get(sourceId);
    check(local.has(id) && (!binding.canonicalSourceAccountId ||
      bindings.get(binding.canonicalSourceAccountId)?.accountId === id), 'orphan-binding');
    if (source) {
      check(!source.raw?.account_id || source.raw.account_id === sourceId, 'source-account');
      if (source.raw?.persistent_account_id) persistent.set(sourceId, source.raw.persistent_account_id);
    }
    if (!ids.has(id)) ids.set(id, []);
    ids.get(id).push(sourceId);
  }
  return {local, bindings, ids, persistent, sources};
}
const syncFields = ['bankSynced','bankSnapshots','bankExpectedSourceIds','bankSyncStatus','bankSyncAttemptedAt','bankSyncError'];
function mergeAccounts(cloud, desktop, a, b, counts) {
  const accountIds = new Map(), destinations = new Set();
  const label = s => s?.normalize('NFKC').trim().toLowerCase();
  const identityRows=(side,id)=>(side.ids.get(id)||[]).map(key=>{
    const src=side.sources.get(key);
    const snap=side.local.get(id).bankSnapshots?.find(s=>s.sourceAccountId===key);
    return {institution:label(snap?.institution??src?.institution),name:label(src?.name),
      mask:snap?.mask??src?.raw?.mask,persistent:side.persistent.get(key)};
  });
  const known = new Map([...a.persistent].map(([key, id]) => [id, key]));
  for (const [key, id] of b.persistent) {
    check(!known.has(id) || known.get(id) === key || a.bindings.has(key), 'reconnected-account');
    check(!a.persistent.has(key) || a.persistent.get(key) === id, 'account-identity');
  }
  for (const [localId, incoming] of b.local) {
    const sources = b.ids.get(localId) || [];
    const matches = new Set(sources.map(s => a.bindings.get(s)?.accountId).filter(Boolean));
    check(matches.size <= 1, 'ambiguous-account');
    const id = [...matches][0] ?? localId;
    check(!destinations.has(id) && (id === localId || !a.local.has(localId)), 'account-collision');
    accountIds.set(localId, id);
    destinations.add(id);
    desktop.delete(ACCOUNT + encodeURIComponent(localId));
    const old = a.local.get(id);
    if (!old) {
      for (const candidate of a.local.values()) {
        if (candidate.accountType!==incoming.accountType) continue;
        const namesMatch=label(candidate.name)===label(incoming.name);
        const left=identityRows(a,candidate.id), right=identityRows(b,localId);
        if(namesMatch)check(left.length&&right.length,'possible-duplicate-account');
        for(const x of left)for(const y of right){
          if(x.institution&&y.institution&&x.institution!==y.institution)continue;
          if(x.persistent&&y.persistent&&x.persistent!==y.persistent)continue;
          if(x.mask&&y.mask&&x.mask!==y.mask)continue;
          check(!namesMatch&&!(x.mask&&x.mask===y.mask)&&!(x.name&&x.name===y.name),'possible-duplicate-account');
        }
      }
      cloud.set(ACCOUNT + encodeURIComponent(id), incoming);
      counts.accountsAdded++;
      counts.snapshotsUpdated += incoming.bankSnapshots?.length || 0;
      continue;
    }
    const knownSources = a.ids.get(id) || [];
    check(!sources.length || !knownSources.length ||
      (sources.length === knownSources.length && sources.every(source => knownSources.includes(source))), 'different-source');
    check(matches.size || !/^\d+$/.test(id), 'numeric-account');
    check(same(omit(old, syncFields), omit({...incoming, id}, syncFields)), 'account-details');
    counts.accountsMatched++;
    if (same(old, {...incoming, id})) continue;
    const stored = index(old.bankSnapshots, s => s.sourceAccountId, 'duplicate-snapshot');
    for (const next of incoming.bankSnapshots || []) {
      const prior = stored.get(next.sourceAccountId);
      const merged = prior ? snapshot(prior, next) : next;
      if (!same(prior, merged)) counts.snapshotsUpdated++;
      stored.set(next.sourceAccountId, merged);
    }
    if (stored.size) old.bankSnapshots = [...stored.values()];
    if (incoming.bankSynced) old.bankSynced = true;
    if (incoming.bankExpectedSourceIds) {
      if (old.bankExpectedSourceIds) check(same(new Set(old.bankExpectedSourceIds), new Set(incoming.bankExpectedSourceIds)), 'coverage');
      else old.bankExpectedSourceIds = incoming.bankExpectedSourceIds;
    }
    if (clock(incoming.bankSyncAttemptedAt) > clock(old.bankSyncAttemptedAt)) {
      for (const key of ['bankSyncStatus', 'bankSyncAttemptedAt', 'bankSyncError']) {
        if (Object.hasOwn(incoming, key)) old[key] = incoming[key];
        else delete old[key];
      }
    }
  }
  return accountIds;
}

// Only rewrite typed local references. Never translate a provider account ID,
// loyalty-program account, receipt fingerprint or user text as a local card.
function remapReferences(desktop, accountIds) {
  const moved = new Map([...accountIds].filter(([before, after]) => before !== after));
  if (!moved.size) return;
  const nodes = new Map([...moved].map(([before, after]) => ['account:' + before, 'account:' + after]));
  const localFields = new Set(['assetAccountId','fromAccountId','toAccountId','paymentAccountId','energyPaymentAccountId']);
  const nodeFields = new Set(['id','nodeId','from','to','merchantId','walletCardId','libraryArchivedIds','libraryDeletedIds','payoutAccountNodeIds']);
  for (const [key, row] of desktop) {
    const flow = key === 'p/cardFlow';
    function visit(obj, parent) {
      if (!obj || typeof obj !== 'object') return;
      for (const field of Object.keys(obj)) {
        if (field === 'raw' || field === 'source' || field === 'sourceDetails') continue;
        const name = Array.isArray(obj) ? parent : field;
        const item = obj[field];
        if (item && typeof item === 'object') { visit(item, name); continue; }
        if (typeof item !== 'string') continue;
        if (flow && nodeFields.has(name) && nodes.has(item)) obj[field] = nodes.get(item);
        if (name === 'id' && key.startsWith('u/assistantEntries/') && obj.module === 'accounts' && moved.has(item))
          obj[field] = moved.get(item);
        if (moved.has(item) && (localFields.has(name) ||
          (name === 'accountId' && (key === BANK || flow || key === 'p/rewardAssets' ||
            parent === 'statementLines' || key.startsWith('c/ubLedger/'))) ||
          (flow && ['walletConfirmedAccountIds', 'hiddenAccountIds'].includes(name)))) obj[field] = moved.get(item);
      }
    }
    visit(row);
  }
}

function combine(left, right, key, reason, choose) {
  const merged = index(left, key, reason);
  for (const [id, row] of index(right, key, reason)) {
    if (!merged.has(id)) merged.set(id, row);
    else if (!same(merged.get(id), row)) {
      check(choose, reason);
      merged.set(id, choose(merged.get(id), row));
    }
  }
  return [...merged.values()];
}
function metadata(a, b) {
  if (!a) return b;
  const result = {...a};
  for (const field of ['classification', 'classificationPrevious']) if (b[field] != null) {
    check(a[field] == null || same(a[field], b[field]), 'classification');
    result[field] = b[field];
  }
  result.bindings = combine(a.bindings, b.bindings, x => x.sourceAccountId, 'binding');
  result.rules = combine(a.rules, b.rules, x => JSON.stringify([x.sourceAccountId, x.sourceCategory, x.direction]), 'bank-rule');
  result.accounts = combine(a.accounts, b.accounts, x => x.id, 'source-account', (prior, next) => {
    identity(sourceIdentity(prior), sourceIdentity(next));
    const ta = clock(prior.observedAt), tb = clock(next.observedAt);
    check(ta !== tb, 'source-clock');
    return tb > ta ? next : prior;
  });
  result.jobs = combine(a.jobs, b.jobs, x => x.key, 'bank-job');
  if (a.controlJobs || b.controlJobs)
    result.controlJobs = combine(a.controlJobs, b.controlJobs, x => x.id, 'bank-receipt');
  if (clock(b.lastFetchedAt) > clock(a.lastFetchedAt)) {
    result.lastFetchedAt = b.lastFetchedAt;
    if (b.freshness !== undefined) result.freshness = b.freshness;
    else delete result.freshness;
  }
  if (clock(b.accountSync?.at) > clock(a.accountSync?.at)) result.accountSync = b.accountSync;
  return result;
}
const timestampFields = ['createdAt', 'updatedAt'];
function sourceEvidence(record, bindings) {
  const s = record.source, raw = s?.raw;
  check(!record.identityHold && !record.ignoredEvidenceConflict && validId(s?.id) &&
    record.key === s.key && s.key === bankKey(s.accountId, s.id) && bindings.has(s.accountId) &&
    raw?.account_id === s.accountId && raw.transaction_id === s.id &&
    raw.pending === s.pending && typeof s.pending === 'boolean' && raw.date === s.date &&
    (raw.posted_datetime?.slice(0, 10) || null) === (s.postedDate || null) &&
    (raw.pending_transaction_id || null) === (s.pendingId || null) && s.pendingId !== s.id &&
    raw.iso_currency_code === 'USD' && Number.isSafeInteger(s.cents) && s.cents > 0 &&
    ['outflow', 'inflow'].includes(s.direction) && raw.amount === (s.direction === 'outflow' ? s.cents : -s.cents) / 100,
  'source-evidence');
  if (s.pending) check(!record.transactionId && !record.applied &&
    ['review','pending','replaced','ignored'].includes(record.state), 'hold-ledger');
  else check(['review','applied','ignored'].includes(record.state), 'posting-state');
}
function ledger(pairs, bank, bindings) {
  const rows = new Map(), keys = new Set();
  for (const r of bank?.records || []) {
    if (!r.transactionId?.startsWith('bank-feed:')) continue;
    const t = pairs.get(txKey(r.transactionId)), s = r.source, line = t?.statementLines?.[0];
    check(t && t.id === 'bank-feed:@paired:' + r.key && t.userId === '@paired' &&
      t.sourceType === 'statement_import' && t.sourceId === r.key && t.statementLines?.length === 1 &&
      line.key === r.key && line.accountId === t.assetAccountId && bindings.get(s.accountId)?.accountId === t.assetAccountId &&
      r.applied?.id === t.id && r.applied?.assetAccountId === t.assetAccountId &&
      r.applied?.amount === t.amount && r.applied?.type === t.type && !rows.has(r.key), 'ledger-link');
    if (r.state === 'applied') {
      const fingerprint = JSON.stringify([s.accountId,s.id,s.pendingId,s.date,s.postedDate,
        s.pending,s.cents,s.direction,s.description,s.category,s.kind]);
      check(!s.pending && s.postedDate && t.amount === s.cents / 100 &&
        t.type === (s.direction === 'outflow' ? 'expense' : 'income') &&
        line.amountCents === s.cents && line.fingerprint === fingerprint, 'posting-evidence');
    }
    rows.set(r.key, t);
  }
  for (const [k, t] of pairs) if (k.startsWith(TX) && t.id?.startsWith('bank-feed:'))
    check(rows.get(t.sourceId) === t, 'orphan-ledger');
  for (const receipt of bank?.controlJobs || []) {
    if (!receipt.id?.startsWith('luna-bank-')) continue;
    for (const key of receipt.result?.portableSources || []) {
      check(rows.has(key) && !keys.has(key), 'duplicate-source-receipt');
      keys.add(key);
    }
  }
  return rows;
}
function compareRecord(a, b, counts) {
  if (same(a, b)) return a;
  if (a.source.pending !== b.source.pending) {
    const hold = a.source.pending ? a : b, posted = hold === a ? b : a;
    check(hold.state === 'pending' && posted.state === 'applied' && !posted.source.pendingId &&
      !!posted.source.postedDate && hold.source.direction === posted.source.direction &&
      posted.transactionId?.startsWith('bank-feed:'), 'same-id-hold');
    if (a === hold) counts.holdsReplaced++;
    return posted;
  }
  // Different fetch clocks and ledger creation times are not different payments.
  // An amount, date, category, manual edit or changed raw evidence is a conflict.
  const comparable = r => ({...omit(r, ['observedAt']),
    ...(r.applied && {applied: omit(r.applied, timestampFields)})});
  if (a.source.pending && [a.state,b.state].every(state => ['pending','replaced'].includes(state))) {
    check(same(a.source, b.source), 'hold-evidence');
    if (a.state !== b.state) return a; // Reconcile below, only with a verified successor.
  }
  check(same(comparable(a), comparable(b)), 'source-conflict');
  if (clock(b.observedAt) > clock(a.observedAt)) return {...a, observedAt: b.observedAt};
  return a;
}
function resolveHolds(records, counts) {
  const posted = new Map();
  for (const r of records.values()) {
    const s = r.source;
    if (s.pending || !s.pendingId || !s.postedDate) continue;
    const key = bankKey(s.accountId, s.pendingId);
    check(!posted.has(key) && key !== r.key, 'multiple-successors');
    posted.set(key, r);
    const hold = records.get(key);
    if (!hold) continue;
    check(hold.source.pending && hold.source.direction === s.direction &&
      ['pending', 'replaced'].includes(hold.state), 'hold-direction');
    if (hold.state === 'replaced') continue;
    check(r.state === 'applied' && r.transactionId?.startsWith('bank-feed:'), 'unconfirmed-successor');
    hold.state = 'replaced';
    hold.reason = '已转为 ' + s.id;
    delete hold.pendingSuggestion;
    delete hold.reviewCause;
    counts.holdsReplaced++;
  }
  for (const r of records.values()) if (r.state === 'replaced')
    check(posted.has(r.key), 'missing-successor');
}
function mergeBank(cloudPairs, desktopPairs) {
  const [cloud, desktop] = [cloudPairs, desktopPairs].map(pairs => {
    const map = new Map(structuredClone(pairs));
    check(map.size === pairs.length, 'duplicate-key');
    return map;
  });
  const counts = {accountsAdded: 0, accountsMatched: 0, snapshotsUpdated: 0,
    sourcesAdded: 0, holdsReplaced: 0, postedAdded: 0};
  const a = cloud.get(BANK), b = desktop.get(BANK);
  for (const bank of [a,b]) if (bank) check(!Object.hasOwn(bank, 'enabled') &&
    !Object.hasOwn(bank, 'autoDiscover'), 'local-automation');
  const left = accounts(cloud, a), right = accounts(desktop, b);
  const accountIds = mergeAccounts(cloud, desktop, left, right, counts);
  remapReferences(desktop, accountIds);
  if (b) {
    const state = metadata(a, b);
    const bindings = index(state.bindings, x => x.sourceAccountId, 'duplicate-binding');
    const records = index(a?.records, x => x.key, 'duplicate-source');
    const local = index(b.records, x => x.key, 'duplicate-source');
    const existing = ledger(cloud, a, bindings), incoming = ledger(desktop, b, bindings);
    for (const [key, row] of local) {
      const old = records.get(key);
      if (!same(old, row)) {
        sourceEvidence(row, bindings);
        if (old) sourceEvidence(old, bindings);
      }
      if (!old) counts.sourcesAdded++;
      records.set(key, old ? compareRecord(old, row, counts) : row);
      const tx = incoming.get(key);
      if (!tx) continue;
      const previous = existing.get(key), k = txKey(tx.id);
      if (previous) check(same(omit(previous, timestampFields), omit(tx, timestampFields)), 'modified-ledger');
      else {
        check(!cloud.has(k), 'ledger-collision');
        cloud.set(k, tx);
        counts.postedAdded++;
      }
      desktop.delete(k);
    }
    resolveHolds(records, counts);
    state.records = [...records.values()];
    ledger(cloud, state, bindings);
    cloud.set(BANK, state);
    desktop.delete(BANK);
  }
  return {cloud: [...cloud], desktop: [...desktop], counts, accountIds};
}
module.exports = {mergeBank};
