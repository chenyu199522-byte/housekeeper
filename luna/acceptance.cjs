'use strict';

// Run against an extracted distribution. Every database read and write goes
// through a new CLI process; never switch to the operator's real LUNA_HOME.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = path.join(__dirname, 'luna.cjs');
const zone = 'America/New_York';
const sampleDay = '2024-02-29';

function run(root) {
  const env = { ...process.env, TZ: zone, LUNA_HOME: path.join(root, '模拟 Luna') };
  delete env.NODE_OPTIONS;
  let calls = 0;
  function send(args, payload, reject = false) {
    calls++;
    const result = spawnSync(process.execPath, ['--no-warnings', cli, ...args], {
      cwd: root, env, timeout: 30000, encoding: 'utf8', windowsHide: true,
      input: payload === undefined ? '' : JSON.stringify(payload), maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    const label = args.slice(0, 2).join(' ') + ' (#' + calls + ')';
    assert.equal(result.signal, null, label + ' terminated');
    assert.equal(result.status !== 0, reject, label + ': ' + (result.stderr || result.stdout).slice(0, 1100));
    const reply = JSON.parse(reject ? result.stderr : result.stdout);
    assert.equal(reply.ok, !reject, label);
    if (reject) assert.ok(reply.error, label + ' needs a clear error');
    return reply;
  }

  const { userId } = send(['init']);
  assert.ok(userId);
  const status = send(['status']);
  assert.equal(status.userId, userId);
  assert.equal(status.timeZone, zone);
  const user = ['--user', userId];
  function query(module, filters = {}, extra = []) {
    return send(['query', ...user, ...extra], { query: { module, ...filters } });
  }
  function one(module, id, extra) {
    const { total, records } = query(module, { id }, extra);
    assert.equal(total, 1, module + ' record missing or duplicated');
    assert.equal(records[0].id, id);
    return records[0];
  }
  function command(source, action, options) {
    return ['action', action, '--source', source, ...user, ...Object.entries(options).flatMap(([k, v]) => ['--' + k, String(v)])];
  }
  function write(source, action, options) {
    const result = send([...command(source, action, options), '--apply']);
    assert.equal(result.applied, 1, source);
    assert.ok(result.batchId && result.targets[0]?.id, 'Missing receipt: ' + source);
    return result.targets[0].id;
  }
  function reject(source, action, options) {
    return send([...command(source, action, options), '--apply'], undefined, true);
  }

  // A retry with the same source is safe. Conflicting input must never be
  // resubmitted under a new random ID to bypass this guard.
  const args = command('dot:task:1', '任务', { text: 'Bilingual 双语检查' });
  const preview = send(args);
  assert.ok(preview.baseRevision && preview.planDigest);
  assert.equal(query('todos').total, 0);
  const first = send([...args, '--apply']);
  assert.equal(first.applied, 1);
  const task = first.targets[0].id;
  const receipt = send(['result', ...user], { batchId: first.batchId }).batch;
  assert.equal(receipt.targets[0].id, task);
  assert.equal(receipt.applied, 1);
  const retry = send([...args, '--apply']);
  assert.equal(retry.batchId, first.batchId);
  assert.equal(retry.applied, 0);
  assert.equal(retry.skipped, 1);
  reject('dot:task:1', 'task', { text: '冲突' });
  send(['action', 'task', '--user', 'other-profile', '--source', 'wrong', '--text', 'wrong', '--apply'], undefined, true);
  send(['action', 'task', ...user, '--text', 'no source', '--apply'], undefined, true);
  assert.equal(query('todos').total, 1);
  assert.equal(one('todos', task).text, 'Bilingual 双语检查');

  // Preview and commit from different processes. An intervening edit must
  // invalidate an old approval, rather than silently previewing again.
  const raw = { version: 1, batchId: 'dot-stale', operations: [
    { module: 'todos', action: 'update', id: task, data: { text: 'stale' } },
  ] };
  const { baseRevision, planDigest } = send(['preview', ...user], { raw });
  assert.ok(baseRevision && planDigest);
  write('dot:task:2', 'task-set', { id: task, status: 'done' });
  send(['commit', ...user], { raw, baseRevision, planDigest }, true);
  const checked = one('todos', task);
  assert.equal(checked.isCompleted, true);
  assert.equal(checked.text, 'Bilingual 双语检查');

  // Local calendar, midnight boundaries, recurrence and US DST transitions.
  const reminder = write('reminder:1', '提醒', { text: '复习', date: '今天' });
  assert.ok([status.localDate, send(['status']).localDate].includes(one('reminders', reminder).date));
  reject('bad-calendar', 'event', { date: '2025-02-29', title: 'Invalid', start: '09:30', end: '11:00' });
  reject('spring', 'event', { date: '2025-03-09', title: 'Gap', start: '02:30', end: '03:30' });
  reject('fall', 'event', { date: '2025-11-02', title: 'Fold', start: '01:30', end: '03:30' });
  reject('spring-series', 'event', { date: '2025-03-02', title: 'Gap next week', start: '02:30', end: '04:30', repeat: 'weekly', count: 2 });
  reject('fall-series', '日程', { date: '2025-10-02', title: 'Fold next month', start: '01:30', end: '03:30', repeat: '每月', count: 2 });
  const event = write('event:1', '日程', { title: '复盘', date: '2024年2月29日', start: '下午2:00', end: '3:30 PM' });
  const meeting = one('events', event);
  assert.equal(Date.parse(meeting.start), Date.parse('2024-02-29T19:00Z'));
  assert.equal(Date.parse(meeting.end), Date.parse('2024-02-29T20:30Z'));
  write('event:2', 'reschedule', { id: event, start: '2025-11-01T23:30-04:00', end: '2025-11-02T01:30-05:00' });
  assert.equal(query('events', { date: sampleDay }).total, 0);
  assert.equal(query('events', { date: '2025-11-01' }).total, 1);
  const nextDay = query('events', { date: '2025-11-02' }).records;
  assert.equal(nextDay.length, 1);
  assert.equal(Date.parse(nextDay[0].end) - Date.parse(nextDay[0].start), 3 * 3600000);
  write('event:3', 'event', { title: 'Weekly', date: '2025-03-02', start: '09:00', end: '09:30', repeat: 'weekly', count: 2 });
  const shifted = query('events', { date: '2025-03-09' });
  assert.equal(shifted.total, 1);
  assert.equal(Date.parse(shifted.records[0].start), Date.parse('2025-03-09T13:00Z'));

  const habit = write('habit:1', 'habit', { title: '步行 Walk' });
  const hit = command('habit:2', '打卡', { id: habit, date: sampleDay, status: '完成' });
  assert.equal(send([...hit, '--apply']).applied, 1);
  assert.deepEqual(one('habits', habit).logs, [sampleDay]);
  write('habit:3', '更正打卡', { id: habit, date: sampleDay, status: 'skipped' });
  assert.equal(send([...hit, '--apply']).applied, 0);
  const corrected = one('habits', habit);
  assert.deepEqual(corrected.logs, []);
  assert.deepEqual(corrected.skips, [sampleDay]);
  assert.deepEqual(corrected.misses, []);
  reject('habit:4', 'checkin', { id: habit, date: '2999-01-01', status: 'done' });

  const journal = write('day:1', 'journal', { date: sampleDay, content: '合成记录' });
  const append = command('day:2', '补记', { id: journal, content: 'Extra entry' });
  assert.equal(send([...append, '--apply']).applied, 1);
  assert.equal(send([...append, '--apply']).applied, 0);
  const content = one('journal', journal).content;
  assert.ok(content.includes('合成记录'));
  assert.equal(content.split('Extra entry').length, 2);
  const book = write('book:1', '图书', { title: 'Luna 测试', author: 'Demo Author' });
  assert.equal(one('books', book).author, 'Demo Author');
  const archive = write('archive:1', 'archive', { name: '模拟资料', description: 'Reference A' });
  assert.equal(one('archives', archive).description, 'Reference A');

  const debit = write('account:1', '账户', { name: 'Demo Debit', type: '借记卡', balance: '1000.00', date: '2024-01-01' });
  const credit = write('account:2', 'account', { name: 'Demo Credit', type: 'credit', balance: '3000', limit: '3000', date: '2024-01-01' });
  assert.equal(one('accounts', debit).accountType, 'debit');
  assert.equal(one('accounts', credit).accountType, 'credit');
  const category = write('category:1', 'category', { name: 'Demo category' });
  const detail = { date: sampleDay, category, description: 'Lunch 测试', amount: '18.20' };
  reject('missing-account', 'expense', detail);
  reject('currency-error', 'expense', { ...detail, account: debit, amount: '1.005' });
  const spend = command('purchase:1', '消费', { ...detail, account: debit });
  const paid = send([...spend, '--apply']);
  assert.equal(paid.applied, 1);
  assert.equal(send([...spend, '--apply']).applied, 0);
  reject('purchase:overlap', 'expense', { ...detail, account: debit, description: 'Same day and amount, review before applying' });
  const purchase = one('transactions', paid.targets[0].id);
  assert.equal(purchase.assetAccountId, debit);
  assert.equal(purchase.amount, 18.2);
  write('purchase:2', 'expense', { ...detail, account: credit, description: 'Synthetic Book', amount: '25.50' });
  assert.equal(query('transactions').total, 2);
  assert.equal(one('accounts', debit).balanceCents, 98180);
  assert.equal(one('accounts', credit).debtCents, 2550);
  const income = write('income:1', 'income', { ...detail, account: debit, description: 'Demo income', amount: '5.27' });
  assert.equal(one('transactions', income).type, 'income');
  assert.equal(one('accounts', debit).balanceCents, 98707);

  // A generic JSON operation must still pass through the shared validator.
  const patch = [{ module: 'books', action: 'append', id: book, data: { notes: 'After backup' } }];
  reject('json:bad', 'json', { operations: JSON.stringify([...patch, { module: 'invalid', action: 'create', data: {} }]) });
  assert.ok(!one('books', book).notes);
  send(['backup', 'before', ...user]);
  write('json:1', 'json', { operations: JSON.stringify(patch) });
  send(['restore', 'before', 'checked', ...user]);
  assert.ok(!one('books', book, ['--copy', 'checked']).notes);
  assert.equal(one('books', book).notes, 'After backup');
  send([...args, '--copy', 'checked', '--apply'], undefined, true);

  const note = { version: 1, batchId: 'dot-undo', operations: [
    { module: 'todos', action: 'create', data: { text: 'Demo undo' } },
  ] };
  const plan = send(['preview', ...user], { raw: note });
  const committed = send(['commit', ...user], { raw: note, baseRevision: plan.baseRevision, planDigest: plan.planDigest });
  assert.equal(committed.applied, 1);
  assert.equal(query('todos').total, 2);
  const undo = { batchId: note.batchId, reason: 'Synthetic correction' };
  const removal = send(['undo-preview', ...user], { undo });
  const approval = { undo, baseRevision: removal.baseRevision, planDigest: removal.planDigest };
  assert.equal(send(['undo-commit', ...user], approval).undone, true);
  assert.equal(query('todos').total, 1);
  assert.ok(send(['result', ...user], { batchId: note.batchId }).batch.undoneAt);
  send(['preview', ...user], { raw: note }, true);
  assert.equal(send(['status']).userId, userId);
  return { ok: true, synthetic: true, processes: calls, timeZone: zone,
    checks: ['profile', 'preview', 'retry', 'stale commit', 'tasks', 'calendar', 'DST', 'habits',
      'journal', 'books', 'archives', 'debit', 'credit', 'income', 'atomic JSON', 'backup copy', 'receipts', 'undo'] };
}

if (require.main === module) {
  // Recurring occurrences are local wall dates in the desktop protocol.
  process.env.TZ = zone;
  if (!fs.existsSync(cli) || !fs.existsSync(path.join(__dirname, 'bridge.cjs')))
    throw Error('Run node acceptance.cjs inside the built Luna package.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-acceptance-'));
  let result;
  try { result = run(root); }
  finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
  console.log(JSON.stringify(result));
}
