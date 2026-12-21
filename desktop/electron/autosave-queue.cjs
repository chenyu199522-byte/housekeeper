// Only background mirrors may be replaced. Explicit saves keep an exact
// position in the queue, including the final snapshot captured on close.
function createAutosaveQueue(writeMirror, afterWrite) {
  let lastWrite = Promise.resolve();
  let waiting = null;

  function save(payload, options) {
    const background = options?.background === true && payload?.scope === 'all';
    if (background && waiting && waiting.payload.userId === payload.userId) {
      waiting.payload = payload;
      return waiting.done;
    }

    const batch = {payload, done: null};
    waiting = background ? batch : null;
    lastWrite = lastWrite.catch(() => {}).then(() => {
      // All callers for this batch now refer to the payload about to be written.
      if (waiting === batch) waiting = null;
      return writeMirror(batch.payload);
    });
    // Drive staging remains ordered by its own queue. A slow handoff need not
    // hold up the next local mirror, and there is one stage per completed write.
    batch.done = lastWrite.then(() => afterWrite(batch.payload));
    return batch.done;
  }

  async function flush() {
    let pending;
    do {
      pending = lastWrite;
      await pending;
    } while (pending !== lastWrite);
  }

  return {save, flush};
}

// The mutable editor and export objects must never get shared between saves.
// Only decoded, immutable JSON subtrees may be reused by overlapping deltas.
function immutableJSON(encoded) {
  if (typeof encoded !== 'string') throw Error();
  const root = JSON.parse(encoded);
  const pending = [root];
  while (pending.length) {
    const item = pending.pop();
    if (item === null || typeof item !== 'object') continue;
    for (const value of Object.values(item)) {
      if (value !== null && typeof value === 'object') pending.push(value);
    }
    Object.freeze(item);
  }
  return root;
}

// Non-serializable transport metadata belongs to this process only. Explicit
// saves, restores and exports have no entry here and always write a full mirror.
const frames = new WeakMap();

// Validate the entire envelope before queuing a write so malformed JSON never
// supersedes a valid pending save. A cached string has already passed this check.
function decodeBackgroundSnapshot(raw, files, previous = undefined) {
  try {
    if (raw.scope !== 'all' || !raw.data || Array.isArray(raw.data) ||
        Object.keys(raw.data).length !== files.length + 1) throw Error();
    const currentUser = previous ? previous.payload.currentUser : immutableJSON(raw.currentUser);
    if (currentUser !== null && (typeof currentUser.id !== 'string' || !currentUser.id.trim())) throw Error();
    const names = new Set(['users', ...files]);
    const data = Object.fromEntries(Object.entries(raw.data).map(([name, encoded]) => {
      if (!names.has(name)) throw Error();
      const rows = previous && previous.data[name] === encoded
        ? previous.payload.data[name] : immutableJSON(encoded);
      if (!Array.isArray(rows)) throw Error();
      return [name, rows];
    }));
    return Object.freeze({...raw, currentUser, userId:raw.userId || currentUser?.id || null, data:Object.freeze(data)});
  } catch {
    throw Error('本地镜像数据无效。');
  }
}

// One independently validated delta stream per window. Keep the last decoded
// view only as a parse cache. Every patch still describes all changes since the
// acknowledged full image, regardless of which queue entries actually ran.
function createMirrorDecoder(files) {
  let last;
  return function decode(input) {
    let raw = input, prior, sequence = 0, changed = [];
    if (Object.hasOwn(input, 'base')) {
      const {base, sequence:next, ...patch} = input;
      if (!last || !base || base !== last.reference || patch.userId !== last.userId ||
          !Number.isSafeInteger(next) || next <= last.sequence ||
          Object.hasOwn(patch, 'currentUser') || !patch.data || typeof patch.data !== 'object' ||
          Array.isArray(patch.data) || Object.hasOwn(patch.data, 'users') ||
          last.changed.some(key => !Object.hasOwn(patch.data, key))) {
        throw Error('本地镜像引用无效。');
      }
      prior = last;
      raw = {...patch, currentUser:last.currentUser, data:{...last.data, ...patch.data}};
      changed = Object.keys(patch.data);
      sequence = next;
    }
    const payload = decodeBackgroundSnapshot(raw, files, prior);
    const reference = prior ? prior.reference : require('node:crypto').randomUUID();
    const data = Object.freeze({...raw.data});
    // The timestamp is a property of this particular save, not a reason to
    // rewrite a multi-megabyte profile on every keystroke.
    const meta = JSON.stringify([payload.version || '1.0', payload.archivesVersion, payload.userId, payload.extras || {}]);
    frames.set(payload, {reference, data, meta});
    last = {reference, sequence, changed, userId:raw.userId, currentUser:raw.currentUser, data, payload};
    return {payload, reference};
  };
}

function splitRows(rows) {
  const grouped = new Map();
  for (const item of rows) {
    if (!item?.userId) continue;
    if (!grouped.has(item.userId)) grouped.set(item.userId, []);
    grouped.get(item.userId).push(item);
  }
  return grouped;
}

// Call only through createAutosaveQueue. A comparison must be against the last
// successful disk write, never the last IPC message (which may be coalesced).
function createMirrorWriter(files, {checkOwner, writeProfiles, writeRows}) {
  const {isDeepStrictEqual} = require('node:util');
  let committed, generation = 0;
  async function write(payload) {
    const before = committed, frame = frames.get(payload), epoch = generation;
    // A failure after any individual replacement must make the next save full.
    committed = undefined;
    const data = payload?.data;
    if (!Array.isArray(data?.users)) throw Error('本地镜像缺少用户资料。');
    const incremental = frame && frame.reference === before?.frame.reference && frame.meta === before.frame.meta;
    const owners = new Set(data.users.map(user => user.id).filter(Boolean));
    const groups = new Map();
    for (const key of files) {
      const same = incremental && frame.data[key] === before.frame.data[key];
      const rows = same ? before.groups.get(key) : splitRows(Array.isArray(data[key]) ? data[key] : []);
      groups.set(key, rows);
      for (const id of rows.keys()) owners.add(id);
    }
    for (const id of owners) checkOwner(id);
    if (!incremental) {
      await writeProfiles(data.users, {
        version:payload.version || '1.0', archivesVersion:payload.archivesVersion,
        timestamp:payload.timestamp || new Date().toISOString(), userId:payload.userId || null,
        currentUser:payload.currentUser || null, extras:payload.extras || {},
      });
    }
    for (const owner of owners) {
      for (const [key, rows] of groups) {
        const items = rows.get(owner) || [];
        if (incremental && before.owners.has(owner)) {
          const old = before.groups.get(key);
          if (old === rows || isDeepStrictEqual(old.get(owner) || [], items)) continue;
        }
        await writeRows(owner, key, items);
      }
    }
    if (frame && generation === epoch) committed = {frame, groups, owners};
  }
  write.invalidate = () => { generation++; committed = undefined; };
  return write;
}

module.exports = {createAutosaveQueue, decodeBackgroundSnapshot, createMirrorDecoder, createMirrorWriter};
