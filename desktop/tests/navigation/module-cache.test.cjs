'use strict'
// Isolated demo database, no network access. HK_NAV_DIST points to a Vite build.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright')
const dist=path.resolve(process.env.HK_NAV_DIST||path.join(__dirname,'../../dist'))

test('sidebar visits resume the real modules, detach prior content and respect record jumps',async t=>{
  const browser=await chromium.launch({headless:true,channel:fs.existsSync(chromium.executablePath())?undefined:'chrome'})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1792,height:1008},serviceWorkers:'block'})
  page.setDefaultTimeout(6000)
  const failures=[]
  page.on('pageerror',error=>failures.push(error.message))
  await page.route('**/*',route=>{
    const u=new URL(route.request().url())
    const file=path.resolve(dist,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname))
    if(u.origin!=='http://127.0.0.1'||!file.startsWith(dist+path.sep))return route.abort()
    return route.fulfill({path:file})
  })
  await page.addInitScript(()=>{
    sessionStorage.setItem('housekeeper-demo-size','13')
    window.katanos={demoMode:true,signalReady:async()=>{},onRequestClose:()=>()=>{},
      onFullScreenChanged:()=>()=>{},isFullScreen:async()=>false}
  })
  await page.goto('http://127.0.0.1/')
  await page.locator('#app-sidebar').waitFor()
  const visit=async(route,shouldResume)=>{
    await page.locator('#app-sidebar [data-hk-route="'+route+'"]').click()
    await page.locator('#hk-main-content[data-page="'+route+'"]').waitFor()
    const status=await page.evaluate(async id=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const main=document.getElementById('hk-main-content')
      const root=main.querySelector('[data-hk-module]')
      window.testVisits ||= new Map()
      const reused=window.testVisits.get(id)===root
      window.testVisits.set(id,root)
      return {id:root?.dataset.hkModule,reused,children:root?.childElementCount,
        owners:document.querySelectorAll('[data-hk-module]').length,
        errors:main.querySelectorAll('[data-page-error]').length,
        dialogs:document.querySelectorAll('dialog[open],.hk-modal-presence').length}
    },route)
    assert.equal(status.id,route)
    assert.ok(status.children>0)
    assert.equal(status.errors,0)
    assert.equal(status.owners,1)
    assert.equal(status.dialogs,0)
    if(shouldResume!==undefined)assert.equal(status.reused,shouldResume,route)
  }
  const routes=['todo','finance','ubLedger','journal','agenda','habits','bookshelf','archives','assistantActivity']
  for(const route of routes)await visit(route,false)
  for(const route of routes)await visit(route,true)
  await visit('finance',true)
  assert.equal(await page.locator('[data-finance-button="planning"]').count(),0)
  await page.locator('[data-finance-button="overview"]:visible').first().click()
  await visit('journal',true)
  await visit('finance',true)
  await page.locator('[data-finance-button="overview"][aria-current="page"]').first().waitFor()
  await visit('journal',true)
  await page.setViewportSize({width:760,height:660})
  await page.getByRole('button',{name:'打开导航'}).click()
  await visit('finance',true)
  await page.locator('[data-hk-module=finance] .ve-surface[data-studio-narrow=true]').first().waitFor()
  await page.setViewportSize({width:1792,height:1008})
  await visit('archives',true)
  await page.getByRole('button',{name:'添加档案',exact:true}).first().click()
  await page.locator('dialog[open]').first().waitFor()
  // Simulate a cross-module command while a native dialog owns the focus.
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('katanos:navigate',{detail:{page:'todo'}})))
  await page.locator('#hk-main-content[data-page=todo]').waitFor()
  await visit('archives',false)
  await page.locator('.hk-sample-bar').getByRole('button',{name:'收支流向',exact:true}).click()
  await page.locator('#hk-main-content[data-page=finance] .fm-flow:visible').first().waitFor()
  assert.deepEqual(failures,[])
})
