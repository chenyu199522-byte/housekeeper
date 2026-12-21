'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {PackError,parsePack,metadata,isKey,check,MAX_BYTES}=require('./format.cjs');

async function readFile(file,limit){
  const stat=await fs.lstat(file);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size>0 && stat.size<=limit,'文件不可读或超过允许的大小。');
  const h=await fs.open(file,'r');
  try{
    const b=Buffer.alloc(stat.size);
    let pos=0;
    while(pos<b.length){
      const {bytesRead}=await h.read(b,pos,b.length-pos,pos);
      check(bytesRead>0,'文件不完整。');
      pos+=bytesRead;
    }
    check((await h.stat()).size===pos,'读取时文件发生变化，请重试。');
    return b;
  }finally{await h.close()}
}
async function writeAtomic(file,body){
  const temp=file+'.'+randomUUID()+'.tmp';
  const h=await fs.open(temp,'wx',0o600);
  try{
    try{await h.writeFile(body,'utf8');await h.sync()}finally{await h.close()}
    await fs.rename(temp,file);
  }finally{await fs.unlink(temp).catch(()=>{})}
}
function createLibrary(serviceRoot){
  // Nothing under the executable directory, renderer cache or ledger.
  const dir=path.join(serviceRoot,'artwork-packs');
  const index=path.join(dir,'library.json');
  const file=key=>{
    check(isKey(key),'无效的素材包标识。');
    return path.join(dir,key+'.hkassets');
  };
  async function safeDir(create=false){
    if(create)await fs.mkdir(dir,{recursive:true,mode:0o700});
    const st=await fs.lstat(dir);
    check(st.isDirectory()&&!st.isSymbolicLink(),'素材目录不可用。');
  }
  async function read(){
    try{
      await safeDir();
      const state=JSON.parse((await readFile(index,128*1024)).toString('utf8'));
      check(state?.schemaVersion===1 && Array.isArray(state.packs) && state.packs.length<=32,'素材目录版本不兼容。');
      const packs=state.packs.map(p=>{
        const meta=metadata(p);
        check(isKey(p.key)&&Number.isInteger(p.count)&&p.count>0&&p.count<=256,'素材包清单损坏。');
        return {...meta,key:p.key,count:p.count};
      });
      check((state.active===null||packs.some(p=>p.key===state.active))&&new Set(packs.map(p=>p.key)).size===packs.length,'素材包索引损坏。');
      return {schemaVersion:1,packs,active:state.active};
    }catch(error){
      if(error?.code==='ENOENT')return {schemaVersion:1,packs:[],active:null};
      throw new PackError('无法读取素材包清单，暂用默认图案。原文件已保留。');
    }
  }
  async function load(key,state){
    const match=(state??await read()).packs.find(p=>p.key===key);
    check(match,'未找到素材包。');
    const pack=parsePack(await readFile(file(key),MAX_BYTES));
    check(pack.info.key===key && ['name','version','id','count'].every(k=>pack.info[k]===match[k]),'素材包内容已变化，请重新导入。');
    return pack;
  }
  async function status(){
    const state=await read();
    if(!state.active)return {...state,assets:{}};
    try{return {...state,assets:(await load(state.active,state)).assets}}
    catch{return {...state,active:null,assets:{},warning:'当前素材文件损坏或缺失，已使用默认图案。可以重新导入原文件。'}}
  }
  function compatible(state,info){
    const duplicate=state.packs.find(p=>p.id===info.id && p.version===info.version);
    check(!duplicate || duplicate.key===info.key,'同名同版本的内容不同，请提高素材包版本号。');
    check(duplicate || state.packs.length<32,'最多可保留 32 个版本，请先移除不使用的版本。');
    return !!duplicate;
  }
  async function preview(source){
    check(typeof source==='string' && path.isAbsolute(source) && path.extname(source).toLowerCase()==='.hkassets','请选择 .hkassets 文件。');
    const pack=parsePack(await readFile(source,MAX_BYTES));
    compatible(await read(),pack.info);
    return pack;
  }
  async function commit(pack,checkAccess){
    checkAccess();
    const state=await read();
    const known=compatible(state,pack.info);
    await safeDir(true);
    checkAccess();
    const key=pack.info.key;
    let valid=false;
    if(known)try{await load(key,state);valid=true}catch{/* Restore exact bytes only. */}
    if(!valid){
      await writeAtomic(file(key),pack.body);
      const actual=parsePack(await readFile(file(key),MAX_BYTES));
      check(actual.info.key===key,'保存校验失败，原有设置已保留。');
    }
    if(!known)state.packs.unshift(pack.info);
    if(state.active!==key){
      state.active=key;
      checkAccess();
      await writeAtomic(index,JSON.stringify(state));
    }
    return {...state,assets:pack.assets};
  }
  async function defaults(checkAccess){
    const state=await read();
    if(state.active!==null){
      state.active=null;
      checkAccess();
      await writeAtomic(index,JSON.stringify(state));
    }
    return {...state,assets:{}};
  }
  async function remove(key,checkAccess){
    const state=await read();
    check(state.packs.some(p=>p.key===key),'找不到该版本。');
    if(state.active===key){
      try{await load(key,state)}catch{state.active=null}
      check(!state.active,'请先切换到其他素材包或使用默认图案。');
    }
    state.packs=state.packs.filter(p=>p.key!==key);
    checkAccess();
    await writeAtomic(index,JSON.stringify(state));
    let warning;
    try{await fs.unlink(file(key))}catch(e){if(e?.code!=='ENOENT')warning='已从列表移除，磁盘上的文件仍被占用。'}
    const next=await status();
    return warning?{...next,warning}:next;
  }
  return {status,preview,commit,defaults,load,remove};
}
module.exports={createLibrary};

