'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {newer,version}=require('./version.cjs');
test('strict monotonic desktop and browser versions',()=>{
  assert.equal(newer('1.0.10','1.0.9'),true);
  assert.equal(newer('1.0.6','1.0.6'),false);
  for (const invalid of ['01.0.6','0.0.0','1.2.3-beta','1.2.65536','1/2/3']) assert.throws(()=>version(invalid));
});
test('isolated release staging, four-target signature, incremental assets and mismatched key rejection',t=>{
  const base=fs.realpathSync.native(os.tmpdir());
  const tmp=fs.mkdtempSync(path.join(base,'hk-release-'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync.native(tmp)),base);
    assert(/^hk-release-\w+$/.test(path.basename(tmp)));
    fs.rmSync(tmp,{recursive:true,force:true});
  });
  const resolve=f=>path.join(tmp,f);
  const json=f=>JSON.parse(fs.readFileSync(resolve(f),'utf8'));
  for (const item of ['desktop/package.json','desktop/package-lock.json','desktop/scripts/installer/Readme.txt',
    'desktop/distribution/开始使用.txt','desktop/distribution/ReadMe-mac.txt','luna/README.md','extension',
    'release/version.cjs','release/extension.cjs','release/feed.cjs','release/checksums.cjs','desktop/electron/updates/client.cjs','desktop/electron/updates/delta.cjs']){
    fs.cpSync(path.resolve(__dirname,'..',item),resolve(item),{recursive:true});
  }
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const env={HK_UPDATE_PUBLIC_KEY:publicKey.export({format:'pem',type:'spki'}),
    HK_UPDATE_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'}),
    HK_APPLE_TEAM_ID:'SAMPLE0123',HK_WINDOWS_THUMBPRINT:'A'.repeat(40),
    HK_UPDATE_NOTES_ZH:'模拟更新',HK_UPDATE_NOTES_EN:'Synthetic update'};
  for(const k of ['PATH','SystemRoot','WINDIR','TEMP','TMP'])if(process.env[k])env[k]=process.env[k];
  function run(args,fail=false){
    const res=spawnSync(process.execPath,args,{env,cwd:tmp,windowsHide:true,encoding:'utf8'});
    assert.equal(res.status,fail?1:0,res.stderr);
  }
  const old=json('desktop/package.json').version,parts=old.split('.').map(Number);
  parts[2]++;
  const next=parts.join('.');
  run(['release/version.cjs',next]);
  run(['release/version.cjs',old],true);
  run(['release/version.cjs','--sync']);
  assert.equal(json('desktop/package-lock.json').packages[''].version,next);
  assert.equal(json('desktop/package.json').version,next);
  run(['release/extension.cjs','addon']);
  const addon=json('addon/manifest.json');
  assert.equal(addon.version,'2.'+next);
  assert.deepEqual(addon.permissions,json('extension/manifest.json').permissions);
  run(['release/version.cjs','--pin']);
  assert.deepEqual(json('desktop/electron/updates/signers.json'),{windows:env.HK_WINDOWS_THUMBPRINT,mac:env.HK_APPLE_TEAM_ID});
  fs.mkdirSync(resolve('assets'));fs.mkdirSync(resolve('old'));
  const targets=['win32-x64.zip','darwin-x64.zip','darwin-arm64.zip','linux-x64.tar.gz'];
  for(const target of targets){
    const fixture=crypto.randomBytes(512*1024);
    fs.writeFileSync(resolve('old/Housekeeper-'+old+'-'+target),fixture);
    fs.writeFileSync(resolve('assets/Housekeeper-'+next+'-'+target),Buffer.concat([fixture,Buffer.from('sample')]));
  }
  const feed=['release/feed.cjs','assets','new','old'];
  run(feed);
  const m=json('new/housekeeper-updates.json');
  assert(crypto.verify(null,Buffer.from(m.payload,'base64'),publicKey,Buffer.from(m.signature,'base64')));
  const payload=JSON.parse(Buffer.from(m.payload,'base64'));
  const sums=Buffer.from('a'.repeat(64)+'  file.zip\n');
  fs.writeFileSync(resolve('new/SHA256SUMS.txt'),sums);
  run(['release/checksums.cjs','new']);
  assert(crypto.verify(null,sums,publicKey,fs.readFileSync(resolve('new/SHA256SUMS.txt.sig'))));
  assert.equal(payload.version,next);
  assert.equal(Object.values(payload.assets).length,4);
  for(const item of Object.values(payload.assets)){
    assert.equal(item.patch.from,old);
    assert(item.patch.size<item.size);
    assert.equal(item.patch.sha256,crypto.createHash('sha256').update(fs.readFileSync(resolve('new/'+item.patch.name))).digest('hex'));
  }
  env.HK_UPDATE_PRIVATE_KEY=crypto.generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
  run(feed,true);
});
