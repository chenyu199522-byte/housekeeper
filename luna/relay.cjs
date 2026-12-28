'use strict';
// Explicit one-shot transport for signed v3 mirrors. Never opens an app database.
// The bridge secret and the Ed25519 private key never enter the transport.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomBytes}=require('node:crypto');
const {spawn}=require('node:child_process');
const {mirrorVerifier}=require(require('node:fs').existsSync(path.join(__dirname,'sync-files.cjs'))
  ?'./sync-files.cjs':'../desktop/electron/sync-files.cjs');

const CAP=128*1024*1024+4100;
const sha=b=>createHash('sha256').update(b).digest('hex');
const token=()=>randomBytes(16).toString('hex');
const temporary=/^\.hk-stage-[a-f0-9]{32}$/;
const object=/^hk1-([a-f0-9]{32})-(s|[rad][a-f0-9]{64})-([1-9]\d{0,15})-([a-f0-9]{64})\.hko$/;
const commands=['push','pull','review-push','review-pull','receipt-push','receipt-pull'];
const problems={
  usage:'Usage: node relay.cjs '+commands.join('|')+' --folder <absolute> --remote <absolute|name:folder> --scope finance|journal|all [--rclone <absolute>] < pairing.json',
  denied:'配对或加密内容校验失败 / Check credentials, scope and the encrypted object.',
  path:'请选相互独立、专用且已存在的目录 / Select separate, dedicated existing directories without links.',
  busy:'本端中转被锁定 / Another transfer or an abandoned .hk-relay.lock. See RELAY.md.',
  offline:'目录或中转不可用，恢复后重试 / Transport unavailable. Check access and retry.',
  drive:'需要已授权的专用 Drive 目录和 rclone / Specify an authorized private Drive folder and rclone executable.',
  conflict:'空间、版本或摘要冲突，已暂停 / Unexpected space, version or digest. Paused.',
  missing:'尚无已发布的签名镜像 / No signed snapshot yet. Publish a nonempty mirror first.',
};
class RelayError extends Error{
  constructor(code){super(problems[code]);this.code=code;}
}
function check(ok,code='conflict'){if(!ok)throw new RelayError(code);}
function options(args){
  const [action,...rest]=args;
  check(commands.includes(action)&&rest.length%2===0,'usage');
  const result={action};
  for(let i=0;i<rest.length;i+=2){
    const name=rest[i].slice(2);
    check(/^--(remote|folder|scope|rclone)$/.test(rest[i])&&!Object.hasOwn(result,name)&&rest[i+1],'usage');
    result[name]=rest[i+1];
  }
  check(result.remote&&result.folder&&['finance','journal','all'].includes(result.scope),'usage');
  return result;
}
async function directory(dir){
  check(path.isAbsolute(dir)&&path.parse(dir).root!==dir&&path.resolve(dir)===dir,'path');
  const info=await fs.lstat(dir);
  check(info.isDirectory()&&!info.isSymbolicLink()&&await fs.realpath(dir)===dir,'path');
  return dir;
}
const inside=(a,b)=>{
  const rel=path.relative(a,b);
  return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
};
async function localRead(file,limit,optional=false){
  let stat;
  try{stat=await fs.lstat(file);}catch(e){if(optional&&e.code==='ENOENT')return null;throw e;}
  check(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=limit);
  const bytes=await fs.readFile(file);
  check(bytes.length===stat.size);
  return bytes;
}
// Keep the staged file on the destination volume. An fsync precedes publication.
// Local mirror files need atomic publication. An immutable, hash-addressed
// transport object can also use an exclusive copy on a non-linkable mount.
// Readers check the complete digest before exposing any bytes to the mirror.
async function publish(file,bytes,replace,transport=false){
  const tmp=path.join(path.dirname(file),'.hk-stage-'+token());
  const handle=await fs.open(tmp,'wx',0o600);
  try{
    try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
    if(replace)await fs.rename(tmp,file);
    else try{await fs.link(tmp,file);}
    catch(e){
      if(!transport||!['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(e.code))throw e;
      await fs.copyFile(tmp,file,fs.constants.COPYFILE_EXCL);
    }
  }finally{await fs.unlink(tmp).catch(()=>{});}
}
async function localStore(remote,folder){
  const dir=await directory(remote);
  check(!inside(dir,folder)&&!inside(folder,dir),'path');
  return {
    list:async()=>fs.readdir(dir),
    get:(name,max)=>localRead(path.join(dir,name),max),
    put:(name,data)=>publish(path.join(dir,name),data,false,true),
  };
}

// No shell, inherited stdin, rclone overrides, interactive login, or forwarding
// of command diagnostics (which can contain account names and paths).
function invoke(binary,args,max,body){
  return new Promise((resolve,reject)=>{
    const env={};
    for(const key of ['HOME','USERPROFILE','APPDATA','XDG_CONFIG_HOME','WINDIR','SystemRoot','TMP','TEMP','TMPDIR'])
      if(process.env[key])env[key]=process.env[key];
    const child=spawn(binary,[...args,'--ask-password=false','--retries=1','--low-level-retries=2'],{
      env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore'],timeout:180000,
    });
    let length=0;
    const chunks=[];
    const fail=()=>reject(new RelayError('offline'));
    child.on('error',fail);
    child.stdin.on('error',fail);
    child.stdout.on('data',part=>{
      length+=part.length;
      if(length>max){child.kill();fail();}
      else chunks.push(part);
    });
    child.on('close',code=>{
      if(code!==0||length>max)fail();
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(body);
  });
}
async function driveStore(remote,binary,run=invoke){
  const match=/^([A-Za-z][A-Za-z0-9_-]{1,63}):(.+)$/u.exec(remote);
  check(match&&match[2].split('/').every(x=>/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,99}$/u.test(x)&&!/[ .]$/.test(x)),'drive');
  check(binary&&path.isAbsolute(binary)&&/^rclone(?:\.exe)?$/i.test(path.basename(binary)),'drive');
  const s=await fs.lstat(binary);
  check(s.isFile()&&!s.isSymbolicLink()&&await fs.realpath(binary)===binary,'drive');
  const remotes=(await run(binary,['listremotes','--long'],1024*1024)).toString().split(/\r?\n/);
  check(remotes.filter(line=>line.startsWith(match[1]+':')&&line.trim().split(/\s+/)[1]==='drive').length===1,'drive');
  const call=(args,max=4096,body)=>run(binary,[...args,'--drive-skip-shortcuts'],max,body);
  const get=(name,max)=>call(['cat',remote+'/'+name],max);
  return {
    async list(){
      const entries=JSON.parse((await call(['lsjson',remote,'--no-mimetype','--no-modtime'],16*1024*1024)).toString());
      check(Array.isArray(entries)&&entries.every(x=>!x.IsDir&&x.Path===x.Name&&x.Size>=0&&x.Size<=CAP),'path');
      return entries.map(x=>x.Name);
    },
    get,
    async put(name,data){
      const tmp='.hk-stage-'+token();
      await call(['rcat',remote+'/'+tmp,'--size',String(data.length)],4096,data);
      check((await get(tmp,data.length)).equals(data));
      await call(['moveto',remote+'/'+tmp,remote+'/'+name,'--immutable','--ignore-existing']);
    },
  };
}

async function catalog(store,space){
  const top=new Map(),seen=new Set(),names=await store.list();
  check(names.length<100000);
  for(const name of names){
    if(temporary.test(name))continue;
    const m=object.exec(name);
    check(m&&m[1]===space&&Number.isSafeInteger(+m[3]));
    const [, ,kind,seq,digest]=m;
    // Drive permits duplicate names. Neither duplicate names nor divergent
    // objects for the same generation can be resolved by a timestamp.
    check(!seen.has(kind+'-'+seq));
    seen.add(kind+'-'+seq);
    if(!top.has(kind)||top.get(kind).seq<+seq)top.set(kind,{name,seq:+seq,digest});
  }
  return top;
}
async function fetchObject(store,ref,max=CAP){
  const bytes=await store.get(ref.name,max);
  check(bytes.length<=max&&sha(bytes)===ref.digest);
  return bytes;
}
async function send(store,space,kind,seq,bytes){
  const entry={name:'hk1-'+space+'-'+kind+'-'+seq+'-'+sha(bytes)+'.hko',seq,digest:sha(bytes)};
  const current=(await catalog(store,space)).get(kind);
  if(current&&current.seq>=seq){
    check(current.name===entry.name);
    await fetchObject(store,current,bytes.length);
    return false;
  }
  await store.put(entry.name,bytes);
  await fetchObject(store,entry,bytes.length);
  check((await catalog(store,space)).get(kind)?.name===entry.name);
  return true;
}
function frame(pair,raw){
  const head=Buffer.alloc(4);
  head.writeUInt32BE(pair.length);
  return Buffer.concat([head,pair,raw]);
}
async function remoteSnapshot(store,ref,v){
  const bytes=await fetchObject(store,ref);
  check(bytes.length>4);
  const split=4+bytes.readUInt32BE();
  check(split>4&&split<=4100&&split<bytes.length);
  const pair=bytes.subarray(4,split),raw=bytes.subarray(split);
  const {generation}=v.snapshot(pair,raw);
  check(generation===ref.seq);
  return {pair,raw,generation};
}
async function localSnapshot(dir,v,allowNew){
  try{await directory(dir);}catch(e){
    if(e.code==='ENOENT'&&allowNew)return {};
    throw e;
  }
  const pair=await localRead(path.join(dir,'pair'),4096,true);
  if(!pair){
    check(allowNew&&(await fs.readdir(dir)).every(x=>temporary.test(x)),allowNew?'path':'missing');
    return {};
  }
  v.pair(pair);
  const raw=await localRead(path.join(dir,'latest.hkm'),128*1024*1024,true);
  if(!raw){check(allowNew,'missing');return {pair};}
  const {generation}=v.snapshot(pair,raw);
  return {pair,generation,bytes:frame(pair,raw)};
}
async function transferSnapshot(store,ref,dir,v,action){
  const local=await localSnapshot(dir,v,action==='pull');
  let generation=local.generation,sent=0,received=0;
  if(action==='push'){
    check(!ref||ref.seq<=generation);
    if(ref&&ref.seq===generation)check(ref.digest===sha(local.bytes));
    else if(ref)await remoteSnapshot(store,ref,v);
    if(await send(store,v.spaceId,'s',generation,local.bytes))sent++;
  }else{
    check(ref,'missing');
    check(!generation||ref.seq>=generation);
    if(generation===ref.seq){
      check(ref.digest===sha(local.bytes));
      await fetchObject(store,ref);
    }else{
      check(action==='pull');
      const next=await remoteSnapshot(store,ref,v);
      check(!local.pair||local.pair.equals(next.pair));
      check((await catalog(store,v.spaceId)).get('s')?.name===ref.name);
      if(!local.pair){
        await fs.mkdir(dir,{mode:0o700,recursive:true});
        await directory(dir);
        await publish(path.join(dir,'pair'),next.pair,false);
      }
      await publish(path.join(dir,'latest.hkm'),next.raw,Boolean(generation));
      const saved=await localSnapshot(dir,v,false);
      check(saved.generation===next.generation&&sha(saved.bytes)===ref.digest);
      generation=next.generation;
      received++;
    }
  }
  return {generation,sent,received,sha256:action==='push'?sha(local.bytes):ref.digest};
}

// Requests, approvals and receipts have separate revisions per device. A
// request contains only a random challenge, count and version. The existing
// store's signed, one-use approval is still required for local replacement.
async function markers(action,store,index,dir,v,generation){
  const out=action.endsWith('push');
  const type=action.startsWith('review-')?'r':action.startsWith('receipt-')?'d':'a';
  let transferred=0;
  const kinds=out?(await fs.readdir(dir)).filter(x=>/^[a-f0-9]{64}\.hk[rad]$/.test(x)&&x.endsWith(type)).map(x=>type+x.slice(0,-4))
    :[...index.keys()].filter(x=>x.startsWith(type));
  for(const kind of kinds){
    const name=kind.slice(1)+'.hk'+type,ref=index.get(kind),file=path.join(dir,name);
    const raw=await localRead(file,4096,!out);
    const local=raw?v.marker(name,raw):null;
    const incoming=ref?await fetchObject(store,ref,4096):null;
    const remote=incoming?v.marker(name,incoming):null;
    const from=out?local:remote;
    if(from.generation&&from.generation!==generation)continue;
    if(out){
      if(local.identity!==remote?.identity&&await send(store,v.spaceId,kind,(ref?.seq||0)+1,raw))transferred++;
    }else{
      const cursor=path.join(dir,'.hk-seen-'+kind);
      const bytes=await localRead(cursor,256,true);
      if(bytes){
        const floor=JSON.parse(bytes.toString());
        check(Number.isSafeInteger(floor.seq)&&floor.seq<=ref.seq&&(floor.seq!==ref.seq||floor.digest===ref.digest));
      }
      if(local?.identity!==remote.identity){
        await publish(file,incoming,Boolean(raw));
        transferred++;
      }
      if(!bytes||JSON.parse(bytes.toString()).seq!==ref.seq)
        await publish(cursor,Buffer.from(JSON.stringify({seq:ref.seq,digest:ref.digest})),Boolean(bytes));
    }
  }
  return transferred;
}
async function runRelay(args,credentials,run=invoke){
  const started=Date.now();
  const {action,remote,folder,scope,rclone}=options(args);
  check(credentials&&Object.keys(credentials).sort().join(',')==='account,key,password','usage');
  const v=await mirrorVerifier({...credentials,scope});
  await directory(folder);
  const dir=path.join(folder,'Housekeeper-Mirror-'+v.spaceId);
  const lock=path.join(folder,'.hk-relay.lock');
  try{await fs.mkdir(lock,{mode:0o700});}catch(e){
    if(e.code==='EEXIST')throw new RelayError('busy');
    throw e;
  }
  try{
    check((await fs.readdir(folder)).every(x=>x===path.basename(dir)||x===path.basename(lock)),'path');
    const local=path.isAbsolute(remote);
    check(!local||!rclone,'usage');
    const store=local?await localStore(remote,folder):await driveStore(remote,rclone,run);
    const index=await catalog(store,v.spaceId);
    const info=await transferSnapshot(store,index.get('s'),dir,v,action);
    const count=await markers(action,store,index,dir,v,info.generation);
    const latest=(await catalog(store,v.spaceId)).get('s');
    check(latest?.seq===info.generation&&latest.digest===info.sha256);
    return {ok:true,action,scope,transport:local?'folder':'rclone-drive',...info,
      markers:count,startedAt:new Date(started).toISOString(),verifiedAt:new Date().toISOString(),
      elapsedMs:Date.now()-started,ledgerVerified:false};
  }finally{await fs.rmdir(lock);}
}
async function main(){
  const args=process.argv.slice(2);
  options(args);
  check(!process.stdin.isTTY,'usage');
  let input='';
  process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin){
    input+=chunk;
    check(input.length<4096,'usage');
  }
  const credentials=JSON.parse(input.replace(/^\uFEFF/,''));
  console.log(JSON.stringify(await runRelay(args,credentials)));
}
if(require.main===module)main().catch(error=>{
  const code=error instanceof RelayError?error.code:
    ['EACCES','EPERM','ENOENT','ENOTSUP','ENOSPC','EIO','ETIMEDOUT'].includes(error.code)?'offline':'denied';
  console.error(JSON.stringify({ok:false,code,error:problems[code],ledgerVerified:false}));
  process.exitCode=1;
});
module.exports={runRelay};
