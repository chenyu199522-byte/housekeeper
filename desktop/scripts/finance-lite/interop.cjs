'use strict';
// Standalone HKFL v1 reference for synthetic interop tests. No app imports,
// credentials, installed profiles, network calls or third-party dependencies.
const crypto = require('node:crypto');
const fs = require('node:fs');
const zlib = require('node:zlib');

const MAX_RAW = 16 * 1024 * 1024, MAX_FILE = 17 * 1024 * 1024 + 64;
const HEADER = 48, TAG = 16, ITERATIONS = 600000;
const PREFIX = Buffer.from([0x48, 0x4b, 0x46, 0x4c, 1, 1, 1, 1]);

function check(valid, code) {
  if (!valid) throw Object.assign(new Error(code), {code});
}
function derive(password, salt) {
  check(typeof password === 'string' && password.length <= 4096 && password.trim() &&
    !/[\r\n\u0085\u2028\u2029\uD800-\uDFFF]/u.test(password), 'password');
  const nfc = password.normalize('NFC');
  check([...nfc].length >= 10 && Buffer.byteLength(nfc) <= 1024, 'password');
  const bytes = Buffer.from(nfc);
  try { return crypto.pbkdf2Sync(bytes, salt, ITERATIONS, 32, 'sha256'); }
  finally { bytes.fill(0); }
}
function parse(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes));
  } catch { throw new Error('Invalid UTF-8 JSON'); }
}
function sealLite(value, password) {
  const text = JSON.stringify(value);
  check(text && Buffer.byteLength(text) <= MAX_RAW, 'size');
  const raw = Buffer.from(text);
  const gzip = zlib.gzipSync(raw);
  check(gzip.length + HEADER + TAG <= MAX_FILE, 'size');
  const header = Buffer.alloc(HEADER);
  PREFIX.copy(header);
  header.writeUInt32BE(ITERATIONS, 8);
  header.writeUInt32BE(raw.length, 12);
  header.writeUInt32BE(gzip.length, 16);
  crypto.randomFillSync(header, 20, 28);
  const key = derive(password, header.subarray(20, 36));
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, header.subarray(36), {authTagLength: TAG});
    cipher.setAAD(header);
    const bytes = Buffer.concat([header, cipher.update(gzip), cipher.final(), cipher.getAuthTag()]);
    return {bytes, rawSize: raw.length, compressedSize: gzip.length};
  } finally {
    key.fill(0);
    gzip.fill(0);
    raw.fill(0);
  }
}
function openLite(input, password) {
  check(input instanceof Uint8Array && input.length >= HEADER + 18 + TAG && input.length <= MAX_FILE, 'size');
  const bytes = Buffer.from(input);
  const header = bytes.subarray(0, HEADER);
  check(header.subarray(0, 8).equals(PREFIX) && header.readUInt32BE(8) === ITERATIONS, 'version');
  const rawSize = header.readUInt32BE(12), compressedSize = header.readUInt32BE(16);
  check(rawSize >= 1 && rawSize <= MAX_RAW && bytes.length === HEADER + compressedSize + TAG, 'size');
  const key = derive(password, header.subarray(20, 36));
  let gzip, raw;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, header.subarray(36), {authTagLength: TAG});
    decipher.setAAD(header);
    decipher.setAuthTag(bytes.subarray(-TAG));
    gzip = Buffer.concat([decipher.update(bytes.subarray(HEADER, -TAG)), decipher.final()]);
    check(gzip.readUInt16BE(0) === 0x1f8b && gzip[2] === 8 && gzip.readUInt32LE(gzip.length - 4) === rawSize, 'gzip');
    raw = zlib.gunzipSync(gzip, {maxOutputLength: rawSize});
    check(raw.length === rawSize, 'size');
    return {value: parse(raw), rawSize, compressedSize};
  } finally {
    key.fill(0);
    gzip?.fill(0);
    raw?.fill(0);
  }
}

async function readPassword() {
  const input = process.stdin;
  if (input.isTTY) {
    const {createInterface} = require('node:readline/promises');
    const {Writable} = require('node:stream');
    const sink = new Writable({write(_chunk, _encoding, done) { done(); }});
    const rl = createInterface({input, output: sink, terminal: true, historySize: 0});
    rl.on('SIGINT', () => rl.close());
    process.stderr.write('HKFL passphrase (hidden): ');
    try {
      return await rl.question('');
    } finally {
      rl.close();
      process.stderr.write('\n');
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    check(size <= 16386, 'password');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks);
  try {
    return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(data).replace(/\r?\n$/, '');
  } finally {
    data.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
}
function readBounded(file, limit) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const info = fs.fstatSync(fd);
    check(info.isFile() && info.size > 0 && info.size <= limit, 'size');
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const n = fs.readSync(fd, data, offset, data.length - offset, null);
      check(n > 0, 'size');
      offset += n;
    }
    check(!fs.readSync(fd, Buffer.alloc(1), 0, 1, null), 'size');
    return data;
  } finally { fs.closeSync(fd); }
}
async function main(args) {
  const [op, input, output] = args;
  if (args.length > 3 || !input || !(op === 'open' || (op === 'seal' && output))) {
    process.stderr.write('Usage: node interop.cjs seal sample.json out.hkfin | open sample.hkfin [new.json]\n');
    process.exitCode = 2;
    return;
  }
  const source = readBounded(input, op === 'seal' ? MAX_RAW : MAX_FILE);
  const password = await readPassword();
  const result = op === 'seal' ? sealLite(parse(source), password) : openLite(source, password);
  if (output) {
    fs.writeFileSync(output, op === 'seal' ? result.bytes : JSON.stringify(result.value),
      {flag: 'wx', mode: 0o600});
  }
  console.log(JSON.stringify({op, rawSize: result.rawSize, compressedSize: result.compressedSize,
    fileSize: op === 'seal' ? result.bytes.length : source.length}));
}

module.exports = {sealLite, openLite};
if (require.main === module) {
  main(process.argv.slice(2)).catch(() => {
    console.error('HKFL failed. Check the passphrase, input format, size and new output path.');
    process.exitCode = 1;
  });
}
