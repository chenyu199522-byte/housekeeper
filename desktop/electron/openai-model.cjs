// Shared by the assistant and the unified rewards service. Only cache the
// public model name of an accepted request, never the key or the request.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const DEFAULT_MODEL = 'gpt-4.1-mini';
const lifetime = 60 * 60 * 1000;
const eligible = name => typeof name === 'string' &&
  /^(?:gpt-\d|o\d)[\w.-]{0,94}$/.test(name) &&
  !/audio|embed|image|tts|transcri|realtime|moderation|search|codex|sk-/i.test(name);

async function discover(key, signal, fetcher) {
  let response;
  try {
    response = await fetcher('https://api.openai.com/v1/models', {
      method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + key },
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    });
  } catch { return; }
  if (response.status === 401 || response.status === 429) {
    const error = response.status === 401 ? 'API 授权失败，请检查密钥和权限。' : 'API 请求受限或额度不足，请稍后重试。';
    throw Object.assign(new Error(error), { status: response.status });
  }
  // A restricted key may have permission to generate but not to list models.
  if (!response.ok) return;
  const list = await response.json().catch(() => null);
  if (list?.has_more || !Array.isArray(list?.data)) return;
  const names = list.data.map(item => item?.id).filter(eligible);
  if (names.length === 1) return names[0];
}

function createProjectModels(directory) {
  const file = directory && path.join(directory, 'openai-model-hint.json');
  const pending = new Map();
  let current;
  if (file) {
    try {
      if (fs.statSync(file).size < 512) current = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { /* A missing or corrupt hint is a cold start. */ }
  }
  function persist(value) {
    current = value;
    if (!file) return;
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      if (!value) return fs.unlinkSync(file);
      fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // A read-only cache must never turn a successful answer into a failure.
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
  // Simultaneous requests may share discovery, never their prompts or replies.
  async function lookup(id, key, signal, fetcher) {
    let task = pending.get(id);
    if (!task) {
      const controller = new AbortController();
      task = { controller, readers: 0, result: discover(key, controller.signal, fetcher) };
      pending.set(id, task);
    }
    task.readers++;
    let cancel;
    try {
      if (!signal) return await task.result;
      const stopped = new Promise(resolve => {
        cancel = () => resolve(undefined);
        if (signal.aborted) cancel();
        else signal.addEventListener('abort', cancel, { once: true });
      });
      return await Promise.race([task.result, stopped]);
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      if (!--task.readers) {
        pending.delete(id);
        task.controller.abort();
      }
    }
  }
  return async function withProjectModel({ key, signal, fetcher, dailyDigest }, send) {
    signal?.throwIfAborted();
    const id = createHash('sha256').update('housekeeper-model:').update(key).digest('hex');
    const now = Date.now();
    const cached = current?.id === id && eligible(current.model) && Number.isSafeInteger(current.expires) &&
      current.expires > now && current.expires <= now + lifetime ? current.model : undefined;
    // The scheduled digest is limited to one request. It may reuse an existing
    // hint but must never discover, retry, or update settings in the background.
    if (dailyDigest) return send(cached || DEFAULT_MODEL);
    let model = cached || await lookup(id, key, signal, fetcher) || DEFAULT_MODEL;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        const answer = await send(model);
        signal?.throwIfAborted();
        if (cached !== model && answer) persist({ id, model, expires: Date.now() + lifetime });
        return answer;
      } catch (error) {
        if (signal?.aborted) throw error;
        if ((error.unavailable || error.status === 401) && current?.id === id && current.model === model)
          persist(undefined);
        // Only rotate on a precise 403/404 model_not_found for a cached model.
        // The cold path already queried the catalog once.
        if (!cached || attempt || !error.unavailable) throw error;
        const next = await lookup(id, key, signal, fetcher);
        if (!next || next === model) throw error;
        model = next;
      }
    }
  };
}

// Keep the hint outside profile collections, exports and cloud snapshots.
const directory = process.type === 'browser' ? require('electron').app.getPath('userData') : undefined;
module.exports = { DEFAULT_MODEL, createProjectModels, withProjectModel: createProjectModels(directory) };
