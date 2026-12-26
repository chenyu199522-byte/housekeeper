'use strict';

// Run against a built Luna distribution. Every profile and "cloud" mount is
// synthetic and inside the same new, private, disposable directory.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync, execFile } = require('node:child_process');
const runAsync = require('node:util').promisify(execFile);
const cli = path.join(__dirname, 'luna.cjs');

async function test(root) {
  const home = path.join(root, 'Luna 资料');
  const other = path.join(root, '另一台设备');
  const mount = path.join(root, 'Synthetic Drive');
  const keyPath = path.join(home, 'secure-backup', 'recovery.key');
  fs.mkdirSync(mount);
  const env = { ...process.env, LUNA_HOME: home, TZ: 'America/New_York' };
  delete env.NODE_OPTIONS;
  let calls = 0;
  function command(args, payload, reject = false, profile = home) {
    calls++;
    const result = spawnSync(process.execPath, ['--no-warnings', cli, ...args], {
      env: { ...env, LUNA_HOME: profile }, cwd: root, timeout: 45000, encoding: 'utf8',
      windowsHide: true, input: payload ? JSON.stringify(payload) : '',
    });
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    const label = 'process ' + calls + ' ' + args.slice(0, 2).join(' ');
    assert.equal(result.status !== 0, reject, label + ': ' + result.stderr.slice(0, 200));
    if (!args.includes('export-key')) assert.ok(!/LB1-/.test(result.stdout + result.stderr), label + ' exposed key');
    const response = JSON.parse(reject ? result.stderr : result.stdout);
    assert.equal(response.ok, !reject, label);
    return response;
  }
  const { userId } = command(['init']);
  assert.ok(userId);
  const user = ['--user', userId];
  const secure = (name, ...args) => command(['secure-backup', name, ...user, ...args]);
  const writeArgs = n => ['action', 'task', '--source', 'demo-' + n, '--text', 'Synthetic 秘密 ' + n, ...user, '--apply'];
  const write = n => command(writeArgs(n));
  const count = (copy, profile = home) => command(['query', ...user, ...(copy ? ['--copy', copy] : [])],
    { query: { module: 'todos' } }, false, profile).total;
  const names = dir => fs.readdirSync(dir).filter(n => n.endsWith('.lunabak')).sort();

  assert.equal(secure('status').ready, false);
  const first = write(1);
  assert.equal(first.backup?.ok, true);
  assert.equal(first.backup.copies, 1);
  const exported = secure('export-key');
  assert.ok(/^LB1-[A-Za-z0-9_-]{43}$/.test(exported.key));
  const key = { key: exported.key };
  const bad = { key: 'LB1-' + randomBytes(32).toString('base64url') };
  if (process.platform !== 'win32') assert.equal(fs.statSync(keyPath).mode & 0o777, 0o600);
  assert.equal(secure('run').created, false);
  assert.equal(write(1).applied, 0);
  const original = secure('status').files[0].file;
  const originalBytes = fs.readFileSync(original);
  assert.equal(originalBytes.includes('Synthetic'), false);
  assert.equal(originalBytes.includes(userId), false);
  assert.equal(originalBytes.includes('SQLite format'), false);
  command(['secure-backup', 'cloud', 'on', ...user, '--folder', home], null, true);
  command(['secure-backup', 'cloud', 'on', ...user, '--folder', root], null, true);
  const enabled = secure('cloud', 'on', '--folder', mount);
  const dir = enabled.cloud.directory;
  assert.equal(path.dirname(dir), fs.realpathSync.native(mount));
  assert.match(path.basename(dir), /^Luna-[a-f0-9]{32}$/);
  assert.equal(enabled.cloud.delivered, true);
  assert.equal(enabled.cloud.cloudVerified, false);
  assert.deepEqual(fs.readdirSync(dir), [path.basename(original)]);
  assert.deepEqual(fs.readFileSync(path.join(dir, path.basename(original))), originalBytes);
  fs.writeFileSync(path.join(dir, 'owner.txt'), 'unrelated');
  assert.equal(write(2).backup.copies, 2);
  assert.equal(write(3).backup.copies, 2);
  assert.equal(fs.existsSync(original), false);
  const files = secure('status').files;
  assert.equal(files.length, 2);
  assert.equal(names(dir).length, 2);
  assert.deepEqual(names(dir), names(path.dirname(keyPath)));
  assert.equal(fs.readFileSync(path.join(dir, 'owner.txt'), 'utf8'), 'unrelated');
  for (const file of names(dir)) {
    const bytes = fs.readFileSync(path.join(dir, file));
    assert.ok(!bytes.includes(key.key) && !bytes.includes(fs.readFileSync(keyPath)));
  }
  const restore = (file, copy, secret, reject = false, profile = home, id = userId) =>
    command(['secure-backup', 'restore', '--file', file, '--copy', copy, '--user', id], secret, reject, profile);
  const latest = path.join(dir, path.basename(files[0].file));
  assert.equal(restore(latest, 'latest', key, false, other).readOnly, true);
  assert.equal(count('latest', other), 3);
  assert.equal(fs.existsSync(path.join(other, 'ledger.sqlite')), false);
  assert.equal(fs.existsSync(path.join(other, 'secure-backup', 'recovery.key')), false);
  restore(files[1].file, 'earlier', exported);
  assert.equal(count('earlier'), 2);
  restore(files[0].file, 'earlier', key, true);
  assert.equal(count('earlier'), 2);
  assert.equal(count(), 3);
  restore(latest, 'badkey', bad, true);
  restore(latest, 'wronguser', key, true, home, 'someone-else');
  const broken = path.join(root, 'modified.lunabak');
  const changed = fs.readFileSync(latest);
  changed[changed.length - 1] ^= 1;
  fs.writeFileSync(broken, changed);
  restore(broken, 'tampered', key, true);
  assert.deepEqual(fs.readdirSync(path.join(home, 'restored')), ['earlier.sqlite']);

  // A missing mount must not be recreated. An empty replacement at the same
  // path cannot receive another generation without the original identity.
  const detached = path.join(root, 'old mount');
  fs.renameSync(mount, detached);
  const fourth = write(4);
  assert.equal(fourth.backup.ok, true);
  assert.equal(fourth.backup.cloud.delivered, false);
  assert.equal(fs.existsSync(mount), false);
  fs.mkdirSync(mount);
  assert.equal(secure('run').cloud.delivered, false);
  assert.deepEqual(fs.readdirSync(mount), []);
  fs.rmdirSync(mount);
  fs.renameSync(detached, mount);
  assert.equal(secure('run').cloud.delivered, true);
  assert.deepEqual(names(dir), names(path.dirname(keyPath)));
  const delivered = names(dir);
  assert.equal(secure('cloud', 'off').cloud.enabled, false);
  assert.equal(write(5).backup.cloud.enabled, false);
  assert.deepEqual(names(dir), delivered);

  // Never replace a lost key or lose the user's committed record on failure.
  const before = names(path.dirname(keyPath));
  fs.unlinkSync(keyPath);
  const sixth = write(6);
  assert.equal(sixth.applied, 1);
  assert.equal(sixth.backup.ok, false);
  assert.equal(count(), 6);
  assert.equal(fs.existsSync(keyPath), false);
  assert.deepEqual(names(path.dirname(keyPath)), before);
  command(['secure-backup', 'import-key', ...user], bad, true);
  command(['secure-backup', 'import-key', ...user], key);
  assert.equal(secure('run').created, true);
  assert.equal(secure('cloud', 'on', '--folder', mount).cloud.directory, dir);

  // Concurrent application processes must eventually cover the last write.
  const jobs = Array.from({ length: 5 }, (_, i) => runAsync(process.execPath,
    ['--no-warnings', cli, ...writeArgs(7 + i)], { env, cwd: root, windowsHide: true, timeout: 90000 }));
  const results = await Promise.allSettled(jobs);
  calls += results.length;
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
    const reply = JSON.parse(result.value.stdout);
    assert.ok(reply.backup?.ok && reply.backup.cloud.delivered);
  }
  const final = secure('status');
  assert.equal(final.files.length, 2);
  assert.deepEqual(names(dir), names(path.dirname(keyPath)));
  assert.equal(names(dir).length, 2);
  restore(final.files[0].file, 'concurrent', key);
  assert.equal(count('concurrent'), 11);
  assert.equal(count(), 11);
  assert.equal(secure('run').created, false);
  assert.equal(fs.readFileSync(path.join(dir, 'owner.txt'), 'utf8'), 'unrelated');
  return { ok: true, synthetic: true, processes: calls, concurrent: jobs.length,
    checks: ['encrypted snapshot', 'dedup', 'retention', 'restore', 'wrong key', 'wrong profile', 'tamper',
      'mount identity', 'cloud off', 'lost key', 'committed writes', 'concurrency'] };
}

if (require.main === module) {
  if (!fs.existsSync(path.join(__dirname, 'bridge.cjs'))) throw Error('Run in the built Luna package.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-secure-qa-'));
  test(root).then(result => console.log(JSON.stringify(result)), e => {
    console.error(e.message);
    process.exitCode = 1;
  }).finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
}
