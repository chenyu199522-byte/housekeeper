'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { _electron } = require('playwright');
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
  async function launch(second) {
    console.log('Starting installed app',process.arch,second?'restart':'fresh');
    const instance = await _electron.launch({executablePath, env, cwd:temp, timeout:75000, args:[
      '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
      '--disable-background-networking','--disable-component-update','--use-mock-keychain','--enable-logging=stderr',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    try {
      await instance.context().route(/^https?:\/\//i,route=>route.abort());
      const info = await instance.evaluate(({app}) => [app.isPackaged,app.getVersion(),app.getPath('userData'),process.arch]);
      assert.deepEqual(info, [true,version,data,process.arch]);
      const deadline = Date.now() + 45000;
      let page;
      do {
        page = instance.windows().find(p => p.url().includes('/index.html'));
        if (!page) await new Promise(resolve => setTimeout(resolve, 200));
      } while (!page && Date.now() < deadline);
      assert(page, 'Main renderer did not load');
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
        console.log('PASS language preference after relaunch');
        return;
      }
      assert.equal(await page.locator('.hk-mac-controls').count(),1);
      const initial = await lang.locator('[data-current=true]').getAttribute('lang');
      assert(['en','zh'].includes(initial));
      const changed = initial==='zh'?'en':'zh';
      const width = await page.evaluate(()=>window.innerWidth);
      if (width<1300) {
        const main = await instance.browserWindow(page);
        await main.evaluate((win,factor)=>win.webContents.setZoomFactor(factor),width/1360);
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
      assert.deepEqual(errors,[]);
      return changed;
    } finally {
      await instance.close();
    }
  }
  const changed = await launch();
  if(!restoreDir) assert(['en','zh'].includes(changed));
  await launch(changed);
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
    await check(bundle,temp);
    run('codesign','--verify','--deep','--strict',bundle);
    console.log('PASS macOS disk image', process.arch, version);
  } finally {
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
module.exports={withMacInstaller,exercise};
if(require.main===module) withMacInstaller(exercise).catch(error=>{console.error(error);process.exitCode=1;});
