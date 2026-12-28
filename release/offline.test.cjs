'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
test('community handoff requires local signing and rejects mismatched or modified inputs',t=>{
  const base=fs.realpathSync.native(os.tmpdir());
  const tmp=fs.mkdtempSync(path.join(base,'hk-offline-'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync.native(tmp)),base);
    assert(/^hk-offline-\w+$/.test(path.basename(tmp)));
    fs.rmSync(tmp,{recursive:true,force:true});
  });
  const file=name=>path.join(tmp,name);
  const write=(n,b)=>fs.writeFileSync(file(n),b);
  const read=n=>fs.readFileSync(file(n));
  for(const n of ['release/offline.cjs','release/feed.cjs','desktop/electron/updates/client.cjs','desktop/electron/updates/delta.cjs']){
    fs.cpSync(path.resolve(__dirname,'..',n),file(n));
  }
  write('desktop/package.json','{"version":"1.0.8"}');
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const pem=k=>k.export({format:'pem',type:'pkcs8'});
  write('desktop/electron/updates/signers.json','{"mode":"community"}');
  write('desktop/electron/updates/public.pem',publicKey.export({format:'pem',type:'spki'}));
  for(const folder of ['assets','old'])fs.mkdirSync(file(folder));
  const prefix='Housekeeper-1.0.8-';
  for(const suffix of ['Windows-x64.exe','macOS-arm64.dmg','macOS-x64.dmg','Luna-Linux-x64.zip','source.zip']){
    write('assets/'+prefix+suffix,suffix);
  }
  for(const suffix of ['.zip','-source.zip'])write('assets/Card-Offers-2.1.0.8'+suffix,suffix);
  for(const name of ['win32-x64.zip','darwin-arm64.zip','darwin-x64.zip','linux-x64.tar.gz']){
    const old=crypto.randomBytes(512*1024);
    write('old/Housekeeper-1.0.7-'+name,old);
    write('assets/'+prefix+name,Buffer.concat([old,Buffer.from('update')]));
  }
  function run(action,fail,input,options={}){
    const env={HK_UPDATE_MODE:'community',...options};
    for(const k of ['SystemRoot','PATH','WINDIR','TEMP','TMP'])if(process.env[k])env[k]=process.env[k];
    const res=spawnSync(process.execPath,['release/offline.cjs',action,'assets',action==='sign'?'final':'old'],
      {cwd:tmp,env,encoding:'utf8',windowsHide:true,input});
    assert.equal(res.status,fail?1:0,res.stderr);
    if(fail)assert(!fs.existsSync(file('final')));
  }
  run('prepare',true,'',{HK_UPDATE_MODE:'platform'});
  run('prepare',false);
  const raw=read('assets/housekeeper-updates.payload.json');
  assert.equal(Object.values(JSON.parse(raw).assets).filter(a=>a.patch).length,4);
  assert(!fs.existsSync(file('assets/housekeeper-updates.json')));
  assert(!fs.existsSync(file('assets/SHA256SUMS.txt.sig')));
  run('sign',true,pem(privateKey),{GITHUB_ACTIONS:'true'});
  run('sign',true,pem(crypto.generateKeyPairSync('ed25519').privateKey));
  for(const name of [prefix+'Windows-x64.exe',prefix+'linux-x64.tar.gz','housekeeper-updates.payload.json']){
    const content=read('assets/'+name);
    write('assets/'+name,Buffer.concat([content,Buffer.from('X')]));
    run('sign',true,pem(privateKey));
    write('assets/'+name,content);
  }
  run('sign',false,pem(privateKey));
  const envelope=JSON.parse(read('final/housekeeper-updates.json'));
  assert(raw.equals(Buffer.from(envelope.payload,'base64')));
  assert(crypto.verify(null,raw,publicKey,Buffer.from(envelope.signature,'base64')));
  const sums=read('final/SHA256SUMS.txt');
  assert(crypto.verify(null,sums,publicKey,read('final/SHA256SUMS.txt.sig')));
  for(const line of sums.toString().trim().split('\n')){
    const [hash,name]=line.split('  ');
    assert.equal(hash,crypto.createHash('sha256').update(read('final/'+name)).digest('hex'));
  }
  assert(!fs.existsSync(file('final/housekeeper-updates.payload.json')));
  assert(!fs.existsSync(file('final/SHA256SUMS.pending.txt')));
});
