'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
// Use the packaged executable directly. Observe the renderer via its ephemeral
// loopback port without attaching a debugger to the Node main process.
async function startApp(executablePath,env,temp,data) {
  const {spawn}=require('node:child_process');
  const {chromium}=require('playwright');
  const portFile=path.join(data,'DevToolsActivePort');
  fs.rmSync(portFile,{force:true});
  const child=spawn(executablePath,[
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
    '--disable-background-networking','--disable-component-update','--use-mock-keychain','--enable-logging=stderr',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
  ],{env,cwd:temp,stdio:['ignore','pipe','pipe']});
  let output='',browser,page;
  for(const stream of [child.stdout,child.stderr]) stream.on('data',buf=>{output=(output+buf).slice(-12000)});
  const exited=new Promise(resolve=>{
    child.once('exit',code=>resolve(code));
    child.once('error',e=>{output+=e.message;resolve(-1)});
  });
  const alive=()=>child.pid && child.exitCode===null && child.signalCode===null;
  async function close() {
    try {
      if(page && !page.isClosed() && alive()) {
        await page.evaluate(()=>window.dispatchEvent(new Event('katanos:openExitPrompt'))).catch(()=>{});
        const timer=setTimeout(()=>{if(alive())child.kill('SIGKILL')},18000);
        try {assert.equal(await exited,0,'App did not quit cleanly')} finally {clearTimeout(timer)}
      }
    } finally {
      if(alive()) child.kill('SIGKILL');
      await browser?.close().catch(()=>{});
    }
  }
  try {
    const end=Date.now()+55000;
    let port;
    while(alive() && Date.now()<end) {
      if(fs.existsSync(portFile)) port=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
      if(port>0) break;
      await new Promise(r=>setTimeout(r,200));
    }
    assert(port>0,'No renderer debugging port');
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:20000});
    const context=browser.contexts()[0];
    await context.route(/^https?:\/\//i,route=>route.abort());
    while(alive() && Date.now()<end) {
      page=context.pages().find(p=>p.url().includes('/index.html'));
      if(page) break;
      await new Promise(r=>setTimeout(r,200));
    }
    assert(page,'No main window');
    return {page,close};
  } catch(error) {
    console.error('Isolated launch diagnostics',child.exitCode,fs.existsSync(data)?fs.readdirSync(data):'no profile',output);
    if(alive() && process.env.GITHUB_ACTIONS==='true') {
      const sample=path.join(temp,'sample.txt');
      await exec('/usr/bin/sample',[String(child.pid),'1','-file',sample],{timeout:10000}).catch(()=>{});
      if(fs.existsSync(sample)) console.error(fs.readFileSync(sample,'utf8').split('\n').slice(22,58).join('\n'));
    }
    await close();
    throw error;
  }
}
const { image, host, run } = require('./build-mac.cjs');
const { version } = require('../package.json');

async function exercise(bundle, temp, restoreDir) {
  const executablePath = path.join(bundle,'Contents/MacOS/Housekeeper');
  const resources = path.join(bundle,'Contents/Resources');
  const data = path.join(temp,'Test Profile');
  const env = { PATH:process.env.PATH, TMPDIR:temp+'/', HOME:temp, KATANOS_DATA_DIR:data, LANG:'en_US.UTF-8',
    ELECTRON_ENABLE_LOGGING:'1', ELECTRON_ENABLE_STACK_DUMPING:'1' };
  for (const key of ['USER','LOGNAME','SHELL','__CF_USER_TEXT_ENCODING']) {
    if(process.env[key]) env[key]=process.env[key];
  }
  const errors = [];
  let verifyRestart;
  async function launch(second) {
    console.log('Starting installed app',process.arch,second?'restart':'fresh');
    const {page,close}=await startApp(executablePath,env,temp,data);
    try {
      const info=await page.evaluate(()=>window.katanos.getAppInfo());
      assert.deepEqual([info.isPackaged,info.appVersion,info.userDataPath,info.arch],[true,version,data,process.arch]);
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(30000);
      const lang = page.locator('[data-hk-language-switch]');
      const checkLang = code => lang.locator('[lang='+code+'][data-current=true]').waitFor({state:'attached'});
      await lang.waitFor({state:'attached'});
      if(restoreDir) {
        const {restorePage,verifyPage}=require('./test-migration.cjs');
        if(!second) await restorePage(page,restoreDir);
        await verifyPage(page);
        return true;
      }
      if(second) {
        await checkLang(second);
        verifyRestart=await verifyRestart(page);
        console.log('PASS language preference after relaunch');
        return;
      }
      assert.equal(await page.locator('.hk-mac-controls').count(),1);
      const initial = await lang.locator('[data-current=true]').getAttribute('lang');
      assert(['en','zh'].includes(initial));
      const changed = initial==='zh'?'en':'zh';
      const width = await page.evaluate(()=>window.innerWidth);
      if (width<1300) {
        await page.setViewportSize({width:1360,height:860});
      }
      await lang.click();
      await checkLang(changed);
      console.log('PASS language switch');
      const routes = await page.locator('[data-hk-route]').evaluateAll(items => items.map(e=>e.dataset.hkRoute));
      assert(routes.includes('todo') && routes.length>=8);
      for(const id of routes) {
        const selector='[data-hk-route="'+id+'"]';
        await page.locator(selector).first().click();
        await page.locator(selector+'[aria-current=page]:not([aria-busy=true])').first().waitFor();
      }
      console.log('PASS navigation',routes.length);
      await page.locator('.hk-sidebar-footer .hk-shell-control').first().click();
      await require('./test-personalization.cjs')(page);
      await page.locator('.hk-settings-rail nav button').filter({hasText:/关于与赞助|About/i}).first().click();
      await page.locator('.hk-about-docs button').first().click();
      const normalize = text => text.replaceAll('\r','').trim();
      const license = fs.readFileSync(path.join(resources,'LICENSE'),'utf8');
      assert.equal(normalize(await page.locator('.hk-about-docs pre').innerText()), normalize(license));
      assert(license.includes('may use any AI tool'));
      console.log('PASS packaged license');
      const cli=path.join(resources,'assistant/scripts/housekeeper.cjs');
      const result=await exec(process.execPath,[cli,'capabilities','--root',path.join(data,'assistant-entry'),
        '--wait-seconds','25','--min-version',version],{env,timeout:36000,maxBuffer:8000000});
      const response=JSON.parse(result.stdout);
      assert(response.userId && response.queryModules.walletCards && response.queryModules.transactions);
      console.log('PASS read-only assistant API');
      verifyRestart=await require('./test-mirror-restart.cjs')(page,temp,data,response.userId,{cli,env});
      assert.deepEqual(errors,[]);
      return changed;
    } finally {
      await close();
    }
  }
  const changed = await launch();
  if(!restoreDir) assert(['en','zh'].includes(changed));
  await launch(changed);
  if(!restoreDir) await launch(changed); // Check the automatic local-change pause after another restart.
  assert.deepEqual(errors, []);
}

async function withMacInstaller(check) {
  host();
  // Keep the Unix socket path well below macOS sun_path limits, including Chromium's temporary suffix.
  const temp=fs.realpathSync(fs.mkdtempSync('/private/tmp/hk-mac-'));
  const mount=path.join(temp,'disk');
  const bundle=path.join(temp,'Test Applications/Housekeeper.app');
  fs.mkdirSync(path.dirname(bundle));
  run('hdiutil','attach','-readonly','-nobrowse','-mountpoint',mount,image);
  try {
    assert.equal(fs.readlinkSync(path.join(mount,'Applications')),'/Applications');
    run('ditto',path.join(mount,'Housekeeper.app'),bundle);
  } finally {
    run('hdiutil','detach',mount);
  }
  try {
    run('codesign','--verify','--deep','--strict',bundle);
    run('lipo',path.join(bundle,'Contents/MacOS/Housekeeper'),'-verify_arch',process.arch==='arm64'?'arm64':'x86_64');
    const asar=require('@electron/asar');
    const archive=path.join(bundle,'Contents/Resources/app.asar');
    for(const file of ['electron/main.cjs','electron/preload.cjs','electron/mac-desktop.cjs','dist/index.html']) {
      assert(asar.extractFile(archive,file).equals(fs.readFileSync(path.resolve(__dirname,'..',file))),file);
    }
    await check(bundle,temp);
    run('codesign','--verify','--deep','--strict',bundle);
    console.log('PASS macOS disk image', process.arch, version);
  } finally {
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
module.exports={withMacInstaller,exercise};
if(require.main===module) withMacInstaller(exercise).catch(error=>{console.error(error);process.exitCode=1;});
