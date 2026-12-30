'use strict';
// Disposable native Windows acceptance. Never execute an installer or use an installed profile.
// From desktop: node scripts/finance-lite/windows-acceptance.cjs
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {execFile,execFileSync}=require('node:child_process'),{randomUUID,createHash}=require('node:crypto');
const exec=require('node:util').promisify(execFile), pause=require('node:timers/promises').setTimeout;
const desktop=path.resolve(__dirname,'../..'),version=require('../../package.json').version;
assert.equal(process.platform,'win32');
const results=fs.mkdtempSync(path.join(os.tmpdir(),'hk-lite-results-'));
const load=require('node:module').createRequire(path.join(desktop,'package.json'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const write=(file,data)=>fs.writeFileSync(file,JSON.stringify(data),{flag:'wx',flush:true});
const cp=(from,to)=>fs.cpSync(from,to,{recursive:true,force:false,errorOnExist:true});
const local=(dir,base)=>assert(fs.realpathSync.native(dir).toLowerCase().startsWith(base.toLowerCase()+path.sep));
function sourceBuild(dir,work,env){
  const pkg=load('./package.json');
  assert.equal(pkg.version,version);
  const tempApp=path.join(dir,'resources','app');
  const runtime=path.join(desktop,'node_modules','electron','dist');
  for(const name of fs.readdirSync(runtime)){
    if(name==='resources')continue;
    cp(path.join(runtime,name),path.join(dir,name==='electron.exe'?'Housekeeper.exe':name));
  }
  for(const f of ['package.json','electron','vendor/sql.js'])cp(path.join(desktop,f),path.join(tempApp,f));
  cp(path.join(desktop,'build-resources/yu/icon.ico'),path.join(dir,'resources','housekeeper.ico'));
  for(const f of pkg.build.extraFiles.find(x=>x.to==='assistant/scripts').filter)
    cp(path.join(desktop,'scripts',f),path.join(dir,'assistant/scripts',f));
  for(const f of ['storage-paths.cjs','control-version.cjs'])cp(path.join(desktop,'electron',f),path.join(dir,'assistant/electron',f));
  // Runner loads the config in memory. Build output and Vite cache stay in the temp directory.
  const build={configLoader:'runner',cacheDir:path.join(work,'vite-cache'),logLevel:'error',
    build:{outDir:path.join(tempApp,'dist'),emptyOutDir:false}};
  execFileSync(process.execPath,['--input-type=commonjs','-e','globalThis.__dirname=process.cwd();import("vite").then(v=>v.build('+JSON.stringify(build)+'))'],
    {cwd:desktop,env:{...env,VITE_HOUSEKEEPER_PUBLIC:'1'},windowsHide:true,timeout:180000,stdio:['ignore','inherit','inherit']});
  console.log('PASS temporary source build');
}
async function temporaryWindows(run){
  const base=fs.realpathSync.native(os.tmpdir()),work=fs.mkdtempSync(path.join(base,'hk-lite-ui-'));
  const dir=path.join(work,'app'),data=path.join(work,'profile'),tmp=path.join(work,'tmp');
  const exe=path.join(dir,'Housekeeper.exe'),cli=path.join(dir,'assistant/scripts/housekeeper.cjs');
  const env={KATANOS_DATA_DIR:data,TEMP:tmp,TMP:tmp,TMPDIR:tmp,HOME:tmp,USERPROFILE:tmp,APPDATA:tmp,LOCALAPPDATA:tmp};
  for(const k of ['SystemRoot','WINDIR','SystemDrive','PATH','PATHEXT','COMSPEC','PROCESSOR_ARCHITECTURE','LANG','LC_ALL','TZ'])
    if(process.env[k])env[k]=process.env[k];
  fs.mkdirSync(tmp);
  let current;
  const errors=[];
  const close=async()=>{if(current)await current.close();current=undefined;};
  try{
    sourceBuild(dir,work,env);
    for(const f of [exe,cli])local(f,work);
    const storage=require(path.join(dir,'assistant/electron/storage-paths.cjs')).storagePaths(exe,env);
    assert(storage.isolated&&storage.dataRoot===data&&storage.serviceRoot===data);
    async function launch(){
      assert(!current);
      current=await load('playwright')._electron.launch({executablePath:exe,cwd:work,env,timeout:60000,
        args:['--bank-import-background','--disable-background-timer-throttling','--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows','--disable-background-networking','--disable-component-update',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
      await current.context().route(/^https?:\/\//i,r=>r.abort());
      await current.evaluate(({session})=>{
        session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_e,callback)=>callback({cancel:true}));
      });
      const info=await current.evaluate(({app})=>[app.getVersion(),app.getPath('userData'),app.getPath('exe'),app.isPackaged]);
      assert.deepEqual(info,[version,data,exe,true]);
      let page;
      for(let i=0;!page&&i<200;i++){await pause(200);page=current.windows().find(p=>p.url().endsWith('/index.html'));}
      assert(page,'Main renderer not ready');
      page.on('pageerror',e=>errors.push(e.message));
      await page.locator('[data-hk-language-switch]').waitFor({state:'attached',timeout:30000});
      return {app:current,page};
    }
    await run({launch,close,work,dir,data,env,cli,exe,version});
    await close();
    assert.deepEqual(errors,[]);
  }finally{
    await close();
    assert(path.dirname(work)===base&&/^hk-lite-ui-[A-Za-z0-9]{6}$/.test(path.basename(work))&&
      fs.realpathSync.native(work)===work&&!fs.lstatSync(work).isSymbolicLink());
    fs.rmSync(work,{recursive:true,maxRetries:8,retryDelay:300});
  }
}
const {sealLite,openLite}=require('./interop.cjs');
const fixture=name=>JSON.parse(fs.readFileSync(path.join(desktop,'scripts/finance-lite',name+'.json'),'utf8'));
const sample=fixture('sample'),assets=fixture('assets'),note=fixture('note-delta');
assert.equal(sample.scope,'ledger');assert.equal(sample.records.length,12);
const report={version,platform:process.platform,isolated:true,simulated:true,restarts:0};
let stage='initialize',uiError;
const inspect=setInterval(()=>console.log('Stage:',stage),16000).unref();
async function runUI({launch,close,work,data,env,cli}){
  assert.equal(process.platform,'win32');assert(!fs.existsSync(data));assert.equal(env.KATANOS_DATA_DIR,data);
  const secret=randomUUID(),box=sealLite(sample,secret);
  const writeFile=bytes=>{
    const filename=path.join(work,randomUUID()+'.hkfin');
    fs.writeFileSync(filename,bytes,{flag:'wx',flush:true});local(filename,work);return filename;
  };
  const packet=writeFile(box.bytes),balances=writeFile(sealLite(assets,secret).bytes);
  const damage=Buffer.from(box.bytes);damage[damage.length-1]^=1;
  const unsupported=Buffer.from(box.bytes);unsupported[4]=2;
  const incorrect={...sample,ledgerId:'fl1_'+randomUUID().replaceAll('-',''),batchId:randomUUID(),streamId:randomUUID()};
  const notePath=writeFile(sealLite(note,secret).bytes);
  report.input={count:sample.records.length,rawSize:box.rawSize,compressedSize:box.compressedSize,fileSize:box.bytes.length};
  let app,page,userId;
  const el=name=>page.getByTestId('lite-'+name);
  const seen=name=>el(name).waitFor({state:'attached',timeout:30000});
  async function click(name){
    await seen(name);
    assert(await el(name).isEnabled(),name+' is disabled');
    await el(name).evaluate(n=>n.click());
  }
  async function open(){
    stage='launch synthetic desktop';
    ({app,page}=await launch());
    page.setDefaultTimeout(18000);
    local(data,work);local(cli,work);
    assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())));
    const code=report.restarts===1?'en':'zh';
    const lang=page.locator('[data-hk-language-switch]');
    const selected=lang.locator('[lang='+code+'][data-current=true]');
    if(!await selected.count())await lang.evaluate(el=>el.click());
    await selected.waitFor({state:'attached'});
    stage='open settings, backups and finance panel';
    await page.locator('.hk-sidebar-footer .hk-shell-control').first().evaluate(b=>b.click());
    await page.locator('.hk-settings-rail nav button').filter({hasText:/自动备份|Backup/i}).first().evaluate(b=>b.click());
    await seen('panel');await seen('assets');
    assert.equal(await el('assets').innerText(),code==='zh'?'仅资产':'Assets only');
    await el('extras').scrollIntoViewIfNeeded();
    assert(await el('extras').evaluate(b=>{const r=b.getBoundingClientRect(),s=b.closest('.hk-settings-body').getBoundingClientRect();return r.bottom<=s.bottom+1&&r.top>=s.top-1;}));
    assert.equal(await el('assets').getAttribute('aria-pressed'),'true');
    assert(await page.locator('.hk-sync').count()>=1);
    assert(await page.locator('.hk-fb').count()>=3);
    assert(await el('panel').evaluate(n=>n.scrollWidth<=n.clientWidth+2));
    report.languages=[...new Set([...(report.languages??[]),code])];
  }
  async function restart(){
    await close();report.restarts++;await open();
  }
  async function ledger(){
    const file=path.join(work,randomUUID()+'.json');
    write(file,{module:'transactions',limit:30});
    if(!userId){
      const identity=await exec(process.execPath,[cli,'capabilities','--root',path.join(data,'assistant-entry'),'--min-version',version,'--wait-seconds','25'],{cwd:work,env,windowsHide:true,timeout:37000,maxBuffer:1e7});
      userId=JSON.parse(identity.stdout).userId;
      assert(userId);
    }
    const args=[cli,'query','--file',file,'--root',path.join(data,'assistant-entry'),'--min-version',version,'--wait-seconds','25'];
    if(userId)args.push('--user',userId);
    const result=await exec(process.execPath,args,{cwd:work,env,windowsHide:true,timeout:37000,maxBuffer:1e7});
    const rows=JSON.parse(result.stdout);
    assert(rows.userId);
    if(!userId)userId=rows.userId;
    assert.equal(rows.userId,userId);
    return rows;
  }
  async function preview(filename,password=secret,fails=false){
    await el('file').setInputFiles(filename);
    await seen('password');
    assert.equal(await el('password').getAttribute('type'),'password');
    await el('password').fill(password);await click('open');
    await page.locator('[data-testid="lite-preview"],[data-testid="lite-error"]').first().waitFor({state:'visible'});
    if(fails){
      assert.equal(await el('error').count(),1);
      assert.equal(await el('commit').count(),0);
      assert.equal(await el('password').inputValue(),'');
      await click('cancel');return;
    }
    if(await el('error').count()){uiError=await el('error').innerText();throw Error('unexpected preview error');}
    assert.equal(await el('password').count(),0);
    assert(await el('preview').evaluate(n=>n.scrollWidth<=n.clientWidth+2));
    const final=el('preview').locator('.lite-balances li').last();
    if(await final.count()){
      await final.scrollIntoViewIfNeeded();
      assert(await final.evaluate(n=>{const r=n.getBoundingClientRect(),s=n.parentNode.getBoundingClientRect();return r.bottom<=s.bottom+2&&r.bottom>0&&r.bottom<innerHeight;}));
      await el('cancel').scrollIntoViewIfNeeded();
      report.lastAccountVisible=true;
    }
    return el('preview').locator('.lite-counts dd').evaluateAll(nodes=>nodes.map(n=>Number(n.textContent)));
  }
  async function submit(){
    await click('commit');
    await el('preview').waitFor({state:'detached'});
    if(await el('error').count()){uiError=await el('error').innerText();throw Error('unexpected merge error');}
    assert.match(await el('status').innerText(),/成功导入|successful import/i);
  }
  async function save(scope,full=true){
    stage='save '+scope+' '+(full?'full':'unchanged');
    const dest=path.join(work,randomUUID()+'.hkfin');
    assert(!fs.existsSync(dest));
    await app.evaluate(({dialog},filePath)=>{
      globalThis.saveCount=0;
      dialog.showSaveDialog=async()=>{globalThis.saveCount++;return {canceled:false,filePath};};
      dialog.showSaveDialogSync=()=>filePath;
    },dest);
    await click(scope);
    if(await el('full').isChecked()!==full)await click('full');
    await click('export');
    const pin=randomUUID();
    await el('password').fill(pin);await el('repeat').fill(pin);
    await click('open');
    await page.waitForFunction(()=>!document.querySelector('[data-testid="lite-password"]')||!!document.querySelector('[data-testid="lite-error"]'));
    if(await el('error').count()){uiError=await el('error').innerText();console.log('save dialog calls',await app.evaluate(()=>globalThis.saveCount),'file saved',fs.existsSync(dest));throw Error('unexpected export error');}
    if(!full){
      assert(!fs.existsSync(dest));
      assert.match(await el('status').innerText(),/没有变更|No changes/i);
      return;
    }
    local(dest,work);
    const bytes=fs.readFileSync(dest),{value,rawSize,compressedSize}=openLite(bytes,pin);
    assert.equal(value.scope,scope);
    assert.equal(value.mode,'full');
    assert.equal(value.ledgerId,sample.ledgerId);
    assert.equal(bytes.length,compressedSize+64);
    const uiSizes=await el('status').locator('.lite-grid dd').evaluateAll(nodes=>nodes.map(n=>Number(n.textContent.replace(/[^\d]/g,''))));
    assert.deepEqual(uiSizes,[value.records.length,rawSize,compressedSize,bytes.length]);
    report[scope]={count:value.records.length,rawSize,compressedSize,fileSize:bytes.length};
    return value;
  }
  await open();
  stage='verify empty destination';
  assert.equal((await ledger()).total,0);
  stage='reject wrong passphrase, changed tag and unsupported version';
  await preview(packet,randomUUID(),true);await preview(writeFile(damage),secret,true);await preview(writeFile(unsupported),secret,true);
  stage='inspect read-only assets';
  await preview(balances);
  assert.equal(await el('commit').count(),0);
  const text=await el('preview').innerText();
  assert(text.includes('1,420.89')&&text.includes('35.11')&&text.includes('25.00')&&text.includes('3,000.00')&&text.includes('—'));
  await click('cancel');
  stage='preview full ledger';
  const counts=await preview(packet);
  report.firstPreview=counts;
  console.log('firstPreview',counts);
  assert.equal(counts.length,6);assert.equal(counts[0],12);assert.equal(counts[4],0);
  assert.equal((await ledger()).total,0);
  assert(await el('commit').isDisabled());
  const dialog=page.locator('.hk-lite .lite-dialog');
  report.previewDimensions=await dialog.evaluate(n=>{
    const list=n.querySelector('.lite-balances ul');
    for(const el of [n,list])el.scrollTo({top:0,behavior:'instant'});
    return {height:innerHeight,listHeight:list.clientHeight,listContent:list.scrollHeight,dialogHeight:n.clientHeight,dialogContent:n.scrollHeight};
  });
  await pause(640);
  console.log('Dialog',report.previewDimensions);
  const clip=await dialog.boundingBox();
  const image=await Promise.race([app.evaluate(async({BrowserWindow},rect)=>{
    const wc=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html')).webContents;
    const z=wc.getZoomFactor();
    const png=await wc.capturePage(Object.fromEntries(Object.entries(rect).map(([k,n])=>[k,Math.round(z*n)])),{stayHidden:true,stayAwake:true});
    return png.toPNG().toString('base64');
  },clip),pause(4500).then(()=>null)]);
  console.log('preview capture',image?.length??0);
  if(image?.length>8000)fs.writeFileSync(path.join(results,'lite-preview.png'),Buffer.from(image,'base64'));
  await click('bind');
  stage='confirm first merge into empty ledger';
  await submit();
  const inserted=await ledger();
  assert.equal(inserted.total,4);
  assert.equal(inserted.records.filter(r=>r.type==='expense'&&r.amount===12.50).length,2);
  assert.equal(inserted.records.filter(r=>r.type==='income'&&r.amount===523.45).length,1);
  assert.equal(inserted.records.filter(r=>r.type==='expense'&&r.amount===16).length,1);
  report.firstLedgerRows=inserted.total;
  console.log('PASS isolated encrypted merge, equal amounts, work linkage, no manual transfer income');
  await restart();
  stage='read back after fresh launch';
  assert.match(await el('status').innerText(),/成功导入|successful import/i);
  const after=await ledger();
  const normalized=[];
  for(const before of inserted.records){
    const next=after.records.find(t=>t.id===before.id);
    assert(next);
    for(const field of new Set([...Object.keys(before),...Object.keys(next)])){
      if(JSON.stringify(before[field])!==JSON.stringify(next[field])){
        normalized.push(field);
      }
    }
    for(const k of ['id','type','amount','description','date','assetAccountId','assetDate'])assert.deepEqual(next[k],before[k]);
  }
  report.restartFields=[...new Set(normalized)];assert.deepEqual(report.restartFields,[]);
  assert.deepEqual(after.records,inserted.records);
  stage='reject unrelated ledger';
  await preview(writeFile(sealLite(incorrect,secret).bytes),secret,true);
  stage='replay identical bytes';
  assert.equal(hash(fs.readFileSync(packet)),hash(box.bytes));
  const replay=await preview(packet);
  report.replayPreview=replay;
  console.log('replayPreview',replay);
  assert.equal(replay[0],0);assert.equal(replay[1],0);assert.equal(replay[2],0);assert.equal(replay[4],0);
  assert.equal(await el('commit').count(),0);await click('cancel');
  assert.deepEqual((await ledger()).records,after.records);
  report.negativePreviews=['password','tag','version','ledger'];
  stage='import note-only update';
  const delta=await preview(notePath);report.deltaPreview=delta;
  assert.equal(delta[0],0);assert.equal(delta[1],1);assert.equal(delta[4],0);
  await submit();
  await restart();
  stage='read ledger after note update';
  assert.equal((await ledger()).total,4);
  const ledgerFile=await save('ledger');
  stage='compare independent decryption with source';
  const match=(file,r)=>file.records.find(other=>other.id===r.id&&other.kind===r.kind);
  assert.equal(ledgerFile.records.length,sample.records.length);
  for(const original of sample.records){
    const row=match(ledgerFile,original);
    assert(row);
    const expected={...original.data,...(original.id===note.records[0].id?note.records[0].data:{})};
    for(const field of Object.keys(expected)){
      if(JSON.stringify(row.data[field])!==JSON.stringify(expected[field]))console.log('checking',row.kind,field);
      assert.deepEqual(row.data[field],expected[field],row.kind+' '+field);
    }
  }
  report.ledgerRoundTrip=true;
  await save('ledger',false);
  report.unchangedSuppressed=true;
  const assetFile=await save('assets');
  stage='verify asset file to the cent and unknown balance';
  assert.equal(assetFile.records.length,assets.records.length);
  for(const original of assets.records)assert.deepEqual(match(assetFile,original).data,original.data);
  report.assetRoundTrip=true;
  await click('extras');
  await el('panel').locator('.lite-table-wrap tbody tr').first().waitFor({state:'visible'});
  const extras=await el('panel').locator('.lite-table-wrap tbody tr').evaluateAll(rows=>rows.map(r=>[...r.querySelectorAll('td')].map(n=>Number(n.textContent.replace(/[^\d]/g,'')))));
  assert.equal(extras.length,4);
  report.extras=extras;
  assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().every(w=>!w.isVisible())));
  report.hiddenThroughout=true;
  stage='teardown';
}
temporaryWindows(runUI).then(()=>{
  const proof=path.join(results,'lite-ui-e2e-'+randomUUID()+'.json');
  write(proof,{...report,passed:true});
  console.log('PASS',proof,JSON.stringify(report));
}).catch(error=>{
  console.error('Failed stage',stage,error.name,error.code||'',String(error.stack).split('\n').find(l=>l.includes('windows-acceptance.cjs'))?.match(/windows-acceptance.cjs:\d+:\d+/)?.[0]||'');
  if(error.stderr)console.error('Command error',String(error.stderr).slice(0,200));
  if(uiError&&/^[\p{L}\d ,/.()!?。！？，、]+$/u.test(uiError))console.error('UI',uiError.slice(0,140));
  process.exitCode=1;
});
