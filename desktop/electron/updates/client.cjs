'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {applyPatch}=require('./delta.cjs');
const root='https://github.com/chenyu199522-byte/housekeeper/releases';
const version=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const limit=1024**3;
function fail(code='trust'){throw Error(code);}
function newer(a,b){
  if(!version.test(a)||!version.test(b))fail('incompatible');
  const left=a.split('.'),right=b.split('.');
  for(let i=0;i<3;i++)if(+left[i]!==+right[i])return +left[i]>+right[i];
  return false;
}
function verifyEnvelope(envelope,target){
  const pem=path.join(__dirname,'public.pem');
  if(!fs.existsSync(pem))fail('unconfigured');
  let m;
  try{
    const {payload,signature}=envelope;
    const bytes=Buffer.from(payload,'base64');
    const key=crypto.createPublicKey(fs.readFileSync(pem));
    if(key.asymmetricKeyType!=='ed25519'||!crypto.verify(null,bytes,key,Buffer.from(signature,'base64')))fail();
    m=JSON.parse(bytes.toString('utf8'));
  }catch{fail();}
  if(m?.format!==1||m.app!=='app.yu.housekeeper'||typeof m.version!=='string'||!version.test(m.version)||
    ['zh','en'].some(k=>typeof m.notes?.[k]!=='string'||m.notes[k].length>16000))fail();
  if(!Number.isSafeInteger(m.schema?.min)||!Number.isSafeInteger(m.schema.max)||m.schema.min>1||m.schema.max<1)fail('incompatible');
  if(!/^(win32-x64|darwin-(x64|arm64)|linux-(x64|arm64))$/.test(target))fail('platform');
  const a=m.assets?.[target];
  if(!a)fail('platform');
  const valid=x=>Number.isSafeInteger(x.size)&&x.size>0&&x.size<=limit&&/^[0-9a-f]{64}$/.test(x.sha256);
  const prefix='Housekeeper-'+m.version+'-'+target;
  if(!valid(a)||a.name!==prefix+(target.startsWith('linux-')?'.tar.gz':'.zip'))fail();
  const p=a.patch;
  if(p&&(!valid(p)||p.size>=a.size||!newer(m.version,p.from)||!/^[a-f0-9]{64}$/.test(p.base)||
    p.name!==prefix+'-from-'+p.from+'.hkp'))fail();
  return m;
}
function atomic(file,object){
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try{
    fs.writeFileSync(tmp,JSON.stringify(object),{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
}
async function request(suffix,start,signal){
  let url=root+suffix;
  for(let n=0;n<6;n++){
    const res=await fetch(url,{redirect:'manual',signal,headers:{'Accept-Encoding':'identity',...(start?{Range:'bytes='+start+'-'}:{})}});
    if(![301,302,303,307,308].includes(res.status))return res;
    await res.body?.cancel();
    const next=new URL(res.headers.get('location'),url);
    if(next.protocol!=='https:'||next.username||next.password||next.port||
      !(next.origin==='https://github.com'&&next.href.startsWith(root+'/download/')||
      ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(next.hostname)))fail();
    url=next.href;
  }
  fail();
}
async function digest(file){
  const h=crypto.createHash('sha256');
  for await(const buf of fs.createReadStream(file))h.update(buf);
  return h.digest('hex');
}
async function validFile(file,asset){
  if(!fs.existsSync(file))return false;
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.nlink!==1)fail('storage');
  return s.size===asset.size&&await digest(file)===asset.sha256;
}
function space(dir,bytes){
  const s=fs.statfsSync(dir);
  if(s.bavail*s.bsize<bytes+32*1024**2)fail('storage');
}
function createClient({dir,current,target}){
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(fs.lstatSync(dir).isSymbolicLink())fail('storage');
  const index=path.join(dir,'release-'+target+'.json');
  const cached=()=>fs.existsSync(index)?verifyEnvelope(JSON.parse(fs.readFileSync(index,'utf8')),target):null;
  async function check(signal){
    if(!fs.existsSync(path.join(__dirname,'public.pem')))fail('unconfigured');
    const res=await request('/latest/download/housekeeper-updates.json',0,AbortSignal.any([AbortSignal.timeout(30000),...(signal?[signal]:[])]));
    if(res.status!==200)fail('network');
    let size=0;const chunks=[];
    for await(const data of res.body){if((size+=data.length)>256*1024)fail();chunks.push(data);}
    const envelope=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const m=verifyEnvelope(envelope,target);
    let old;
    try{old=cached();}catch{} // allow recovery from corrupt cached metadata
    if(old&&newer(old.version,m.version))fail();
    atomic(index,envelope);
    return m;
  }
  async function download(manifest,progress=()=>{},signal){
    const m=cached();
    if(!m||m.version!==manifest.version||!newer(m.version,current))fail();
    const a=m.assets[target];
    const fileFor=(v)=>path.join(dir,'Housekeeper-'+v+'-'+target+(target.startsWith('linux-')?'.tar.gz':'.zip'));
    const out=fileFor(m.version);
    if(await validFile(out,a)){progress(100);return out;}
    async function get(asset){
      const dest=path.join(dir,asset.name),part=dest+'.part';
      if(fs.existsSync(part)){
        const stat=fs.lstatSync(part);
        if(!stat.isFile()||stat.nlink!==1)fail('storage');
        if(stat.size>=asset.size){
          if(await validFile(part,asset)){fs.renameSync(part,dest);return dest;}
          fs.unlinkSync(part);
        }
      }
      let start=fs.existsSync(part)?fs.statSync(part).size:0;
      space(dir,asset.size-start);
      const abort=new AbortController();
      let timer;
      function refresh(){clearTimeout(timer);timer=setTimeout(()=>abort.abort(),90000);timer.unref();}
      refresh();
      try{
        const res=await request('/download/v'+m.version+'/'+asset.name,start,AbortSignal.any([abort.signal,...(signal?[signal]:[])]));
        if(res.status===200)start=0;
        else if(res.status!==206||!start||res.headers.get('content-range')!=='bytes '+start+'-'+(asset.size-1)+'/'+asset.size)fail('network');
        if(res.headers.has('content-length')&&Number(res.headers.get('content-length'))!==asset.size-start)fail();
        const fd=fs.openSync(part,start?'a':'w',0o600);
        try{
          for await(const b of res.body){
            refresh();
            if((start+=b.length)>asset.size)fail();
            if(fs.writeSync(fd,b)!==b.length)fail('storage');
            progress(Math.min(99,Math.floor(start*100/asset.size)));
          }
          fs.fsyncSync(fd);
        }finally{fs.closeSync(fd);}
        if(start!==asset.size)fail('network');
        if(!await validFile(part,asset)){fs.unlinkSync(part);fail();}
        fs.renameSync(part,dest);
        return dest;
      }finally{clearTimeout(timer);abort.abort();}
    }
    const p=a.patch,base=fileFor(current);
    if(p&&p.from===current&&fs.existsSync(base)&&await digest(base)===p.base){
      const tmp=out+'.building';
      try{
        fs.rmSync(tmp,{force:true});
        space(dir,a.size+p.size);
        const delta=await get(p);
        applyPatch(base,fs.readFileSync(delta),tmp,a.size);
        if(!await validFile(tmp,a))fail();
        fs.renameSync(tmp,out);progress(100);return out;
      }catch(e){
        if(signal?.aborted)throw e;
        progress(0);
      }finally{fs.rmSync(tmp,{force:true});}
    }
    const file=await get(a);
    progress(100);
    return file;
  }
  return {check,download,cached};
}
module.exports={createClient,newer,validFile,verifyEnvelope,atomic,space};
