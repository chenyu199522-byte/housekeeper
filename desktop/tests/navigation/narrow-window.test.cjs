'use strict';
// After a Vite build: node --test tests/navigation/narrow-window.test.cjs
// Set HK_NAV_DIST to exercise a different isolated renderer build.
const fs = require('node:fs/promises');
const path = require('node:path');

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  for (const key of ['appData', 'userData', 'sessionData', 'crashDumps', 'temp']) {
    app.setPath(key, process.env.HK_NAV_TEST_PROFILE);
  }
  app.whenReady().then(() => {
    // Do not call show(), capturePage() or use offscreen rendering: each
    // can advance a compositor frame and mask the stuck drawer regression.
    global.win = new BrowserWindow({
      show: false, width: 1360, height: 950, useContentSize: true,
      webPreferences: { backgroundThrottling: false, sandbox: true },
    });
    if(process.platform!=='darwin') global.win.removeMenu();
    return global.win.loadURL('about:blank');
  });
} else {
  const { test } = require('node:test');
  const assert = require('node:assert/strict');
  const { _electron } = require('playwright');
  const dist = path.resolve(process.env.HK_NAV_DIST || path.join(__dirname, '../../dist'));

  test('hidden narrow window allows pointer navigation before the first frame and at high zoom', async t => {
    await fs.access(path.join(dist, 'index.html'));
    const tmp = await fs.realpath(require('node:os').tmpdir());
    const profile = await fs.mkdtemp(path.join(tmp, 'hk-nav-'));
    const env = { ...process.env, HK_NAV_TEST_PROFILE: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    let app;
    t.after(async () => {
      await app?.close();
      if (path.dirname(await fs.realpath(profile)) === tmp && path.basename(profile).startsWith('hk-nav-')) {
        await fs.rm(profile, { recursive: true, force: true, maxRetries: 3 });
      }
    });
    app = await _electron.launch({ executablePath: require('electron'), args: [__filename], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    await page.route('**/*', route => {
      const u = new URL(route.request().url());
      const file = path.resolve(dist, '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
      if (u.origin !== 'http://127.0.0.1' || !file.startsWith(dist + path.sep)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.addInitScript(() => {
      window.katanos = {
        demoMode: true, signalReady: async () => {}, isFullScreen: async () => false,
        onRequestClose: () => () => {}, onFullScreenChanged: () => () => {},
        getRuntimeInfo: async () => ({ userDataPath: 'isolated-demo' }),
      };
    });
    await page.goto('http://127.0.0.1/');
    await page.locator('#app-sidebar').waitFor();

    const click = async (button, label) => {
      await button.waitFor();
      // Check the actual on-screen hit target, without scrolling a hidden row into view.
      const center = await button.evaluate(el => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { x, y, reachable: el.contains(document.elementFromPoint(x, y)) };
      });
      assert.ok(center.reachable, label + ' is not clickable at ' + center.x + ', ' + center.y);
      await page.mouse.click(center.x, center.y);
    };
    for (const [zoom, route] of [[1, 'finance'], [2, 'todo'], [2, 'finance']]) {
      await app.evaluate((_, z) => {
        global.win.setContentSize(760, 660);
        global.win.webContents.setZoomFactor(z);
      }, zoom);
      await page.waitForFunction(z => Math.abs(innerWidth - 760 / z) < 2, zoom, { polling: 40 });
      await click(page.getByRole('button', { name: '打开导航' }), 'menu');
      await click(page.locator('#app-sidebar[data-open=true] [data-hk-route="' + route + '"]'), route);
      await page.locator('#hk-main-content[data-page="' + route + '"]').waitFor();
      if (route === 'finance') {
        await click(page.locator('[data-finance-button="overview"]:visible').first(), 'overview');
        await page.locator('[data-finance-button="overview"][aria-current=page]').first().waitFor();
      }
    }
  });
}
