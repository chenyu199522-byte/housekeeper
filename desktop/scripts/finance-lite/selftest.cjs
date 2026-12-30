'use strict';
// Run next to the three synthetic JSON fixtures. Nothing is read from Housekeeper.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {sealLite, openLite} = require('./interop.cjs');

function verify(name) {
  const fixture = JSON.parse(readFileSync(join(__dirname, name), 'utf8'));
  const password = randomBytes(24).toString('base64url');
  const {bytes, rawSize, compressedSize} = sealLite(fixture, password);
  assert.equal(rawSize, Buffer.byteLength(JSON.stringify(fixture)));
  assert.equal(bytes.length, compressedSize + 64);
  assert.deepEqual(openLite(bytes, password), {value: fixture, rawSize, compressedSize});
  const second = sealLite(fixture, password).bytes;
  assert(!bytes.subarray(20,36).equals(second.subarray(20,36)));
  assert(!bytes.subarray(36,48).equals(second.subarray(36,48)));
  assert.throws(() => openLite(bytes, randomBytes(24).toString('base64url')));
  assert.throws(() => openLite(bytes.subarray(0,-1), password));
  for (const offset of [4, 15, 48, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed[offset] ^= 1;
    assert.throws(() => openLite(changed, password));
  }
  console.log(JSON.stringify({sample:name, rawSize, compressedSize, fileSize:bytes.length, passed:true}));
}
try {
  for (const name of ['assets.json','sample.json','note-delta.json']) verify(name);
} catch {
  console.error('HKFL self-test failed. Check that all sample JSON files are present and valid.');
  process.exitCode = 1;
}
