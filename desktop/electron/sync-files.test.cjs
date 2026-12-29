'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {randomBytes,createCipheriv} = require('node:crypto')
const {createSyncStore} = require('./sync-files.cjs')

const credentials = {account:'audit.demo',password:'Only-for-this-test',scope:'all'}

async function fixture(t) {
  const tmp = await fs.realpath(os.tmpdir())
  const base = await fs.mkdtemp(path.join(tmp,'hk-sync-test-'))
  t.after(async()=>{
    assert.equal(path.dirname(base),tmp)
    assert.ok(path.basename(base).startsWith('hk-sync-test-'))
    await fs.rm(base,{recursive:true,force:true,maxRetries:3})
  })
  const folder = path.join(base,'shared')
  await fs.mkdir(folder)
  const device = async(name,user=name)=>{
    const root = path.join(base,name)
    await fs.mkdir(root,{recursive:true})
    const store = createSyncStore({root})
    return (action,payload)=>store.command(user,action,action==='exchange'?{scope:'all',...payload}:payload)
  }
  const pair = async()=>{
    const a = await device('one'), b = await device('two')
    const {key,spaceId} = await a('create',{...credentials,folder})
    await b('join',{...credentials,folder,key})
    return {a,b,dir:path.join(folder,'Housekeeper-Sync-'+spaceId)}
  }
  return {base,folder,device,pair}
}

async function mirrorFixture(t){
  const f=await fixture(t),a=await f.device('cloud'),b=await f.device('desktop')
  const request={...credentials,folder:f.folder,mirror:true}
  const created=await a('create',request)
  const joined=await b('join',{...request,key:created.key})
  const dir=path.join(f.folder,'Housekeeper-Mirror-'+created.spaceId)
  return {...f,request,a,b,created,joined,dir,file:path.join(dir,'latest.hkm')}
}
const mirrorRow=(id,body=id)=>['c/journal/'+id,{id,body}]
async function syncMirror(client,records,options={}){
  const result=await client('exchange',{records,...options})
  const status=await client('finish',{token:result.token})
  return {...result,status}
}

test('mirror is a separate opt-in protocol and only the creating profile can resume as publisher',async t=>{
  const {a,b,created,joined,request,dir,device}=await mirrorFixture(t)
  const {key}=created
  assert.match(key,/^HKM1-/)
  for(const [profile,role] of [[created,'publisher'],[joined,'receiver']]){
    assert.equal(profile.role,role)
    assert.equal(profile.mirror,true)
    assert.equal(profile.automatic,false)
    assert.equal(profile.generation,0)
    assert.equal(profile.publisherId,created.deviceId)
    assert.equal(profile.signing,undefined)
    assert.equal(profile.pub,undefined)
    assert.equal(profile.secret,undefined)
  }
  assert.notEqual(joined.deviceId,created.deviceId)
  assert.deepEqual(await fs.readdir(dir),['pair'])
  const other=await device('other')
  await assert.rejects(other('join',{...request,key,mirror:false}))
  await assert.rejects(other('join',{...request,key,role:'publisher'}))
  await assert.rejects(other('join',{...request,key,password:'bad-password-1111'}))
  await assert.rejects(other('join',{...request,key,scope:'journal'}))
  const old=await other('create',{...request,mirror:false})
  await assert.rejects(b('configure',{automatic:true,mirror:false}))
  await assert.rejects(b('priority',{deviceId:joined.deviceId}))
  await assert.rejects(b('review'))
  await assert.rejects(b('exchange',{records:[],resolution:{confirm:true}}))
  await assert.rejects(b('exchange',{records:[],resolveLocal:true}))
  await assert.rejects(b('exchange',{records:[],scope:'journal'}))
  await assert.rejects(other('exchange',{records:[],mirrorReviewId:'1'.repeat(64)}))
  await assert.rejects((await device('wrong'))('join',{...request,key:old.key}))
  for(const [client,role] of [[a,'publisher'],[b,'receiver']]){
    const before=await client('status')
    assert.equal((await client('export-key')).key,key)
    assert.equal((await client('disable')).mirror,true)
    await assert.rejects(client('join',{...request,key,mirror:false}))
    await client('forget')
    const after=await client('join',{...request,key,automatic:false})
    assert.equal(after.role,role)
    assert.equal(after.deviceId,before.deviceId)
    assert.equal(after.automatic,false)
    assert.equal((await client('configure',{automatic:true})).automatic,true)
  }
  const rows=[mirrorRow('first')]
  const published=await syncMirror(a,rows)
  assert.equal(Date.parse(published.status.nextDue)-Date.parse(published.status.lastSuccess),60000)
  assert.deepEqual((await syncMirror(b,[])).changes,rows)
})

test('mirror applies exactly one version, including deletion, across unchanged and interrupted retries',async t=>{
  const {a,b,file,dir,device,request,created}=await mirrorFixture(t)
  const first=[mirrorRow('a'),mirrorRow('b')]
  const second=[mirrorRow('b','edited')]
  assert.equal((await syncMirror(b,first)).status.waiting,true)
  assert.equal((await syncMirror(a,[])).status.waiting,true)
  const defaults=[['p/currency','USD'],['u/financeProjects/x',{id:'x'}]]
  const mirrorDefaults=[defaults[1][0]]
  assert.equal((await syncMirror(a,defaults,{mirrorDefaults})).status.waiting,true)
  await assert.rejects(syncMirror(a,first,{mirrorDefaults:[first[0][0]]}))
  assert.equal((await syncMirror(a,first)).status.generation,1)
  const snapshot=await fs.readFile(file)
  assert.equal((await syncMirror(a,[...first].reverse())).sent,0)
  assert.deepEqual(await fs.readFile(file),snapshot)
  const failed=await b('exchange',{records:[]})
  await b('finish',{token:failed.token,error:'fixture rejected local write'})
  assert.equal((await b('status')).generation,0)
  const interrupted=await b('exchange',{records:[]})
  assert.deepEqual(interrupted.changes,first)
  assert.equal((await syncMirror(a,second)).status.generation,2)
  const resumed=await syncMirror(b,first)
  assert.deepEqual(resumed.changes,[second[0],[first[0][0],null]])
  assert.equal(resumed.sent,0)
  assert.equal(resumed.status.generation,2)
  await assert.rejects(b('finish',{token:interrupted.token}))
  assert.deepEqual((await syncMirror(b,second)).changes,[])
  assert.equal((await syncMirror(a,[])).status.generation,3)
  assert.deepEqual((await syncMirror(b,second)).changes,[[second[0][0],null]])
  const c=await device('late')
  await c('join',{...request,key:created.key})
  const empty=await syncMirror(c,first)
  assert.equal(empty.status.waiting,true)
  assert.deepEqual(empty.changes,[])
  const entries=await fs.readdir(dir)
  assert.deepEqual(entries.filter(n=>!n.endsWith('.hkd')).sort(),['latest.hkm','pair'])
  assert.equal(entries.filter(n=>/^[0-9a-f]{64}\.hkd$/.test(n)).length,1)
  assert.deepEqual((await a('receipts')).acknowledged,[(await b('status')).deviceId])
})

test('an untouched catalog rebuilt on Windows restart does not pause an existing mirror',async t=>{
  const {a,b,device}=await mirrorFixture(t)
  const initial=[mirrorRow('kept'),['p/currency','USD']]
  const builtins=[
    ['u/financeCategoryDefinitions/food',{id:'food',system:true,active:true,order:0}],
    ['u/financeProjects/project%3Auber',{id:'project:uber',role:'uber',name:'UBER',active:true,order:2}],
    ['p/uberProjectId','project:uber']
  ]
  const mirrorDefaults=builtins.map(([key])=>key)
  await syncMirror(a,initial)
  assert.deepEqual((await syncMirror(b,[])).changes,initial)
  const restarted=await device('desktop')
  const local=[...initial,...builtins]
  const retry=await syncMirror(restarted,local,{mirrorDefaults})
  assert.equal(retry.status.conflicts,0)
  assert.equal(retry.received,0)
  assert.deepEqual(retry.changes,[])
  assert(!retry.status.localReview)
  const next=[...initial,mirrorRow('next')]
  await syncMirror(a,next)
  const advanced=await syncMirror(restarted,local,{mirrorDefaults})
  assert.deepEqual(advanced.changes,[next.at(-1)])
  assert.equal(advanced.status.generation,2)
  // A real local edit must still pause. Only the untouched rows are defaults.
  const [projectKey,project]=builtins[1]
  for(const delta of [{name:'My routes'},{order:10},{active:false}]){
    const edited=[...next,builtins[0],[projectKey,{...project,...delta}],builtins[2]]
    const blocked=await syncMirror(restarted,edited,{mirrorDefaults:[mirrorDefaults[0],mirrorDefaults[2]]})
    assert.equal(blocked.status.localReview.count,1)
    assert.deepEqual(blocked.changes,[])
  }
  for(const changed of [
    next.slice(1),[next[0],['p/currency','EUR'],next[2]],[...next,mirrorRow('local-only')],
    [...next,['p/financeCategories',[]]]
  ]) {
    const blocked=await syncMirror(restarted,[...changed,...builtins],{mirrorDefaults})
    assert.equal(blocked.status.localReview.count,1)
    assert.deepEqual(blocked.changes,[])
  }
  // First cloud customization wins over a regenerated default. Then restoring
  // the exact default locally is a genuine edit relative to that cloud base.
  const custom=[projectKey,{...project,name:'Synced project'}]
  await syncMirror(a,[...next,custom])
  const accepted=await syncMirror(restarted,[...next,...builtins],{mirrorDefaults})
  assert.deepEqual(accepted.changes,[custom])
  const reset=await syncMirror(restarted,[...next,...builtins],{mirrorDefaults})
  assert.equal(reset.status.localReview.count,1)
  assert.deepEqual(reset.changes,[])
})

test('mirror asks before local edits, additions and removals. Only an opaque notice reaches the cloud',async t=>{
  const {a,b,created,joined,file,dir,request,device}=await mirrorFixture(t)
  const first=[mirrorRow('a'),mirrorRow('b')]
  const local=[mirrorRow('a','local-only'),mirrorRow('private')]
  await syncMirror(a,first)
  const stable=await fs.readFile(file)
  const blocked=await syncMirror(b,local)
  assert.equal(blocked.sent,0)
  assert.deepEqual(blocked.changes,[])
  assert.equal(blocked.status.generation,0)
  const pending=blocked.status.localReview
  assert.match(pending.reviewId,/^[a-f\d]{64}$/)
  assert.deepEqual(pending,{generation:1,count:2,reviewId:pending.reviewId})
  assert.deepEqual((await syncMirror(b,local)).status.localReview,pending)
  assert.deepEqual(await fs.readFile(file),stable)
  const notices=(await fs.readdir(dir)).filter(f=>f.endsWith('.hkr'))
  assert.equal(notices.length,1)
  const observed=await syncMirror(a,first)
  assert.deepEqual(observed.status.localReviews,[{...pending,deviceId:joined.deviceId,approved:false}])
  const other=await device('independent')
  await other('join',{...request,key:created.key})
  assert.deepEqual((await syncMirror(other,[])).changes,first)
  const options={mirrorReviewId:pending.reviewId}
  await assert.rejects(syncMirror(other,[],options))
  await assert.rejects(syncMirror(a,[mirrorRow('new')],options))
  const ok=await syncMirror(a,first,options)
  assert.equal(ok.status.localReviews[0].approved,true)
  assert.equal(ok.status.generation,1)
  const applied=await syncMirror(b,local)
  assert.deepEqual(applied.changes,[...first,[local[1][0],null]])
  assert.equal(applied.status.localReview,undefined)
  assert.deepEqual((await syncMirror(a,first)).status.localReviews,[])
  assert.deepEqual(await fs.readFile(file),stable)
  const again=await syncMirror(b,local)
  assert.equal(again.status.localReview.count,3)
  assert.notEqual(again.status.localReview.reviewId,pending.reviewId)
  await assert.rejects(syncMirror(b,local,options))
  await assert.rejects(syncMirror(a,first,options))
  const fresh={mirrorReviewId:again.status.localReview.reviewId}
  await assert.rejects(syncMirror(b,[...local,mirrorRow('extra')],fresh))
  assert.deepEqual((await syncMirror(b,local,fresh)).changes,applied.changes)
  assert.deepEqual((await syncMirror(b,first)).changes,[])
  assert.deepEqual(await fs.readFile(file),stable)
})

test('mirror device approval is invalidated when cloud or receiver changes after review',async t=>{
  const {a,b}=await mirrorFixture(t)
  const first=[mirrorRow('one')],second=[mirrorRow('two')]
  await syncMirror(a,first)
  await syncMirror(b,[])
  async function grant(rows){
    const {localReview}=await syncMirror(b,rows)
    await syncMirror(a,first)
    await syncMirror(a,first,{mirrorReviewId:localReview.reviewId})
    return localReview.reviewId
  }
  const removed=await grant([])
  const altered=[mirrorRow('my')]
  const again=await syncMirror(b,altered)
  assert.equal(again.received,0)
  assert.notEqual(again.localReview.reviewId,removed)
  const reviewId=await grant(altered)
  await syncMirror(a,second)
  await assert.rejects(syncMirror(b,altered,{mirrorReviewId:reviewId}))
  const blocked=await syncMirror(b,altered)
  assert.equal(blocked.status.localReview.generation,2)
  assert.equal(blocked.status.generation,1)
  assert.notEqual(blocked.localReview.reviewId,reviewId)
  assert.deepEqual((await syncMirror(b,second)).changes,[])
  assert.equal((await b('status')).generation,2)
})

test('mirror rejects missing, corrupt and older versions, even while a local choice is pending',async t=>{
  const {a,b,file}=await mirrorFixture(t)
  const first=[mirrorRow('a')],second=[mirrorRow('a','edited')]
  await syncMirror(a,first)
  const old=await fs.readFile(file)
  await syncMirror(b,[])
  await syncMirror(a,second)
  const current=await fs.readFile(file)
  await syncMirror(b,[])
  assert.equal((await b('status')).localReview.generation,2)
  for(const bad of [null,old,current.subarray(1),Buffer.alloc(0)]){
    if(bad)await fs.writeFile(file,bad)
    else await fs.unlink(file)
    await assert.rejects(syncMirror(b,[]))
    await assert.rejects(syncMirror(a,first))
    assert.equal((await b('status')).generation,1)
    assert.equal((await a('status')).generation,2)
  }
  await fs.writeFile(file,current)
  assert.equal((await syncMirror(b,[])).status.localReview.generation,2)
})


async function sync(client,records) {
  const result = await client('exchange',{records})
  await client('finish',{token:result.token})
  return result
}

test('only an explicitly selected domain may be exchanged, even after restore and rejoin',async t=>{
  const {folder,device}=await fixture(t)
  const client=await device('journal')
  const request={...credentials,folder,scope:'journal'}
  const scopeError=/same explicit sync scope/
  await assert.rejects(client('create',{...request,scope:undefined}),scopeError)
  const {scopeKeys,key,spaceId}=await client('create',request)
  assert.deepEqual(scopeKeys.collections,['journal'])
  scopeKeys.collections.push('transactions')
  assert.deepEqual((await client('status')).scopeKeys.collections,['journal'])
  await assert.rejects(client('configure',{automatic:true,scope:'all'}),scopeError)
  await assert.rejects(client('exchange',{scope:'finance',records:[]}),scopeError)
  const target={module:'journal',action:'create',id:'test'}
  const receipt={batchId:'test',applied:1,createdAt:'2025-01-01T00:00:00Z',digest:'a'.repeat(64),afterRevision:'',targets:[target]}
  for(const item of [
    ['c/transactions/1',{id:'1'}],['p/bankImport',{}],['u/financeAccounts/demo',{id:'demo'}],
    ['u/assistantEntries/test',{...receipt,content:'private'}],
    ['u/assistantEntries/test',{...receipt,targets:[{...target,content:'private'}]}],
    ['u/assistantEntries/test',{...receipt,targets:[{...target,module:'transactions'}]}],
  ])await assert.rejects(client('exchange',{scope:'journal',records:[item]}),scopeError)
  const registered=await fs.readdir(path.join(folder,'Housekeeper-Sync-'+spaceId))
  assert.deepEqual(registered.filter(name=>!name.endsWith('.hkn')),['pair'])
  assert.equal(registered.filter(name=>name.endsWith('.hkn')).length,1)
  await client('forget')
  await assert.rejects(client('join',{...request,key,scope:'all'}),scopeError)
  assert.equal((await client('join',{...request,key})).scope,'journal')
  const ok=await client('exchange',{scope:'journal',records:[['u/assistantEntries/test',receipt]]})
  assert.equal(ok.sent,1)
})

test('old full-profile spaces pause until explicit all rejoin, retaining their original identity',async t=>{
  const {folder,device,base}=await fixture(t)
  const owner=await device('old')
  const {spaceId,accountId,key,deviceId}=await owner('create',{...credentials,folder})
  const dir=path.join(base,'old','device-sync-v1')
  const file=path.join(dir,(await fs.readdir(dir))[0])
  const state=JSON.parse(await fs.readFile(file))
  const secret=JSON.parse(state.secret)
  // Reconstruct the v1 fixture in our isolated test directory.
  for(const object of [state,secret]){delete object.protocol;delete object.scope}
  state.secret=JSON.stringify(secret)
  await fs.writeFile(file,JSON.stringify(state))
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(secret.key.slice(4),'base64url'),iv)
  cipher.setAAD(Buffer.from('housekeeper/v1/'+spaceId))
  const data=Buffer.concat([iv,cipher.update(JSON.stringify({v:1,spaceId,accountId}),'utf8'),cipher.final(),cipher.getAuthTag()])
  await fs.writeFile(path.join(folder,'Housekeeper-Sync-'+spaceId,'pair'),data)
  const paused=await owner('status')
  assert.deepEqual([paused.enabled,paused.loggedIn,paused.needsScope,paused.canExportKey],[false,false,true,true])
  assert.ok((await owner('export-key')).key===key)
  await assert.rejects(owner('exchange',{records:[]}),/same explicit sync scope/)
  const guest=await device('guest')
  await assert.rejects(guest('join',{...credentials,folder,key,scope:'journal'}),/same explicit sync scope/)
  const rejoined=await owner('join',{...credentials,folder,key})
  assert.deepEqual([rejoined.deviceId,rejoined.scope,rejoined.protocol],[deviceId,'all',1])
  await guest('join',{...credentials,folder,key})
  await sync(owner,[['c/journal/test',{id:'test'}]])
  assert.equal((await sync(guest,[])).received,1)
})

test('reject a shared folder containing the local database or inside it',async t=>{
  const {base,folder,device} = await fixture(t)
  const nested = await device('shared/private')
  const outer = await device('separate')
  const sub = path.join(base,'separate','upload')
  await fs.mkdir(sub)
  for(const [client,location] of [[nested,folder],[outer,sub],[outer,path.dirname(sub)]]) {
    await assert.rejects(client('create',{...credentials,folder:location}),/Keep sync and local data separate/)
    assert.equal((await client('status')).enabled,false)
  }
  assert.deepEqual(await fs.readdir(folder),['private'])
  assert.deepEqual(await fs.readdir(sub),[])
})

test('wait for the account packet before accepting a later expense on a new device',async t=>{
  const {base,pair} = await fixture(t)
  const {a,b,dir} = await pair()
  const account = ['u/financeAccounts/demo',{id:'demo',type:'debit'}]
  const purchase = ['c/transactions/test',{id:'test',accountId:'demo',amount:12.75}]
  await sync(a,[account])
  const packets = (await fs.readdir(dir)).filter(file=>file.endsWith('.hks'))
  assert.equal(packets.length,1)
  const first = path.join(dir,packets[0]), delayed = path.join(base,'delayed')
  await sync(a,[account,purchase])
  await fs.rename(first,delayed)
  await assert.rejects(b('exchange',{records:[]}),/Missing history/)
  assert.equal((await b('status')).lastSuccess,undefined)
  await fs.rename(delayed,first)
  const applied = await sync(b,[])
  assert.equal(applied.received,2)
  assert.deepEqual(new Map(applied.changes),new Map([account,purchase]))
  assert.equal((await sync(b,applied.changes)).sent,0)
})

test('recover a local commit interrupted before finish without sending a stale assistant event',async t=>{
  const {pair} = await fixture(t)
  const {a,b} = await pair()
  const task = text=>['c/todos/assistant%3Aexample',{
    id:'assistant:example',text,createdAt:'2026-01-01',updatedAt:'2026-01-02'
  }]
  const receipt = ['u/assistantEntries/example',{batchId:'example',digest:'test',createdAt:'2026-01-01'}]
  await sync(a,[task('first'),receipt])
  const pending = await b('exchange',{records:[]})
  assert.equal(pending.received,2)
  // The database committed pending.changes, but the process exited before acknowledging it.
  await sync(a,[task('second'),receipt])
  const retry = await sync(b,pending.changes)
  assert.equal(retry.conflicts,0)
  assert.equal(retry.sent,0)
  assert.deepEqual(retry.changes,[task('second')])
  await assert.rejects(b('finish',{token:pending.token}),/Sync state changed/)
})

test('concurrent local profiles cannot bind the same shared space',async t=>{
  const {folder,device} = await fixture(t)
  const owner = await device('owner')
  const {key} = await owner('create',{folder,...credentials})
  const profiles = [await device('shared-device','alpha'),await device('shared-device','beta')]
  const attempts = await Promise.allSettled(profiles.map(c=>c('join',{folder,...credentials,key})))
  const winner = attempts.findIndex(r=>r.status==='fulfilled')
  assert.notEqual(winner,-1)
  const denied = attempts[1-winner]
  assert.equal(denied.status,'rejected')
  assert.match(denied.reason.message,/Already bound to another local profile/)
  assert.equal((await profiles[1-winner]('status')).loggedIn,false)
  await profiles[winner]('disable')
  await assert.rejects(profiles[1-winner]('join',{folder,...credentials,key}),/Already bound to another local profile/)
})

test('keeping a local receipt must not import a second payment from a different plan for that batch',async t=>{
  const {pair} = await fixture(t)
  const {a,b,dir} = await pair()
  const id = index=>'assistant:sale-1:'+index
  const target = (module,index)=>({module,action:'create',id:id(index)})
  const receipt = (digest,targets)=>['u/assistantEntries/sale-1',{
    batchId:'sale-1',digest,applied:targets.length,targets,afterRevision:''
  }]
  const purchase = index=>['c/transactions/'+encodeURIComponent(id(index)),{
    id:id(index),amount:12.75,type:'expense',description:'Lunch'
  }]
  const local = [receipt('a'.repeat(64),[target('transactions',1)]),purchase(1)]
  const remote = [receipt('b'.repeat(64),[target('todos',1),target('transactions',2)]),
    ['c/todos/'+encodeURIComponent(id(1)),{id:id(1),text:'Check lunch'}],purchase(2)]
  await sync(a,local)
  await sync(b,remote)
  const review = await sync(a,local)
  assert.ok(review.conflicts>0)
  assert.deepEqual(review.changes,[])
  const before = (await fs.readdir(dir)).sort()
  await assert.rejects(a('exchange',{records:local,resolveLocal:true}),/duplicates|Conflicting batch targets/)
  assert.deepEqual((await fs.readdir(dir)).sort(),before)
  assert.deepEqual((await sync(b,remote)).changes,[])
  // A different description stops the duplicate-amount hint. The conflicting
  // batch must still block release of rows from the discarded plan.
  const corrected = remote.map(([k,v])=>[k,k.startsWith('c/transactions/')?{...v,description:'Dinner'}:v])
  await sync(b,corrected)
  const remaining = await sync(a,local)
  assert.deepEqual(remaining.details,['u/assistantEntries/sale-1'])
  await assert.rejects(a('exchange',{records:local,resolveLocal:true}),/Conflicting batch targets/)
  const reverted = [[remote[0][0],{...remote[0][1],undoneAt:'2026-12-26'}]]
  assert.equal((await sync(b,reverted)).conflicts,1)
  await assert.rejects(b('exchange',{records:reverted,resolveLocal:true}),/active batch/)
  await sync(a,local)
  const accepted=await a('exchange',{records:local,resolveLocal:true})
  assert.equal(accepted.conflicts,0)
  await a('finish',{token:accepted.token})
  const merged=await sync(b,reverted)
  assert.deepEqual(merged.changes.sort(),local.sort())
})

test('a wrong account or password grants no session and cannot replace an existing binding',async t=>{
  const {folder,device} = await fixture(t)
  const owner = await device('owner'), other = await device('companion')
  const {key} = await owner('create',{folder,...credentials})
  const input = {folder,...credentials,key}
  for(const patch of [{account:'different.demo'},{password:'Incorrect-test-value'}]) {
    await assert.rejects(other('join',{...input,...patch}),/Check the sync account/)
    assert.equal((await other('status')).loggedIn,false)
    await assert.rejects(other('export-key'))
    await assert.rejects(other('exchange',{records:[]}))
  }
  const joined = await other('join',{...input,account:'  AUDIT.DEMO '})
  assert.equal(joined.loggedIn,true)
  assert.equal(joined.key,undefined)
  assert.equal(joined.secret,undefined)
  assert.equal(joined.password,undefined)
  await other('disable')
  await assert.rejects(other('export-key'))
  await assert.rejects(other('create',{folder,...credentials,account:'different.demo'}),/Check the sync account/)
  assert.equal((await other('join',input)).deviceId,joined.deviceId)
})

test('sync passwords use the same character limit as the desktop form',async t=>{
  const {folder,device} = await fixture(t)
  const owner = await device('owner'), companion = await device('companion')
  const unicode = String.fromCodePoint(0x1f422)
  for (const length of [11,129]) {
    await assert.rejects(owner('create',{...credentials,folder,password:unicode.repeat(length)}),/character password/)
  }
  const input = {...credentials,folder,password:unicode.repeat(65)}
  const {key} = await owner('create',input)
  assert.equal((await companion('join',{...input,key})).loggedIn,true)
})

test('independent spaces sharing a folder and record IDs do not exchange or block each other',async t=>{
  const {folder,device} = await fixture(t)
  const a = await device('one'), b = await device('two')
  const c = await device('three'), d = await device('four')
  const left = {folder,...credentials}, right = {...left,account:'another.demo'}
  const x = await a('create',left), y = await b('create',right)
  assert.notEqual(x.spaceId,y.spaceId)
  await c('join',{...left,key:x.key})
  await d('join',{...right,key:y.key})
  const record = value=>[['c/todos/sample',{id:'sample',text:value}]]
  await sync(a,record('left'))
  await sync(b,record('right'))
  assert.deepEqual((await sync(c,[])).changes,record('left'))
  assert.deepEqual((await sync(d,[])).changes,record('right'))
  await sync(a,[])
  assert.deepEqual((await sync(c,record('left'))).changes,[['c/todos/sample',null]])
  assert.deepEqual((await sync(d,record('right'))).changes,[])
})
test('two offline clients cannot post a matching expense twice under different IDs',async t=>{
  const {a,b}=await (await fixture(t)).pair()
  const item=id=>['c/transactions/'+id,{id,amount:12.75,description:'Tacos',date:'2026-01-01',type:'expense',assetAccountId:'one'}]
  const left=item('left'),right=item('right')
  await sync(a,[left])
  const second=await sync(b,[right])
  assert.deepEqual(second.changes,[])
  assert.equal(second.conflicts,2)
  assert.equal((await sync(a,[left])).conflicts,2)
  await assert.rejects(b('exchange',{records:[right],resolveLocal:true}),/duplicates/)
  // Correcting the second record unblocks the other devices.
  const correction=[right[0],{...right[1],description:'A different lunch'}]
  assert.equal((await sync(b,[correction])).received,1)
  assert.deepEqual((await sync(a,[left])).changes,[correction])
  // Explicitly posted later on an up-to-date replica is a separate event.
  const third=item('third')
  assert.equal((await sync(b,[left,correction,third])).conflicts,0)
  assert.deepEqual((await sync(a,[left,correction])).changes,[third])
})

const workKey='p/workIncome'
const workRecords=work=>[[workKey,work]]
const shift=(id,jobId,start,end,date='2026-01-04')=>({
  id,jobId,date,title:id,values:{start,end,rate:'23.00',factor:'1.5',paid:'待收款',payrollPeriod:'2026-01-01'}
})
const report=(base,...entries)=>({...base,revision:base.revision+1,entries:[...base.entries,...entries]})
const correct=(base,id,patch)=>({...base,revision:base.revision+1,
  entries:base.entries.map(row=>row.id===id?{...row,values:{...row.values,...patch}}:row)})
const morning=shift('z-morning','warehouse','08:00','12:00')
const afternoon=shift('a-afternoon','shop','12:00','16:00')
const packetCount=async dir=>(await fs.readdir(dir)).filter(name=>name.endsWith('.hks')).length

function workBase(){
  const ids=['warehouse','shop','studio']
  return {version:1,revision:5,links:[],
    jobs:ids.map(id=>({id,name:id,kind:'hourly',config:{rate:'23.00',factor:'1.5',cycle:'每月'}})),
    payroll:ids.map(id=>({id,jobId:id,trackId:id,kind:'hourly',effectiveDate:'2026-01-01',rateCents:2300,cycle:'monthly'})),
    entries:[shift('z-old',ids[0],'09:00','11:00','2026-01-01'),shift('a-old',ids[1],'09:00','11:00','2026-01-02')]}
}

async function workPair(t) {
  const {pair,folder,device}=await fixture(t)
  const {a,b,dir}=await pair()
  const original=workBase()
  assert.equal((await sync(a,workRecords(original))).sent,1)
  assert.deepEqual((await sync(b,[])).changes,workRecords(original))
  return {a,b,dir,folder,device,original}
}

test('parallel reports replay from real parents after an interrupted acknowledgement and a rejected update',async t=>{
  const {a,b,dir,original}=await workPair(t)
  const left=report(original,morning),right=report(original,afternoon)
  await sync(a,workRecords(left))
  const pending=await b('exchange',{records:workRecords(right)})
  const joined={...original,revision:7,entries:[...original.entries,afternoon,morning]}
  assert.equal(pending.conflicts,0)
  assert.deepEqual(pending.changes,workRecords(joined))
  // The renderer saved the combined result but quit before acknowledging it.
  const retry=await sync(b,workRecords(joined))
  assert.deepEqual([retry.sent,retry.received,retry.conflicts],[0,0,0])
  assert.deepEqual((await sync(a,workRecords(left))).changes,workRecords(joined))
  assert.equal(await packetCount(dir),3)

  // Both second-round edits reference the same two real first-round packets.
  const revisedLeft=correct(joined,morning.id,{extraMinutes:'60'})
  const revisedRight=correct(joined,afternoon.id,{extraMinutes:'30'})
  const final=correct(revisedLeft,afternoon.id,{extraMinutes:'30'})
  await sync(a,workRecords(revisedLeft))
  const rejected=await b('exchange',{records:workRecords(revisedRight)})
  assert.deepEqual(rejected.changes,workRecords(final))
  await b('finish',{token:rejected.token,error:'simulated pre-sync backup failure'})
  const reapplied=await sync(b,workRecords(revisedRight))
  assert.equal(reapplied.sent,0)
  assert.deepEqual(reapplied.changes,workRecords(final))
  assert.deepEqual((await sync(a,workRecords(revisedLeft))).changes,workRecords(final))
  for(const client of [a,b]){
    const settled=await sync(client,workRecords(final))
    assert.deepEqual([settled.sent,settled.received,settled.conflicts],[0,0,0])
  }
  assert.equal(await packetCount(dir),5)
})

test('a late third report based on the same jobs advances the prior two-way revision',async t=>{
  const {a,b,dir,folder,device,original}=await workPair(t)
  const c=await device('third')
  await c('join',{...credentials,folder,key:(await a('export-key')).key})
  assert.deepEqual((await sync(c,[])).changes,workRecords(original))
  const left=report(original,morning)
  await sync(a,workRecords(left))
  const two=await sync(b,workRecords(report(original,afternoon)))
  assert.deepEqual((await sync(a,workRecords(left))).changes,two.changes)
  const evening=shift('m-evening','studio','16:00','20:00')
  const three=await sync(c,workRecords(report(original,evening)))
  assert.deepEqual(three.changes,workRecords({...original,revision:8,
    entries:[...original.entries,afternoon,evening,morning]}))
  for(const client of [a,b]){
    const applied=await sync(client,two.changes)
    assert.equal(applied.sent,0)
    assert.deepEqual(applied.changes,three.changes)
  }
  assert.equal(await packetCount(dir),4)
})

test('incompatible work branches never partially deliver another record or silently resolve on retry',async t=>{
  const cases=[
    ['unequal direct parents',base=>report(base,afternoon),true],
    ['delete alongside addition',base=>report({...base,entries:base.entries.slice(1)},afternoon)],
    ['deleted work profile',()=>null],
    ['same job same date',base=>report(base,shift('other','warehouse','16:00','20:00','2026-01-04'))],
    ['same id with another job and content',base=>report(base,{...afternoon,id:morning.id})],
    ['overlapping clock times across jobs',base=>report(base,shift('overlap','shop','11:59','14:00'))],
    ['overnight overlap',base=>report(base,shift('night','shop','23:00','08:01','2026-01-03'))],
    ['changed payment links',base=>({...report(base,afternoon),
      links:[{id:'pay',type:'income',cents:4600,entryId:'a-old',allocations:[{entryId:'a-old',cents:4600}]}]})],
    ['changed employment terms',base=>({...report(base,afternoon),
      payroll:base.payroll.map(v=>v.jobId==='shop'?{...v,normalMinutes:480}:v)})],
    ['changed job settings',base=>({...report(base,afternoon),
      jobs:base.jobs.map(v=>v.id==='shop'?{...v,name:'different'}:v)})],
    ['moved an old entry to another job',base=>({...base,revision:6,
      entries:base.entries.map(v=>v.id==='a-old'?{...v,jobId:'studio'}:v)})],
    ['already received',base=>report(base,{...afternoon,values:{...afternoon.values,paid:'已到账'}})],
    ['no revision advance',base=>({...report(base,afternoon),revision:base.revision})],
    ['merged revision would overflow',base=>({...report(base,afternoon),revision:Number.MAX_SAFE_INTEGER})],
  ]
  for(const [name,branch,extraEdit] of cases)await t.test(name,async t=>{
    const {a,b,dir,original}=await workPair(t)
    let left=report(original,morning)
    await sync(a,workRecords(left))
    if(extraEdit){
      left=correct(left,morning.id,{extraMinutes:'10'})
      await sync(a,workRecords(left))
    }
    const right=branch(original)
    const remote=[...(right?workRecords(right):[]),['c/todos/side',{id:'side',text:'must stay pending'}]]
    const first=await sync(b,remote)
    assert.deepEqual(first.details,[workKey])
    assert.deepEqual(first.changes,[])
    const count=await packetCount(dir)
    for(const [client,records] of [[a,workRecords(left)],[b,remote]]){
      const retry=await sync(client,records)
      assert.deepEqual([retry.sent,retry.received,retry.conflicts],[0,0,1])
      assert.deepEqual(retry.changes,[])
    }
    assert.equal(await packetCount(dir),count)
  })
})

test('identically named jobs without a common packet cannot implicitly pair two work profiles',async t=>{
  const {a,b}=await (await fixture(t)).pair()
  const base=workBase()
  await sync(a,workRecords(report(base,morning)))
  const independent=await sync(b,workRecords(report(base,afternoon)))
  assert.deepEqual(independent.details,[workKey])
  assert.deepEqual(independent.changes,[])
})

test('same role on independent pay days can merge without dropping either report',async t=>{
  for(const [mode,date,want] of [
    ['shift','2026-01-05',true], ['manual','2026-01-05',true], ['daily','2026-01-05',true],
    ['weekly','2026-01-05',false], ['weekly','2026-01-11',true],
  ])await t.test(mode+' on '+date, async t=>{
    const {a,b,original}=await workPair(t)
    const policy={overtimeMode:mode,...(mode==='weekly'?{weekStart:0,weeklyMinutes:2400}:{})}
    const base={...original,revision:6,payroll:original.payroll.map(term=>term.id==='warehouse'?{...term,...policy}:term)}
    await sync(a,workRecords(base));await sync(b,workRecords(original))
    const second=shift('later','warehouse','16:00','20:00',date)
    const left=report(base,morning),right=report(base,second)
    await sync(a,workRecords(left))
    const result=await sync(b,workRecords(right))
    const pulled=await sync(a,workRecords(left))
    assert.deepEqual(result.changes,pulled.changes)
    assert.equal(result.conflicts,want?0:1)
    if(want){
      const joined={...base,revision:8,entries:[...base.entries,second,morning]}
      assert.deepEqual(result.changes,workRecords(joined))
      assert.equal((await sync(b,result.changes)).sent,0)
      await sync(a,workRecords(correct(joined,morning.id,{extraMinutes:'30'})))
      const correction=await sync(b,workRecords(correct(joined,second.id,{extraMinutes:'90'})))
      assert.equal(correction.conflicts,0)
      assert.deepEqual(correction.changes[0][1].entries.slice(-2).map(e=>e.values.extraMinutes),['90','30'])
    }else assert.deepEqual(result.changes,[])
  })
})

test('weekly earnings track stays protected across a rate change and a Monday pay-week boundary',async t=>{
  for(const [start,wantConflict] of [[0,1],[1,0]])await t.test('week starts '+start,async t=>{
    const {a,b,original}=await workPair(t)
    const base=addJob(structuredClone(original),'raised','仓库涨薪')
    Object.assign(base.payroll[0],{overtimeMode:'weekly',weekStart:start,weeklyMinutes:2400})
    Object.assign(base.payroll.at(-1),{overtimeMode:'weekly',weekStart:start,weeklyMinutes:2400,
      trackId:'warehouse',rateCents:2500,effectiveDate:'2026-01-05'})
    await sync(a,workRecords(base));await sync(b,workRecords(original))
    await sync(a,workRecords(report(base,morning)))
    const next=shift('later','raised','16:00','20:00','2026-01-05')
    const result=await sync(b,workRecords(report(base,next)))
    assert.equal(result.conflicts,wantConflict)
  })
})

test('a shift in a shared deposit allocation remains protected even when the links did not change',async t=>{
  const {a,b,original}=await workPair(t)
  const linked={...report(original,shift('a-old-2','shop','11:00','12:00','2026-01-02')),
    links:[{id:'pay',type:'income',entryId:'a-old',cents:6900,
      allocations:[{entryId:'a-old',cents:4600},{entryId:'a-old-2',cents:2300}]}]}
  await sync(a,workRecords(linked))
  assert.deepEqual((await sync(b,workRecords(original))).changes,workRecords(linked))
  await sync(a,workRecords(report(linked,morning)))
  const correction=await sync(b,workRecords(correct(linked,'a-old-2',{extraMinutes:'15'})))
  assert.deepEqual(correction.details,[workKey])
  assert.deepEqual(correction.changes,[])
})

test('a previously paid shift cannot silently become unpaid during independent offline work',async t=>{
  const {a,b,original}=await workPair(t)
  const paid=correct(original,'a-old',{paid:'已到账'})
  await sync(a,workRecords(paid))
  assert.deepEqual((await sync(b,workRecords(original))).changes,workRecords(paid))
  await sync(a,workRecords(report(paid,morning)))
  const review=await sync(b,workRecords(correct(paid,'a-old',{paid:'待收款'})))
  assert.deepEqual(review.details,[workKey])
  assert.deepEqual(review.changes,[])
})

test('resolving a separate reviewed item does not discard either unreviewed work report',async t=>{
  const {a,b,original}=await workPair(t)
  const todo=text=>['c/todos/shared',{id:'shared',text}]
  const left=[...workRecords(report(original,morning)),todo('left')]
  const right=[...workRecords(report(original,afternoon)),todo('right')]
  await sync(a,left)
  const review=await sync(b,right)
  assert.deepEqual(review.details,['c/todos/shared'])
  assert.deepEqual(review.changes,[])
  const accepted=await b('exchange',{records:right,resolveLocal:true})
  assert.equal(accepted.conflicts,0)
  const joined={...original,revision:7,entries:[...original.entries,afternoon,morning]}
  assert.deepEqual(accepted.changes,workRecords(joined))
  await b('finish',{token:accepted.token})
  const pulled=await sync(a,left)
  assert.deepEqual(new Map(pulled.changes),new Map([...workRecords(joined),todo('right')]))
})

function addJob(base,id,name,kind='hourly'){
  const previous=base??{version:1,revision:0,jobs:[],payroll:[],entries:[],links:[]}
  const config=kind==='hourly'?{rate:'23.00',factor:'1.5',cycle:'每月'}:{mode:'经营收支',cycle:'每月'}
  const job={id,name,kind,config}
  const version={id,trackId:id,jobId:id,kind,effectiveDate:'2026-01-01',cycle:'monthly'}
  if(kind==='hourly')version.rateCents=2300
  return {...previous,revision:previous.revision+1,jobs:[...previous.jobs,job],payroll:[...previous.payroll,version]}
}
const invoice={id:'a-invoice',jobId:'sales',date:'2026-01-04',title:'模拟服务',
  values:{businessGross:'100.00',businessCost:'20.00',paid:'待收款',payrollPeriod:'2026-01-01'}}

test('three devices can create disjoint jobs in an empty space without reporting any work',async t=>{
  const {pair,folder,device}=await fixture(t)
  const {a,b,dir}=await pair()
  const c=await device('third')
  await c('join',{...credentials,folder,key:(await a('export-key')).key})
  for(const client of [a,b,c])assert.deepEqual((await sync(client,[])).changes,[])
  const warehouse=addJob(null,'warehouse','仓库')
  const sales=addJob(null,'sales','经营','business')
  const studio=addJob(null,'studio','画室')
  await sync(a,workRecords(warehouse))
  const two=await sync(b,workRecords(sales))
  assert.deepEqual(two.changes,workRecords(addJob(sales,'warehouse','仓库')))
  const expected=addJob(addJob(sales,'studio','画室'),'warehouse','仓库')
  const three=await sync(c,workRecords(studio))
  assert.deepEqual(three.changes,workRecords(expected))
  for(const [client,records] of [[a,workRecords(warehouse)],[b,two.changes]]){
    const result=await sync(client,records)
    assert.equal(result.sent,0)
    assert.deepEqual(result.changes,three.changes)
  }
  assert.equal(await packetCount(dir),3)
})

test('new hourly and business jobs with their first reports can be reconstructed for another offline edit',async t=>{
  const {a,b,dir}=await (await fixture(t)).pair()
  const sales=addJob(null,'sales','经营','business')
  const left=report(addJob(null,'warehouse','仓库'),morning)
  const right=report(sales,invoice)
  const combined=report(report(addJob(sales,'warehouse','仓库'),invoice),morning)
  await sync(a,workRecords(left))
  assert.deepEqual((await sync(b,workRecords(right))).changes,workRecords(combined))
  assert.deepEqual((await sync(a,workRecords(left))).changes,workRecords(combined))
  const nextLeft=correct(combined,morning.id,{extraMinutes:'60'})
  const nextRight=correct(combined,invoice.id,{businessCost:'25.00'})
  const expected=correct(nextLeft,invoice.id,{businessCost:'25.00'})
  await sync(a,workRecords(nextLeft))
  assert.deepEqual((await sync(b,workRecords(nextRight))).changes,workRecords(expected))
  assert.deepEqual((await sync(a,workRecords(nextLeft))).changes,workRecords(expected))
  for(const client of [a,b]){
    const retry=await sync(client,workRecords(expected))
    assert.deepEqual([retry.sent,retry.received,retry.conflicts],[0,0,0])
  }
  assert.equal(await packetCount(dir),4)
})

test('new disjoint jobs are appended after unchanged shared work history',async t=>{
  const {a,b,original}=await workPair(t)
  const left=addJob(original,'sales','经营','business')
  const right=addJob(original,'art','画室')
  const expected=report(addJob(right,'sales','经营','business'),invoice)
  const submitted=report(left,invoice)
  await sync(a,workRecords(submitted))
  assert.deepEqual((await sync(b,workRecords(right))).changes,workRecords(expected))
  assert.deepEqual((await sync(a,workRecords(submitted))).changes,workRecords(expected))
})

test('independent initial work packets reject ambiguous identity or evidence of prior activity',async t=>{
  const left=addJob(null,'warehouse','Warehouse')
  const second=addJob(null,'sales','经营','business')
  const legacy=addJob(null,'old','旧工作')
  delete legacy.payroll
  const cases=[
    ['same name',addJob(null,'second','Warehouse')],
    ['equivalent name',addJob(null,'second',' ＷＡＲＥＨＯＵＳＥ ')],
    ['same ID',addJob(null,'warehouse','经营','business')],
    ['legacy timeline',{...second,payroll:second.payroll.map(({trackId,...v})=>v)}],
    ['unmatched payroll entry',{...second,payroll:[]}],
    ['a successor instead of a new track',{...second,payroll:second.payroll.map(v=>({...v,trackId:'warehouse'}))}],
    ['no payroll records',legacy],
    ['unexplained extra revision',{...second,revision:2}],
    ['an already paid report',report(second,{...invoice,values:{...invoice.values,paid:'已到账'}})],
  ]
  for(const [name,right] of cases)await t.test(name,async t=>{
    const {a,b}=await (await fixture(t)).pair()
    await sync(a,workRecords(left))
    const review=await sync(b,workRecords(right))
    assert.deepEqual(review.details,[workKey])
    assert.deepEqual(review.changes,[])
    assert.deepEqual((await sync(a,workRecords(left))).details,[workKey])
  })
})

test('initial job and report packets cannot reuse an entry ID from a different job',async t=>{
  const {a,b}=await (await fixture(t)).pair()
  const left=report(addJob(null,'warehouse','仓库'),morning)
  const right=report(addJob(null,'sales','经营','business'),{...invoice,id:morning.id})
  await sync(a,workRecords(left))
  const review=await sync(b,workRecords(right))
  assert.deepEqual(review.details,[workKey])
  assert.deepEqual(review.changes,[])
})

test('adding a new job cannot hide changed terms of an existing job',async t=>{
  const {a,b,original}=await workPair(t)
  const added=addJob(original,'sales','经营','business')
  const retuned=addJob(original,'art','画室')
  retuned.jobs=retuned.jobs.map(job=>job.id==='studio'?{...job,config:{...job.config,rate:'26.00'}}:job)
  retuned.payroll=retuned.payroll.map(v=>v.jobId==='studio'?{...v,rateCents:2600}:v)
  await sync(a,workRecords(added))
  const result=await sync(b,workRecords(retuned))
  assert.deepEqual(result.details,[workKey])
  assert.deepEqual(result.changes,[])
})

test('primary is explicitly chosen, converges and prefers only known presentation fields of a common record',async t=>{
  const {a,b,dir}=await (await fixture(t)).pair()
  const one=(await a('status')).deviceId,two=(await b('status')).deviceId
  assert.equal((await a('devices')).priority.deviceId,null)
  await assert.rejects(b('priority',{deviceId:'self'}),/Confirm/)
  await assert.rejects(b('priority',{deviceId:'b'.repeat(32),confirm:true}),/Confirm/)
  const approved=await b('priority',{deviceId:'self',confirm:true})
  assert.equal(approved.priority.deviceId,two)
  const policy=(await fs.readdir(dir)).find(n=>n.endsWith('.hkp'))
  assert.equal((await fs.readFile(path.join(dir,policy))).includes(two),false)
  assert.equal((await a('devices')).priority.deviceId,two)
  const book=(currentPage,notes='original')=>['c/books/book1',{id:'book1',title:'Read',currentPage,notes}]
  const row=(color,text='Read book')=>['c/todos/task1',{id:'task1',color,text}]
  const records=(v,c)=>[book(v),row(c)]
  const base=records(1,'pink')
  await sync(a,base);await sync(b,[])
  const here=records(20,'green'),cloud=records(15,'purple')
  await sync(b,cloud)
  const applied=await sync(a,here)
  assert.deepEqual(new Map(applied.changes),new Map(cloud))
  assert.deepEqual((await a('status')).preferred.sort(),cloud.map(([key])=>key).sort())
  assert.equal((await sync(b,cloud)).conflicts,0)
  assert.equal((await sync(a,cloud)).sent,0)
  assert.deepEqual((await b('devices')).devices.sort(),[one,two].sort())
  const switchTo=await b('priority',{deviceId:one,confirm:true,revision:approved.priority.revision})
  assert.equal(switchTo.priority.deviceId,one)
  await assert.rejects(b('priority',{deviceId:'off',confirm:true,revision:approved.priority.revision}),/Priority changed/)
  const reset=await a('priority',{deviceId:'off',confirm:true})
  assert.equal(reset.priority.deviceId,null)
  assert.equal((await b('devices')).priority.deviceId,null)
  await sync(a,records(30,'yellow'))
  assert.equal((await sync(b,records(32,'pink'))).conflicts,2)
})

test('concurrent changes of priority require fresh explicit confirmation, not the newest clock',async t=>{
  const {a,b,dir}=await (await fixture(t)).pair()
  const x=await a('priority',{deviceId:'self',confirm:true})
  const policy=(await fs.readdir(dir)).find(n=>n.endsWith('.hkp'))
  const file=path.join(dir,policy)
  await fs.rename(file,file+'.delay')
  await assert.rejects(a('devices'),/Missing priority history/)
  await b('priority',{deviceId:'self',confirm:true})
  await fs.rename(file+'.delay',file)
  const status=await a('devices')
  assert.equal(status.priority.conflicts,2)
  assert.equal(status.priority.deviceId,null)
  await assert.rejects(a('priority',{deviceId:'self',confirm:true}),/supply --revision/)
  const reviewed=await a('priority',{deviceId:'self',revision:status.priority.revision,confirm:true})
  assert.equal(reviewed.priority.deviceId,x.deviceId)
  assert.deepEqual((await b('devices')).priority,reviewed.priority)
  const original=await fs.readFile(file)
  original[20]^=2;await fs.writeFile(file,original)
  await assert.rejects(a('devices'),/validation failed/)
})

test('conflicting money, user text or deletion need explicit choices and do not use cloud silently',async t=>{
  const {a,b,dir}=await (await fixture(t)).pair()
  await a('priority',{deviceId:'self',confirm:true})
  const charge=amount=>['c/transactions/t1',{id:'t1',amount,description:'Sample',type:'expense'}]
  const entry=notes=>['c/books/one',{id:'one',notes,currentPage:25}]
  const todo=text=>['c/todos/a',{id:'a',text,color:'pink'}]
  await sync(a,[charge(2),entry('original'),todo('stays')]);await sync(b,[])
  const cloud=[charge(3),entry('cloud'),todo('changed')]
  const local=[charge(4),entry('local')]
  await sync(a,cloud)
  const blocked=await sync(b,local)
  assert.deepEqual([blocked.conflicts,blocked.received],[3,0])
  const review=await b('review')
  assert.equal(review.count,3)
  assert.ok(review.items.every(i=>i.choices.filter(c=>c.preferred).length===1))
  assert.ok(review.items.every(i=>i.choices.every(c=>!Object.hasOwn(c,'value'))))
  const details=await b('review',{key:charge()[0]})
  assert.equal(details.items.length,1)
  assert.equal(details.items[0].choices.find(c=>c.preferred).value.amount,3)
  assert.equal(details.reviewId,review.reviewId)
  const choices=review.items.map(({key,choices})=>({key,versionId:choices.find(v=>v.preferred===(key!==entry()[0])).versionId}))
  const resolution={choices,reviewId:review.reviewId,confirm:true}
  const request=(override={},records=local)=>b('exchange',{records,resolution:{...resolution,...override}})
  const before=await packetCount(dir)
  await assert.rejects(request({confirm:false}),/Conflict changed/)
  await assert.rejects(request({reviewId:'stale'}),/Conflict changed/)
  await assert.rejects(request({choices:choices.slice(0,2)}),/each conflict/)
  await assert.rejects(request({choices:choices.map(()=>choices[0])}),/Conflict changed/)
  await assert.rejects(request({},[charge(9),entry('updated')]),/Conflict changed/)
  assert.equal(await packetCount(dir),before)
  const accepted=await request()
  assert.equal(accepted.conflicts,0)
  assert.deepEqual(new Map(accepted.changes),new Map([charge(3),todo('changed')]))
  await b('finish',{token:accepted.token,error:'simulated failed backup'})
  const retry=await sync(b,local)
  assert.deepEqual(new Map(retry.changes),new Map(accepted.changes))
  assert.equal(retry.sent,0)
  assert.deepEqual((await sync(a,cloud)).changes,[entry('local')])
  assert.equal((await sync(b,[charge(3),entry('local'),todo('changed')])).received,0)
  await assert.rejects(b('review'),/Sync to obtain/)
})

test('priority does not grant authority to a first-write collision and stale resolution is rejected',async t=>{
  const {a,b}=await (await fixture(t)).pair()
  await a('priority',{deviceId:'self',confirm:true})
  const row=x=>[['c/todos/shared',{id:'shared',text:'Shared',x}]]
  await sync(a,row(1))
  assert.equal((await sync(b,row(2))).conflicts,1)
  const {items,reviewId}=await b('review')
  const choices=[{key:items[0].key,versionId:items[0].choices[0].versionId}]
  const resolve=()=>b('exchange',{records:row(2),resolution:{choices,reviewId,confirm:true}})
  await sync(a,row(3))
  await assert.rejects(resolve(),/Conflict changed/)
  await a('priority',{deviceId:'off',confirm:true})
  await assert.rejects(b('review'),/Conflict changed/)
  await assert.rejects(resolve(),/Conflict changed/)
})

test('a paired device advertises its native platform without publishing its identity or any financial data',async t=>{
  const {a,b,dir}=await (await fixture(t)).pair()
  const view=await a('devices'),peer=(await b('status')).deviceId
  const expected=process.platform==='darwin'?'mac':process.platform==='win32'?'windows':'linux'
  assert.equal(view.deviceKinds[peer],expected)
  assert.equal(view.deviceKinds[view.deviceId],expected)
  await b('devices')
  const files=await fs.readdir(dir)
  assert.equal(files.filter(x=>x.endsWith('.hkn')).length,2)
  assert.equal(files.filter(x=>x.endsWith('.hks')).length,0)
  for(const name of files.filter(n=>n.endsWith('.hkn'))){
    const bytes=await fs.readFile(path.join(dir,name))
    assert(!name.includes(peer)&&!bytes.includes(peer)&&!bytes.includes(credentials.account))
    await fs.rename(path.join(dir,name),path.join(dir,name+'.delayed'))
    // Each device knows its own platform even when its own hint is in transit.
    const results=await Promise.allSettled([a('devices'),b('devices')])
    const failures=results.filter(x=>x.status==='rejected')
    assert.equal(failures.length,1)
    assert.match(failures[0].reason.message,/Incomplete device list/)
    await fs.rename(path.join(dir,name+'.delayed'),path.join(dir,name))
  }
  const member=path.join(dir,files.find(x=>x.endsWith('.hkn')))
  const bad=await fs.readFile(member)
  bad[25]^=1
  await fs.writeFile(member,bad)
  await assert.rejects(b('priority',{deviceId:'self',confirm:true}),/validation failed/)
  assert.equal((await fs.readdir(dir)).filter(name=>name.endsWith('.hkp')).length,0)
})
