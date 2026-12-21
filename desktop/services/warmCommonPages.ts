// Load the intended destination without mounting it or touching the profile.
// Transient pointer passes, disabled routes and hidden windows do not trigger IO.
export function warmCommonPages(
  enabled:(route:string)=>boolean,
  prepare:(route:string)=>Promise<void>|void,
) {
  let timer:number|undefined
  const cancel=()=>{ window.clearTimeout(timer); timer=undefined }
  function warm(event:Event){
    cancel()
    const el=event.target
    if(!(el instanceof Element))return
    const button=el.closest<HTMLButtonElement>('#app-sidebar button[data-hk-route]')
    const route=button?.dataset.hkRoute
    if(!route||!button||button.disabled||button.hasAttribute('aria-current'))return
    timer=window.setTimeout(()=>{
      if(!document.hidden&&button.isConnected&&!button.disabled&&enabled(route)) {
        try { Promise.resolve(prepare(route)).catch(()=>{}) } catch { /* Navigation can retry. */ }
      }
    },event.type==='pointerover'?80:0)
  }
  document.addEventListener('pointerover',warm,true)
  document.addEventListener('pointerout',cancel,true)
  document.addEventListener('focusin',warm,true)
  document.addEventListener('focusout',cancel,true)
  document.addEventListener('visibilitychange',cancel)
  return ()=>{
    cancel()
    document.removeEventListener('pointerover',warm,true)
    document.removeEventListener('pointerout',cancel,true)
    document.removeEventListener('focusin',warm,true)
    document.removeEventListener('focusout',cancel,true)
    document.removeEventListener('visibilitychange',cancel)
  }
}

// Only routes backed by bundled imports. Do not enumerate extensions, open a
// page, or request any of its records. Explicit navigation and pointer intent
// use the same deduplicated prepare() without waiting for this queue.
const idleRoutes = ['finance','ubLedger','agenda','journal','habits','bookshelf','archives','assistantActivity','todo']

export function warmIdlePages(
  enabled:(route:string)=>boolean,
  prepare:(route:string)=>Promise<void>|void,
  interactive:()=>boolean,
) {
  if (!window.requestIdleCallback || !window.cancelIdleCallback) return () => {}
  let timer:number|undefined, idle:number|undefined
  let stopped=false, loading=false, index=0
  // Electron can report a visible document for a hidden, unthrottled window.
  // The first foreground focus follows presentation of the startup frame.
  const foreground=()=>!stopped && !document.hidden && document.hasFocus() &&
    !document.documentElement.hasAttribute('data-hk-locked')
  function pause(){
    window.clearTimeout(timer)
    if(idle!==undefined)window.cancelIdleCallback(idle)
    timer=idle=undefined
  }
  function schedule(){
    if(index===idleRoutes.length){ stop(); return }
    if(!foreground()||loading||timer!==undefined||idle!==undefined)return
    timer=window.setTimeout(()=>{
      timer=undefined
      if(foreground())idle=window.requestIdleCallback(run)
    },index===0?800:240)
  }
  async function run(deadline:IdleDeadline){
    idle=undefined
    if(!foreground())return
    // A full frame can be shorter than 8ms on a high-refresh display.
    if(!interactive()||deadline.timeRemaining()<4||document.querySelector('#app-sidebar [aria-busy=true]')){
      schedule()
      return
    }
    while(index<idleRoutes.length){
      const route=idleRoutes[index++]
      if(!enabled(route))continue
      loading=true
      try { await prepare(route) } catch { /* A click can retry a failed import. */ }
      finally { loading=false; schedule() }
      return
    }
    stop()
  }
  function visibility(){ if(document.hidden)pause(); else schedule() }
  window.addEventListener('focus',schedule)
  window.addEventListener('blur',pause)
  document.addEventListener('visibilitychange',visibility)
  schedule()
  function stop(){
    stopped=true
    pause()
    window.removeEventListener('focus',schedule)
    window.removeEventListener('blur',pause)
    document.removeEventListener('visibilitychange',visibility)
  }
  return stop
}
