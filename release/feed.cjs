'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {makePatch}=require('../desktop/electron/updates/delta.cjs');
const {newer,verifyEnvelope}=require('../desktop/electron/updates/client.cjs');
const describe=(name,b)=>({name,size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')});
function buildPayload(input,out,previous,version,notes){
  if(!notes.zh?.trim()||!notes.en?.trim())throw Error('Missing bilingual release notes');
  fs.mkdirSync(out,{recursive:true});
  const assets={};
  for(const target of ['win32-x64','darwin-arm64','darwin-x64','linux-x64','linux-arm64']){
    const suffix='-'+target+(target.startsWith('linux-')?'.tar.gz':'.zip');
    const name='Housekeeper-'+version+suffix,file=path.join(input,name);
    if(!fs.existsSync(file))continue;
    const next=fs.readFileSync(file);
    const a=assets[target]=describe(name,next);
    if(!previous||!fs.existsSync(previous))continue;
    const older=fs.readdirSync(previous).filter(x=>x.startsWith('Housekeeper-')&&x.endsWith(suffix))
      .map(x=>x.slice('Housekeeper-'.length,-suffix.length)).filter(x=>newer(version,x)).sort((a,b)=>newer(a,b)?-1:1)[0];
    if(!older)continue;
    const old=fs.readFileSync(path.join(previous,'Housekeeper-'+older+suffix));
    const patch=makePatch(old,next);
    if(patch.length<next.length*0.95){
      const filename='Housekeeper-'+version+'-'+target+'-from-'+older+'.hkp';
      a.patch={...describe(filename,patch),from:older,base:describe('',old).sha256};
      fs.writeFileSync(path.join(out,filename),patch);
    }
  }
  if(!Object.keys(assets).length)throw Error('Missing archives');
  return Buffer.from(JSON.stringify({format:1,app:'app.yu.housekeeper',version,schema:{min:1,max:1},notes,assets}));
}
function feed(input,out,previous,version,key,notes){
  const payload=buildPayload(input,out,previous,version,notes);
  const envelope={payload:payload.toString('base64'),signature:crypto.sign(null,payload,key).toString('base64')};
  return envelope;
}
if(require.main===module){
  const [input,out,previous]=process.argv.slice(2);
  const {HK_UPDATE_PRIVATE_KEY,HK_UPDATE_NOTES_ZH:zh,HK_UPDATE_NOTES_EN:en}=process.env;
  const envelope=feed(input,out,previous,require('../desktop/package.json').version,HK_UPDATE_PRIVATE_KEY,{zh,en});
  for(const t of ['win32-x64','darwin-x64','darwin-arm64','linux-x64'])verifyEnvelope(envelope,t);
  fs.writeFileSync(path.join(out,'housekeeper-updates.json'),JSON.stringify(envelope));
}
module.exports={feed,buildPayload};
