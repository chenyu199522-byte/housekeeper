'use strict';
// Keep the pinned lockfile, packaged notices, and published extension in sync.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, content) => fs.writeFileSync(path.join(root, file), content);
function version(value) {
  assert.match(value, /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/);
  assert(value.split('.').every(n => Number(n) <= 65535) && value !== '0.0.0');
  return value;
}
function newer(value, old) {
  const a = version(value).split('.').map(Number), b = version(old).split('.').map(Number);
  return (a[0]-b[0] || a[1]-b[1] || a[2]-b[2]) > 0;
}
function synchronize(value, bump) {
  const old = JSON.parse(read('desktop/package.json')).version;
  if (bump) {
    assert(newer(value, old), 'Expected a newer stable version');
    write('desktop/package.json', read('desktop/package.json').replace('"version": "'+old+'"','"version": "'+value+'"'));
    assert.equal(JSON.parse(read('desktop/package.json')).version, value);
  }
  const lock = JSON.parse(read('desktop/package-lock.json'));
  lock.version = lock.packages[''].version = value;
  write('desktop/package-lock.json', JSON.stringify(lock,null,2)+'\n');
  for (const file of ['desktop/scripts/installer/Readme.txt', 'desktop/distribution/开始使用.txt', 'desktop/distribution/ReadMe-mac.txt']) {
    write(file, read(file).replace(/(Housekeeper |个人管家 )\d+\.\d+\.\d+/g, (_, name) => name+value));
  }
  if (!bump) {
    write('luna/README.md',read('luna/README.md').replace(/(Housekeeper Luna · |Luna |releases\/tag\/v)\d+\.\d+\.\d+/g,(_, name) => name+value));
  }
}
function trust(env) {
  const mode=env.HK_UPDATE_MODE || 'platform';
  assert(['platform','community'].includes(mode),'Unknown release signing mode');
  const windows = env.HK_WINDOWS_THUMBPRINT, mac = env.HK_APPLE_TEAM_ID;
  if(mode==='platform'){
    assert.match(windows, /^[0-9A-F]{40}$/);
    assert.match(mac, /^[0-9A-Z]{10}$/);
  }
  const publicKey = env.HK_UPDATE_PUBLIC_KEY?.trim() || '';
  assert(/^-----BEGIN PUBLIC KEY-----[\n\rA-Za-z0-9+/=]+-----END PUBLIC KEY-----$/.test(publicKey),'Missing or malformed release public key');
  const key = crypto.createPublicKey(publicKey);
  assert.equal(key.asymmetricKeyType,'ed25519');
  return {pem:key.export({type:'spki',format:'pem'}),signers:mode==='community'?{mode}:{windows,mac}};
}
function pin(env) {
  const {pem,signers}=trust(env);
  const base = 'desktop/electron/updates/';
  write(base+'public.pem',pem);
  write(base+'signers.json',JSON.stringify(signers)+'\n');
}
if (require.main===module) {
  const cmd=process.argv[2], current=version(JSON.parse(read('desktop/package.json')).version);
  if (cmd==='--sync') synchronize(current,false);
  else if (cmd==='--pin') pin(process.env);
  else if (cmd==='--newer') assert(newer(current,process.argv[3]), 'Stable version must increase');
  else if (cmd) synchronize(version(cmd),true);
  console.log(cmd && !cmd.startsWith('--') ? cmd : current);
}
module.exports={version,newer,pin,trust};
