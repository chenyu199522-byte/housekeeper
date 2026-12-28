'use strict';
// Inspect the actual NSIS payload. Never run the installer or write a real profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {crc32} = require('node:zlib');
const {execFile,execFileSync} = require('node:child_process');
const exec = require('node:util').promisify(execFile);
const {path7za} = require('7zip-bin');
const asar = require('@electron/asar');
const {version:buildVersion} = require('../package.json');
const root = path.resolve(__dirname,'..');
const installerName = 'Housekeeper-'+buildVersion+'-Windows-x64.exe';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (...parts) => fs.readFileSync(path.join(...parts));

function host() {
  assert(process.platform==='win32' && process.arch==='x64','Use Windows x64');
  assert.equal(typeof crc32,'function','Use Node 22 or newer');
}

async function prepare() {
  host();
  const framework=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319');
  for(const file of [path7za, path.join(framework,'csc.exe'), path.join(framework,'WPF/System.Speech.dll'),
    path.join(root,'build-resources/yu/icon.ico'), path.join(root,'node_modules/electron/dist/ffmpeg.dll')]) {
    assert(fs.statSync(file).size>0,'Missing '+path.basename(file));
  }
  // after-pack.cjs edits Windows resources offline. Populate the same locked
  // electron-builder tool cache the NSIS build uses before afterPack is called.
  const {getSignVendorPath}=require('app-builder-lib/out/codeSign/windowsCodeSign');
  const editor=path.join(await getSignVendorPath(),'rcedit-x64.exe');
  assert(path.isAbsolute(editor) && !/[\r\n]/.test(editor) && fs.statSync(editor).isFile());
  if(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV,'KATANOS_RCEDIT='+editor+os.EOL);
  }
  console.log('PASS Windows resource editor, icon, compiler, speech library and Electron runtime');
}

// NSIS contains a 7z archive. Check both header CRCs and the exact bounds
// before passing it to the 7-Zip binary supplied by electron-builder.
function payload(bytes) {
  const sig=Buffer.from('377abcaf271c','hex');
  for(let at=bytes.indexOf(sig);at>=0 && at+32<=bytes.length;at=bytes.indexOf(sig,at+1)) {
    const start=at+32;
    if(crc32(bytes.subarray(at+12,start))!==bytes.readUInt32LE(at+8)) continue;
    const header=start+Number(bytes.readBigUInt64LE(at+12));
    const end=header+Number(bytes.readBigUInt64LE(at+20));
    if(end>bytes.length || end<=header) continue;
    if(crc32(bytes.subarray(header,end))===bytes.readUInt32LE(at+28)) return bytes.subarray(at,end);
  }
  throw Error('Missing or corrupt Windows payload');
}

function inventory(directory) {
  const entries=new Map();
  for(const name of fs.readdirSync(directory,{recursive:true})) {
    const stat=fs.lstatSync(path.join(directory,name));
    assert(!stat.isSymbolicLink(),'Unexpected link in package');
    if(stat.isDirectory()) continue;
    assert(stat.isFile() && !/\.(db|sqlite|env|hkassets|log|pfx)$/i.test(name),'Unexpected package file');
    entries.set(name,hash(read(directory,name)));
  }
  return entries;
}

function verifyPackage(dir,unpacked,version) {
  const files=inventory(dir);
  if(fs.existsSync(unpacked)) assert.deepEqual(files,inventory(unpacked),'Installer differs from win-unpacked');
  assert(!fs.existsSync(path.join(dir,'resources/elevate.exe')));
  assert(read(dir,'resources/Housekeeper.Speech.exe').length>0);
  const archive=path.join(dir,'resources/app.asar');
  const pkg=JSON.parse(asar.extractFile(archive,'package.json'));
  assert.equal(pkg.version,version);
  assert.equal(pkg.name,'yu-housekeeper');
  assert.equal(pkg.housekeeperAppId,'app.yu.housekeeper');
  const storage=path.join('electron','storage-paths.cjs');
  assert(asar.extractFile(archive,storage).equals(read(dir,'assistant',storage)));
  assert(read(dir,'ffmpeg.dll').equals(read(root,'node_modules/electron/dist/ffmpeg.dll')));
  const ico=read(root,'build-resources/yu/icon.ico');
  const exe=read(dir,'Housekeeper.exe');
  const count=ico.readUInt16LE(4);
  assert(count>0);
  for(let i=0;i<count;i++) {
    const frame=6+16*i;
    const size=ico.readUInt32LE(frame+8), offset=ico.readUInt32LE(frame+12);
    assert(size>0 && offset+size<=ico.length && exe.includes(ico.subarray(offset,offset+size)),
      'Missing Windows icon frame '+i);
  }
  for(const args of [['scripts/verify-public-artwork.cjs',dir],['scripts/collect-licenses.cjs','--check',dir]]) {
    execFileSync(process.execPath,args,{cwd:root,stdio:'inherit',windowsHide:true});
  }
  console.log('PASS Windows installer payload and public app identity',files.size,'files');
}

function isolatedEnv(work,data) {
  const temp=path.join(work,'temp');
  fs.mkdirSync(temp);
  const env={};
  for(const key of ['SystemRoot','WINDIR','SystemDrive','PATH','PATHEXT','COMSPEC','PROCESSOR_ARCHITECTURE','LANG','LC_ALL','TZ']) {
    if(process.env[key]) env[key]=process.env[key];
  }
  return {...env,KATANOS_DATA_DIR:data,TEMP:temp,TMP:temp,TMPDIR:temp,APPDATA:temp,
    LOCALAPPDATA:temp,USERPROFILE:temp,HOME:temp,VITE_DEV_SERVER_URL:''};
}

async function withWindowsInstaller(outDir,callback,version=buildVersion) {
  host();
  // Isolated release-to-release regressions can pin an earlier signed-off
  // version. The build and CI always require this checkout's version.
  assert(/^\d+\.\d+\.\d+$/.test(version));
  const installerName='Housekeeper-'+version+'-Windows-x64.exe';
  const out=path.resolve(root,outDir);
  const installer=path.join(out,installerName);
  const unpacked=path.join(out,'win-unpacked');
  const bytes=read(installer);
  const checksum=hash(bytes)+'  '+installerName;
  if(!fs.existsSync(unpacked)) {
    assert.equal(read(installer+'.sha256').toString('utf8').trim(),checksum);
  }
  const tmp=fs.realpathSync.native(os.tmpdir());
  const work=fs.mkdtempSync(path.join(tmp,'housekeeper-win-'));
  const dir=path.join(work,'Test Application'), data=path.join(work,'Test Profile');
  const exe=path.join(dir,'Housekeeper.exe');
  const cli=path.join(dir,'assistant/scripts/housekeeper.cjs');
  const env=isolatedEnv(work,data);
  const errors=[];
  let current;
  async function close() {
    if(!current) return;
    const child=current.process();
    const exit=child.exitCode===null && !child.signalCode
      ? new Promise(resolve=>child.once('exit',resolve)) : child.exitCode;
    await current.close();
    current=undefined;
    assert.equal(await exit,0,'Windows process did not close cleanly');
  }
  async function launch() {
    assert(!current,'Close the previous test instance before restarting');
    const storage=require(path.join(dir,'assistant/electron/storage-paths.cjs')).storagePaths(exe,env);
    assert(storage.isolated && storage.dataRoot===data && storage.serviceRoot===data);
    const app=current=await require('playwright')._electron.launch({executablePath:exe,cwd:work,env,timeout:60000,
      args:['--bank-import-background','--disable-background-timer-throttling','--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows','--disable-background-networking','--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    await app.context().route(/^https?:\/\//i,route=>route.abort());
    const actual=await app.evaluate(({app})=>[app.isPackaged,app.getVersion(),app.getPath('userData'),process.arch]);
    assert.deepEqual(actual,[true,version,data,'x64']);
    const deadline=Date.now()+45000;
    let page;
    do {
      page=app.windows().find(p=>p.url().endsWith('/index.html'));
      if(!page) await new Promise(resolve=>setTimeout(resolve,200));
    } while(!page && Date.now()<deadline);
    assert(page,'Main renderer did not load');
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(30000);
    await page.locator('[data-hk-language-switch]').waitFor({state:'attached'});
    return {app,page};
  }
  try {
    const archive=path.join(work,'payload.7z');
    fs.writeFileSync(archive,payload(bytes),{flag:'wx'});
    for(const args of [['t',archive],['x',archive,'-o'+dir]]) {
      execFileSync(path7za,args,{cwd:work,windowsHide:true,timeout:120000,stdio:['ignore','ignore','inherit']});
    }
    verifyPackage(dir,unpacked,version);
    // Emulate the installer language hint only in the disposable extracted copy.
    fs.writeFileSync(path.join(dir,'resources/housekeeper-language.txt'),'en',{flag:'wx'});
    const result=await callback({launch,close,dir,work,data,env,cli,exe,installer,version});
    await close();
    assert.deepEqual(errors,[]);
    return result;
  } finally {
    await close();
    assert(path.dirname(work)===tmp && /^housekeeper-win-[A-Za-z0-9]{6}$/.test(path.basename(work)) &&
      fs.realpathSync.native(work)===work && !fs.lstatSync(work).isSymbolicLink());
    fs.rmSync(work,{recursive:true,maxRetries:6,retryDelay:250});
  }
}

async function smoke({launch,close,dir,data,env,cli,work,version}) {
  const {page}=await launch();
  const language='[data-hk-language-switch]';
  const selected=code=>language+' [lang='+code+'][data-current=true]';
  await page.locator(selected('en')).waitFor({state:'attached'});
  assert.equal(await page.locator('.hk-mac-controls').count(),0);
  await page.locator(language).evaluate(el=>el.click());
  await page.locator(selected('zh')).waitFor({state:'attached'});
  const routes=await page.locator('[data-hk-route]').evaluateAll(nodes=>nodes.map(el=>el.dataset.hkRoute));
  assert(routes.includes('todo') && routes.length>=8);
  for(const id of routes) {
    await page.locator('[data-hk-route="'+id+'"]').first().evaluate(el=>el.click());
    await page.waitForTimeout(250);
  }
  await page.locator('.hk-sidebar-footer .hk-shell-control').first().evaluate(el=>el.click());
  await require('./test-personalization.cjs')(page);
  await page.locator('.hk-settings-rail nav button').filter({hasText:/关于与赞助|About/i}).first().evaluate(el=>el.click());
  await page.locator('.hk-about-docs button').first().evaluate(el=>el.click());
  const normalize=s=>s.replaceAll('\r','').trim();
  assert.equal(normalize(await page.locator('.hk-about-docs pre').textContent()),normalize(read(dir,'LICENSE').toString('utf8')));
  const result=await exec(process.execPath,[cli,'capabilities','--root',path.join(data,'assistant-entry'),
    '--wait-seconds','25','--min-version',version],{env,cwd:work,windowsHide:true,timeout:36000,maxBuffer:8e6});
  const response=JSON.parse(result.stdout);
  assert(response.userId && response.queryModules.walletCards && response.queryModules.transactions);
  console.log('PASS Windows navigation, bilingual license and assistant API',routes.length,'routes');
  const verifyRestart=await require('./test-mirror-restart.cjs')(page,work,data,response.userId,{cli,env});
  await close();
  const restarted=await launch();
  await restarted.page.locator(selected('zh')).waitFor({state:'attached'});
  const verifyPause=await verifyRestart(restarted.page);
  console.log('PASS Windows language preference after relaunch');
  await close();
  const relaunched=await launch();
  await verifyPause(relaunched.page);
}

async function main() {
  const out=process.argv[2] || 'release-windows';
  if(out==='--prepare') return prepare();
  const installer=path.resolve(root,out,installerName);
  const digest=hash(read(installer));
  await withWindowsInstaller(out,smoke);
  assert.equal(hash(read(installer)),digest,'Installer changed during test');
  fs.writeFileSync(installer+'.sha256',digest+'  '+installerName+'\n');
  console.log('PASS',installerName,digest);
}

module.exports={withWindowsInstaller,smoke};
if(require.main===module) main().catch(error=>{console.error(error);process.exitCode=1;});
