const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

function createDemoProfile() {
  const base = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(base,'housekeeper-demo-'));
  const identity = fs.lstatSync(root,{bigint:true});
  const token=crypto.randomBytes(24).toString('hex');
  const marker=path.join(root,'.demo-'+token);
  fs.writeFileSync(marker,'',{flag:'wx'});
  // The closer owns exactly the directory this call created. Never consume a
  // path from the renderer, argv, a previous run or a directory scan.
  function owned() {
    const resolved = fs.realpathSync.native(root);
    const now = fs.lstatSync(root,{bigint:true});
    return resolved===root && path.dirname(resolved)===base &&
      /^housekeeper-demo-[a-zA-Z0-9]{6}$/.test(path.basename(resolved)) &&
      now.isDirectory() && !now.isSymbolicLink() && now.dev===identity.dev && now.ino===identity.ino &&
      fs.lstatSync(marker).isFile();
  }
  if (!owned()) throw new Error('体验资料目录校验失败。');
  let removed = false;
  return {root,reservation:path.basename(root).slice(-6)+':'+token,cleanup() {
    if (removed) return true;
    try {
      if (!owned()) return false;
      fs.rmSync(root,{recursive:true,force:false,maxRetries:3,retryDelay:60});
      removed=true;
    } catch { return false; }
    return true;
  }};
}

// A child may use a brand-new reservation made by its launcher. There is no
// path argument, no directory lookup by prefix and no child-side deletion of
// a reserved folder. The parent alone owns the corresponding cleanup closure.
function claimReservation(reservation) {
  if (typeof reservation!=='string' || !/^[a-zA-Z0-9]{6}:[a-f0-9]{48}$/.test(reservation))
    throw new Error('体验资料凭据无效。');
  const [suffix,token]=reservation.split(':');
  const base=fs.realpathSync.native(os.tmpdir());
  const root=path.join(base,'housekeeper-demo-'+suffix);
  if (fs.realpathSync.native(root)!==root || !fs.lstatSync(root).isDirectory() ||
      fs.readdirSync(root).length!==1 || !fs.lstatSync(path.join(root,'.demo-'+token)).isFile())
    throw new Error('体验资料目录无效或已有内容。');
  fs.writeFileSync(path.join(root,'.started'),'',{flag:'wx'});
  return {root};
}

const scheme='hk-demo';
const origin='hk-demo://app';
const entry=origin+'/index.html';
const contentPolicy=[
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "font-src 'self' data:", "media-src 'self' blob: data:",
  "connect-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'none'",
  "object-src 'none'", "frame-ancestors 'none'",
].join('; ');
const types = {
  '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.ico':'image/x-icon',
  '.woff2':'font/woff2','.ttf':'font/ttf','.mp3':'audio/mpeg','.json':'application/json',
};
function resource(url) {
  if (typeof url!=='string' || !url.startsWith(origin+'/')) return;
  // No external filesystem mapping and no decoded or alternate path syntax.
  const name = url.slice(origin.length+1).split(/[?#]/,1)[0];
  if (name!=='index.html' && !/^(?:assets|fonts|finance-icons|subscription-icons|transaction-icons)\/[\w.-]+$/.test(name)) return;
  const mime = types[path.extname(name)];
  if (!mime || (name!=='index.html' && name.endsWith('.html'))) return;
  return {name,mime};
}

async function serveResource(request) {
  const target=resource(request.url);
  if (!target || request.method!=='GET') return new Response(null,{status:403});
  const dist=path.resolve(__dirname,'../dist');
  try {
    // Electron's fs understands app.asar. Resolve symlinks as well for the
    // unpackaged build; do not serve anything outside the built renderer.
    const base=await fs.promises.realpath(dist);
    const file=await fs.promises.realpath(path.join(dist,target.name));
    if (file!==path.join(base,target.name)) return new Response(null,{status:403});
    return new Response(await fs.promises.readFile(file),{headers:{
      'Content-Type':target.mime,'Content-Security-Policy':contentPolicy,
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store',
      'Permissions-Policy':'microphone=(), camera=(), geolocation=(), display-capture=(), usb=(), payment=()',
    }});
  } catch { return new Response(null,{status:404}); }
}

// Private, process-lifetime receipts. These names are opaque Map keys; neither
// the backup payload nor a supplied filename is ever passed to filesystem APIs.
function memoryBackups() {
  const entries=new Map();
  const hash = text => crypto.createHash('sha256').update(text).digest('hex');
  let snapshot;
  return {
    saveSnapshot(payload) {
      snapshot=JSON.stringify(payload);
      if (!snapshot) throw new Error('体验资料未保存。');
      return {path:'memory://demo/current'};
    },
    backup(input) {
      const data=input?.payload;
      if (typeof input?.key!=='string' || !/^[a-f0-9]{64}$/.test(input.key) || data?.scope!=='all' ||
        typeof data.currentUser?.id!=='string' || !data.currentUser.id ||
        !Array.isArray(data.data?.users) || !data.data.users.some(u=>u?.id===data.currentUser.id))
        throw new Error('体验资料与本次保存请求不匹配。');
      const text=JSON.stringify(data);
      const fileName='before-'+input.key+'-'+crypto.randomUUID()+'.json';
      const digest=hash(text);
      entries.set(fileName,text);
      return {fileName,digest};
    },
    undoRow(input) {
      const text=entries.get(input?.fileName);
      if (!text || input.digest!==hash(text) || typeof input.id!=='string' || !input.id ||
          !['todos','checklists','journal','books','habits'].includes(input.collection))
        throw new Error('体验撤销凭据无效。');
      const saved=JSON.parse(text);
      if (input.userId!==saved.currentUser?.id || !Array.isArray(saved.data[input.collection]))
        throw new Error('体验资料已切换或记录不存在。');
      const rows=saved.data[input.collection].filter(row=>row.userId===input.userId && row.id===input.id);
      if (rows.length>1) throw new Error('原记录不唯一。');
      return rows[0]??null;
    },
  };
}

module.exports={scheme,entry,resource,serveResource,createDemoProfile,claimReservation,memoryBackups};
