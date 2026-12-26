'use strict'
// YU Housekeeper. Private, append-only file exchange for the desktop and Luna.
// Only random packet identifiers are visible outside encrypted payloads.
const fs = require('node:fs/promises')
const path = require('node:path')
const {randomBytes,createHash,createCipheriv,createDecipheriv}=require('node:crypto')
const derive=require('node:util').promisify(require('node:crypto').scrypt)
const DAY=86400000
const loginError='同步账户、密码或配对密钥不匹配 / Check the sync account, password and pairing key'
const scopeError='同步范围未确认或与空间不符 / Choose the same explicit sync scope on each device'
const finance={
  collections:['bankRewards','ubLedger','transactions','financeDebts','financeRecurring','financeBudgets','financeGoals'],
  profileRows:['financeAccounts','financeAccountTransfers','financeReminders','financeCategoryDefinitions',
    'financeProjects','financeStatementImports','assistantEntries'],
  fields:['financeModules.tax','financeModules.points','financeModules.planner','workIncome','rewardAssets','cardFlow',
    'bankImport','financeReminderDismissals','transactionDisplay','financeCategories','uberProjectId','uberExchangeRate','currency'],
  receiptModules:['accounts','transactions','categories','projects','reminders','transfers','subscriptions','budgets',
    'goals','debts','workIncome','payroll','workExpenses','weeklyCardIncome','vehicles','settlements','rewardOffers',
    'rewardRules','rewardAccounts','rewardDd','rewardEntries','cardPlans','cardInquiries','cardHistory','taxAnnual',
    'pointAccounts','pointRedemptions','cardFlow','flowNodes'],
}
const journal={collections:['journal'],profileRows:['journalMoods','assistantEntries'],fields:[],receiptModules:['journal']}
const scopes={finance,journal,all:{
  collections:[...finance.collections,'journal','events','todos','checklists','habits','books','archives',
    'archiveCatalogs','assistantArchive'],
  profileRows:[...finance.profileRows,'journalMoods','calendarCategories','reminderBoard.countdowns'],
  fields:[...finance.fields,'moduleData','reminderBoard.countdownCategories'],
  receiptModules:['*'],
}}
function describeScope(scope){
  requireThat(typeof scope==='string' && Object.hasOwn(scopes,scope),scopeError)
  return structuredClone(scopes[scope])
}
// Check both sender and recipient, including deletion markers and saved cursors.
// The renderer filters before serialization, but is not the trust boundary.
function validateScopedRecord(scope,key,value){
  const groups=scopes[scope]
  const [kind,name,id,extra]=key.split('/')
  const valid=kind==='p' ? id===undefined&&groups.fields.includes(name)
    : !!id&&extra===undefined&&(kind==='u'?groups.profileRows:groups.collections).includes(name)
  requireThat(valid,scopeError)
  if(!value || scope==='all'||name!=='assistantEntries')return
  requireThat(Object.keys(value).every(k=>['batchId','digest','createdAt','applied','undoneAt','targets','afterRevision'].includes(k))&&
    key==='u/assistantEntries/'+encodeURIComponent(value.batchId)&&value.afterRevision===''&&
    typeof value.createdAt==='string'&&Number.isInteger(value.applied)&&
    (value.undoneAt===undefined||typeof value.undoneAt==='string')&&typeof value.digest==='string'&&
    Array.isArray(value.targets),scopeError)
  if(!value.targets.length){
    requireThat(/^mixed:[a-f0-9]{64}$/.test(value.digest)&&value.applied===0,scopeError)
    return
  }
  requireThat(/^[a-f0-9]{64}$/.test(value.digest)&&value.targets.every(t=>t&&
    groups.receiptModules.includes(t.module)&&typeof t.id==='string'&&typeof t.action==='string'&&
    Object.keys(t).every(k=>['module','action','id'].includes(k))),scopeError)
}
function accountName(value){
  const account=typeof value==='string'?value.normalize('NFKC').trim().toLowerCase():''
  requireThat(/^[\p{L}\p{N}@.+_-]{3,80}$/u.test(account),'请输入 3 到 80 位账户名 / Use a 3–80 character account name')
  return account
}
async function credential(account,password,salt){
  requireThat(typeof password==='string'&&password.trim().length&&[...password].length>=12&&[...password].length<=128,
    '密码需 12 到 128 位 / Use a 12–128 character password')
  return derive(password,Buffer.concat([Buffer.from('HK-ACCOUNT-v1\0'+account+'\0'),salt]),32,{N:32768,r:8,p:1,maxmem:64*1024*1024})
}
const token=()=>randomBytes(16).toString('hex')
const sha=s=>createHash('sha256').update(s).digest('hex')
const requireThat=(ok,msg)=>{if(!ok)throw Error(msg)}
const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
const hash=v=>sha(canonical(v))
// Retry of the same stable assistant event on another device may have been
// committed at a different instant. Keep its original timestamp on each side.
// Dates of the purchase, amount, account, check-ins and undo state still count.
function fingerprint(key,value){
  if(value && (key.startsWith('u/assistantEntries/') || String(value.id||'').startsWith('assistant:'))){
    const {createdAt,updatedAt,...data}=value
    return hash(data)
  }
  return hash(value)
}
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const inside=(a,b)=>{const rel=path.relative(a,b);return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))}
const errorText='同步资料校验失败，已停止。请核对配对密钥和文件夹。 / Sync validation failed. Check the key and folder.'
function seal(key,aad,value){
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from('housekeeper/v1/'+aad))
  const buf=Buffer.concat([iv,cipher.update(JSON.stringify(value),'utf8'),cipher.final(),cipher.getAuthTag()])
  requireThat(buf.length<=128*1024*1024,'同步变动超过 128 MiB / Change set too large')
  return buf
}
function unseal(key,aad,bytes){
  try{
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
    cipher.setAAD(Buffer.from('housekeeper/v1/'+aad))
    cipher.setAuthTag(bytes.subarray(-16))
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString('utf8'))
  }catch{throw Error(errorText)}
}
async function checkFolder(folder){
  requireThat(path.isAbsolute(folder)&&folder===path.resolve(folder),'请选择绝对路径 / Choose an absolute path')
  const stat=await fs.lstat(folder)
  requireThat(stat.isDirectory()&&!stat.isSymbolicLink()&&await fs.realpath(folder)===folder,errorText)
}
async function bytes(file){
  const s=await fs.lstat(file)
  requireThat(s.isFile()&&!s.isSymbolicLink()&&s.size<=128*1024*1024,errorText)
  return fs.readFile(file)
}
async function write(file,value,exclusive=false){
  const temp=file+'.'+token()+'.tmp'
  const handle=await fs.open(temp,'wx',0o600)
  try{await handle.writeFile(value);await handle.sync()}finally{await handle.close()}
  try{
    if(exclusive) {
      try{await fs.lstat(file);throw Error('Already exists')}catch(e){if(e.code!=='ENOENT')throw e}
    }
    await fs.rename(temp,file)
  }finally{await fs.unlink(temp).catch(()=>{})}
}
const keyString=k=>'HK1-'+k.toString('base64url')
function decode(s){
  const str=String(s||'').trim()
  const key=Buffer.from(str.slice(4),'base64url')
  requireThat(key.length===32&&keyString(key)===str,errorText)
  return key
}
const room=k=>sha(Buffer.concat([Buffer.from('hk-space-1:'),k])).slice(0,32)
const remotePath=(folder,space)=>path.join(folder,'Housekeeper-Sync-'+space)
function cleanRecords(rows,scope){
  requireThat(Array.isArray(rows)&&rows.length<=250000,errorText)
  const result=new Map()
  for(const row of rows){
    requireThat(Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&/^[cpu]\//.test(row[0])&&row[0].length<2048&&
      !result.has(row[0])&&row[1]!==null&&row[1]!==undefined,errorText)
    validateScopedRecord(scope,row[0],row[1])
    result.set(row[0],row[1])
  }
  return result
}
// A stable ID handles normal retries. Independently assigned IDs need a
// second guard when offline replicas record the very same purchase. Only
// concurrent, cross-device entries qualify, never a reviewed later purchase.
function duplicateCharges(heads,history,origins){
  const signatures=new Map(),blocked=new Set()
  function follows(start,prior){
    const todo=[...(history.get(start).observed||[])],visited=new Set()
    while(todo.length){
      const id=todo.pop()
      if(id===prior)return true
      if(visited.has(id))continue
      visited.add(id)
      for(const dep of history.get(id).requires)todo.push(dep)
    }
    return false
  }
  for(const [key,versions] of heads){
    if(!key.startsWith('c/transactions/'))continue
    const values=[...versions.values()]
    if(new Set(values.map(v=>v.fp)).size!==1)continue
    const tx=values[0].value
    if(!tx)continue
    const bank=new Set((tx.statementLines||[]).map(line=>line.key))
    if(tx.sourceType==='statement_import'&&tx.sourceId)bank.add(tx.sourceId)
    const identity=[...bank].map(k=>'bank/'+k)
    if(tx.sourceType==='bank_reward'&&tx.sourceId)identity.push('reward/'+tx.sourceId)
    if(!tx.sourceId&&!bank.size&&(!tx.sourceType||tx.sourceType==='manual')){
      identity.push(canonical([tx.assetAccountId,tx.date?.slice(0,10),tx.type,tx.amount,
        (tx.description||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()]))
    }
    for(const signature of identity){
      const existing=signatures.get(signature)||[]
      for(const prior of existing){
        const left=origins.get(prior)||[],right=origins.get(key)||[]
        if(bank.size||tx.sourceId||left.some(x=>right.some(y=>history.get(x).device!==history.get(y).device&&
          !follows(x,y)&&!follows(y,x)))){
          blocked.add(prior);blocked.add(key)
        }
      }
      existing.push(key)
      signatures.set(signature,existing)
    }
  }
  return blocked
}
// Each record tracks its own causal parents. Nothing relies on wall-clock ordering.
// Concurrent edits remain different heads until an explicit, version-bound resolution.
// Work is still one validated profile field. Two devices can independently
// create distinct jobs or report shifts against confirmed jobs. Reconstruct the
// snapshot from the actual parent packets, never from timestamps or names.
// Only aggregate wholly disjoint jobs. Ambiguity leaves the normal conflict.
function parallelWork(heads,archive){
  let versions=[...heads.values()],base,emptyRoot=false
  const layers=[],visited=new Set()
  for(;;){
    const unique=new Map(versions.map(v=>[v.fp,v]))
    if(unique.size===1){base=versions[0].value;break}
    const parents=[...versions[0].parents].sort()
    if(versions.some(v=>canonical([...v.parents].sort())!==canonical(parents)))return
    if(!parents.length){
      // Before the first work write there is no p/workIncome packet. Only
      // consider pristine, independent creations, never two pre-existing books.
      if([...archive.values()].filter(v=>!v.parents.length).length!==versions.length)return
      layers.push([...unique.values()].map(v=>v.value))
      base={version:1,revision:0,jobs:[],entries:[],links:[],payroll:[]}
      emptyRoot=true
      break
    }
    for(const id of parents){
      if(visited.has(id)||!archive.has(id))return
      visited.add(id)
    }
    layers.push([...unique.values()].map(v=>v.value))
    versions=parents.map(id=>archive.get(id))
  }
  while(layers.length){
    if(!base || base.version!==1 || !Array.isArray(base.jobs) || !Array.isArray(base.entries) ||
       !Array.isArray(base.links) || !Array.isArray(base.payroll??[]) || !Number.isSafeInteger(base.revision))return
    const {entries,revision,jobs:existingJobs,payroll:existingTerms=[],...settings}=base
    const template=canonical(settings)
    const names=new Set(),identities=new Set(),added=new Map()
    const nameKey=name=>name.normalize('NFKC').trim().toLowerCase()
    for(const job of existingJobs){
      identities.add(job.id)
      names.add(nameKey(job.name))
      if(job.config?.payrollName)names.add(nameKey(job.config.payrollName))
    }
    for(const term of existingTerms)identities.add(term.id)
    const prefix=(list,reference)=>Array.isArray(list)&&list.length>=reference.length&&
      reference.every((item,i)=>canonical(item)===canonical(list[i]))
    const locked=new Set(base.links.flatMap(l=>[l.entryId,...(l.allocations||[]).map(a=>a.entryId)]))
    const original=new Map(entries.map(row=>[row.id,row])),rows=new Map(original)
    const touched=new Set(),windows=[]
    let nextRevision=revision
    for(const snapshot of layers.pop()){
      if(!snapshot||snapshot.revision<=revision||!Number.isSafeInteger(snapshot.revision)||!Array.isArray(snapshot.entries))return
      const {entries:incoming,revision:incomingRevision,jobs:jobList,payroll:terms,...config}=snapshot
      if(canonical(config)!==template||!prefix(jobList,existingJobs)||!prefix(terms,existingTerms))return
      const addedJobs=jobList.slice(existingJobs.length),addedTerms=terms.slice(existingTerms.length)
      if(addedJobs.length!==addedTerms.length||
        (emptyRoot&&(!addedJobs.length||incomingRevision!==addedJobs.length+incoming.length)))return
      const seen=new Set(),owned=new Set()
      for(const [i,job] of addedJobs.entries()){
        const term=addedTerms[i]
        if(!job||!term||!job.id||!term.id||job.id!==term.jobId||term.trackId!==term.id||
           term.kind!==job.kind||!['hourly','business','salary','driver'].includes(term.kind)||
           (term.kind==='driver'?job.id!=='work-platform':job.id!==term.id)||job.archived||
           typeof job.name!=='string'||!nameKey(job.name)||job.config?.payrollName||
           identities.has(job.id)||identities.has(term.id)||names.has(nameKey(job.name)))return
        names.add(nameKey(job.name))
        identities.add(job.id)
        identities.add(term.id)
        owned.add(job.id)
        added.set(job.id,{job,term})
      }
      const jobs=new Map(terms.filter(v=>['hourly','business'].includes(v.kind)).map(v=>[v.jobId,v.kind]))
      for(const row of incoming){
        if(!row||typeof row.id!=='string'||!row.id||seen.has(row.id))return
        seen.add(row.id)
        const old=original.get(row.id)
        if(old&&canonical(old)===canonical(row))continue
        if(!jobs.has(row.jobId)||touched.has(row.jobId)||locked.has(row.id)||(!old&&rows.has(row.id))||
           (old&&(old.jobId!==row.jobId||old.date!==row.date||old.values?.paid!=='待收款'))||
           !row.values||row.values.paid!=='待收款')return
        if(jobs.get(row.jobId)==='hourly'&&row.values.netMinutes===undefined){
          const {start,end}=row.values
          if(![start,end].every(s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)))return
          const from=Date.parse(row.date+'T'+start+':00Z')
          const to=Date.parse(row.date+'T'+end+':00Z')+(end<start?86400000:0)
          if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)return
          windows.push([from,to])
        }
        owned.add(row.jobId)
        rows.set(row.id,row)
      }
      if(!owned.size||entries.some(row=>!seen.has(row.id)))return
      for(const id of owned)touched.add(id)
      nextRevision+=incomingRevision-revision
    }
    if(!Number.isSafeInteger(nextRevision))return
    windows.sort((a,b)=>a[0]-b[0])
    if(windows.some(([start],i)=>i>0&&start<windows[i-1][1]))return
    const additions=[...rows.keys()].filter(id=>!original.has(id)).sort()
    const ordered=[...added.keys()].sort().map(id=>added.get(id))
    base={...base,revision:nextRevision,entries:[...original.keys(),...additions].map(id=>rows.get(id)),
      jobs:[...existingJobs,...ordered.map(pair=>pair.job)],payroll:[...existingTerms,...ordered.map(pair=>pair.term)]}
    emptyRoot=false
  }
  return base
}

async function exchange(ctx,input,dir,secret,previous){
  const local=cleanRecords(input.records,ctx.scope)
  const known=new Set(previous.seen||[])
  const base=new Map(previous.base||[])
  for(const key of base.keys())validateScopedRecord(ctx.scope,key,null)
  const history=new Map(),heads=new Map(),required=new Set(),origins=new Map()
  function origin(key,id,parents){
    if(key.startsWith('c/transactions/')&&!parents.length)origins.set(key,[...(origins.get(key)||[]),id])
  }
  const blobs=await fs.readdir(dir)
  const names=blobs.filter(name=>name.endsWith('.hks'))
  requireThat(names.every(name=>/^[0-9a-f]{32}\.hks$/.test(name)),errorText)
  const missing='历史文件尚未到齐，请等待共享文件夹同步。 / Missing history. Wait for the shared folder.'
  for(const name of names){
    const id=name.slice(0,32)
    const packet=unseal(secret,ctx.spaceId+'/'+id,await bytes(path.join(dir,name)))
    requireThat(packet.v===ctx.protocol && (ctx.protocol===1 ? ctx.scope==='all' : packet.scope===ctx.scope),scopeError)
    requireThat(packet.id===id&&idOk(packet.device)&&Array.isArray(packet.changes)&&packet.changes.length>0,errorText)
    requireThat(Array.isArray(packet.requires)&&packet.requires.every(idOk)&&!packet.requires.includes(id),errorText)
    for(const prior of packet.requires)required.add(prior)
    const touched=new Set()
    for(const change of packet.changes){
      const [key,parents,value]=change
      requireThat(typeof key==='string'&&!touched.has(key)&&Array.isArray(parents)&&parents.every(idOk)&&
        value!==undefined&&/^[cpu]\//.test(key),errorText)
      validateScopedRecord(ctx.scope,key,value)
      touched.add(key)
      origin(key,id,parents)
      if(!heads.has(key))heads.set(key,new Map())
      heads.get(key).set(id,{value,fp:fingerprint(key,value),parents})
    }
    history.set(id,{device:packet.device,requires:packet.requires,observed:packet.observed})
  }
  for(const id of [...known,...required])requireThat(history.has(id),missing)
  const edits=[],issues=[],next=new Map(base)
  const workArchive=new Map(heads.get('p/workIncome'))
  const examined=new Map(previous.review||[])
  const signature=choices=>hash([...choices.keys()].sort())
  for(const [key,versions] of heads){
    const old=new Set()
    for(const change of versions.values())for(const parent of change.parents){
      requireThat(versions.has(parent),missing);old.add(parent)
    }
    for(const id of old)versions.delete(id)
    requireThat(versions.size>0,errorText)
  }
  if(input.resolveLocal){
    requireThat(!previous.suspected,'疑似重复流水，请先核对并在原设备撤销或更正 / Review possible duplicates on the originating device first')
    requireThat(examined.size>0,'请先同步并检查冲突 / Review conflicts first')
    for(const [key,choices] of heads) {
      if(!key.startsWith('u/assistantEntries/'))continue
      // Different rows may be produced by two incompatible uses of a batch ID.
      // Accepting only its receipt would orphan (or double post) the other rows.
      const active=[...choices.values()].map(c=>c.value).filter(r=>r&&!r.undoneAt)
      const plan=r=>r.digest?.startsWith('mixed:')?r.digest:canonical((r.targets||[]).map(t=>[t.module,t.action,t.id]))
      const targets=new Set(active.map(plan))
      if(examined.has(key)&&active.length&&local.get(key)?.undoneAt)
        requireThat(targets.has(plan(local.get(key))),'请从仍有效的原始批次确认 / Resolve from the device with the active batch')
      requireThat(targets.size<=1,'同一来源包含不同操作，请先在原设备撤销错误批次再同步 / Conflicting batch targets. Undo the wrong batch on its origin first.')
    }
    for(const [key,[sig,fp]] of examined)requireThat(heads.has(key)&&signature(heads.get(key))===sig&&
      fingerprint(key,local.get(key)??null)===fp&&[...heads.get(key).values()].some(v=>v.fp===fp),'核对后资料又有改动，请重新同步 / Conflict changed, sync again')
  }
  for(const key of new Set([...local.keys(),...base.keys(),...heads.keys()])){
    const prior=base.get(key)
    const value=local.get(key)??null,fp=fingerprint(key,value)
    const versions=heads.get(key)||new Map()
    if(key==='p/currency')requireThat([...versions.values()].every(v=>v.fp===fp),'两端币种不同 / Currency mismatch')
    const decide=input.resolveLocal&&examined.has(key)
    // Do not automatically re-publish a change already published before a crash.
    const same=[...versions].filter(([,v])=>v.fp===fp).map(([id])=>id)
    const changed=prior?prior.fp!==fp:value!==null
    if(decide||changed&&!same.length){
      edits.push([key,decide?[...versions.keys()]:prior?.heads||[],value])
    }else if(same.length)next.set(key,{heads:same,fp})
  }
  if(edits.length){
    const id=token()
    const meta={device:ctx.deviceId,observed:previous.accepted||[],requires:[...history.keys()].filter(x=>!required.has(x))}
    const version=ctx.protocol===1 ? {v:1} : {v:2,scope:ctx.scope}
    await write(path.join(dir,id+'.hks'),seal(secret,ctx.spaceId+'/'+id,{...version,id,...meta,changes:edits}),true)
    for(const dep of meta.requires)required.add(dep)
    history.set(id,meta)
    for(const [key,parents,value] of edits){
      origin(key,id,parents)
      const versions=heads.get(key)||new Map()
      for(const parent of parents)versions.delete(parent)
      const fp=fingerprint(key,value)
      if(key==='p/workIncome')workArchive.set(id,{fp,value,parents})
      versions.set(id,{fp,value,parents})
      heads.set(key,versions)
      next.set(key,{heads:[id],fp})
    }
  }
  const review=[],patch=[],accepted=new Map(next)
  const suspected=duplicateCharges(heads,history,origins)
  for(const [key,versions] of heads){
    const unique=new Set([...versions.values()].map(v=>v.fp))
    const current=fingerprint(key,local.get(key)??null)
    if(unique.size>1&&key==='p/workIncome'){
      const joined=parallelWork(versions,workArchive)
      if(joined){
        const fp=fingerprint(key,joined)
        if(current!==fp)patch.push([key,joined])
        // Keep real parents in the acknowledgement. Nothing is accepted
        // until the renderer validates workRows, backups and all other keys.
        accepted.set(key,{heads:[...versions.keys()].sort(),fp})
        continue
      }
    }
    if(unique.size!==1||suspected.has(key)){
      review.push([key,[signature(versions),current]])
      issues.push(key)
      continue
    }
    const choice=versions.values().next().value
    if(current!==choice.fp)patch.push([key,choice.value])
    accepted.set(key,{heads:[...versions.keys()],fp:choice.fp})
  }
  // Do not apply a partial ledger or split a transaction from its related records.
  const common={review,suspected:suspected.size,seen:[...history.keys()],accepted:previous.accepted||[]}
  const frontier=issues.length?common.accepted:common.seen.filter(id=>!required.has(id))
  return {conflicts:issues.length,suspected:suspected.size,details:issues,sent:edits.length,received:issues.length?0:patch.length,
    changes:issues.length?[]:patch,prepared:{...common,base:[...next]},final:{...common,accepted:frontier,base:[...(issues.length?next:accepted)]}}
}

const flights=new Map()
function createSyncStore({root,safeStorage,clock=Date.now}){
  const privateRoot=path.resolve(root,'device-sync-v1')
  async function execute(userId,action,p){
    const profile=sha(userId)
    const file=path.join(privateRoot,profile+'.json')
    let state
    try{await checkFolder(privateRoot)}catch(e){if(e.code!=='ENOENT')throw e}
    try{state=JSON.parse((await bytes(file)).toString('utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    const needsScope=()=>Boolean(state?.accountId&&!state.scope)
    const status=()=>{
      if(!state)return {enabled:false,automatic:false,loggedIn:false,conflicts:0}
      if(needsScope())return {enabled:false,automatic:false,loggedIn:false,needsScope:true,
        account:state.account,accountId:state.accountId,folder:state.folder,deviceId:state.deviceId,spaceId:state.spaceId,
        canExportKey:!!(state.enabled&&state.secret),error:scopeError}
      const {secret,wrapped,log,pending,reviewHash,...publicInfo}=state
      return {...publicInfo,scopeKeys:describeScope(state.scope),
        loggedIn:!!(state.enabled&&state.secret&&state.accountId),automatic:!!(state.automatic&&state.enabled),
        nextDue:state.automatic&&state.enabled?new Date(state.lastSuccess?Date.parse(state.lastSuccess)+DAY:clock()).toISOString():undefined}
    }
    const save=async()=>{
      await fs.mkdir(privateRoot,{recursive:true,mode:0o700})
      await checkFolder(privateRoot)
      await write(file,JSON.stringify(state))
    }
    const session=()=>{
      requireThat(state?.enabled&&state.secret&&state.accountId,loginError)
      const value=JSON.parse(state.wrapped?safeStorage.decryptString(Buffer.from(state.secret,'base64')):state.secret)
      const key=decode(value.key),seed=decode(value.seed)
      requireThat(room(key)===state.spaceId&&sha('hk-owner:'+state.account+':'+state.spaceId)===state.accountId&&value.profile===profile,loginError)
      requireThat(value.scope===state.scope&&value.protocol===state.protocol,scopeError)
      return {key,seed}
    }
    const getKey=()=>session().key
    const decodeLog=(s,key)=>s?unseal(key,profile,Buffer.from(s,'base64')):{}
    const encodeLog=(s,key)=>seal(key,profile,s).toString('base64')
    if(action==='status')return status()
    if(action==='forget'){
      if(state){
        state={account:state.account,accountId:state.accountId,scope:state.scope,protocol:state.protocol,
          enabled:false,automatic:false,conflicts:0}
        await save()
      }
      return status()
    }
    if(action==='disable'){
      if(state){state.enabled=false;state.automatic=false;delete state.pending;delete state.secret;await save()}
      return status()
    }
    if(action==='create'||action==='join'){
      const scope=p.scope
      describeScope(scope)
      requireThat(!state?.enabled||needsScope(),'请先停用当前同步 / Disable existing sync first')
      requireThat(!state?.accountId||scope===(state.scope||'all'),scopeError)
      const account=accountName(p.account)
      const seed=action==='create'?randomBytes(32):decode(p.key)
      const key=await credential(account,p.password,seed)
      const spaceId=room(key)
      const accountId=sha('hk-owner:'+account+':'+spaceId)
      requireThat(!state?.accountId || (action==='join'&&state.accountId===accountId&&state.account===account),loginError)
      // Binding is per local profile. Never publish a second profile from this
      // installation into a space already bound to somebody else.
      for(const name of await fs.readdir(privateRoot).catch(e=>{if(e.code==='ENOENT')return [];throw e})){
        if(name===profile+'.json'||!/^[0-9a-f]{64}\.json$/.test(name))continue
        const other=JSON.parse(await bytes(path.join(privateRoot,name)))
        requireThat(other.accountId!==accountId,'本机其他资料已绑定该账户 / Already bound to another local profile')
      }
      requireThat(typeof p.folder==='string'&&path.isAbsolute(p.folder),'需要共享文件夹 / Shared folder required')
      const folder=await fs.realpath(p.folder)
      await checkFolder(folder)
      const dir=remotePath(folder,spaceId)
      const realRoot=await fs.realpath(root)
      requireThat(!inside(realRoot,folder)&&!inside(folder,realRoot),'请将同步文件夹与本机数据分开 / Keep sync and local data separate')
      const wrapped=!!safeStorage
      if(wrapped)requireThat(safeStorage.isEncryptionAvailable(),'无法使用系统密钥库 / System key storage unavailable')
      if(action==='create'){
        await fs.mkdir(dir,{mode:0o700})
        // v1 clients reject this manifest before they can publish an unfiltered profile.
        await write(path.join(dir,'pair'),seal(key,spaceId,{spaceId,accountId,v:2,scope}),true)
      }
      let manifest
      try{
        await checkFolder(dir)
        manifest=unseal(key,spaceId,await bytes(path.join(dir,'pair')))
      }catch{throw Error(loginError)}
      requireThat(manifest.spaceId===spaceId&&manifest.accountId===accountId,loginError)
      const protocol=manifest.v
      requireThat((protocol===2&&manifest.scope===scope || protocol===1&&scope==='all'&&!manifest.scope)&&
        (!state?.protocol||state.protocol===protocol),scopeError)
      const material=JSON.stringify({key:keyString(key),seed:keyString(seed),profile,scope,protocol})
      const secret=wrapped?safeStorage.encryptString(material).toString('base64'):material
      const rejoining=state?.spaceId===spaceId
      state={...(rejoining?state:{}),account,accountId,spaceId,scope,protocol,deviceId:rejoining?state.deviceId:token(),enabled:true,
        folder,automatic:p.automatic===true,secret,wrapped,error:undefined}
      await save()
      return {...status(),...(action==='create'?{key:keyString(seed)}:{})}
    }
    requireThat(state,'尚未配对 / Not paired')
    if(action==='export-key')return {...status(),key:keyString(session().seed)}
    requireThat(state.enabled,'同步未开启 / Sync disabled')
    requireThat(!needsScope() && Object.hasOwn(scopes,state.scope) &&
      (state.protocol===2||state.protocol===1&&state.scope==='all'),scopeError)
    if(action==='configure'){
      requireThat(!Object.hasOwn(p,'scope'),scopeError)
      requireThat(typeof p.automatic==='boolean',errorText)
      state.automatic=p.automatic
      await save()
      return status()
    }
    if(action==='finish'){
      requireThat(state.pending?.id===p.token&&idOk(p.token),'同步状态已变化 / Sync state changed')
      const x=state.pending
      if(!p.error){
        state.log=x.log
        state.lastSuccess=new Date(clock()).toISOString()
        state.conflicts=x.conflicts; state.sent=x.sent; state.received=x.received
        state.details=x.details
        state.error=x.suspected?'疑似重复流水，请在原设备核实、更正或撤销后重新同步 / Possible duplicate. Correct or undo at the source, then sync again.':undefined
      }else state.error=String(p.error).slice(0,200)
      delete state.pending
      await save()
      return status()
    }
    requireThat(action==='exchange','Unknown sync request')
    requireThat(p.scope===state.scope,scopeError)
    try{
      const dir=remotePath(state.folder,state.spaceId)
      const realRoot=await fs.realpath(root)
      await checkFolder(state.folder)
      requireThat(!inside(realRoot,state.folder)&&!inside(state.folder,realRoot),errorText)
      await checkFolder(dir)
      const key=getKey()
      const manifest=unseal(key,state.spaceId,await bytes(path.join(dir,'pair')))
      requireThat(manifest.spaceId===state.spaceId&&manifest.accountId===state.accountId&&manifest.v===state.protocol&&
        (manifest.v===1 ? state.scope==='all'&&!manifest.scope : manifest.scope===state.scope),scopeError)
      const previous=decodeLog(state.log,key)
      // A crash after the local commit may leave only the final acknowledgement outstanding.
      if(state.pending){
        const pending=decodeLog(state.pending.log,key),actual=cleanRecords(p.records,state.scope)
        if(pending.base.every(([k,v])=>fingerprint(k,actual.get(k)??null)===v.fp))Object.assign(previous,pending)
      }
      const result=await exchange(state,p,dir,key,previous)
      const {changes,prepared,final,...counts}=result
      const id=token()
      state.log=encodeLog(prepared,key)
      state.pending={...counts,id,log:encodeLog(final,key)}
      await save()
      return {...counts,changes,token:id}
    }catch(e){
      state.error=e.code==='ENOENT'?'同步目录不可用 / Sync folder unavailable':e.message.slice(0,200)
      await save()
      throw Error(state.error)
    }
  }
  return {command(userId,action,payload={}){
    if(typeof userId!=='string'||!userId.trim())throw Error('Missing local profile')
    const id=privateRoot
    const run=async()=>execute(userId,action,payload||{})
    const task=(flights.get(id)||Promise.resolve()).then(run,run)
    flights.set(id,task)
    function clear(){if(flights.get(id)===task)flights.delete(id)}
    task.then(clear,clear)
    return task
  }}
}
module.exports={createSyncStore,accountName,credential,describeScope}

