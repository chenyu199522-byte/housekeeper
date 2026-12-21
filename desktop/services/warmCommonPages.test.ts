import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {warmCommonPages,warmIdlePages} from './warmCommonPages'

describe('Intent-based module loading',()=>{
  const prepare=vi.fn()
  let stop:()=>void
  const event=(type:string,id='finance')=>document.getElementById(id)?.dispatchEvent(new Event(type,{bubbles:true}))
  beforeEach(()=>{
    vi.useFakeTimers()
    vi.spyOn(document,'hidden','get').mockReturnValue(false)
    document.body.innerHTML='<div id="app-sidebar"><button data-hk-route="finance"><span id="finance"></span></button><button id="books" data-hk-route="books"></button><button id="current" data-hk-route="home" aria-current="page"></button></div>'
    prepare.mockClear()
    stop=warmCommonPages(route=>route!=='books',prepare)
  })
  afterEach(()=>{
    stop()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  it('starts idle without preloading and ignores disabled or active destinations',()=>{
    vi.advanceTimersByTime(60000)
    for (const id of ['current','books']){event('pointerover',id);vi.advanceTimersByTime(100)}
    event('pointerover')
    vi.advanceTimersByTime(64)
    event('pointerout')
    vi.advanceTimersByTime(100)
    expect(prepare).not.toHaveBeenCalled()
    event('pointerover')
    vi.advanceTimersByTime(80)
    expect(prepare).toHaveBeenCalledExactlyOnceWith('finance')
  })
  it('prepares on keyboard focus and cancels on unmount or backgrounding',()=>{
    event('focusin')
    vi.advanceTimersByTime(1)
    event('pointerover')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(90)
    event('focusin')
    stop()
    event('pointerover')
    vi.advanceTimersByTime(100)
    expect(prepare).toHaveBeenCalledExactlyOnceWith('finance')
  })
})

describe('Foreground-only idle module loading',()=>{
  const prepare=vi.fn<(route:string)=>Promise<void>|void>()
  const tasks=new Map<number,IdleRequestCallback>()
  let focused:boolean, hidden:boolean, ready:boolean, sequence:number
  let stop:()=>void
  function runIdle(time=30){
    const [key,callback]=Array.from(tasks)[0]
    tasks.delete(key)
    return callback({didTimeout:false,timeRemaining:()=>time})
  }
  const start=(enabled=(_route:string)=>true)=>stop=warmIdlePages(enabled,prepare,()=>ready)
  beforeEach(()=>{
    vi.useFakeTimers()
    focused=ready=true
    hidden=false
    sequence=0
    tasks.clear()
    prepare.mockReset()
    vi.spyOn(document,'hidden','get').mockImplementation(()=>hidden)
    vi.spyOn(document,'hasFocus').mockImplementation(()=>focused)
    vi.stubGlobal('requestIdleCallback',(task:IdleRequestCallback)=>{tasks.set(++sequence,task);return sequence})
    vi.stubGlobal('cancelIdleCallback',(key:number)=>tasks.delete(key))
  })
  afterEach(()=>{
    stop?.()
    document.documentElement.removeAttribute('data-hk-locked')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  it('leaves first paint alone and yields if there is no frame budget',async()=>{
    ready=false
    start()
    vi.advanceTimersByTime(500)
    expect(tasks.size).toBe(0)
    vi.advanceTimersByTime(500)
    await runIdle()
    ready=true
    vi.advanceTimersByTime(1000)
    await runIdle(1)
    expect(prepare).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    await runIdle()
    expect(prepare).toHaveBeenCalledExactlyOnceWith('finance')
  })
  it('waits for foreground focus even when a hidden Electron window reports visible',async()=>{
    focused=false
    start()
    vi.advanceTimersByTime(60000)
    expect(tasks.size).toBe(0)
    focused=true
    window.dispatchEvent(new Event('focus'))
    vi.advanceTimersByTime(1000)
    expect(tasks.size).toBe(1)
    hidden=true
    document.dispatchEvent(new Event('visibilitychange'))
    expect(tasks.size).toBe(0)
    hidden=false
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(1000)
    document.documentElement.setAttribute('data-hk-locked','')
    await runIdle()
    expect(prepare).not.toHaveBeenCalled()
  })
  it('only imports one enabled module per idle turn, waits for settlement, and stops on unmount',async()=>{
    let release!:()=>void
    const first=new Promise<void>(resolve=>{release=resolve})
    prepare.mockReturnValueOnce(first).mockRejectedValueOnce(new Error('retry on click'))
    start(route=>route!=='ubLedger')
    vi.advanceTimersByTime(1000)
    const loading=runIdle()
    vi.advanceTimersByTime(60000)
    expect(prepare).toHaveBeenCalledExactlyOnceWith('finance')
    expect(tasks.size).toBe(0)
    release()
    await loading
    vi.advanceTimersByTime(1000)
    await runIdle()
    expect(prepare).toHaveBeenLastCalledWith('agenda')
    vi.advanceTimersByTime(1000)
    expect(tasks.size).toBe(1)
    stop()
    vi.advanceTimersByTime(60000)
    expect(tasks.size).toBe(0)
    expect(prepare).toHaveBeenCalledTimes(2)
  })
  it('does not start a timed import when the browser has no idle API',()=>{
    vi.stubGlobal('requestIdleCallback',undefined)
    start()
    vi.advanceTimersByTime(60000)
    expect(prepare).not.toHaveBeenCalled()
  })
  it('finishes the bundled queue without loading a disabled or third-party route',async()=>{
    start(route=>!['finance','journal'].includes(route))
    for(let i=0;i<7;i++){
      vi.advanceTimersByTime(1000)
      await runIdle(6)
    }
    expect(prepare.mock.calls.map(([route])=>route)).toEqual([
      'ubLedger','agenda','habits','bookshelf','archives','assistantActivity','todo',
    ])
    window.dispatchEvent(new Event('focus'))
    vi.advanceTimersByTime(60000)
    expect(tasks.size).toBe(0)
  })
})
