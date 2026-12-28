'use strict';
// No network, no release API and no private-key file path. Signing reads stdin locally.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {buildPayload}=require('./feed.cjs');
const {newer,verifyEnvelope}=require('../desktop/electron/updates/client.cjs');
const {version}=require('../desktop/package.json');
const pins=path.join(__dirname,'../desktop/electron/updates');
const raw='housekeeper-updates.payload.json',pending='SHA256SUMS.pending.txt';
const targets=['win32-x64','darwin-arm64','darwin-x64','linux-x64'];
const prefix='Housekeeper-'+version+'-';
const extras=['Windows-x64.exe','macOS-arm64.dmg','macOS-x64.dmg','Luna-Linux-x64.zip','source.zip']
  .map(x=>prefix+x).concat(['Card-Offers-2.'+version+'.zip','Card-Offers-2.'+version+'-source.zip']);
function files(dir){
  return fs.readdirSync(dir).sort().map(name=>{
    const s=fs.lstatSync(path.join(dir,name));
    assert(s.isFile()&&s.nlink===1&&s.size>0&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name),'Unexpected staging entry');
    return name;
  });
}
function digest(dir,name){
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex');
}
function sums(dir,names){
  return [...names].sort().map(n=>digest(dir,n)+'  '+n+'\n').join('');
}
function inventory(dir,payload,checking){
  const m=JSON.parse(payload);
  assert.equal(m.version,version);
  assert.deepEqual(Object.keys(m.assets).sort(),[...targets].sort());
  assert.equal(m.app,'app.yu.housekeeper');
  assert.equal(m.format,1);
  assert.deepEqual(m.schema,{min:1,max:1});
  for(const language of ['zh','en'])assert(m.notes[language].trim()&&m.notes[language].length<=16000);
  const expected=new Map();
  for(const t of targets){
    const a=m.assets[t],p=a.patch;
    assert.equal(a.name,prefix+t+(t==='linux-x64'?'.tar.gz':'.zip'));
    expected.set(a.name,a);
    if(p){
      assert(newer(version,p.from)&&p.size<a.size&&/^[a-f0-9]{64}$/.test(p.base));
      assert.equal(p.name,prefix+t+'-from-'+p.from+'.hkp');
      expected.set(p.name,p);
    }
  }
  const names=[...extras,...expected.keys()];
  assert.deepEqual(files(dir),[...names,raw,...(checking?[pending]:[])].sort());
  for(const [name,a] of expected){
    assert.equal(fs.statSync(path.join(dir,name)).size,a.size);
    assert.equal(digest(dir,name),a.sha256);
  }
  return names;
}
function main(){
  const [action,input,other]=process.argv.slice(2);
  assert(input&&other&&['prepare','sign'].includes(action),'Use prepare ASSETS PREVIOUS or sign HANDOFF NEW_OUTPUT');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pins,'signers.json'))),{mode:'community'});
  const key=crypto.createPublicKey(fs.readFileSync(path.join(pins,'public.pem')));
  assert.equal(key.asymmetricKeyType,'ed25519');
  const dir=fs.realpathSync.native(input);
  const put=(folder,name,data)=>fs.writeFileSync(path.join(folder,name),data,{flag:'wx'});
  if(action==='prepare'){
    assert(process.env.HK_UPDATE_MODE==='community'&&!process.env.HK_UPDATE_PRIVATE_KEY,'Expected community staging without a private key');
    const zh=process.env.HK_UPDATE_NOTES_ZH||'个人管家 '+version+' 更新。请在 GitHub 发布页查看完整变更。';
    const en=process.env.HK_UPDATE_NOTES_EN||'Housekeeper '+version+' update. See the GitHub release for details.';
    const payload=buildPayload(dir,dir,other,version,{zh,en});
    put(dir,raw,payload);
    const names=inventory(dir,payload,false);
    put(dir,pending,sums(dir,[...names,raw]));
    console.log('Unsigned handoff only',version);
    return;
  }
  assert(!process.env.GITHUB_ACTIONS,'Sign only on a trusted local machine');
  const dest=path.resolve(other);
  assert(!fs.existsSync(dest)&&!dest.startsWith(dir+path.sep),'Use a new, separate output directory');
  files(dir);
  const payload=fs.readFileSync(path.join(dir,raw));
  const names=inventory(dir,payload,true);
  const before=sums(dir,[...names,raw]);
  assert.equal(before,fs.readFileSync(path.join(dir,pending),'utf8'),'Handoff changed');
  const privateKey=crypto.createPrivateKey(fs.readFileSync(0));
  assert(privateKey.asymmetricKeyType==='ed25519'&&crypto.createPublicKey(privateKey).equals(key),'Wrong offline signer');
  const envelope={payload:payload.toString('base64'),signature:crypto.sign(null,payload,privateKey).toString('base64')};
  for(const target of targets)verifyEnvelope(envelope,target);
  const temp=fs.mkdtempSync(dest+'.staging-');
  try{
    for(const name of names)fs.copyFileSync(path.join(dir,name),path.join(temp,name),fs.constants.COPYFILE_EXCL);
    assert.equal(sums(temp,names),before.split('\n').filter(x=>!x.endsWith('  '+raw)).join('\n'));
    put(temp,'housekeeper-updates.json',JSON.stringify(envelope));
    const hashes=Buffer.from(sums(temp,files(temp)));
    const signature=crypto.sign(null,hashes,privateKey);
    assert(crypto.verify(null,hashes,key,signature));
    put(temp,'SHA256SUMS.txt',hashes);
    put(temp,'SHA256SUMS.txt.sig',signature);
    fs.renameSync(temp,dest);
  }catch(e){fs.rmSync(temp,{recursive:true,force:true});throw e;}
  console.log('Signed and verified locally',version);
}
if(require.main===module)main();
