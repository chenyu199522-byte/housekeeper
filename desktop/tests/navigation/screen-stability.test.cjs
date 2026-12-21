'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

test('module viewport, filters and view tabs keep their geometry when switching', async t => {
  const dist = path.resolve(process.env.HK_NAV_DIST || path.join(__dirname, '../../dist'));
  const browser = await chromium.launch({headless:true, channel:fs.existsSync(chromium.executablePath()) ? undefined : 'chrome'});
  t.after(()=> browser.close());
  const p = await browser.newPage({serviceWorkers:'block', locale:'zh-CN'});
  const errors = [], shifts = [];
  let clicks=0, opened=0;
  p.setDefaultTimeout(5000);
  p.on('pageerror', e=>errors.push(e.message));
  await p.route('**/*', route=>{
    const u = new URL(route.request().url());
    const file = path.resolve(dist,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(u.origin!=='http://127.0.0.1'||!file.startsWith(dist+path.sep))return route.abort();
    return route.fulfill({path:file});
  });
  await p.addInitScript(()=>{
    sessionStorage.setItem('housekeeper-demo-size','13');
    window.katanos={demoMode:true,signalReady:async()=>{},onRequestClose:()=>()=>{},onFullScreenChanged:()=>()=>{},isFullScreen:async()=>true};
  });
  await p.goto('http://127.0.0.1/');
  await p.locator('#app-sidebar').waitFor();
  const ids = await p.locator('#app-sidebar [data-hk-route]').evaluateAll(nodes=>nodes.map(n=>n.dataset.hkRoute));
  const selectors = {
    todo:'.todo-tabs button', agenda:'.agenda-switch-views button', habits:'.habit-filter-options button',
    journal:'.journal-mood-filters button[aria-pressed]', bookshelf:'.collection-tabs button', archives:'.collection-tabs button',
    ubLedger:'.wd-navigation [data-view]'
  };
  const frame = ()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  const geometry = el => {
    const r = el.getBoundingClientRect();
    return [r.left,r.top,r.width,r.height,el.clientWidth];
  };
  for (const [width,height,scale] of [[1920,1080,1],[1366,768,1.15],[1024,768,1],[760,660,1.15],[480,610,1],[390,500,1.1]]) {
    await p.setViewportSize({width,height});
    await p.evaluate(s=>{document.documentElement.style.fontSize=16*s+'px'},scale);
    await p.waitForTimeout(180);
    let first;
    const seen=[];
    const check = (id,a,b)=>{
      if(a.some((v,i)=>Math.abs(v-b[i])>1))shifts.push({width,id,a,b});
    };
    for (const id of [...ids.filter(id=>id!=='demoGuide'),'finance','todo']) {
      await p.locator('#app-sidebar [data-hk-route="'+id+'"]').evaluate(el=>el.click());
      const root = p.locator('#hk-main-content[data-page="'+id+'"]');
      await root.waitFor();
      await frame();
      const box=await root.evaluate(geometry);
      first??=box;
      check('main '+id,first,box);
      opened++;
      if (!selectors[id] || seen.includes(id)) continue;
      const tabs = root.locator(selectors[id]).filter({visible:true});
      const count=await tabs.count();
      if(!count)continue;
      seen.push(id);
      for(const i of [...Array(Math.min(count,6)).keys(),0]) {
        const tab=tabs.nth(i);
        const a=await tab.evaluate(geometry);
        await tab.evaluate(el=>el.click());
        await frame();
        const b=await tab.evaluate(geometry);
        check(id+' '+i,a,b);
        clicks++;
      }
    }
    console.log(width, seen.join(' '));
  }
  console.log({opened,clicks,shifts:shifts.length}, JSON.stringify(shifts.slice(0,35)));
  assert.ok(clicks>=70 && opened>=48);
  assert.deepEqual(errors,[]);
  assert.equal(shifts.length,0);
});