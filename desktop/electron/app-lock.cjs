'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {atomicJson}=require('./backup-files.cjs')
const cipher=require('./protected-json.cjs')
const {createHmac}=require('node:crypto')
const defaults={version:1,mode:'off',level:'free',minutes:15,allowExternal:false,allowTimers:true}
const fields=({level,mode,minutes,allowExternal,allowTimers})=>({version:1,level,mode,minutes,allowExternal,allowTimers})
function validate(c) {
  if (!c||c.version!==1||!['standard','advanced','free'].includes(c.level)||
    !['startup','idle','off'].includes(c.mode)||(c.level==='free')!==(c.mode==='off')||
    typeof c.allowExternal!=='boolean'||typeof c.allowTimers!=='boolean'||
    !Number.isInteger(c.minutes)||c.minutes<1||c.minutes>1440)throw Error('保护设置无效。')
  return c
}
function authenticate(c,key){
  return createHmac('sha256',key).update(JSON.stringify([fields(c),c.salt,c.wrapped,c.pending??null])).digest('hex')
}
function createLock(dataRoot, notify=()=>{}, clock=Date.now) {
  const file=path.join(dataRoot,'app-lock-v1.json')
  let config={...defaults}, damaged=false
  try{
    const parsed=validate(JSON.parse(fs.readFileSync(file,'utf8')))
    if(parsed.level!=='free'&&(!parsed.salt||!parsed.wrapped||!parsed.tag))throw Error()
    config=parsed
  }catch(e){if(e.code!=='ENOENT')damaged=true}
  let locked=damaged||config.level!=='free', cold=locked, keys, busy=false
  let last=clock(), deniedThrough=0, failures=0, retry=0
  const target=()=>config.pending||config
  const activate=()=>cipher.setProtection(damaged?'advanced':target().level,keys)
  activate()
  const state=()=>({...fields(config),locked,cold,damaged,migrating:!!config.pending,revision:version})
  let version=0
  function publish(){version++;notify(state());return state()}
  function check(){
    if (!locked&&config.mode==='idle'&&clock()-last>=config.minutes*60000)lock()
    return locked
  }
  function lock(){
    if(config.level!=='free'&&!locked){locked=true;publish()}
    return state()
  }
  function touch(){if(!check())last=clock()}
  function suspended(){return damaged||cold||!!config.pending||(check()&&!config.allowExternal)}
  async function serial(fn){
    if(busy||damaged)throw Error('请检查本机保护设置。')
    busy=true
    try{return await fn()}finally{busy=false}
  }
  async function verify(secret) {
    if(clock()<retry)throw Error('尝试过于频繁，请稍后再试。')
    let key
    try{
      key=await cipher.recover(secret,config)
      if(authenticate(config,key)!==config.tag)throw Error()
      retry=failures=0
      return {key,wrapper:{wrapped:config.wrapped,salt:config.salt},hash:config.hash}
    }catch{
      key?.fill(0)
      failures++
      if(failures>=4)retry=clock()+Math.min(30000,1000*2**Math.min(5,failures-4))
      throw Error('密码不正确或保护配置已损坏。')
    }
  }
  const unlock=secret=>serial(async()=>{
    if(!locked)return state()
    const block=suspended()
    const verified=await verify(secret)
    if(keys)verified.key.fill(0)
    else keys=verified
    activate()
    if(block)deniedThrough=clock()
    last=clock();cold=locked=false
    return publish()
  })
  async function persist(c,keyset) {
    const row=c.level==='free'?{...defaults}:{...fields(c),...keyset.wrapper,hash:keyset.hash,...(c.pending?{pending:fields(c.pending)}:{})}
    if(c.level!=='free')row.tag=authenticate(row,keyset.key)
    await atomicJson(file,row)
    config=row
    if(keys&&keys!==keyset)keys.key.fill(0)
    keys=keyset
    activate()
  }
  const configure=choice=>serial(async()=>{
    if(check()||config.pending||!choice)throw Error('请先解锁或完成资料转换。')
    const next=validate(fields(choice))
    if(config.level!=='free'){
      const verified=await verify(choice.current)
      verified.key.fill(0)
    }
    let nextKeys=keys
    if(next.level!=='free'&&(!keys||choice.password)) {
      if(typeof choice.password!=='string'||choice.password.trim().length<8||choice.password.length>256)throw Error('请设置至少 8 位密码。')
      nextKeys=await cipher.createKeys(choice.password,keys?.key)
    }
    if(check())throw Error('请重新解锁。')
    const convert=(config.level==='advanced')!==(next.level==='advanced')
    if(convert) {
      const base=next.level==='advanced'?next:config
      await persist({...base,pending:next},nextKeys)
    } else await persist(next,next.level==='free'?undefined:nextKeys)
    last=clock()
    return publish()
  })
  const complete=convert=>serial(async()=>{
    if(cold||!config.pending)throw Error('没有待完成的转换。')
    await convert()
    const next=config.pending
    await persist(next,next.level==='free'?undefined:keys)
    if(next.level==='free')locked=false
    deniedThrough=clock()
    last=clock()
    return publish()
  })
  return {state,touch,check,lock,configure,unlock,complete,advanced:()=>target().level==='advanced',
    blockExternal:received=>suspended()||(Number.isFinite(received)&&received<=deniedThrough)}
}
module.exports={createLock}
