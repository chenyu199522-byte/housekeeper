// The local representation is never a portable backup. Restore every value before
// handing a profile to the domain, including jobs used for historical review.
const HEADER = '__hkPackedProfile';
const IMAGE = '__hkImageIndex';
const ROWS = '__hkReceiptRows';
const PAGE_SIZE = 256 * 1024;
const hashKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const object = value => value !== null && typeof value === 'object';
const own = (value, name) => object(value) && Object.hasOwn(value, name);

function requireValid(ok) {
  if (!ok) throw new Error('个人资料分块缺失或校验失败，已停止读写。');
}

export function isPackedProfile(value) {
  // Treat malformed headers as packed too. They must fail closed, not look like legacy data.
  return own(value, HEADER);
}

// An interrupted or malformed conversion must not turn dangling placeholders
// into apparently valid preferences. Legacy detail arrays are never traversed:
// their contents are opaque JSON rows and the array itself would be replaced.
export function requirePlainProfile(profile) {
  requireValid(!isPackedProfile(profile));
  const lists = detailLists(profile);
  function visit(node) {
    if (!object(node)) return;
    if (Array.isArray(node)) {
      if (!lists.has(node)) node.forEach(visit);
      return;
    }
    requireValid(!own(node,IMAGE) && !own(node,ROWS));
    for (const key of Object.keys(node)) visit(node[key]);
  }
  visit(profile);
}

function validOwner(profile) {
  requireValid(typeof profile?.id === 'string' && profile.id.trim().length > 0);
}

export function profileKeys(profile) {
  if (!isPackedProfile(profile)) {
    requirePlainProfile(profile);
    return [];
  }
  validOwner(profile);
  const header = profile[HEADER];
  requireValid(header?.version === 1 && hashKey(header.digest) &&
    Array.isArray(header.images) && Array.isArray(header.pages));
  const refs = [...header.images, ...header.pages];
  requireValid(refs.length && refs.every(hashKey));
  return [...new Set(refs)];
}

async function hash(text) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

// Hash stored bytes in an owner-specific namespace. Even identical artwork must
// never let a reference in a second profile resolve to the first profile's copy.
const address = (owner, type, body) => hash(JSON.stringify([1,owner,type]) + '\n' + body);

async function parallel(items, task) {
  const out = [];
  let index = 0;
  await Promise.all(Array.from({length:Math.min(items.length,4)}, async () => {
    while (index < items.length) {
      const i = index++;
      out[i] = await task(items[i]);
    }
  }));
  return out;
}

// Chromium has Web compression streams. Electron's main process may omit
// Fetch globals, so use Node 22's asynchronous zlib only in that environment.
// A runtime with neither path can write clear JSON, never unreadable gzip.
function webStreams() {
  return typeof Response === 'function' && typeof CompressionStream === 'function' &&
    typeof DecompressionStream === 'function' && typeof btoa === 'function' && typeof atob === 'function';
}
function nodeCodec() {
  const builtin = globalThis.process?.getBuiltinModule;
  const zlib = builtin?.('node:zlib'), Buffer = builtin?.('node:buffer')?.Buffer;
  if (zlib && Buffer) return {zlib,Buffer};
}

async function encodePage(rows) {
  const text = JSON.stringify(rows);
  if (text.length < 1024) return text;
  let packed;
  if (webStreams()) {
    const stream = new Response(new TextEncoder().encode(text)).body.pipeThrough(new CompressionStream('gzip'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) {
      binary += String.fromCharCode(...bytes.subarray(i,i+16384));
    }
    packed = 'gz:' + btoa(binary);
  } else {
    const native = nodeCodec();
    if (!native) return text;
    packed = await new Promise((resolve,reject) => {
      native.zlib.gzip(text, (e,body) => e ? reject(e) : resolve('gz:' + body.toString('base64')));
    });
  }
  return packed.length < text.length ? packed : text;
}

async function decodePage(value) {
  if (value.startsWith('gz:')) {
    if (webStreams()) {
      const bytes = Uint8Array.from(atob(value.slice(3)), c => c.charCodeAt(0));
      const stream = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
      value = await new Response(stream).text();
    } else {
      const native = nodeCodec();
      requireValid(native);
      const bytes = native.Buffer.from(value.slice(3),'base64');
      value = await new Promise((resolve,reject) => {
        native.zlib.gunzip(bytes, (e,body) => e ? reject(e) : resolve(body.toString('utf8')));
      });
    }
  }
  const rows = JSON.parse(value);
  requireValid(Array.isArray(rows) && rows.length);
  return rows;
}

// Replace values in their existing key positions, including nested wallet artwork.
// Do not merge untrusted keys onto an object's prototype.
function transform(value, replace) {
  const result = replace(value);
  if (result !== value || !object(value)) return result;
  if (Array.isArray(value)) return value.map(item => transform(item, replace));
  return Object.fromEntries(Object.keys(value).map(key => [key,transform(value[key],replace)]));
}

function detailLists(profile) {
  const jobs = profile?.bankImport?.jobs;
  return new Set(Array.isArray(jobs) ? jobs.map(job => job?.result?.details).filter(object) : []);
}

export async function packProfile(user) {
  const blobs = new Map();
  requireValid(!isPackedProfile(user));
  const lists = detailLists(user);
  const images = new Map(), dictionary = new Map(), pages = [];
  let size = 0;
  const profile = transform(user, value => {
    if (typeof value === 'string' && value.length >= 1024 && /^data:image\//i.test(value)) {
      if (!images.has(value)) images.set(value,images.size);
      return {[IMAGE]:images.get(value)};
    }
    requireValid(!own(value,IMAGE) && !own(value,ROWS));
    if (!lists.has(value) || !Array.isArray(value) || !value.length) return value;
    // Each distinct row contributes its exact JSON once. An integer references a
    // previous occurrence. Page boundaries are append-stable except for the tail.
    for (const row of value) {
      const text = JSON.stringify(row ?? null);
      requireValid(typeof text === 'string');
      const token = dictionary.get(text) ?? text;
      if (token === text) dictionary.set(text,dictionary.size);
      const cost = typeof token === 'string' ? token.length + 3 : 8;
      if (!pages.length || size + cost > PAGE_SIZE) {
        pages.push([]);
        size = 0;
      }
      pages[pages.length-1].push(token);
      size += cost;
    }
    return {[ROWS]:value.length};
  });
  if (!images.size && !pages.length) return {profile:user,blobs};
  validOwner(profile);
  async function store(type, body) {
    const key = await address(profile.id,type,body);
    requireValid(!blobs.has(key) || blobs.get(key) === body);
    blobs.set(key,body);
    return key;
  }
  const header = {
    version:1,
    images:await parallel([...images.keys()], image => store('image',JSON.stringify(image))),
    pages:await parallel(pages, async page => store('receipt',await encodePage(page))),
  };
  profile[HEADER] = header;
  header.digest = await hash(JSON.stringify(profile));
  return {profile,blobs};
}

async function verifyHeader(profile) {
  const keys = profileKeys(profile);
  if (!keys.length) return {keys};
  // No caller-owned arrays or objects may change while a part read is pending.
  const {[HEADER]:header,...data} = transform(profile, value => value);
  const {digest,...manifest} = header;
  requireValid(await hash(JSON.stringify({...data,[HEADER]:manifest})) === digest);
  return {keys,header,data};
}

export async function verifiedProfileKeys(profile) {
  return (await verifyHeader(profile)).keys;
}

export async function unpackProfile(profile, read) {
  const {header,data} = await verifyHeader(profile);
  if (!header) return profile;
  async function checked(key, type) {
    const body = await read(key);
    requireValid(typeof body === 'string' && await address(data.id,type,body) === key);
    return body;
  }
  const images = await parallel(header.images, async key => {
    const image = JSON.parse(await checked(key,'image'));
    requireValid(typeof image === 'string' && /^data:image\//i.test(image));
    return image;
  });
  const pages = await parallel(header.pages, async key => decodePage(await checked(key,'receipt')));
  const tokens = pages.flat(), dictionary = [], lists = detailLists(data), usedImages = new Set();
  let next = 0;
  const user = transform(data, value => {
    if (own(value,IMAGE)) {
      const n = value[IMAGE];
      requireValid(Object.keys(value).length === 1 && Number.isSafeInteger(n) && n >= 0 && n < images.length);
      usedImages.add(n);
      return images[n];
    }
    if (!own(value,ROWS)) return value;
    const count = value[ROWS];
    requireValid(lists.has(value) && Object.keys(value).length === 1 && Number.isSafeInteger(count) &&
      count > 0 && count <= tokens.length - next);
    return Array.from({length:count}, () => {
      const token = tokens[next++];
      if (typeof token === 'string') {
        dictionary.push(token);
        return JSON.parse(token);
      }
      requireValid(Number.isSafeInteger(token) && token >= 0 && token < dictionary.length);
      // Two identical receipts must not alias one mutable object in memory.
      return JSON.parse(dictionary[token]);
    });
  });
  requireValid(next === tokens.length && usedImages.size === images.length);
  return user;
}
