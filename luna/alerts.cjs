'use strict';

// Delivery is owned by the caller. This worker has no network, system task or
// login capability. Only local scheduling preferences and receipts are written.
const { createHash } = require('node:crypto');
const { withRuntime } = require('./runtime.cjs');
const stateKey = 'luna_alerts_v1';
const day = 86400000;
const minute = 60000;
const iso = ms => new Date(ms).toISOString();
const shift = (date, days) => iso(Date.parse(date) + days * day).slice(0,10);
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && shift(s, 0) === s;
const cents = n => typeof n === 'number' && n > 0 && Number.isSafeInteger(Math.round(n*100)) &&
  Math.abs(n*100-Math.round(n*100)) < 1e-7 ? Math.round(n*100) : 0;
function check(ok, message) { if (!ok) throw Error(message); }
function fields(data, allowed) {
  check(data && Object.keys(data).length && Object.keys(data).every(k => allowed.includes(k)),
    'Unexpected or missing fields. See ALERTS.md.');
}

function settings(old, data) {
  fields(data, ['enabled','timeZone','leadMinutes','dueTime','largeExpenseThreshold','catchUpDays']);
  const next = {...old, ...data};
  check(next.catchUpDays===undefined||Number.isInteger(next.catchUpDays)&&next.catchUpDays>=0&&next.catchUpDays<=31,'Use catchUpDays 0–31.');
  check(typeof next.enabled === 'boolean', 'Use enabled: true or false.');
  check(typeof next.timeZone === 'string' && /^[A-Za-z][\w/+-]{0,79}$/.test(next.timeZone), 'Use an IANA time zone.');
  try { new Intl.DateTimeFormat('en',{timeZone:next.timeZone}); }
  catch { throw Error('Unknown IANA time zone.'); }
  check(Number.isInteger(next.leadMinutes) && next.leadMinutes >= 0 && next.leadMinutes <= 30*1440,
    'Use 0–43200 whole leadMinutes.');
  check(typeof next.dueTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(next.dueTime), 'Use HH:MM for dueTime.');
  check(next.largeExpenseThreshold === null || cents(next.largeExpenseThreshold),
    'Use a positive largeExpenseThreshold with at most two decimals, or null to turn it off.');
  return next;
}

function clock(timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function local(time) {
    const p = Object.fromEntries(fmt.formatToParts(time).map(part => [part.type,part.value]));
    return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
  }
  // Offsets on the two sides of a transition. Use the first occurrence of
  // a repeated wall time, and advance through a missing hour by the DST gap.
  const memo = new Map();
  function instant(wall) {
    if (memo.has(wall)) return memo.get(wall);
    const t = Date.parse(wall+'Z');
    const choices = [t-2*day,t+2*day].map(n => t + n - Date.parse(local(n)+'Z'));
    const answer = Math.min(...choices.filter(n => local(n) >= wall));
    check(Number.isFinite(answer), 'Unable to resolve local time.');
    memo.set(wall,answer);
    return answer;
  }
  return {local,instant};
}

function candidates(rt, profile, config, entries, now, shared) {
  const {userId, kv, bridge} = rt;
  const {local,instant} = clock(config.timeZone);
  const today = local(now).slice(0,10);
  const cutoff = shift(today,-(config.catchUpDays??7)), end = shift(today,31);
  // Allow one more catch-up window after a snooze. Only the explicitly
  // deferred occurrence gets this extension, not all historical records.
  const deferred = entry => entry?.snoozedUntil && local(Date.parse(entry.snoozedUntil)).slice(0,10) >= cutoff;
  // A new primary has no local entry for a snooze on the previous primary.
  // Find its delivery token first, then check the encrypted receipt.
  const start = shared || Object.values(entries).some(deferred) ? shift(cutoff,-14) : cutoff;
  const inRange = date => isDay(date) && date >= start && date <= end;
  const items = new Map();
  const dismissed = new Set(profile.financeReminderDismissals || []);
  const own = key => JSON.parse(kv.getItem(key)||'[]').filter(row => row.userId === userId);
  const titleOf = value => (value || '').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,180);
  const label = (zh,en) => profile.language === 'en' ? en : zh;
  function add(kind, sourceId, title, detail, date, options = {}) {
    if (!inRange(date)) return;
    const {amountCents,when,group=kind,occurrence=date} = options;
    const id = 'notice-' + createHash('sha256').update(JSON.stringify([userId,group,sourceId,occurrence])).digest('hex');
    if (date < cutoff && !shared && !deferred(entries[id])) return;
    const at = when ?? instant(date+'T'+config.dueTime);
    const notify = kind === 'large_expense' ? at : at - config.leadMinutes*minute;
    const amount = amountCents ? {amountCents, amount:amountCents/100,currency:profile.currency || 'USD'} : {};
    const message = [titleOf(title),detail,date,amountCents ? amount.currency+' '+amount.amount.toFixed(2) : ''].filter(Boolean).join(' · ');
    const deliveryToken=createHash('sha256').update(JSON.stringify([group,sourceId,occurrence])).digest('hex');
    items.set(id,{id,deliveryToken,kind,sourceId,title:titleOf(title),message,date,dueAt:iso(at),notifyAt:iso(notify),
      ...amount,amountSource:amountCents ? options.amountSource : undefined});
  }

  for (const card of profile.financeAccounts || []) {
    if (card.accountType !== 'credit' || card.deleted || card.active === false) continue;
    const bank = bridge.accountBankState(card);
    const synced = bridge.accountSyncState(card,bank).status === 'success';
    const bills = new Map();
    // A paid cycle suppresses the fallback plan too. A debt balance, minimum
    // or transfer to this card does not prove payment of any statement.
    if (synced) {
      for (const snapshot of bank.snapshots) {
        const bill = snapshot.statement;
        if (!isDay(bill?.dueDate)) continue;
        const entry = bills.get(bill.dueDate) || {known:true,total:0};
        const amount = bill.status === 'paid' ? 0 : bill.remainingDueCents;
        if (!Number.isSafeInteger(amount) || amount < 0) entry.known = false;
        else entry.total += amount;
        bills.set(bill.dueDate,entry);
      }
    }
    const manual = card.manualStatement;
    const manualDate = card.manualCardValues?.dueDate || manual?.dueDate;
    const actual = [...bills.keys()];
    function statement(kind, date, total, amountSource) {
      if (total === 0 || dismissed.has('credit:'+card.id+':'+date)) return;
      const note = kind === 'bank_statement' && amountSource === 'manual' ?
        label('发卡行账单还款日，剩余应还为手填','Issuer due date. Manually entered remaining balance') :
        kind === 'bank_statement' ? label('发卡行账单还款日，余额请向发卡行核对','Issuer due date. Verify the remaining balance') :
        kind === 'manual_statement' ? label('手填账单还款日','Manually entered bill date') :
        label('每月计划提醒，实际到期日请查账单','Monthly plan only. Check the bill for the actual due date');
      add(kind,card.id,card.name,note,date,{group:'card',amountCents:total,amountSource});
    }
    for (const [date,bill] of bills) {
      const fallback = !bill.known && bank.snapshots.length === 1 && manual?.dueDate === date;
      statement('bank_statement',date,bill.known ? bill.total : fallback ? manual.remainingDueCents : undefined,
        fallback ? 'manual' : 'issuer');
    }
    if (!bills.size && isDay(manualDate)) {
      actual.push(manualDate);
      statement('manual_statement',manualDate,manual?.dueDate === manualDate ? manual.remainingDueCents : undefined,'manual');
    }
    const n = card.repaymentDay;
    if (!Number.isInteger(n) || n < 1 || n > 31) continue;
    for (let month=start.slice(0,7)+'-01';month <= end;) {
      const next = shift(month,32).slice(0,7)+'-01';
      const date = [shift(month,n-1), shift(next,-1)].sort()[0];
      if ((!card.openingDate || card.openingDate <= date) && !actual.some(d =>
          d.slice(0,7) === date.slice(0,7) || Math.abs(Date.parse(d)-Date.parse(date)) <= 7*day))
        statement('monthly_plan',date);
      month = next;
    }
  }
  for (const r of profile.financeReminders || []) {
    if (!r.completedAt && !dismissed.has('manual:'+r.id)) add('reminder',r.id,r.text,label('提醒','Reminder'),r.date);
  }
  for (const event of own('chronos_events')) {
    if (typeof event.start !== 'string' || !isDay(event.start.slice(0,10))) continue;
    const wall = /^(\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(\.\d{1,3})?)?$/.exec(event.start);
    // Legacy desktop and recurring events can store a wall time. Never use
    // the CLI machine's zone for those. An explicit offset remains authority.
    const when = wall ? instant(wall[1]) + 1000 * Number(wall[2]||0) + Math.round(1000 * Number(wall[3]||0)) :
      /(?:Z|[+-]\d\d:\d\d)$/i.test(event.start) ? Date.parse(event.start) : NaN;
    if (Number.isFinite(when)) add('calendar',event.id,event.title,label('日程','Calendar'),local(when).slice(0,10),
      {when,occurrence:iso(when)});
  }

  const plans = own('chronos_finance_recurring');
  const rows = own('chronos_transactions');
  // Reuse desktop's anchored recurrence and confirmed per-occurrence coverage.
  // Only explicit links or recognized legacy payment evidence count as paid.
  const {items:coverage} = bridge.requiredSubscriptions(plans,rows,{userId,start,end,today});
  const paid = new Map();
  for (const item of coverage) for (const link of item.links) {
    const key = item.planId+':'+link.dueDate;
    paid.set(key,(paid.get(key)||0)+link.amountCents);
  }
  for (const p of plans) {
    if (p.type !== 'expense' || !isDay(p.startDate) || !cents(p.amount)) continue;
    let cursor = p.startDate > start ? p.startDate : start;
    while (cursor <= end) {
      const {date,valid} = bridge.recurringSchedule(p,cursor);
      if (!valid || date < cursor || date > end) break;
      const key = p.id+':'+date;
      const remaining = cents(p.amount)-(paid.get(key)||0);
      if (remaining > 0 && !dismissed.has('recurring:'+key))
        add('subscription',p.id,p.description,label('订阅预计扣款','Scheduled subscription'),date,{amountCents:remaining});
      cursor = shift(date,1);
    }
  }
  const threshold = cents(config.largeExpenseThreshold);
  if (threshold) for (const tx of rows) {
    if (tx.type !== 'expense' || cents(tx.amount) < threshold || !inRange(tx.date) || tx.date > today) continue;
    const created = Date.parse(tx.createdAt);
    const when = Number.isFinite(created) ? Math.max(created,instant(tx.date+'T00:00')) : instant(tx.date+'T00:00');
    if (when <= now) add('large_expense',tx.id,tx.description,label('大额支出','Large expense'),tx.date,
      {amountCents:cents(tx.amount),when,occurrence:'transaction'});
  }
  return {items:items.values(),cutoff,deferred};
}

async function alerts(args,input) {
  const [action='status',flag,id,...rest] = args;
  const actions = ['status','scan','configure','due','ack','snooze'];
  check(actions.includes(action) && !rest.length &&
      ((action === 'status' && flag === undefined) || (flag === '--user' && id)),
    'Use alerts status|scan|configure|due|ack|snooze --user <id>.');
  const body = ['configure','ack','snooze'].includes(action) ? await input() : undefined;
  return withRuntime({write:!['status','scan'].includes(action)}, rt => {
    const {userId,kv} = rt;
    check(id === undefined || userId === id,'Profile mismatch.');
    const auth = JSON.parse(kv.getItem('luna_owner_auth_v1') || 'null');
    check(!auth || auth.owner === userId && auth.loggedIn === true,'Sign in to this Luna profile first.');
    const profile = JSON.parse(kv.getItem('chronos_current_user'));
    const raw = kv.getItem(stateKey);
    const state = raw ? JSON.parse(raw) : {owner:userId, entries:{}, config:{
      enabled:false, timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      dueTime:'09:00', leadMinutes:Number.isInteger(profile.notificationAdvance) && profile.notificationAdvance >= 0 &&
        profile.notificationAdvance <= 43200 ? profile.notificationAdvance : 60,
      largeExpenseThreshold:null,
    }};
    check(profile.id === userId && state.owner === userId && (!state.account || state.account === auth?.account),
      'Alert profile or account mismatch.');
    if (auth) state.account = auth.account;
    const now = Date.now();
    const save = () => {
      const serialized = JSON.stringify(state);
      if (serialized !== raw) kv.setItem(stateKey,serialized);
    };
    if (action === 'configure') {
      state.config = settings(state.config,body);
      save();
    }
    const {config,entries} = state;
    const summary = {userId,enabled:config.enabled,config};
    if (action === 'status' || action === 'configure') return summary;
    if (action === 'due' && !config.enabled) return {...summary,count:0,items:[]};
    const dispatch=async shared=>{
    const scanned = candidates(rt,profile,config,entries,now,shared);
    const items = [];
    for (const item of scanned.items) {
      const remote=shared?await shared(item):null;
      if(remote?.ackedAt)continue;
      const receipt = entries[item.id];
      if(item.date<scanned.cutoff&&!scanned.deferred(receipt)&&!scanned.deferred(remote))continue;
      if(remote?.snoozedUntil && remote.snoozedUntil>item.notifyAt)item.notifyAt=remote.snoozedUntil;
      if (receipt?.ackedAt) continue;
      if (receipt?.snoozedUntil && receipt.snoozedUntil > item.notifyAt)
        item.notifyAt = receipt.snoozedUntil;
      const ready = Date.parse(item.notifyAt) <= now;
      if (action === 'scan' || ready) items.push({...item,ready});
    }
    items.sort((a,b) => a.notifyAt.localeCompare(b.notifyAt) || a.id.localeCompare(b.id));
    if (action === 'scan') return {...summary,count:items.length,items};
    check(config.enabled,'Alerts are disabled.');
    if (action === 'due') {
      // Rebuild pending from live records. Nothing about being listed implies
      // delivery. A paid, dismissed, rescheduled or removed row stops emitting.
      for (const item of items) {
        const entry = entries[item.id] ||= {};
        entry.notifyAt = item.notifyAt;
      }
      for (const [key,value] of Object.entries(entries)) {
        const last = value.ackedAt || value.snoozedUntil || value.notifyAt;
        if (Date.parse(last) < now - 90*day) delete entries[key];
      }
      save();
      return {...summary,count:items.length,items};
    }

    fields(body,action === 'ack' ? ['id','notifyAt'] : ['id','minutes','notifyAt']);
    check(typeof body.id === 'string' && /^notice-[a-f0-9]{64}$/.test(body.id),'Use a notice ID from due.');
    const entry = entries[body.id];
    check(entry?.notifyAt && (body.notifyAt === undefined || body.notifyAt === entry.notifyAt),'Unknown or stale notification.');
    if (action === 'ack' && entry.ackedAt)
      return {userId,id:body.id,ackedAt:entry.ackedAt,alreadyAcknowledged:true};
    const active = items.find(item => item.id === body.id);
    check(active && active.notifyAt === entry.notifyAt, 'No longer pending. Run alerts due again.');
    if (action === 'ack') {
      entry.ackedAt = iso(now);
      if(shared)await shared(active,{ackedAt:entry.ackedAt});
      save();
      return {userId,id:body.id,ackedAt:entry.ackedAt,alreadyAcknowledged:false};
    }
    check(Number.isInteger(body.minutes) && body.minutes >= 1 && body.minutes <= 10080,'Use 1–10080 whole minutes.');
    const until = now + body.minutes*minute;
    check(clock(config.timeZone).local(until).slice(0,10) <= shift(active.date,14),
      'Snooze cannot extend past 14 days after the original date.');
    entry.snoozedUntil = iso(until);
    if(shared)await shared(active,{snoozedUntil:entry.snoozedUntil});
    save();
    return {userId,id:body.id,notifyAt:entry.snoozedUntil};
    };
    return action==='scan'?dispatch(null):require('./coordination.cjs').deliveries(rt,dispatch,action);
  });
}

module.exports = {alerts};

