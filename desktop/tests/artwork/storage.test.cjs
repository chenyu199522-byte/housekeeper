'use strict';
const fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {parsePack}=require('../../electron/artwork/format.cjs');
const {createLibrary}=require('../../electron/artwork/library.cjs');
const {installArtwork}=require('../../electron/artwork/ipc.cjs');
const {storagePaths}=require('../../electron/storage-paths.cjs');
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const fixture={format:'housekeeper.assets',schemaVersion:1,id:'sample',name:'Sample',version:'1.0.0',assets:{'app.logo':pixel}};
const body=(patch={})=>JSON.stringify({...fixture,...patch});
const ready=()=>{};
async function setup(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hk-artwork-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
test('pack v1 IDs remain available across application releases',async()=>{
  const old=require('../../docs/artwork/v1-slots.json');
  const source=await fs.readFile(path.resolve(__dirname,'../../components/financeArtworkSlots.ts'),'utf8');
  const live=['app.logo','app.tray',...Array.from(source.split('};')[0].matchAll(/'([a-z]+\.[\w-]+)':/g),m=>m[1])];
  for(const k in old)assert(live.includes(k),'Removed v1 slot '+k);
  assert.deepEqual([...new Set(live)].sort(),Object.keys(old).sort());
  const p=parsePack(body({assets:{'card.lion-blue':pixel,'future.extra':pixel}}));
  assert.equal(p.assets['future.extra'],pixel);
  assert.equal(p.assets['card.lion-blue'],pixel);
  assert.equal(p.assets['card.amex'],undefined);
});
test('fresh install is read only; independent versions survive executable relocation and source deletion',async t=>{
  const local=await setup(t),env={LOCALAPPDATA:local,HOME:local};
  const from=storagePaths(path.join(local,'app-1','Housekeeper.exe'),env);
  const to=storagePaths(path.join(local,'app-2','Housekeeper.exe'),env);
  assert.equal(from.serviceRoot,to.serviceRoot);
  const a=createLibrary(from.serviceRoot),b=createLibrary(to.serviceRoot);
  assert.equal((await a.status()).active,null);assert.deepEqual(await fs.readdir(local),[]);
  const original=path.join(local,'user.hkassets');
  await fs.writeFile(original,body());
  const old=await a.preview(original);
  assert.equal((await b.status()).packs.length,0);
  await a.commit(old,ready);await a.commit(old,ready);await fs.unlink(original);
  assert.equal((await b.status()).packs.length,1);
  assert.equal((await b.status()).assets['app.logo'],pixel);
  const newer=parsePack(body({version:'2.0.0',assets:{'card.amex':pixel}}));
  const result=await b.commit(newer,ready);
  assert.equal(result.packs.length,2);
  assert(!result.assets['app.logo']);
  assert.equal((await b.commit(await b.load(old.info.key),ready)).active,old.info.key);
  await assert.rejects(b.remove(old.info.key,ready));
  assert.equal((await a.defaults(ready)).active,null);
  assert.equal((await a.remove(newer.info.key,ready)).packs.length,1);
  assert.equal((await a.load(old.info.key)).info.name,'Sample');
  await assert.rejects(fs.access(from.dataRoot));
});
test('incompatible, oversized, executable, remote, animated or malformed inputs are rejected',()=>{
  for(const patch of [{schemaVersion:2},{version:'1.0'},{id:'../p'},{script:'a'},{assets:{}},
    {assets:{'../folder':pixel}},{assets:{'card.x':'file:///local'}},{assets:{'card.y':'https://example.org/p.png'}},
    {assets:{'card.y':'data:image/svg+xml;base64,PHN2Zy8+'}},{assets:{'app.logo':'data:image/png;base64,QQ=='}}]){
    assert.throws(()=>parsePack(body(patch)));
  }
  const bitmap=Buffer.from(pixel.split(',')[1],'base64');
  bitmap.writeUInt32BE(4096,16);
  assert.throws(()=>parsePack(body({assets:{'card.x':'data:image/png;base64,'+bitmap.toString('base64')}})));
  bitmap.writeUInt32BE(1,16);bitmap.write('acTL',37);
  assert.throws(()=>parsePack(body({assets:{'card.x':'data:image/png;base64,'+bitmap.toString('base64')}})));
  assert.throws(()=>parsePack(Buffer.alloc(32*1024*1024+1)));
});
test('failed switch and conflicts never replace selected version; corrupted file recovers by exact reimport',async t=>{
  const dir=await setup(t),lib=createLibrary(dir),v1=parsePack(body());
  await lib.commit(v1,ready);
  await assert.rejects(lib.commit(parsePack(body({name:'Other'})),ready));
  await assert.rejects(lib.commit(parsePack(body({version:'1.1.0'})),()=>{throw Error('locked')}));
  assert.equal((await lib.status()).active,v1.info.key);
  const folder=path.join(dir,'artwork-packs');
  await fs.writeFile(path.join(folder,v1.info.key+'.hkassets'),body({name:'Wrong'}));
  assert.equal((await lib.status()).active,null);
  assert((await lib.status()).warning);
  await lib.commit(v1,ready);
  assert.equal((await lib.status()).assets['app.logo'],pixel);
  const future='{"schemaVersion":2}';
  await fs.writeFile(path.join(folder,'library.json'),future);
  await assert.rejects(lib.commit(v1,ready));await assert.rejects(lib.defaults(ready));
  assert.equal(await fs.readFile(path.join(folder,'library.json'),'utf8'),future);
});
test('IPC preview is bound to selected bytes, cannot accept injected paths, honors lock and cancellation',async t=>{
  const root=await setup(t),source=path.join(root,'pack.hkassets');
  const actions={};let locked=false,icon;
  const api=installArtwork({serviceRoot:root,locked:()=>locked,getWindow:()=>({}),setTrayIcon:i=>icon=i,
    ipcMain:{handle:(name,fn)=>actions[name.split(':').pop()]=(...args)=>fn(null,...args)},
    dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[source]})}});
  await fs.writeFile(source,body({assets:{'app.tray':pixel}}));
  assert((await actions.prepare(source)).error);
  const a=await actions.prepare(null);
  assert.equal((await actions.status()).active,null);await actions.cancel(a.token);
  assert((await actions.confirm(a.token)).error);
  const b=await actions.prepare(null);locked=true;api.clearPreview();
  assert((await actions.confirm(b.token)).error);locked=false;
  assert((await actions.confirm(b.token)).error);
  const c=await actions.prepare(null);await fs.writeFile(source,'broken');
  assert.equal((await actions.confirm(c.token)).active,c.info.key);assert.equal(icon,pixel);
  assert((await actions.prepare(null)).error);
  assert.equal((await actions.status()).active,c.info.key);
  assert.equal((await actions.defaults()).active,null);assert.equal(icon,undefined);
});
test('offline pack maker and import agree, never overwrite an existing file',async t=>{
  const dir=await setup(t),p=path.join(dir,'result.hkassets');
  await fs.writeFile(path.join(dir,'pack.json'),JSON.stringify({id:fixture.id,name:fixture.name,version:fixture.version}));
  await fs.writeFile(path.join(dir,'app.logo.png'),Buffer.from(pixel.split(',')[1],'base64'));
  const run=()=>execFileSync(process.execPath,[path.resolve(__dirname,'../../scripts/artwork.cjs'),'make',dir,p],{windowsHide:true,stdio:'pipe'});
  run();assert.throws(run);
  assert.equal(parsePack(await fs.readFile(p)).info.key,parsePack(body()).info.key);
});

