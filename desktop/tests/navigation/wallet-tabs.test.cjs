'use strict'
// Run after Vite build. Uses a fresh browser context and a synthetic wallet.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright')
const dist=path.resolve(process.env.HK_NAV_DIST||path.join(__dirname,'../../dist'))

test('wallet tab positions survive both short and long pages', async t=>{
 const browser=await chromium.launch({headless:true,channel:fs.existsSync(chromium.executablePath())?undefined:'chrome'})
 t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:1792,height:1008},serviceWorkers:'block'})
 page.setDefaultTimeout(5000)
 await page.route('**/*',route=>{
   const u=new URL(route.request().url())
   const file=path.resolve(dist,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname))
   if(u.origin!=='http://127.0.0.1'||!file.startsWith(dist+path.sep))return route.abort()
   return route.fulfill({path:file})
 })
 await page.addInitScript(()=>{
   sessionStorage.setItem('housekeeper-demo-size','13')
   window.katanos={demoMode:true,signalReady:async()=>{},onRequestClose:()=>()=>{},onFullScreenChanged:()=>()=>{},isFullScreen:async()=>false}
 })
 await page.goto('http://127.0.0.1/')
 await page.locator('.hk-sample-bar').getByRole('button',{name:'收支流向',exact:true}).click()
 await page.locator('.fm-flow').getByRole('button',{name:'月总结',exact:true}).first().click()
 await page.locator('.nf-out .nf-node:has-text("Chase Sapphire") .nf-origin').first().dblclick()
 const rail=page.locator('.wallet-rail')
 const active=rail.locator('[data-wallet-tab][aria-pressed=true]')
 const tab=name=>rail.locator('[data-wallet-tab="'+name+'"]')
 await rail.waitFor()
 const names=await rail.locator('[data-wallet-tab]').evaluateAll(items=>items.map(x=>x.dataset.walletTab))
 assert.deepEqual(names,['archive','info','benefits','offers','history','flow'])
 const frame=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
 for(const [width,height] of [[1792,1008],[760,660],[384,676]]){
   await page.setViewportSize({width,height})
   await frame()
   for(const mode of ['partial','bottom']){
     await tab('benefits').click()
     await frame()
     await rail.evaluate((el,pos)=>{
       let host=el.parentElement
       while(!['auto','scroll'].includes(getComputedStyle(host).overflowY))host=host.parentElement
       const room=host.getBoundingClientRect().height
       const top=host.scrollTop+el.previousElementSibling.getBoundingClientRect().bottom-host.getBoundingClientRect().top
       host.scrollTop=pos==='bottom'?host.scrollHeight:Math.max(1,top-room/2)
     },mode)
     await frame()
     const before=await rail.boundingBox()
     for(const name of ['history','archive','flow','info','offers','benefits']){
       const b=await tab(name).boundingBox()
       // A raw pointer cannot mask a moving tab with Playwright auto-scrolling.
       await page.mouse.click(b.x+b.width/2,b.y+b.height/2)
       await frame()
       assert.equal(await active.getAttribute('data-wallet-tab'),name)
       assert.equal(await active.evaluate(e=>getComputedStyle(e).outlineStyle),'none')
       assert.ok(await active.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
       const after=await rail.boundingBox()
       for(const key of ['x','y','width','height'])assert.ok(Math.abs(before[key]-after[key])<1,width+' '+mode+' '+name+' '+key)
     }
   }
 }
 await page.keyboard.press('ArrowRight')
 await frame()
 assert.equal(await active.getAttribute('data-wallet-tab'),'offers')
 assert.ok(await active.evaluate(e=>e===document.activeElement&&getComputedStyle(e).outlineStyle!=='none'))
})
