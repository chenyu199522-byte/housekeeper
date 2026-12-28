'use strict';
// Integration fixture. Only a private copy redirects the release root to the
// loopback server. The application has no URL override or signature bypass.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const crypto=require('node:crypto');
const {once}=require('node:events');
const {feed}=require('../../../release/feed.cjs');
const {newer}=require('./client.cjs');

const target='win32-x64', current='1.0.6', version='1.0.7';
const notes={zh:'更新测试',en:'Update fixture'};
const file=(v,t=target)=>'Housekeeper-'+v+'-'+t+(t.startsWith('linux-')?'.tar.gz':'.zip');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');

async function setup(t){
  const parent=fs.realpathSync.native(os.tmpdir());
  const root=fs.mkdtempSync(path.join(parent,'hk-updater-test-'));
  const [dist,prior,cache]=['dist','prior','cache'].map(name=>{
    const d=path.join(root,name);
    fs.mkdirSync(d);
    return d;
  });
  const records=[];
  const fixture={mode:'normal',dist,prior,cache,records};
  const server=http.createServer((req,res)=>{
    const prefix='/download/v'+version+'/';
    const name=req.url.slice(prefix.length);
    records.push([req.url,req.headers.range]);
    if(fixture.mode==='redirect'){
      res.writeHead(302,{location:'https://example.invalid/update'});
      return res.end();
    }
    if(fixture.mode==='offline'){
      res.writeHead(503);
      return res.end();
    }
    if(req.url==='/latest/download/housekeeper-updates.json')return res.end(JSON.stringify(fixture.envelope));
    if(!req.url.startsWith(prefix)||!fs.readdirSync(dist).includes(name)){
      res.writeHead(404);
      return res.end();
    }
    const data=fs.readFileSync(path.join(dist,name));
    if(fixture.mode==='corrupt'||(fixture.mode==='badPatch'&&name.endsWith('.hkp')))data[0]^=1;
    const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    if(start>0&&fixture.mode!=='noRange'){
      const offset=fixture.mode==='misaligned'?start-1:start;
      res.writeHead(206,{'Content-Length':data.length-start,'Content-Range':'bytes '+offset+'-'+(data.length-1)+'/'+data.length});
      return res.end(data.subarray(start));
    }
    if(fixture.mode==='interrupt'){
      // Deliberately truncate the response stream after one chunk. The client
      // must retain what was written and reject this first download.
      res.writeHead(200,{'Transfer-Encoding':'chunked'});
      return res.end(data.subarray(0,9103));
    }
    res.end(data);
  });
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    assert.equal(path.dirname(fs.realpathSync.native(root)),parent);
    assert.match(path.basename(root),/^hk-updater-test-[a-zA-Z0-9]+$/);
    fs.rmSync(root,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const pem=path.join(root,'public.pem');
  fs.writeFileSync(pem,publicKey.export({type:'spki',format:'pem'}));
  const releaseRoot='https://github.com/chenyu199522-byte/housekeeper/releases';
  const source=fs.readFileSync(path.join(__dirname,'client.cjs'),'utf8');
  assert.ok(source.includes(releaseRoot));
  fs.writeFileSync(path.join(root,'client.cjs'),source.replace(releaseRoot,'http://127.0.0.1:'+server.address().port));
  fs.copyFileSync(path.join(__dirname,'delta.cjs'),path.join(root,'delta.cjs'));
  const {createClient,verifyEnvelope}=require(path.join(root,'client.cjs'));
  const old=crypto.randomBytes(384*1024);
  const next=Buffer.concat([old.subarray(0,200000),Buffer.from('new release'),old.subarray(200000)]);
  fs.writeFileSync(path.join(prior,file(current)),old);
  for(const t of [target,'darwin-arm64','darwin-x64','linux-x64','linux-arm64']){
    fs.writeFileSync(path.join(dist,file(version,t)),next);
  }
  const envelope=feed(dist,dist,prior,version,privateKey,notes);
  const manifest=verifyEnvelope(envelope,target);
  const asset=manifest.assets[target];
  assert.ok(asset.patch.size<asset.size);
  function edit(change){
    const copy=structuredClone(manifest);
    change(copy);
    const data=Buffer.from(JSON.stringify(copy));
    fixture.envelope={payload:data.toString('base64'),signature:crypto.sign(null,data,privateKey).toString('base64')};
  }
  const open=()=>createClient({dir:cache,current,target});
  return Object.assign(fixture,{old,next,asset,envelope,open,verifyEnvelope,edit,pem,
    client:open(),out:path.join(cache,asset.name),base:path.join(cache,file(current))});
}

test('feed binds both Mac architectures, Windows and both Luna archives to the release',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  assert.deepEqual(m.notes,notes);
  assert.deepEqual(f.client.cached(),m);
  for(const t of [target,'darwin-x64','darwin-arm64','linux-x64','linux-arm64']){
    const a=f.verifyEnvelope(f.envelope,t).assets[t];
    assert.equal(a.name,file(version,t));
    assert.equal(a.sha256,sha(f.next));
  }
  assert.throws(()=>f.verifyEnvelope(f.envelope,'win32-arm64'),/platform/);
  assert.equal(newer('1.0.10','1.0.9'),true);
  assert.equal(newer(version,version),false);
  assert.throws(()=>newer('1.0.8-test',version),/incompatible/);
});

test('downloads just the patch from the signed feed and reuses the verified full archive offline',async t=>{
  const f=await setup(t);
  fs.writeFileSync(f.base,f.old);
  const m=await f.client.check(), progress=[];
  const downloaded=await f.client.download(m,n=>progress.push(n));
  assert.equal(downloaded,f.out);
  assert.deepEqual(fs.readFileSync(downloaded),f.next);
  assert.deepEqual(fs.readFileSync(f.base),f.old);
  assert.equal(progress.at(-1),100);
  assert.deepEqual(f.records.map(r=>r[0]),[
    '/latest/download/housekeeper-updates.json','/download/v'+version+'/'+f.asset.patch.name,
  ]);
  f.mode='offline';
  assert.equal(await f.open().download(m),downloaded);
  assert.equal(f.records.length,2);
});

for(const kind of ['badPatch','brokenInstructions','differentBase']){
  test('falls back to the full archive for '+kind,async t=>{
    const f=await setup(t);
    fs.writeFileSync(f.base,kind==='differentBase'?Buffer.from('wrong'):f.old);
    if(kind==='brokenInstructions'){
      const file=path.join(f.dist,f.asset.patch.name);
      const invalid=fs.readFileSync(file);
      invalid.writeUInt32LE(0,8);
      fs.writeFileSync(file,invalid);
      f.edit(m=>{m.assets[target].patch.sha256=sha(invalid);});
    }
    f.mode=kind;
    const m=await f.client.check();
    const downloaded=await f.client.download(m);
    assert.deepEqual(fs.readFileSync(downloaded),f.next);
    assert.equal(f.records.length,kind==='differentBase'?2:3);
    assert.equal(f.records.at(-1)[0],'/download/v'+version+'/'+f.asset.name);
    assert.equal(fs.existsSync(f.out+'.building'),false);
    assert.equal(fs.existsSync(f.out+'.part'),false);
  });
}

test('a partial transfer survives client restart, rejects a mismatched range and resumes exactly once',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  f.mode='interrupt';
  await assert.rejects(f.client.download(m),/network/);
  assert.equal(fs.existsSync(f.out),false);
  const partial=f.out+'.part';
  assert.deepEqual(fs.readFileSync(partial),f.next.subarray(0,9103));
  f.mode='misaligned';
  await assert.rejects(f.open().download(m),/network/);
  assert.equal(fs.statSync(partial).size,9103);
  f.mode='normal';
  const restarted=f.open();
  await restarted.download(restarted.cached());
  assert.deepEqual(f.records.slice(-2).map(r=>r[1]),['bytes=9103-','bytes=9103-']);
  assert.deepEqual(fs.readFileSync(f.out),f.next);
  assert.equal(fs.existsSync(partial),false);
});

test('ignoring Range replaces the partial file and a complete interrupted download needs no network',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  fs.writeFileSync(f.out+'.part','old partial data');
  f.mode='noRange';
  await f.client.download(m);
  assert.deepEqual(fs.readFileSync(f.out),f.next);
  fs.renameSync(f.out,f.out+'.part');
  f.mode='offline';
  assert.equal(await f.open().download(m),f.out);
  assert.equal(f.records.length,2);
});

test('a bad signature, unauthorized redirects, outages and a missing trust root never replace metadata',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  f.envelope.signature=Buffer.alloc(64).toString('base64');
  await assert.rejects(f.client.check(),/trust/);
  f.mode='redirect';
  await assert.rejects(f.client.check(),/trust/);
  f.mode='offline';
  await assert.rejects(f.client.check(),/network/);
  assert.deepEqual(f.client.cached(),m);
  fs.unlinkSync(f.pem);
  await assert.rejects(f.client.check(),/unconfigured/);
  assert.throws(f.client.cached,/unconfigured/);
  assert.equal(f.records.length,4);
});

test('rejects signed but incompatible data schemas, asset substitutions and older releases',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  f.edit(m=>{m.schema.min=2;m.schema.max=2;});
  await assert.rejects(f.client.check(),/incompatible/);
  f.edit(m=>{m.assets[target].name='../bad.zip';});
  await assert.rejects(f.client.check(),/trust/);
  f.edit(m=>{
    m.version=current;
    m.assets[target].name=file(current);
    delete m.assets[target].patch;
  });
  await assert.rejects(f.client.check(),/trust/);
  assert.deepEqual(f.client.cached(),m);
  assert.equal(fs.existsSync(f.out),false);
});

test('disk pressure stops the download before writing and damaged bytes are never promoted',async t=>{
  const f=await setup(t);
  const m=await f.client.check();
  const space=t.mock.method(fs,'statfsSync',()=>({bavail:1,bsize:4096}));
  try{await assert.rejects(f.client.download(m),/storage/);}
  finally{space.mock.restore();}
  assert.equal(f.records.length,1);
  assert.equal(fs.existsSync(f.out+'.part'),false);
  f.mode='corrupt';
  await assert.rejects(f.client.download(m),/trust/);
  assert.equal(fs.existsSync(f.out),false);
  assert.equal(fs.existsSync(f.out+'.part'),false);
  f.mode='normal';
  await f.client.download(m);
  assert.deepEqual(fs.readFileSync(f.out),f.next);
});
