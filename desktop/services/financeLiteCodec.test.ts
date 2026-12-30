// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {createCipheriv, pbkdf2Sync, randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openLite, sealLite, measureLite, validateLitePassword, LITE_MAX_RAW_BYTES} from './financeLiteCodec';

const script = fileURLToPath(new URL('../scripts/finance-lite/interop.cjs', import.meta.url));
const nodeCodec = createRequire(import.meta.url)(script);
const secret = () => randomBytes(18).toString('base64url');
const sample = {ledgerId:'synthetic',currency:'USD',rows:[
  {id:'t1',cents:2345,note:'午餐',day:'2026-02-10'},
  {id:'t2',cents:2345,note:'午餐',day:'2026-02-10'},
]};

// Construct a valid encrypted envelope containing invalid application input.
function envelope(payload: Buffer, password: string, rawSize: number) {
  const header = randomBytes(48);
  header.write('HKFL');
  header.fill(1, 4, 8);
  header.writeUInt32BE(600000, 8);
  header.writeUInt32BE(rawSize, 12);
  header.writeUInt32BE(payload.length, 16);
  const key = pbkdf2Sync(password, header.subarray(20, 36), 600000, 32, 'sha256');
  const cipher = createCipheriv('aes-256-gcm', key, header.subarray(36));
  key.fill(0);
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
}

describe('HKFL v1 authenticated transport', () => {
  it('measures actual UTF-8 and gzip lengths, authenticates a subview, and survives both implementations', async () => {
    const pass = ' ' + secret() + '\u00e9💳 ';
    const sized = await measureLite(sample);
    const a = await sealLite(sample, pass);
    const b = await sealLite(sample, pass);
    const c = nodeCodec.sealLite(sample, pass.normalize('NFD'));
    expect(sized.rawSize).toBe(Buffer.byteLength(JSON.stringify(sample)));
    expect(sized.compressedSize).toBe(a.compressedSize);
    expect(sized.fileSize).toBe(a.bytes.byteLength);
    expect(a.compressedSize + 64).toBe(a.bytes.length);
    expect(a.bytes.slice(20,36)).not.toEqual(b.bytes.slice(20,36));
    expect(a.bytes.slice(36,48)).not.toEqual(b.bytes.slice(36,48));
    expect(Buffer.from(a.bytes).subarray(0,8).toString('hex')).toBe('484b464c01010101');
    expect(Buffer.from(a.bytes).readUInt32BE(8)).toBe(600000);
    expect(nodeCodec.openLite(a.bytes, pass.normalize('NFD')).value).toEqual(sample);
    expect((await openLite(b.bytes, pass)).value).toEqual(sample);
    const sub = Buffer.concat([Buffer.alloc(3), c.bytes, Buffer.alloc(4)]).subarray(3,-4);
    const result = openLite(sub, pass);
    sub.fill(0);
    expect((await result).value).toEqual(sample);
  }, 20000);

  it('rejects a wrong password and tampering with authenticated lengths, salt, nonce, ciphertext or tag', async () => {
    const pass = secret();
    const {bytes} = nodeCodec.sealLite(sample, pass);
    await expect(openLite(bytes, secret())).rejects.toMatchObject({code: 'authentication'});
    for (const offset of [15, 20, 36, 48, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[offset] ^= 1;
      await expect(openLite(changed, pass)).rejects.toMatchObject({code:'authentication'});
    }
  }, 20000);

  it('rejects size, version, algorithm and iteration changes before any key derivation', async () => {
    const input = nodeCodec.sealLite(sample, secret()).bytes;
    for (const offset of [4, 5, 6, 7, 9]) {
      const changed = Buffer.from(input);
      changed[offset] ^= 1;
      await expect(openLite(changed, '')).rejects.toMatchObject({code:'version'});
    }
    const tooBig = Buffer.from(input);
    tooBig.writeUInt32BE(LITE_MAX_RAW_BYTES + 1, 12);
    for (const bytes of [tooBig, input.subarray(1,40), input.subarray(0,-1), Buffer.concat([input, Buffer.alloc(1)])]) {
      await expect(openLite(bytes, '')).rejects.toMatchObject({code:'size'});
    }
    await expect(measureLite('a'.repeat(LITE_MAX_RAW_BYTES))).rejects.toMatchObject({code: 'size'});
    await expect(measureLite(1n)).rejects.toMatchObject({code:'json'});
  });

  it('authenticates before checking gzip, output limits, UTF-8 or JSON', async () => {
    const pass = secret();
    const concatenated = Buffer.concat([gzipSync(Buffer.alloc(1_000_000)), gzipSync('[]')]);
    const cases: [Buffer, number][] = [
      [Buffer.alloc(40), 2],
      [concatenated, 2],
      [gzipSync(Buffer.from([0x22,0xff,0x22])), 3],
      [gzipSync('{'),1],
      [gzipSync('\uFEFF{}'),5],
    ];
    for (const [payload, size] of cases) {
      const bytes = envelope(payload, pass, size);
      await expect(openLite(bytes, pass)).rejects.toThrow();
      expect(() => nodeCodec.openLite(bytes, pass)).toThrow();
    }
  }, 25000);

  it('validates normalized scalar length, nonblank, single line and UTF-8 byte limit', () => {
    for (const bad of ['', secret().slice(0,9), ' '.repeat(10), secret()+'\r', secret()+'\ud800', '💳'.repeat(257)]) {
      expect(() => validateLitePassword(bad)).toThrow();
    }
    expect(() => validateLitePassword('💳'.repeat(10))).not.toThrow();
    expect(() => validateLitePassword('💳'.repeat(256))).not.toThrow();
  });

  it('uses stdin only, produces no output file on authentication failure, and never overwrites', async () => {
    const root = join(tmpdir(),'hkfl-');
    const dir = mkdtempSync(root);
    const input = join(dir,'input.json'), file = join(dir,'file.hkfin'), output = join(dir,'out.json');
    const pass = secret();
    const cli = (...args:string[]) => spawnSync(process.execPath, [script,...args], {
      input:pass+'\r\n', encoding:'utf8', timeout:15000, windowsHide:true,
    });
    try {
      writeFileSync(input, JSON.stringify(sample));
      const result = cli('seal', input, file);
      expect(result.status).toBe(0);
      expect((await openLite(readFileSync(file),pass)).value).toEqual(sample);
      expect(cli('seal',input,file).status).toBe(1);
      const other = await sealLite(sample,secret());
      writeFileSync(file,other.bytes);
      const rejected = cli('open',file,output);
      expect(rejected.status).toBe(1);
      expect(readdirSync(dir).sort()).toEqual(['file.hkfin','input.json']);
      const sealed = await sealLite(sample,pass);
      writeFileSync(file,sealed.bytes);
      const accepted = cli('open',file,output);
      expect(accepted.status).toBe(0);
      expect(JSON.parse(readFileSync(output,'utf8'))).toEqual(sample);
      expect(JSON.parse(accepted.stdout).fileSize).toBe(sealed.bytes.length);
      for (const step of [result, rejected, accepted]) {
        expect((step.stdout + step.stderr).includes(pass)).toBe(false);
        expect((step.stdout + step.stderr).includes('午餐')).toBe(false);
      }
    } finally {
      if (dirname(dir) === dirname(root) && dir.startsWith(root)) rmSync(dir,{recursive:true,force:true});
    }
  }, 25000);
});
