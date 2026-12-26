'use strict'
// Deliberately opt-in. Exercise the encrypted file exchange and its cursor,
// not a database or a cloud transport. No network or user configuration.
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const {createSyncStore}=require(path.join(process.argv[2]?path.resolve(process.argv[2]):
  path.resolve(__dirname,'../desktop/electron'),'sync-files.cjs'))
const date=i=>new Date(Date.UTC(2016,0,1)+Math.floor(i*3653/100000)*86400000).toISOString().slice(0,10)
const amount=i=>(i%23000+1)/100
const transaction=i=>['c/transactions/stress-'+i,{id:'stress-'+i,userId:'@paired',date:date(i),
  description:'Sample '+i,type:'expense',amount:amount(i),assetAccountId:'sample',sourceType:'manual'}]
const account=['u/financeAccounts/sample',{id:'sample',name:'Mock',type:'debit'}]
const start=Date.now()
const metrics={}
async function timed(label,fn){
  global.gc?.()
  const before=Date.now()
  const r=await fn()
  metrics[label]=Date.now()-before
  return r
}

async function run(){
  const tmp=await fs.realpath(os.tmpdir())
  const home=await fs.mkdtemp(path.join(tmp,'hk-sync-stress-'))
  try{
    async function replica(name){
      const root=path.join(home,name)
      await fs.mkdir(root)
      const store=createSyncStore({root})
      return (op,p)=>store.command(name,op,p)
    }
    const folder=path.join(home,'test-only')
    await fs.mkdir(folder)
    const [a,b,c]=await Promise.all(['A','B','C'].map(replica))
    const pairing={folder,scope:'finance',account:'fake.account',password:randomUUID()}
    const {key,spaceId}=await a('create',pairing)
    await b('join',{...pairing,key})
    await c('join',{...pairing,key})
    const dir=path.join(folder,'Housekeeper-Sync-'+spaceId)
    const sync=async(peer,records)=>{
      const {token,changes,sent,received,conflicts}=await peer('exchange',{scope:'finance',records})
      assert.equal(conflicts,0)
      await peer('finish',{token})
      return {changes,sent,received}
    }
    const history=label=>[account[0],{...account[1],name:label}]
    await timed('history120',async()=>{
      for(let i=1;i<=120;i++){
        const pushed=await sync(a,[history('Month '+i)])
        assert.equal(pushed.sent,1)
      }
    })
    const packets=async()=>(await fs.readdir(dir)).filter(x=>x.endsWith('.hks'))
    const names=await packets()
    assert.equal(names.length,120)
    const bulk=[history('Month 120'),...Array.from({length:100000},(_,i)=>transaction(i))]
    assert.equal(bulk[1][1].date,'2016-01-01')
    assert.equal(bulk.at(-1)[1].date,'2025-12-31')
    const first=await timed('publish100k',()=>sync(a,bulk))
    assert.equal(first.sent,100000)
    assert.equal(first.received,0)
    assert.equal((await packets()).length,121)
    const saved=path.join(dir,names[0]),pending=saved+'.waiting'
    await fs.rename(saved,pending)
    await assert.rejects(sync(b,[]),/Missing history/)
    await fs.rename(pending,saved)
    const expected=bulk.reduce((total,[,v])=>total+Math.round((v.amount||0)*100),0)
    for(const [name,client] of [['B',b],['C',c]]){
      const imported=await timed('receive'+name,()=>sync(client,[]))
      assert.equal(imported.sent,0)
      assert.equal(imported.received,100001)
      const rows=new Map(imported.changes)
      assert.equal(rows.size,100001)
      for(const [key,v] of bulk)assert.deepEqual(rows.get(key),v)
      assert.equal(imported.changes.reduce((total,[,v])=>total+Math.round((v.amount||0)*100),0),expected)
    }
    const replay=await timed('replay',()=>sync(c,bulk))
    assert.deepEqual([replay.sent,replay.received],[0,0])
    bulk.at(-1)[1].amount+=1
    const update=await timed('oneCorrection',()=>sync(a,bulk))
    assert.deepEqual([update.sent,update.received],[1,0])
    const old=[...bulk.slice(0,-1),transaction(99999)]
    const changed=await timed('receiveCorrection',()=>sync(b,old))
    assert.deepEqual(changed.changes,[bulk.at(-1)])
    const files=await packets()
    assert.equal(files.length,122)
    const totalBytes=(await Promise.all(files.map(async n=>(await fs.stat(path.join(dir,n))).size))).reduce((x,y)=>x+y,0)
    console.log(JSON.stringify({ok:true,scope:'local encrypted file transport',records:100000,
      firstDate:bulk[1][1].date,lastDate:bulk.at(-1)[1].date,profiles:3,packets:files.length,
      totalBytes,originalCents:expected,afterCorrectionCents:expected+100,
      missingHistoryBlocked:true,replayWrites:0,changedRows:1,
      maxRssMiB:Math.ceil(process.resourceUsage().maxRSS/1024),ms:metrics,durationMs:Date.now()-start}))
  }finally{
    assert.equal(path.dirname(home),tmp)
    assert.ok(path.basename(home).startsWith('hk-sync-stress-'))
    await fs.rm(home,{recursive:true,force:true,maxRetries:3})
  }
}
run().catch(e=>{console.error(e.message.slice(0,400));process.exitCode=1})
