'use strict';
// Native CPU only. Start from the mounted DMG, then prepare disposable,
// ad-hoc-signed releases with a per-run Ed25519 key and loopback source.
// The production signature, digest, staging and rollback logic stays in place.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {once}=require('node:events');
const {execFileSync,spawn}=require('node:child_process');
const {generateKeyPairSync,randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {createRequire}=require('node:module');
const asar=require('@electron/asar');
const {computeData}=createRequire(require.resolve('electron-builder'))('app-builder-lib/out/asar/integrity');
const {chromium}=require('playwright');
const {feed}=require('../../release/feed.cjs');
const {withMacInstaller}=require('./test-mac.cjs');
const {restorePage,verifyPage}=require('./test-migration.cjs');
const {createSyncStore}=require('../electron/sync-files.cjs');
const {version}=require('../package.json');

delete process.env.HK_MIGRATION_SOURCE;
delete process.env.HK_PROTECTED_TEST;
const [major,minor,patch]=version.split('.');
const [good,bad]=[1,2].map(i=>[major,minor,Number(patch)+i].join('.'));
const target='darwin-'+process.arch;
const flags=['--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
  '--use-mock-keychain','--disable-background-networking','--disable-component-update',
  '--disable-background-timer-throttling','--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
function command(cmd,...args){
  execFileSync(cmd,args,{stdio:'inherit',timeout:240000});
}
async function until(label,condition,seconds=100){
  const end=Date.now()+seconds*1000;
  while(Date.now()<end){
    if(await condition())return;
    await delay(200);
  }
  throw Error('Timeout: '+label);
}
async function exercise(installed,tmp){
  const at=name=>path.join(tmp,name);
  const data=at('Test Profile'),assets=at('archives'),src=at('app-src');
  const env={PATH:process.env.PATH,TMPDIR:tmp+'/',HOME:tmp,KATANOS_DATA_DIR:data,LANG:'en_US.UTF-8'};
  for(const key of ['USER','LOGNAME','SHELL','__CF_USER_TEXT_ENCODING'])if(process.env[key])env[key]=process.env[key];
  const port=path.join(data,'DevToolsActivePort'),state=path.join(data,'software-updates-v1');
  const updates=file=>path.join(src,'electron/updates',file);
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const appBundle=at('QA/Housekeeper.app');
  const exe=path.join(appBundle,'Contents/MacOS/Housekeeper');
  const requests=[];
  let envelope,browser,page,child;
  const server=http.createServer((req,res)=>{
    if(req.url==='/releases/latest/download/housekeeper-updates.json')return res.end(JSON.stringify(envelope));
    const name=path.basename(req.url);
    if(!/^Housekeeper-[\w.-]+\.(zip|hkp)$/.test(name)||!fs.existsSync(path.join(assets,name))){
      res.writeHead(404);return res.end();
    }
    requests.push(name);
    const file=path.join(assets,name);
    res.writeHead(200,{'Content-Length':fs.statSync(file).size});
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/releases';
  function change(file,original,replacement){
    const text=fs.readFileSync(file,'utf8');
    assert(text.includes(original),'Fixture marker missing in '+path.basename(file));
    fs.writeFileSync(file,text.replace(original,replacement));
  }
  async function build(number,bundle,broken=false){
    fs.mkdirSync(path.dirname(bundle),{recursive:true});
    command('/usr/bin/ditto',installed,bundle);
    const contents=path.join(bundle,'Contents'),resourcesPath=path.join(contents,'Resources');
    const plist=path.join(contents,'Info.plist');
    const pkg=path.join(src,'package.json');
    fs.writeFileSync(pkg,JSON.stringify({...JSON.parse(fs.readFileSync(pkg)),version:number}));
    if(broken)fs.writeFileSync(path.join(src,'electron/main.cjs'),'require("electron").app.exit(42);');
    command(process.execPath,require.resolve('@electron/asar/bin/asar.js'),'pack',src,path.join(resourcesPath,'app.asar'));
    const hashes=await computeData({resourcesPath,resourcesRelativePath:'Resources'});
    for(const field of ['CFBundleShortVersionString','CFBundleVersion']){
      command('/usr/bin/plutil','-replace',field,'-string',number,plist);
    }
    command('/usr/bin/plutil','-replace','ElectronAsarIntegrity','-json',JSON.stringify(hashes),plist);
    command('/usr/bin/codesign','--force','--deep','--sign','-','--timestamp=none',bundle);
    command('/usr/bin/codesign','--verify','--deep','--strict',bundle);
    if(number===version)return;
    const name='Housekeeper-'+number+'-'+target+'.zip';
    command('/usr/bin/ditto','-c','-k','--keepParent',bundle,path.join(assets,name));
    envelope=feed(assets,assets,assets,number,privateKey,{zh:'测试 '+number,en:'Fixture '+number});
    const asset=JSON.parse(Buffer.from(envelope.payload,'base64')).assets[target];
    console.log('Signed fixture',target,number,'bytes',asset.size,'patch',asset.patch?.size);
    return asset;
  }
  const read=()=>page.evaluate(()=>window.katanos.softwareUpdate('status'));
  const click=selector=>page.locator(selector).first().evaluate(el=>el.click(),null,{timeout:15000});
  const button=name=>click('[data-update-action="'+name+'"]:not(:disabled)');
  const phase=desired=>until(desired,async()=>{
    const status=await read();
    if(status.phase==='error')throw Error('Update error: '+status.error);
    return status.phase===desired;
  });
  async function attach(expected){
    await until('loopback port',async()=>{
      if(!fs.existsSync(port))return false;
      const n=Number(fs.readFileSync(port,'utf8').split('\n')[0]);
      if(!Number.isInteger(n)||n<=0)return false;
      try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+n,{timeout:5000});return true;}
      catch{return false;}
    });
    const context=browser.contexts()[0];
    await context.route(/^https?:\/\//i,route=>route.abort());
    await until('main renderer',()=>page=context.pages().find(p=>p.url().includes('/index.html')));
    await page.locator('[data-hk-language-switch]').waitFor({state:'attached'});
    const info=await page.evaluate(()=>window.katanos.getAppInfo());
    assert.deepEqual([info.isPackaged,info.appVersion,info.arch,info.userDataPath],[true,expected,process.arch,data]);
    console.log('Native process',expected,info.arch);
  }
  async function verify(expected){
    await attach(expected);
    await verifyPage(page);
    const paired=await page.evaluate(()=>window.katanos.deviceSync('migration-fixture','status'));
    assert(paired.enabled&&paired.loggedIn&&paired.role==='receiver'&&paired.scope==='finance'&&!paired.automatic);
    assert.equal((await read()).current,expected);
    console.log('PASS receiver identity, finance scope, saved settings');
    await click('.hk-sidebar-footer .hk-shell-control');
    await button('open');
  }
  async function install(){
    fs.rmSync(port,{force:true});
    await button('install');
    await until('verified restart',async()=>{
      if(fs.existsSync(port)&&!fs.existsSync(path.join(state,'transaction.json')))return true;
      if(!page.isClosed()){
        const s=await read().catch(()=>null);
        if(s?.phase==='error')throw Error('Install: '+s.error);
      }
      return false;
    },210);
    await delay(1100);
    await verify(good);
  }
  async function quit(){
    if(browser?.isConnected()&&page&&!page.isClosed()){
      await page.evaluate(()=>window.katanos.confirmClose('quit')).catch(()=>{});
      await until('quit',()=>!browser.isConnected(),20);
    }
  }
  try{
    fs.mkdirSync(assets);
    asar.extractAll(path.join(installed,'Contents/Resources/app.asar'),src);
    fs.writeFileSync(updates('public.pem'),publicKey.export({format:'pem',type:'spki'}));
    fs.writeFileSync(updates('signers.json'),JSON.stringify({mode:'community'}));
    change(updates('client.cjs'),'https://github.com/chenyu199522-byte/housekeeper/releases',base);
    // Retain an ephemeral loopback port across detached launches for readback.
    change(updates('worker.cjs'),'rel),args,{cwd:root','rel),args.concat('+JSON.stringify(flags)+'),{cwd:root');
    await build(version,appBundle);
    const full=await build(good,at('good/Housekeeper.app'));
    execFileSync(process.execPath,[path.join(__dirname,'test-migration.cjs'),'export',at('fixtures')],{env,stdio:'inherit'});
    const launch=()=>{
      fs.rmSync(port,{force:true});
      child=spawn(exe,flags,{env,cwd:tmp,stdio:['ignore','ignore','inherit']});
    };
    launch();
    await attach(version);
    await restorePage(page,at('fixtures'));
    await verifyPage(page);
    await quit();
    await until('initial exit',()=>child.exitCode!==null);
    assert.equal(child.exitCode,0);
    const folder=at('pairing'),sender=at('sender');
    fs.mkdirSync(folder);fs.mkdirSync(sender);
    const options={folder,account:'qa-'+randomUUID(),password:randomUUID(),scope:'finance',mirror:true,automatic:false};
    const {key}=await createSyncStore({root:sender}).command('sender','create',options);
    await createSyncStore({root:data}).command('migration-fixture','join',{...options,key});
    launch();
    await verify(version);
    await phase('ready');await button('later');await phase('deferred');
    assert(requests.includes(full.name));
    await install();
    await until('activation receipt',async()=>(await read()).history.some(x=>x.version===good&&x.result==='installed'));
    console.log('PASS signed ZIP, deferred installation and restart',target);
    await button('automatic');
    await until('disable',async()=>!(await read()).automatic);
    const broken=await build(bad,at('bad/Housekeeper.app'),true);
    await button('check');await phase('available');await button('download');await phase('ready');
    await install();
    const status=await read();
    assert.equal(status.automatic,false);
    assert(status.history.some(x=>x.version===bad&&x.result==='rollback'));
    assert(requests.includes(broken.patch?.name||broken.name));
    for(const n of fs.readdirSync(state).filter(x=>x.startsWith('before-')))assert(fs.existsSync(path.join(state,n,'IndexedDB')));
    assert.equal(fs.readdirSync(state).filter(x=>x.startsWith('before-')).length,2);
    command('/usr/bin/codesign','--verify','--deep','--strict',appBundle);
    console.log('PASS failed launch rollback, ad hoc integrity, profile and backups',target,requests);
  }finally{
    server.close();
    await quit();
    await delay(800);
  }
}
withMacInstaller(exercise).then(()=>console.log('PASS macOS updater acceptance',target))
  .catch(e=>{console.error(e);process.exitCode=1;});
