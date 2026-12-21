const path = require('node:path');
const {pathToFileURL} = require('node:url');

function localFileName(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 ||
      /[<>:"/\\|?*\u0000-\u001f]|[. ]$/.test(value) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) {
    throw new Error('本地文件名无效。');
  }
  return value;
}

function externalTarget(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.username || url.password) return;
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') return url.href;
  } catch { /* Unrecognized targets stay closed. */ }
}

function desktopPolicy(rendererPath, devUrl) {
  const local = pathToFileURL(rendererPath);
  const dev = devUrl ? new URL(devUrl) : null;
  // Tests can load this same built document with a file URL.
  if (dev && dev.href !== local.href && (!['http:', 'https:'].includes(dev.protocol) ||
      !['localhost','127.0.0.1','[::1]'].includes(dev.hostname) || dev.username || dev.password)) {
    throw new Error('仅支持本机开发服务器。');
  }
  const trusted = value => {
    try {
      const url = new URL(value);
      if (dev && dev.protocol !== 'file:') return url.origin === dev.origin;
      url.hash = '';
      url.search = '';
      return url.href === local.href;
    } catch { return false; }
  };
  function protect(native, getWindow) {
    return {
      handle(channel, handler) {
        native.handle(channel, (event, ...args) => {
          const win = getWindow();
          if (!win || win.isDestroyed() || event.sender !== win.webContents || !event.senderFrame ||
              event.senderFrame !== win.webContents.mainFrame || !trusted(event.senderFrame.url)) {
            throw new Error('请求来源无效。');
          }
          return handler(event, ...args);
        });
      },
      removeHandler: name => native.removeHandler(name),
    };
  }
  return { trusted, protect };
}

// Keep structured diagnostics only. Error text, URLs, stack strings and arbitrary
// renderer objects can all contain private form, account or assistant content.
const rendererTypes = new Set(['console-message','console.error','error','unhandledrejection']);
function diagnostic(entry) {
  const renderer = entry.source === 'renderer';
  const type = renderer && !rendererTypes.has(entry.type) ? 'renderer-error' : entry.type;
  const result = {source:renderer?'renderer':'main',type};
  const code=entry.error?.code;
  if (!renderer && typeof code === 'string' && /^E[A-Z0-9_]{1,40}$/.test(code)) result.code=code;
  const reason=entry.details?.reason;
  if (typeof reason==='string' && ['abnormal-exit','crashed','killed','oom','launch-failed','integrity-failure'].includes(reason))
    result.reason=reason;
  for (const k of ['level','line','lineno','colno']) if (Number.isSafeInteger(entry[k])) result[k]=entry[k];
  return result;
}

// A retention action may only consume a file that was actually enumerated.
// Moving or replacing a backup invalidates its selection.
function backupSelection() {
  const listed=new Map();
  const fingerprint=stat=>[stat.dev,stat.ino,stat.ctimeMs,stat.mtimeMs,stat.size].join('/');
  return {
    begin() {listed.clear();},
    remember(file,stat) {
      if (stat.isFile() && /^katanos-backup-[\w.-]+\.json$/.test(path.basename(file))) listed.set(file,fingerprint(stat));
    },
    matches(file,stat) {return stat.isFile() && listed.get(file)===fingerprint(stat);},
    consume(file,stat) {
      const previous=listed.get(file);
      listed.delete(file);
      return !!previous && stat.isFile() && fingerprint(stat)===previous;
    },
  };
}

module.exports = {localFileName, desktopPolicy, externalTarget, diagnostic, backupSelection};
