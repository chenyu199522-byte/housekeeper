/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
// Wire format only. The caller must project the selected ledger and validate the
// decoded schema and record relationships before allowing an import.
const HEADER = 48, TAG = 16, ROUNDS = 600_000;
const MAGIC = [0x48, 0x4b, 0x46, 0x4c]; // HKFL
export const LITE_MAX_RAW_BYTES = 16 * 1024 * 1024;
const MAX_GZIP = 17 * 1024 * 1024;
export const LITE_MAX_FILE_BYTES = HEADER + MAX_GZIP + TAG;

const errors = {
  password: ['请输入至少 10 个字符的口令。不能全为空白、换行或超过 1024 个 UTF-8 字节。', 'Use at least 10 characters and up to 1,024 UTF-8 bytes. Avoid blank passwords and line breaks.'],
  size: ['财务精简包的长度不正确或超过大小限制。', 'The finance package has an invalid or excessive length.'],
  version: ['此版本不支持该财务精简包格式。', 'This finance package version or encoding is unsupported.'],
  invalid: ['无法读取财务精简包，请检查文件是否完整。', 'The finance package is invalid or incomplete.'],
  authentication: ['口令不匹配或文件已损坏。', 'Incorrect password or damaged file.'],
  json: ['财务精简包中的 JSON 数据格式错误。', 'The finance package contains invalid JSON.'],
  unsupported: ['当前环境不支持加密或压缩，请使用桌面应用。', 'Encryption or compression is unavailable. Use the desktop app.'],
} as const;

export class LiteCodecError extends Error {
  readonly english: string;
  constructor(readonly code: keyof typeof errors) {
    super(errors[code][0]);
    this.name = 'LiteCodecError';
    this.english = errors[code][1];
  }
}

export function validateLitePassword(password: string): void {
  if (typeof password !== 'string' || password.length > 4096 || !password.trim() ||
      /[\r\n\u0085\u2028\u2029\uD800-\uDFFF]/u.test(password)) throw new LiteCodecError('password');
  const text = password.normalize('NFC');
  const bytes = new TextEncoder().encode(text);
  const size = bytes.length;
  bytes.fill(0);
  if ([...text].length < 10 || size > 1024) throw new LiteCodecError('password');
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, usage: 'encrypt' | 'decrypt') {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new LiteCodecError('unsupported');
  const raw = new TextEncoder().encode(password.normalize('NFC'));
  try {
    const input = await subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    return await subtle.deriveKey(
      {name: 'PBKDF2', salt, iterations: ROUNDS, hash: 'SHA-256'}, input,
      {name: 'AES-GCM', length: 256}, false, [usage],
    );
  } catch {
    throw new LiteCodecError('unsupported');
  } finally {
    raw.fill(0);
  }
}

// Feed gzip incrementally and bound the actual output even when the declared
// uncompressed length is incorrect. Do not buffer unlimited stream output.
async function transform(input: Uint8Array<ArrayBuffer>, rawSize?: number) {
  const decode = rawSize !== undefined;
  const limit = rawSize ?? MAX_GZIP;
  if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') {
    throw new LiteCodecError('unsupported');
  }
  let cursor = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor === input.length) return controller.close();
      const end = Math.min(input.length, cursor + (decode ? 4096 : 65536));
      controller.enqueue(input.subarray(cursor, end));
      cursor = end;
    },
  });
  const reader = source.pipeThrough(decode ? new DecompressionStream('gzip') : new CompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new LiteCodecError('size');
      }
      chunks.push(value);
    }
    if (decode && size !== rawSize) throw new LiteCodecError('size');
    const output = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  } catch (error) {
    if (error instanceof LiteCodecError) throw error;
    throw new LiteCodecError('invalid');
  } finally {
    reader.releaseLock();
  }
}

async function pack(value: unknown) {
  let text: string | undefined;
  try { text = JSON.stringify(value); }
  catch { throw new LiteCodecError('json'); }
  if (!text) throw new LiteCodecError('json');
  if (text.length > LITE_MAX_RAW_BYTES) throw new LiteCodecError('size');
  const utf8 = new TextEncoder().encode(text);
  if (utf8.length > LITE_MAX_RAW_BYTES) throw new LiteCodecError('size');
  const gzip = await transform(utf8);
  return {gzip, rawSize: utf8.length, compressedSize: gzip.length};
}

export async function measureLite(value: unknown) {
  const {rawSize, compressedSize} = await pack(value);
  return {rawSize, compressedSize, fileSize: HEADER + compressedSize + TAG};
}

function params(header: Uint8Array<ArrayBuffer>) {
  return {name: 'AES-GCM', iv: header.subarray(36, 48), additionalData: header, tagLength: 128};
}

export async function sealLite(value: unknown, password: string) {
  validateLitePassword(password);
  const {gzip, rawSize, compressedSize} = await pack(value);
  const bytes = new Uint8Array(HEADER + compressedSize + TAG);
  const header = bytes.subarray(0, HEADER);
  header.set([...MAGIC, 1, 1, 1, 1]);
  const view = new DataView(header.buffer);
  view.setUint32(8, ROUNDS);
  view.setUint32(12, rawSize);
  view.setUint32(16, compressedSize);
  if (!globalThis.crypto?.getRandomValues) throw new LiteCodecError('unsupported');
  globalThis.crypto.getRandomValues(header.subarray(20));
  const key = await derive(password, header.subarray(20, 36), 'encrypt');
  const sealed = await globalThis.crypto.subtle.encrypt(params(header), key, gzip);
  bytes.set(new Uint8Array(sealed), HEADER);
  return {bytes, rawSize, compressedSize};
}

export async function openLite(input: Uint8Array, password: string) {
  if (!(input instanceof Uint8Array) || input.length < HEADER + 18 + TAG ||
      input.length > LITE_MAX_FILE_BYTES) throw new LiteCodecError('size');
  // Take a private copy before awaiting the KDF. The header and ciphertext must
  // be the same bytes checked below, even if the caller reuses the input view.
  const bytes = Uint8Array.from(input);
  const header = bytes.subarray(0, HEADER);
  if (!MAGIC.every((n, i) => header[i] === n)) throw new LiteCodecError('invalid');
  const view = new DataView(bytes.buffer);
  if (header.subarray(4, 8).some(v => v !== 1) || view.getUint32(8) !== ROUNDS) throw new LiteCodecError('version');
  const rawSize = view.getUint32(12), compressedSize = view.getUint32(16);
  if (!rawSize || rawSize > LITE_MAX_RAW_BYTES || compressedSize < 18 ||
      compressedSize + HEADER + TAG !== bytes.length) throw new LiteCodecError('size');
  validateLitePassword(password);
  const key = await derive(password, header.subarray(20, 36), 'decrypt');
  let gzip: Uint8Array<ArrayBuffer>;
  try {
    gzip = new Uint8Array(await globalThis.crypto.subtle.decrypt(params(header), key, bytes.subarray(HEADER)));
  } catch {
    throw new LiteCodecError('authentication');
  }
  if (gzip[0] !== 0x1f || gzip[1] !== 0x8b || gzip[2] !== 8 ||
      new DataView(gzip.buffer).getUint32(gzip.length - 4, true) !== rawSize) throw new LiteCodecError('invalid');
  const plain = await transform(gzip, rawSize);
  try {
    const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(plain);
    const value: unknown = JSON.parse(text);
    return {value, rawSize, compressedSize};
  } catch {
    throw new LiteCodecError('json');
  } finally {
    plain.fill(0);
  }
}
