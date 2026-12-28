'use strict';
// Disposable Windows integration: unpack the exact NSIS payload without
// touching machine shortcuts, registry, default profile or a live pairing.
// All test substitutions are confined to a disposable app.asar.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process'),{once}=require('node:events');
const {setTimeout:sleep}=require('node:timers/promises');
const asar=require('@electron/asar'),{chromium}=require('playwright');
delete process.env.HK_MIGRATION_SOURCE;
delete process.env.HK_PROTECTED_TEST;
const baseline=require('../package.json').version;
const [major,minor,patch]=baseline.split('.');
const [bootstrap,good,bad]=[1,2,3].map(n=>[major,minor,Number(patch)+n].join('.'));
const {feed}=require('../../release/feed.cjs');
const {withWindowsInstaller}=require('./test-windows.cjs');
const {restorePage,verifyPage}=require('./test-migration.cjs');
const {createSyncStore}=require('../electron/sync-files.cjs');
const desktop=path.resolve(__dirname,'..');
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
const pub=publicKey.export({format:'pem',type:'spki'});
const {zipWindows}=require('./zip-update.cjs');
const release='https://github.com/chenyu199522-byte/housekeeper/releases';
const smoke=async({launch,close,work,dir,data,env,exe})=>{
  const temp=name=>path.join(work,name),assets=temp('assets'),source=temp('src'),packageDir=temp('bundle');
  const updates=path.join(data,'software-updates-v1'),debug=path.join(data,'DevToolsActivePort');
  let envelope,browser,page;
  const requests=[];
  const server=http.createServer((req,res)=>{
    const name=path.basename(req.url);
    requests.push(name);
    if(name==='housekeeper-updates.json')return res.end(JSON.stringify(envelope));
    if(!/^Housekeeper-[\w.-]+\.(zip|hkp)$/.test(name)){res.writeHead(404);return res.end();}
    const file=path.join(assets,name);
    res.writeHead(200,{'Content-Length':fs.statSync(file).size});
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const QA=['--bank-import-background','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-networking','--disable-component-update','--remote-debugging-port=0','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
  function change(file,a,b){
    const original=fs.readFileSync(file,'utf8');assert(original.includes(a),String(a));fs.writeFileSync(file,original.replace(a,b));
  }
  async function bundle(version,broken=false){
    const pkg=path.join(source,'package.json');
    fs.writeFileSync(pkg,JSON.stringify({...JSON.parse(fs.readFileSync(pkg)),version}));
    const main=path.join(source,'electron/main.cjs');
    if(broken)fs.writeFileSync(main,'require("electron").app.exit(42);');
    execFileSync(process.execPath,[require.resolve('@electron/asar/bin/asar.js'),'pack',source,path.join(packageDir,'resources/app.asar')],{cwd:desktop,windowsHide:true});
    await sleep(500);
    if(version===bootstrap)return;
    const zip=path.join(assets,'Housekeeper-'+version+'-win32-x64.zip');
    zipWindows(packageDir,zip);
    envelope=feed(assets,assets,assets,version,privateKey,{zh:'隔离升级 '+version,en:'Upgrade '+version});
    console.log('fixture',version,fs.statSync(zip).size,JSON.parse(Buffer.from(envelope.payload,'base64')).assets['win32-x64'].patch?.size);
  }
  const read=()=>page.evaluate(()=>window.katanos.softwareUpdate('status'));
  async function waitFor(cond,seconds=60){
    for(let i=0;i<seconds*5;i++){if(await cond())return;await sleep(200);}
    throw Error('timeout: '+cond);
  }
  async function attach(){
    await waitFor(async()=>{
      if(!fs.existsSync(debug))return false;
      try{
        const port=fs.readFileSync(debug,'utf8').split(/\s/)[0];
        browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:2000});return true;
      }catch{return false;}
    },120);
    console.log('renderer connection');
    await waitFor(()=>page=browser.contexts()[0].pages().find(p=>p.url().includes('/index.html')));
    await page.locator('[data-hk-language-switch]').waitFor({state:'attached'});
    console.log('native restart',await read());
    await verifyPage(page);
    const paired=await page.evaluate(()=>window.katanos.deviceSync('migration-fixture','status'));
    assert(paired.loggedIn&&paired.enabled&&paired.role==='receiver'&&!paired.automatic&&paired.scope==='finance');
    assert.equal(await page.evaluate(()=>localStorage.getItem('qa-layout')),'saved');
    console.log('PASS isolated receiver session, saved layout marker');
    await click('.hk-sidebar-footer .hk-shell-control');
    await button('open');
  }
  const click=selector=>page.locator(selector).first().evaluate(el=>el.click(),null,{timeout:6000});
  const button=async id=>{
    await page.locator('[data-update-action="'+id+'"]:not(:disabled)').first().waitFor({state:'attached',timeout:15000});
    return click('[data-update-action="'+id+'"]');
  };
  const phase=expected=>waitFor(async()=>{
    const s=await read();
    if(s.phase==='error')throw Error(JSON.stringify(s));
    return s.phase===expected;
  });
  async function swap(){
    fs.rmSync(debug,{force:true});
    await button('install');
    console.log('install requested');
    await waitFor(async()=>{
      if(fs.existsSync(debug)&&!fs.existsSync(path.join(updates,'transaction.json')))return true;
      if(!page.isClosed()){
        const s=await read().catch(()=>null);
        if(s?.phase==='error')throw Error('Installation error: '+s.error);
      }
      return false;
    },200);
    console.log('worker completed');
    await sleep(1200);
    await attach();
  }
  try{
    fs.mkdirSync(assets);
    execFileSync(process.execPath,[path.join(__dirname,'test-migration.cjs'),'export',temp('backup')],{env,windowsHide:true});
    const old=await launch();
    await restorePage(old.page,temp('backup'));
    await verifyPage(old.page);
    await old.page.evaluate(()=>localStorage.setItem('qa-layout','saved'));
    await close();
    const folder=temp('mirror');fs.mkdirSync(folder);fs.mkdirSync(temp('sender'));
    const cfg={account:'qa-'+crypto.randomUUID(),password:crypto.randomUUID(),mirror:true,automatic:false,scope:'finance',folder};
    const {key}=await createSyncStore({root:temp('sender')}).command('sender','create',cfg);
    await createSyncStore({root:data}).command('migration-fixture','join',{...cfg,key});
    fs.cpSync(dir,packageDir,{recursive:true});
    asar.extractAll(path.join(dir,'resources/app.asar'),source);
    for(const name of ['dist','electron'])fs.cpSync(path.join(desktop,name),path.join(source,name),{recursive:true,filter:f=>!f.includes('.test.')});
    const u=n=>path.join(source,'electron/updates',n);
    fs.writeFileSync(u('public.pem'),pub);
    change(u('client.cjs'),release,base);
    // Only unsigned development fixtures use an EXE digest. The signed
    // release workflow exercises the unmodified OS verifier and real pin.
    if(process.argv.includes('--community-fixture')){
      assert.deepEqual(JSON.parse(fs.readFileSync(u('signers.json'),'utf8')),{mode:'community'});
    }else if(process.argv.includes('--signed-fixture')){
      assert.equal(JSON.parse(fs.readFileSync(u('signers.json'),'utf8')).windows,process.env.HK_WINDOWS_THUMBPRINT);
      assert.match(process.env.HK_WINDOWS_THUMBPRINT,/^[A-F0-9]{40}$/);
    }else{
      const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      change(u('install.cjs'),'await platformTrust(next);',"if(crypto.createHash('sha256').update(fs.readFileSync(path.join(next,'Housekeeper.exe'))).digest('hex')!=='"+sha(exe)+"')throw Error('trust');");
    }
    change(u('worker.cjs'),'rel),args,{cwd:root','rel),args.concat('+JSON.stringify(QA)+'),{cwd:root');
    change(u('desktop.cjs'),'if(app.isPackaged&&!background)','if(app.isPackaged)');
    change(u('desktop.cjs'),'!app.isPackaged||background||','!app.isPackaged||');
    await bundle(bootstrap);
    // One-time bootstrap. No upstream 1.0.6 binary can consume this feed.
    fs.copyFileSync(path.join(packageDir,'resources/app.asar'),path.join(dir,'resources/app.asar'));
    await bundle(good);
    spawn(exe,QA,{cwd:work,env,stdio:'ignore',windowsHide:true}).unref();
    await attach();assert.equal((await read()).current,bootstrap);
    await phase('ready');await button('later');await phase('deferred');
    console.log('PASS auto check, download and defer');
    await swap();
    assert.equal((await read()).current,good);
    await waitFor(async()=>(await read()).history.some(x=>x.result==='installed'&&x.version===good));
    console.log('PASS full update');
    await waitFor(async()=>fs.existsSync(path.join(updates,'preferences.json')));
    await button('automatic');
    await waitFor(async()=>!(await read()).automatic);
    await bundle(bad,true);
    await button('check');await phase('available');await button('skip');await phase('skipped');
    await button('check');await phase('available');await button('download');await phase('ready');
    assert.equal((await read()).automatic,false);
    await swap();
    const back=await read();
    assert.equal(back.current,good);
    assert.equal(back.automatic,false);
    assert(back.history.some(x=>x.result==='rollback'&&x.version===bad));
    assert(requests.some(n=>n.endsWith('.hkp'))&&!requests.includes('Housekeeper-'+bad+'-win32-x64.zip'));
    const backups=fs.readdirSync(updates).filter(n=>n.startsWith('before-'));
    assert.equal(backups.length,2);
    for(const b of backups)assert(fs.existsSync(path.join(updates,b,'IndexedDB')));
    console.log('PASS verified patch, failed launch rollback, same profile',requests);
  }catch(e){
    for(const name of fs.readdirSync(work).filter(x=>x.startsWith('.hk-update-'))){
      console.log(name,fs.readdirSync(temp(name)));
      if(fs.existsSync(temp(name+'/error')))console.log(fs.readFileSync(temp(name+'/error'),'utf8'));
    }
    console.log(requests,fs.existsSync(updates)&&fs.readdirSync(updates));
    throw e;
  }finally{
    server.close();
    if(browser?.isConnected())await page.evaluate(()=>window.katanos.confirmClose('exit')).catch(()=>{});
    await sleep(1400);
  }
};
withWindowsInstaller(process.argv[2],smoke,baseline).then(()=>console.log('PASS Windows updater acceptance')).catch(e=>{console.error(e);process.exitCode=1;});
