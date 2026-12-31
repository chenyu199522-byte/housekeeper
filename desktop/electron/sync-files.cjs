'use strict'
// YU Housekeeper. Encrypted append-only sync (v1/v2) or a separate signed
// one-way mirror (v3). No business or profile identifiers in file names.
const fs = require('node:fs/promises')
const path = require('node:path')
const {randomBytes,createHash,createCipheriv,createDecipheriv}=require('node:crypto')
const {generateKeyPairSync,createPrivateKey,createPublicKey,sign,verify}=require('node:crypto')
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
    'rewardRules','rewardAccounts','rewardDd','rewardEntries','rewardTasks','cardPlans','cardInquiries','cardHistory','taxAnnual',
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
  requireThat(bytes.length>28,errorText)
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
const remotePath=(folder,space,mirror)=>path.join(folder,(mirror?'Housekeeper-Mirror-':'Housekeeper-Sync-')+space)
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
// Merge only independent jobs or distinct pay days of the same hourly job.
// Weekly overtime links all days in that job's pay week, even across a raise.
function payKeys(term,date,terms){
  if(term.kind!=='hourly')return ['job:'+term.jobId]
  const time=Date.parse(date+'T00:00Z')
  if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==date)return []
  const track=term.trackId||term.jobId
  const period=new Set(['day:'+canonical([track,date])])
  for(const other of terms){
    if((other.trackId||other.jobId)!==track||other.overtimeMode!=='weekly')continue
    const start=other.weekStart
    if(!Number.isInteger(start)||start<0||start>6)return []
    const from=time-((new Date(time).getUTCDay()+7-start)%7)*DAY
    period.add('week:'+canonical([track,from]))
  }
  return [...period]
}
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
        owned.add('job:'+job.id)
        added.set(job.id,{job,term})
      }
      const jobs=new Map(terms.filter(v=>['hourly','business'].includes(v.kind)).map(v=>[v.jobId,v]))
      for(const row of incoming){
        if(!row||typeof row.id!=='string'||!row.id||seen.has(row.id))return
        seen.add(row.id)
        const old=original.get(row.id)
        if(old&&canonical(old)===canonical(row))continue
        const term=jobs.get(row.jobId)
        if(!term||locked.has(row.id)||(!old&&rows.has(row.id))||
           (old&&(old.jobId!==row.jobId||old.date!==row.date||old.values?.paid!=='待收款'))||
           !row.values||row.values.paid!=='待收款')return
        const keys=payKeys(term,row.date,terms)
        if(!keys.length||keys.some(key=>touched.has(key)))return
        if(term.kind==='hourly'&&row.values.netMinutes===undefined){
          const {start,end}=row.values
          if(![start,end].every(s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)))return
          const from=Date.parse(row.date+'T'+start+':00Z')
          const to=Date.parse(row.date+'T'+end+':00Z')+(end<start?86400000:0)
          if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)return
          windows.push([from,to])
        }
        for(const key of keys)owned.add(key)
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

// The user chooses a paired device, never a browser label or a client clock.
// Small append-only encrypted records keep concurrent changes visible. Every
// member holds the same pairing secret; this is a preference, not an ACL.
const desktopKind=process.platform==='win32'?'windows':process.platform==='darwin'?'mac':'linux'
const kinds=new Set(['windows','mac','linux','luna'])
const memberName=(ctx,id)=>sha('hk-member:'+ctx.spaceId+':'+id)+'.hkn'
// One encrypted platform hint per installation, even when its ledger is empty.
// No hostname, user name, last-seen clock or online claim. A member can only
// be selected by its exact ID. The CLI refuses ambiguous platform names.
async function registerDevice(ctx,dir,key,kind){
  requireThat(kinds.has(kind)&&idOk(ctx.deviceId),errorText)
  const name=memberName(ctx,ctx.deviceId)
  const file=path.join(dir,name)
  const payload={v:1,accountId:ctx.accountId,scope:ctx.scope,deviceId:ctx.deviceId,kind}
  const aad=ctx.spaceId+'/member/'+name
  try{
    requireThat(canonical(unseal(key,aad,await bytes(file)))===canonical(payload),errorText)
  }catch(e){
    if(e.code!=='ENOENT')throw e
    await write(file,seal(key,aad,payload),true)
  }
}
async function readMembers(ctx,dir,key,kind){
  const result={[ctx.deviceId]:kind}
  const names=(await fs.readdir(dir)).filter(n=>n.endsWith('.hkn'))
  requireThat(names.length<=1024,errorText)
  for(const file of names){
    requireThat(/^[a-f0-9]{64}\.hkn$/.test(file),errorText)
    const raw=await bytes(path.join(dir,file))
    requireThat(raw.length<=4096,errorText)
    const m=unseal(key,ctx.spaceId+'/member/'+file,raw)
    requireThat(m.v===1&&m.scope===ctx.scope&&m.accountId===ctx.accountId&&idOk(m.deviceId)&&
      file===memberName(ctx,m.deviceId)&&kinds.has(m.kind)&&(!result[m.deviceId]||result[m.deviceId]===m.kind),errorText)
    result[m.deviceId]=m.kind
  }
  // Never silently turn two matching machines into a unique name on a partial download.
  for(const [id,previous] of Object.entries(ctx.deviceKinds||{}))
    requireThat(result[id]===previous,'设备信息尚未到齐 / Incomplete device list')
  return result
}
async function readPriority(ctx,dir,key,request){
  const files=(await fs.readdir(dir)).filter(n=>n.endsWith('.hkp'))
  const records=new Map(),old=new Set(),devices=new Set([ctx.deviceId,...(ctx.devices||[])])
  const missing='主设备设置尚未到齐，请核对同步目录 / Missing priority history. Check sync folder.'
  for(const file of files){
    const id=file.slice(0,-4)
    requireThat(idOk(id),errorText)
    const policy=unseal(key,ctx.spaceId+'/priority/'+id,await bytes(path.join(dir,file)))
    requireThat(policy.v===1&&policy.id===id&&policy.scope===ctx.scope&&policy.accountId===ctx.accountId&&
      idOk(policy.author)&&(policy.deviceId===null||idOk(policy.deviceId))&&Array.isArray(policy.parents)&&
      policy.parents.every(p=>idOk(p)&&p!==id),errorText)
    policy.parents.forEach(p=>old.add(p))
    records.set(id,policy)
    devices.add(policy.author)
  }
  for(const id of [...(ctx.priorityHistory||[]),...old])requireThat(records.has(id),missing)
  const parents=[...records.keys()].filter(id=>!old.has(id)).sort()
  requireThat(!records.size||parents.length,errorText)
  const candidates=new Set(parents.map(id=>records.get(id).deviceId))
  let deviceId=candidates.size===1?[...candidates][0]:null
  if(deviceId)devices.add(deviceId)
  let conflicts=candidates.size>1?candidates.size:0
  let revision=hash(parents)
  if(request){
    const selected=request.deviceId==='self'?ctx.deviceId:request.deviceId==='off'?null:request.deviceId
    requireThat(request.confirm===true&&(selected===null||(idOk(selected)&&devices.has(selected))),
      '请确认选择配对设备，或在云端选择 self / Confirm a paired device ID, self or off.')
    requireThat(!conflicts||request.revision===revision,
      '多台设备同时修改了优先设置，请先查看 sync devices 和 revision / Check sync devices then supply --revision.')
    if(request.revision!==undefined)requireThat(request.revision===revision,'主设备设置已变更 / Priority changed.')
    if(conflicts||deviceId!==selected){
      const id=token()
      const policy={v:1,id,author:ctx.deviceId,deviceId:selected,scope:ctx.scope,accountId:ctx.accountId,parents}
      await write(path.join(dir,id+'.hkp'),seal(key,ctx.spaceId+'/priority/'+id,policy),true)
      records.set(id,policy)
      deviceId=selected
      conflicts=0
      revision=hash([id])
    }
  }
  return {devices:[...devices].sort(),priority:{deviceId,conflicts,revision},priorityHistory:[...records.keys()].sort()}
}

// Only display metadata of an existing record may follow a device silently.
// A divergent text, payment, task completion, deletion, or ancestry always
// needs a human decision. Reconciliation never derives from a device name.
function displayChoice(key,versions,history,preferred){
  if(!preferred||versions.size<2)return
  const fields=key.startsWith('c/books/')?['currentPage','sortOrder']:
    key.startsWith('c/todos/')?['color','x','y','rotation']:
    key.startsWith('c/checklists/')?['color','updatedAt']:
    key.startsWith('u/calendarCategories/')?['color','emoji']:null
  if(!fields)return
  let candidate,basis
  const unique=new Set()
  for(const [id,{value,parents,fp}] of versions){
    if(!value||!value.id||!parents.length)return
    const fixed=Object.fromEntries(Object.entries(value).filter(([k])=>!fields.includes(k)))
    const anchor=canonical([[...parents].sort(),fixed])
    if(basis!==undefined&&basis!==anchor)return
    basis=anchor
    unique.add(fp)
    if(history.get(id).device===preferred){
      if(candidate)return
      candidate=value
    }
  }
  return unique.size>1?candidate:undefined
}

const staleReview='核对后资料又有改动，请重新同步 / Conflict changed, sync again'
function reviewId(ctx,previous){
  return hash([ctx.spaceId,ctx.deviceId,previous.review,previous.options,previous.priorityRevision])
}
async function reviewRecords(ctx,previous,dir,secret,selectedKey){
  requireThat(previous.review?.length&&previous.options,'请先同步并查看冲突 / Sync to obtain a current review.')
  requireThat(previous.priorityRevision===ctx.priority.revision,staleReview)
  const items=[]
  for(const [key,versions] of previous.options){
    if(selectedKey&&selectedKey!==key)continue
    const choices=[]
    for(const version of versions){
      const option={...version,preferred:version.deviceId===ctx.priority.deviceId}
      // Summary is private by default. Only reveal an exact record requested
      // on the local machine, and only after checking its authenticated packet.
      if(selectedKey){
        const id=version.versionId
        requireThat(idOk(id),errorText)
        const packet=unseal(secret,ctx.spaceId+'/'+id,await bytes(path.join(dir,id+'.hks')))
        const row=packet.changes?.find(([k])=>k===key)
        requireThat(packet.id===id&&row&&packet.device===version.deviceId&&
          fingerprint(key,row[2])===version.fingerprint,errorText)
        validateScopedRecord(ctx.scope,key,row[2])
        option.value=row[2]
      }
      choices.push(option)
    }
    items.push({key,choices})
  }
  requireThat(items.length,'未找到该冲突 / No such conflict.')
  return {readOnly:true,reviewId:reviewId(ctx,previous),priority:ctx.priority,
    count:previous.review.length,suspected:previous.suspected,items}
}

async function exchange(ctx,input,dir,secret,previous){
  const local=cleanRecords(input.records,ctx.scope)
  // A local snapshot is frozen for this exchange. Hash once per key, not
  // again for the publish, validation and delivery passes of a large ledger.
  const memo=new Map()
  const localHash=key=>{
    if(!memo.has(key))memo.set(key,fingerprint(key,local.get(key)??null))
    return memo.get(key)
  }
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
  const decisions=new Map()
  if(input.resolveLocal||input.resolution){
    requireThat(!previous.suspected,'疑似重复流水，请先核对并在原设备撤销或更正 / Review possible duplicates on the originating device first')
    requireThat(examined.size>0,'请先同步并检查冲突 / Review conflicts first')
    if(input.resolution){
      const {choices,reviewId:id}=input.resolution
      requireThat(!input.resolveLocal&&input.resolution.confirm===true&&
        previous.options&&previous.priorityRevision===ctx.priority.revision&&reviewId(ctx,previous)===id&&
        history.size===known.size,staleReview)
      requireThat(Array.isArray(choices)&&choices.length===examined.size,
        '请逐项选择全部冲突记录 / Select one version for each conflict.')
      const options=new Map(previous.options)
      for(const choice of choices){
        const k=choice?.key,version=choice?.versionId
        requireThat(examined.has(k)&&idOk(version)&&!decisions.has(k)&&heads.get(k)?.has(version),staleReview)
        requireThat(options.get(k)?.every(item=>heads.get(k).get(item.versionId)?.fp===item.fingerprint&&
          history.get(item.versionId)?.device===item.deviceId),staleReview)
        decisions.set(k,heads.get(k).get(version))
      }
    }
    for(const [key,choices] of heads) {
      if(!key.startsWith('u/assistantEntries/'))continue
      // Different rows may be produced by two incompatible uses of a batch ID.
      // Accepting only its receipt would orphan (or double post) the other rows.
      const active=[...choices.values()].map(c=>c.value).filter(r=>r&&!r.undoneAt)
      const plan=r=>r.digest?.startsWith('mixed:')?r.digest:canonical((r.targets||[]).map(t=>[t.module,t.action,t.id]))
      const targets=new Set(active.map(plan))
      const selected=decisions.has(key)?decisions.get(key).value:local.get(key)
      if(examined.has(key)&&active.length&&(!selected||selected.undoneAt))
        requireThat(selected&&targets.has(plan(selected)),'请从仍有效的原始批次确认 / Resolve from the device with the active batch')
      requireThat(targets.size<=1,'同一来源包含不同操作，请先在原设备撤销错误批次再同步 / Conflicting batch targets. Undo the wrong batch on its origin first.')
    }
    for(const [key,[sig,fp]] of examined)requireThat(heads.has(key)&&signature(heads.get(key))===sig&&
      localHash(key)===fp&&(decisions.has(key)||[...heads.get(key).values()].some(v=>v.fp===fp)),staleReview)
  }
  for(const key of new Set([...local.keys(),...base.keys(),...heads.keys()])){
    const prior=base.get(key)
    const value=local.get(key)??null,fp=localHash(key)
    const versions=heads.get(key)||new Map()
    if(key==='p/currency')requireThat([...versions.values()].every(v=>v.fp===fp),'两端币种不同 / Currency mismatch')
    const decide=(input.resolveLocal&&examined.has(key))||decisions.has(key)
    // Do not automatically re-publish a change already published before a crash.
    const same=[...versions].filter(([,v])=>v.fp===fp).map(([id])=>id)
    const changed=prior?prior.fp!==fp:value!==null
    if(decide||changed&&!same.length){
      edits.push([key,decide?[...versions.keys()]:prior?.heads||[],decisions.has(key)?decisions.get(key).value:value])
    }else if(same.length)next.set(key,{heads:same,fp})
  }
  async function publish(changes){
    if(!changes.length)return
    const id=token()
    const meta={device:ctx.deviceId,observed:previous.accepted||[],requires:[...history.keys()].filter(x=>!required.has(x))}
    const version=ctx.protocol===1 ? {v:1} : {v:2,scope:ctx.scope}
    await write(path.join(dir,id+'.hks'),seal(secret,ctx.spaceId+'/'+id,{...version,id,...meta,changes}),true)
    for(const dep of meta.requires)required.add(dep)
    history.set(id,meta)
    for(const [key,parents,value] of changes){
      origin(key,id,parents)
      const versions=heads.get(key)||new Map()
      for(const parent of parents)versions.delete(parent)
      const fp=value===(local.get(key)??null)?localHash(key):fingerprint(key,value)
      if(key==='p/workIncome')workArchive.set(id,{fp,value,parents})
      versions.set(id,{fp,value,parents})
      heads.set(key,versions)
      // A selected remote version is not a parent of unsent local edits
      // until validation and the local transaction have both succeeded.
      if(localHash(key)===fp)next.set(key,{heads:[id],fp})
    }
  }
  await publish(edits)
  // Preserve both authored versions before recording an explicit descendant.
  const chosenEdits=[]
  if(ctx.priority.deviceId)for(const [key,versions] of heads){
    const chosen=displayChoice(key,versions,history,ctx.priority.deviceId)
    if(chosen)chosenEdits.push([key,[...versions.keys()],chosen])
  }
  await publish(chosenEdits)
  const preferred=chosenEdits.map(([key])=>key)
  const review=[],options=[],patch=[],accepted=new Map(next)
  const suspected=duplicateCharges(heads,history,origins)
  for(const [key,versions] of heads){
    const unique=new Set([...versions.values()].map(v=>v.fp))
    const current=localHash(key)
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
      options.push([key,[...versions].map(([versionId,v])=>({versionId,
        deviceId:history.get(versionId).device,fingerprint:v.fp,local:v.fp===current,
        deleted:v.value===null}))])
      issues.push(key)
      continue
    }
    const choice=versions.values().next().value
    if(current!==choice.fp)patch.push([key,choice.value])
    accepted.set(key,{heads:[...versions.keys()],fp:choice.fp})
  }
  // Do not apply a partial ledger or split a transaction from its related records.
  const common={review,options,priorityRevision:ctx.priority.revision,suspected:suspected.size,
    seen:[...history.keys()],accepted:previous.accepted||[]}
  const frontier=issues.length?common.accepted:common.seen.filter(id=>!required.has(id))
  const devices=[...new Set([...ctx.devices,...[...history.values()].map(x=>x.device)])].sort()
  return {conflicts:issues.length,suspected:suspected.size,details:issues,devices,preferred,
    sent:edits.length+chosenEdits.length,received:issues.length?0:patch.length,
    changes:issues.length?[]:patch,prepared:{...common,base:[...next]},final:{...common,accepted:frontier,base:[...(issues.length?next:accepted)]}}
}


// HKM1 includes the recipient's shared seed and a pinned verification key.
// The separate Ed25519 signing key lives only in the creating local profile.
// A recipient can read the files, but cannot produce an accepted cloud version.
const mirrorError='该空间仅允许云端单向发布 / This space only supports a one-way cloud mirror'
const staleMirror='云端版本缺失、过旧或不一致，已保留本机数据 / Missing or inconsistent cloud version. Nothing replaced.'
const digestOk=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)
const mirrorKey=(seed,pub)=>'HKM1-'+Buffer.concat([seed,Buffer.from(pub,'base64url')]).toString('base64url')
function mirrorPair(create,key){
  if(create){
    const pair=generateKeyPairSync('ed25519')
    return {seed:randomBytes(32),pub:pair.publicKey.export({type:'spki',format:'der'}).toString('base64url'),
      priv:pair.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')}
  }
  const text=String(key||'').trim(),raw=Buffer.from(text.slice(5),'base64url')
  const seed=raw.subarray(0,32),pub=raw.subarray(32).toString('base64url')
  requireThat(raw.length===76&&mirrorKey(seed,pub)===text,loginError)
  requireThat(publicSigner(pub).asymmetricKeyType==='ed25519',loginError)
  return {seed,pub}
}
const publicSigner=pub=>createPublicKey({key:Buffer.from(pub,'base64url'),format:'der',type:'spki'})
function publisherSigner(state,key,profile){
  const {priv}=unseal(key,profile+'/publisher/'+state.spaceId,Buffer.from(state.signing||'','base64'))
  const signer=createPrivateKey({key:Buffer.from(priv,'base64url'),format:'der',type:'pkcs8'})
  requireThat(createPublicKey(signer).export({type:'spki',format:'der'}).toString('base64url')===state.pub,loginError)
  return signer
}
function signedText(state,kind,payload){
  return Buffer.from(canonical(['HKM1',state.spaceId,state.scope,state.publisherId,kind,payload]))
}
const signed=(state,signer,kind,payload)=>sign(null,signedText(state,kind,payload),signer).toString('base64url')
function verifySigned(state,kind,payload,signature){
  requireThat(typeof signature==='string'&&verify(null,signedText(state,kind,payload),publicSigner(state.pub),
    Buffer.from(signature,'base64url')),errorText)
}
const sortedPairs=map=>[...map].sort(([a],[b])=>a<b?-1:a>b?1:0)
function mirrorIndex(records){
  const index=new Map()
  for(const [k,v] of records){
    if(!k.startsWith('p/'))requireThat(v&&typeof v==='object'&&!Array.isArray(v),errorText)
    index.set(k,hash(v))
  }
  return {index,digest:hash(sortedPairs(index))}
}
function mirrorChanges(local,remote){
  const changed=[]
  for(const [k,v] of remote)if(local.get(k)!==v)changed.push(k)
  for(const k of local.keys())if(!remote.has(k))changed.push(k)
  return changed
}
async function readMirror(state,dir,key,previous){
  const file=path.join(dir,'latest.hkm')
  let raw
  try{raw=await bytes(file)}catch(e){
    if(e.code!=='ENOENT')throw e
    requireThat(!previous.floor&&!state.generation,staleMirror)
    return
  }
  return verifySnapshot(state,key,previous,raw)
}
function verifySnapshot(state,key,previous,raw){
  const data=unseal(key,state.spaceId+'/mirror',raw)
  const {generation,digest,signature}=data
  requireThat(data.v===3&&data.scope===state.scope&&data.publisherId===state.publisherId&&digestOk(digest)&&
    Number.isSafeInteger(generation)&&generation>0,errorText)
  requireThat(typeof data.empty==='boolean',errorText)
  verifySigned(state,'snapshot',[generation,digest,data.empty],signature)
  requireThat(generation>=(state.generation||0)&&generation>=(previous.floor||0)&&
    (generation!==previous.floor||digest===previous.digest),staleMirror)
  const records=cleanRecords(data.records,state.scope),checked=mirrorIndex(records)
  requireThat(checked.digest===digest,errorText)
  return {generation,digest,index:checked.index,records,empty:data.empty}
}
// A review is a random one-time challenge. Its binding to local content never
// leaves the receiver. A shared notice contains no rows, row IDs or local hashes.
const noticeName=(state,id)=>sha(state.spaceId+'/review/'+id)
// An acknowledgement describes a completed receive, never permission to
// replace local edits. Its authenticated payload is scoped to one snapshot.
const receiptName=(state,id)=>sha(state.spaceId+'/receipt/'+id)+'.hkd'
function readReceipt(state,key,file,raw){
  requireThat(/^[a-f0-9]{64}\.hkd$/.test(file)&&Buffer.isBuffer(raw)&&raw.length<=4096,errorText)
  const row=unseal(key,state.spaceId+'/receipt/'+file,raw)
  requireThat(Object.keys(row).sort().join(',')==='deviceId,digest,generation'&&idOk(row.deviceId)&&
    row.deviceId!==state.publisherId&&file===receiptName(state,row.deviceId)&&digestOk(row.digest)&&
    Number.isSafeInteger(row.generation)&&row.generation>0,errorText)
  return row
}
async function acknowledge(state,dir,key,cursor){
  await checkFolder(state.folder)
  await checkFolder(dir)
  const deviceId=state.deviceId,file=receiptName(state,deviceId),target=path.join(dir,file)
  const row={deviceId,generation:state.generation,digest:cursor.digest}
  requireThat(cursor.floor===row.generation&&digestOk(row.digest),errorText)
  try{
    const old=readReceipt(state,key,file,await bytes(target))
    if(old.generation===row.generation&&old.digest===row.digest)return
    requireThat(old.generation<row.generation,staleMirror)
  }catch(e){if(e.code!=='ENOENT')throw e}
  await write(target,seal(key,state.spaceId+'/receipt/'+file,row))
}
async function receipts(state,dir,key,previous){
  const remote=await readMirror(state,dir,key,previous)
  requireThat(remote&&remote.generation===state.generation&&remote.digest===previous.digest,staleMirror)
  const {generation,digest}=remote
  const reviews=await pendingNotices(state,dir,key,generation)
  const acknowledged=[]
  for(const file of await fs.readdir(dir)){
    if(!/^[a-f0-9]{64}\.hkd$/.test(file))continue
    const row=readReceipt(state,key,file,await bytes(path.join(dir,file)))
    requireThat(row.generation<=generation&&(row.generation!==generation||row.digest===digest),staleMirror)
    if(row.generation===generation&&!reviews.some(r=>r.deviceId===row.deviceId))acknowledged.push(row.deviceId)
  }
  return {generation,digest,acknowledged:acknowledged.sort(),reviews:reviews.length}
}
// Offline verification for the relay and the first cutover. No profile,
// pairing state, signing key or writable sync session is created here.
async function mirrorVerifier({account,password,key,scope}){
  describeScope(scope)
  const owner=accountName(account),{seed,pub}=mirrorPair(false,key)
  const secret=await credential(owner,password,seed),spaceId=room(secret)
  const accountId=sha('hk-owner:'+owner+':'+spaceId)
  const publisherId=sha('hk-mirror:'+spaceId+':'+pub).slice(0,32)
  const state={spaceId,accountId,v:3,scope,pub,publisherId}
  const pair=raw=>{
    requireThat(Buffer.isBuffer(raw)&&raw.length<=4096&&canonical(unseal(secret,spaceId,raw))===canonical(state),loginError)
  }
  const snapshot=(manifest,raw)=>{
    pair(manifest)
    requireThat(Buffer.isBuffer(raw)&&raw.length<=128*1024*1024,errorText)
    const {records,generation,digest,empty}=verifySnapshot(state,secret,{},raw)
    return {spaceId,accountId,scope,publisherId,generation,digest,empty,records:[...records]}
  }
  const marker=(file,raw)=>{
    if(file.endsWith('.hkd')){
      const row=readReceipt(state,secret,file,raw)
      return {generation:row.generation,identity:hash(row)}
    }
    requireThat(/^[a-f0-9]{64}\.hk[ra]$/.test(file)&&Buffer.isBuffer(raw)&&raw.length<=4096,errorText)
    const name=file.slice(0,-4),grant=file.endsWith('.hka')
    const row=unseal(secret,spaceId+(grant?'/approval/':'/review/')+name,raw)
    if(grant){
      requireThat(Array.isArray(row.proof)&&row.proof.length===4&&Object.keys(row).length===2,errorText)
      verifySigned(state,'approval',row.proof,row.signature)
    }else requireThat(Object.keys(row).length===4,errorText)
    const [deviceId,reviewId,generation,count]=grant?row.proof:[row.deviceId,row.reviewId,row.generation,row.count]
    requireThat(idOk(deviceId)&&deviceId!==publisherId&&name===noticeName(state,deviceId)&&
      Number.isSafeInteger(count)&&count>=0&&count<=500000&&Number.isSafeInteger(generation)&&
      (count>0?generation>0&&digestOk(reviewId):!grant&&generation===0&&reviewId===null),errorText)
    return {generation,identity:hash([deviceId,reviewId,generation,count])}
  }
  return {spaceId,pair,snapshot,marker}
}
async function readVerifiedMirror(folder,credentials){
  const v=await mirrorVerifier(credentials)
  await checkFolder(folder)
  const dir=remotePath(folder,v.spaceId,true)
  await checkFolder(dir)
  return v.snapshot(await bytes(path.join(dir,'pair')),await bytes(path.join(dir,'latest.hkm')))
}
async function notice(state,dir,key,review){
  const id=state.deviceId,name=noticeName(state,id)
  const payload={deviceId:id,count:review?.count||0,generation:review?.generation||0,reviewId:review?.reviewId||null}
  await write(path.join(dir,name+'.hkr'),seal(key,state.spaceId+'/review/'+name,payload))
}
async function pendingNotices(state,dir,key,generation){
  const reviews=[]
  for(const file of await fs.readdir(dir)){
    if(!/^[0-9a-f]{64}\.hkr$/.test(file))continue
    const name=file.slice(0,-4)
    const row=unseal(key,state.spaceId+'/review/'+name,await bytes(path.join(dir,file)))
    requireThat(idOk(row.deviceId)&&row.deviceId!==state.deviceId&&name===noticeName(state,row.deviceId)&&
      Number.isSafeInteger(row.count)&&row.count>=0&&row.count<=500000&&
      Number.isSafeInteger(row.generation)&&row.generation>=0&&(!row.count||digestOk(row.reviewId)),errorText)
    if(row.count&&row.generation===generation)reviews.push({deviceId:row.deviceId,count:row.count,
      generation,reviewId:row.reviewId})
  }
  return reviews
}
async function approval(state,dir,key,review,signer){
  const name=noticeName(state,review.deviceId),file=path.join(dir,name+'.hka'),aad=state.spaceId+'/approval/'+name
  const proof=[review.deviceId,review.reviewId,review.generation,review.count]
  if(signer){
    await write(file,seal(key,aad,{proof,signature:signed(state,signer,'approval',proof)}))
    return true
  }
  let raw
  try{raw=await bytes(file)}catch(e){if(e.code==='ENOENT')return false;throw e}
  const grant=unseal(key,aad,raw)
  if(canonical(grant.proof)!==canonical(proof))return false
  verifySigned(state,'approval',proof,grant.signature)
  return true
}

async function mirrorExchange(state,p,dir,key,profile,previous){
  requireThat(!p.resolveLocal&&!p.resolution&&!p.role&&!p.publisherId,mirrorError)
  const requested=p.mirrorReviewId
  requireThat(requested===undefined||digestOk(requested),staleReview)
  const records=cleanRecords(p.records,state.scope),local=mirrorIndex(records)
  const defaults=new Set(records.has('p/currency')?['p/currency']:[])
  const catalogDefaults=new Set()
  if(p.mirrorDefaults!==undefined){
    requireThat(Array.isArray(p.mirrorDefaults),errorText)
    for(const k of p.mirrorDefaults){
      requireThat(records.has(k)&&/^(?:u\/(?:financeCategoryDefinitions|financeProjects)\/[^/]+|p\/uberProjectId)$/.test(k),errorText)
      catalogDefaults.add(k)
      defaults.add(k)
    }
  }
  for(const [k,v] of records)if(k.startsWith('p/')&&Array.isArray(v)&&!v.length)defaults.add(k)
  const empty=records.size===defaults.size
  if(p.daily)requireThat(!empty,'空白资料暂停定时发布 / Cannot publish an empty daily snapshot')
  const remote=await readMirror(state,dir,key,previous)
  const publisher=state.role==='publisher'
  const common={conflicts:0,changes:[],details:[],sent:0,received:0,waiting:false}
  if((!remote&&(!publisher||empty))||(!publisher&&remote.empty&&!state.generation)){
    requireThat(requested===undefined,staleReview)
    const retained=remote?{...previous,floor:remote.generation,digest:remote.digest}:previous
    return {...common,waiting:true,generation:state.generation,prepared:retained,final:retained}
  }
  if(publisher){
    const signer=publisherSigner(state,key,profile)
    const changed=remote?.digest!==local.digest
    if(requested!==undefined)requireThat(!changed,staleReview)
    // A newer signed snapshot with different content can be the result of
    // restoring an old publisher directory. Never roll it back on auto-run.
    if(remote&&changed)requireThat(remote.generation===previous.floor,staleMirror)
    const generation=(remote?.generation||0)+(changed?1:0)
    requireThat(Number.isSafeInteger(generation),errorText)
    const digest=local.digest
    const localReviews=await pendingNotices(state,dir,key,generation)
    if(requested!==undefined){
      const selected=localReviews.filter(x=>x.reviewId===requested)
      requireThat(selected.length===1&&state.localReviews?.some(x=>x.deviceId===selected[0].deviceId&&
        x.reviewId===requested&&x.generation===generation&&x.count===selected[0].count),staleReview)
      await approval(state,dir,key,selected[0],signer)
    }
    for(const review of localReviews)review.approved=await approval(state,dir,key,review)
    if(changed){
      const signature=signed(state,signer,'snapshot',[generation,digest,empty])
      const snapshot={v:3,scope:state.scope,publisherId:state.publisherId,generation,digest,
        signature,empty,records:[...records]}
      await write(path.join(dir,'latest.hkm'),seal(key,state.spaceId+'/mirror',snapshot))
    }
    const cursor={floor:generation,digest}
    return {...common,generation,localReviews,sent:changed?mirrorChanges(remote?.index||new Map(),local.index).length:0,
      prepared:cursor,final:cursor}
  }
  const {generation,digest,index}=remote
  const prepared={...previous,floor:generation,digest}
  const base=new Map(previous.base)
  // A desktop restart can regenerate the built-in catalog absent from a Luna
  // snapshot. The renderer marks only exact, untouched catalog rows. Retain
  // them without re-deleting them on every poll, but accept a new cloud value.
  // A prior cloud row reset to a default is still a real local modification.
  const rebuilt=k=>previous.base&&!base.has(k)&&catalogDefaults.has(k)
  const changed=mirrorChanges(local.index,index).filter(k=>index.has(k)||!rebuilt(k))
  const count=changed.filter(k=>previous.base?
    !rebuilt(k)&&local.index.get(k)!==base.get(k):records.has(k)&&!defaults.has(k)).length
  const binding=hash([state.spaceId,state.deviceId,generation,digest,local.digest])
  const current=previous.review?.binding===binding?previous.review:undefined
  if(requested!==undefined)requireThat(count&&current?.reviewId===requested&&state.localReview?.reviewId===requested,staleReview)
  if(count){
    const reviewId=current?.reviewId||randomBytes(32).toString('hex')
    const localReview={count,reviewId,generation}
    prepared.review={binding,reviewId}
    if(requested===undefined&&(!current||!await approval(state,dir,key,{...localReview,deviceId:state.deviceId}))){
      let noticePending=false
      // Missing notice delivery never authorizes local replacement.
      try{await notice(state,dir,key,localReview)}catch{noticePending=true}
      return {...common,conflicts:count,localReview,noticePending,generation:state.generation,prepared,final:prepared}
    }
  }
  const changes=changed.map(k=>[k,remote.records.get(k)??null])
  return {...common,changes,received:changes.length,generation,prepared,
    final:{floor:generation,digest,base:[...index]}}
}

const flights=new Map()
function createSyncStore({root,safeStorage,clock=Date.now,deviceKind=desktopKind}){
  requireThat(kinds.has(deviceKind),errorText)
  const privateRoot=path.resolve(root,'device-sync-v1')
  async function execute(userId,action,p){
    const profile=sha(userId)
    const file=path.join(privateRoot,profile+'.json')
    let state
    try{await checkFolder(privateRoot)}catch(e){if(e.code!=='ENOENT')throw e}
    try{state=JSON.parse((await bytes(file)).toString('utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    const needsScope=()=>Boolean(state?.accountId&&!state.scope)
    const status=()=>{
      if(!state||!state.accountId&&typeof state.localPrimary==='boolean')
        return {enabled:false,automatic:false,loggedIn:false,conflicts:0,localPrimary:state?.localPrimary===true}
      if(needsScope())return {enabled:false,automatic:false,loggedIn:false,needsScope:true,
        account:state.account,accountId:state.accountId,folder:state.folder,deviceId:state.deviceId,spaceId:state.spaceId,
        canExportKey:!!(state.enabled&&state.secret),error:scopeError}
      const {secret,wrapped,log,pending,reviewHash,priorityHistory,signing,pub,...publicInfo}=state
      return {...publicInfo,...(pending?{hasPending:true}:{}),scopeKeys:describeScope(state.scope),
        loggedIn:!!(state.enabled&&state.secret&&state.accountId),automatic:!!(state.automatic&&state.enabled),
        nextDue:state.automatic&&state.enabled?new Date(state.lastSuccess?Date.parse(state.lastSuccess)+60000:clock()).toISOString():undefined}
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
      if(state.protocol===3)requireThat(state.mirror===true&&state.pub===value.pub&&state.publisherId===value.publisherId&&
        state.role===value.role&&state.deviceId===value.deviceId,loginError)
      return {key,seed}
    }
    const getKey=()=>session().key
    const decodeLog=(s,key)=>s?unseal(key,profile,Buffer.from(s,'base64')):{}
    const encodeLog=(s,key)=>seal(key,profile,s).toString('base64')
    if(action==='status')return status()
    if(action==='local-primary'){
      requireThat(!state?.accountId&&!state?.spaceId&&!state?.enabled&&
        (!state||typeof state.localPrimary==='boolean')&&p.confirm===true&&typeof p.localPrimary==='boolean',
        '请核对当前资料及配对 / Review the current profile and pairing')
      state={localPrimary:p.localPrimary}
      await save()
      return status()
    }
    if(action==='forget'){
      if(state&&!state.accountId&&typeof state.localPrimary==='boolean'){
        state.localPrimary=false
        await save()
        return status()
      }
      if(state){
        if(state.mirror){
          // Preserve the local role, encrypted signing material and generation
          // floor. Neither a sign-out nor re-pairing grants publishing rights.
          state.enabled=false;state.automatic=false
          delete state.secret;delete state.pending;delete state.folder
        }else state={account:state.account,accountId:state.accountId,scope:state.scope,protocol:state.protocol,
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
      const mirror=p.mirror===true
      requireThat(!state?.accountId||mirror===!!state.mirror,mirrorError)
      requireThat(!p.role&&!p.publisherId,mirrorError)
      const pairing=mirror?mirrorPair(action==='create',p.key):null
      const seed=mirror?pairing.seed:action==='create'?randomBytes(32):decode(p.key)
      const key=await credential(account,p.password,seed)
      const spaceId=room(key)
      const accountId=sha('hk-owner:'+account+':'+spaceId)
      requireThat(!state?.accountId || (action==='join'&&state.accountId===accountId&&state.account===account),loginError)
      // A local preference can seed only a brand new account. A join always
      // adopts the existing space's policy, even on a preferred computer.
      const preferSelf=action==='create'&&!mirror&&!state?.accountId&&state?.localPrimary===true
      const rejoining=state?.spaceId===spaceId
      const pub=pairing?.pub,publisherId=mirror?sha('hk-mirror:'+spaceId+':'+pub).slice(0,32):undefined
      const role=mirror?(rejoining?state.role:action==='create'?'publisher':'receiver'):undefined
      const deviceId=rejoining?state.deviceId:role==='publisher'?publisherId:token()
      const binding=mirror?{pub,publisherId,role,deviceId}:{}
      if(mirror){
        requireThat((role==='publisher'&&deviceId===publisherId||role==='receiver'&&deviceId!==publisherId)&&
          (!rejoining||state.pub===pub&&state.publisherId===publisherId),loginError)
        if(rejoining&&role==='publisher')publisherSigner(state,key,profile)
      }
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
      const dir=remotePath(folder,spaceId,mirror)
      const realRoot=await fs.realpath(root)
      requireThat(!inside(realRoot,folder)&&!inside(folder,realRoot),'请将同步文件夹与本机数据分开 / Keep sync and local data separate')
      const wrapped=!!safeStorage
      if(wrapped)requireThat(safeStorage.isEncryptionAvailable(),'无法使用系统密钥库 / System key storage unavailable')
      if(action==='create'){
        await fs.mkdir(dir,{mode:0o700})
        // v1 clients reject this manifest before they can publish an unfiltered profile.
        const manifest=mirror?{spaceId,accountId,v:3,scope,pub,publisherId}:{spaceId,accountId,v:2,scope}
        await write(path.join(dir,'pair'),seal(key,spaceId,manifest),true)
      }
      let manifest
      try{
        await checkFolder(dir)
        manifest=unseal(key,spaceId,await bytes(path.join(dir,'pair')))
      }catch{throw Error(loginError)}
      requireThat(manifest.spaceId===spaceId&&manifest.accountId===accountId,loginError)
      const protocol=manifest.v
      requireThat((mirror?protocol===3&&manifest.scope===scope&&manifest.pub===pub&&manifest.publisherId===publisherId:
        protocol===2&&manifest.scope===scope || protocol===1&&scope==='all'&&!manifest.scope)&&
        (!state?.protocol||state.protocol===protocol),scopeError)
      const material=JSON.stringify({key:keyString(key),seed:keyString(seed),profile,scope,protocol,...binding})
      const secret=wrapped?safeStorage.encryptString(material).toString('base64'):material
      state={...(rejoining?state:{}),account,accountId,spaceId,scope,protocol,deviceId,enabled:true,
        folder,automatic:p.automatic===true,secret,wrapped,error:undefined}
      if(mirror){
        Object.assign(state,binding,{mirror:true,generation:state.generation||0})
        if(action==='create')state.signing=seal(key,profile+'/publisher/'+spaceId,{priv:pairing.priv}).toString('base64')
      }
      state.devices??=[state.deviceId]
      if(!mirror){
        state.priority??={deviceId:null,conflicts:0,revision:hash([])}
        await registerDevice(state,dir,key,deviceKind)
        if(preferSelf)Object.assign(state,await readPriority(state,dir,key,
          {deviceId:'self',confirm:true,revision:hash([])}))
      }
      await save()
      return {...status(),...(action==='create'?{key:mirror?mirrorKey(seed,pub):keyString(seed)}:{})}
    }
    requireThat(state,'尚未配对 / Not paired')
    if(action==='export-key')return {...status(),key:state.mirror?mirrorKey(session().seed,state.pub):keyString(session().seed)}
    requireThat(state.enabled,'同步未开启 / Sync disabled')
    requireThat(!needsScope() && Object.hasOwn(scopes,state.scope) &&
      (state.mirror===true?state.protocol===3:state.protocol===2||state.protocol===1&&state.scope==='all'),scopeError)
    requireThat(!Object.hasOwn(p,'mirror')&&!Object.hasOwn(p,'role')&&!Object.hasOwn(p,'publisherId')&&
      (!state.mirror||['configure','finish','exchange','receipts'].includes(action))&&
      (state.mirror||p.mirrorReviewId===undefined),mirrorError)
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
        state.devices=x.devices||[state.deviceId]
        state.preferred=x.preferred||[]
        if(state.mirror){
          const dismiss=!x.localReview&&(state.localReview||state.noticePending)
          if(state.role==='receiver'&&!x.waiting&&!x.localReview&&(x.generation>state.generation||x.received>0))
            state.lastReceivedAt=state.lastSuccess
          if(x.daily&&!x.waiting&&x.generation>0)state.lastDaily=x.daily
          state.generation=x.generation
          state.waiting=x.waiting
          state.localReviews=x.localReviews
          state.localReview=x.localReview
          state.noticePending=!!x.noticePending
          if(state.role==='receiver'&&!x.waiting&&!x.localReview&&x.generation>0){
            try{
              const key=getKey()
              await acknowledge(state,remotePath(state.folder,state.spaceId,true),key,decodeLog(x.log,key))
              state.receiptPending=false
            }catch{state.receiptPending=true}
          }
          if(dismiss){
            try{
              const dir=remotePath(state.folder,state.spaceId,true)
              await checkFolder(dir)
              await notice(state,dir,getKey(),null)
            }catch{state.noticePending=true}
          }
        }
        state.error=x.suspected?'疑似重复流水，请在原设备核实、更正或撤销后重新同步 / Possible duplicate. Correct or undo at the source, then sync again.':undefined
      }else state.error=String(p.error).slice(0,200)
      delete state.pending
      await save()
      return status()
    }
    if(action==='receipts')requireThat(state.mirror&&state.role==='publisher',mirrorError)
    requireThat(['receipts','exchange','devices','priority','review','luna-coordination'].includes(action),'Unknown sync request')
    if(action==='exchange')requireThat(p.scope===state.scope,scopeError)
    try{
      const dir=remotePath(state.folder,state.spaceId,state.mirror)
      const realRoot=await fs.realpath(root)
      await checkFolder(state.folder)
      requireThat(!inside(realRoot,state.folder)&&!inside(state.folder,realRoot),errorText)
      await checkFolder(dir)
      const key=getKey()
      const manifest=unseal(key,state.spaceId,await bytes(path.join(dir,'pair')))
      requireThat(manifest.spaceId===state.spaceId&&manifest.accountId===state.accountId&&manifest.v===state.protocol&&
        (manifest.v===1 ? state.scope==='all'&&!manifest.scope : manifest.scope===state.scope),scopeError)
      if(state.mirror){
        requireThat(manifest.pub===state.pub&&manifest.publisherId===state.publisherId,loginError)
        let previous=decodeLog(state.log,key)
        if(action==='receipts')return await receipts(state,dir,key,previous)
        if(state.pending&&!state.pending.localReview&&state.role==='receiver'){
          const pending=decodeLog(state.pending.log,key)
          // SQLite committed, but the process stopped before the local ack.
          if(pending.base&&pending.digest===mirrorIndex(cleanRecords(p.records,state.scope)).digest)previous=pending
        }
        if(p.daily!==undefined)requireThat(state.role==='publisher'&&state.scope==='finance'&&!state.automatic&&
          typeof p.daily==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p.daily)&&(!state.lastDaily||p.daily>state.lastDaily),errorText)
        const result=await mirrorExchange(state,p,dir,key,profile,previous)
        if(p.daily)result.daily=p.daily
        const {changes,prepared,final,...counts}=result
        const id=token()
        state.log=encodeLog(prepared,key)
        state.pending={...counts,id,log:prepared===final?state.log:encodeLog(final,key)}
        await save()
        return {...counts,changes,token:id}
      }
      if(action==='exchange'||action==='priority')await registerDevice(state,dir,key,deviceKind)
      const memberKinds=await readMembers(state,dir,key,deviceKind)
      const previousDevices=state.devices
      const members=[...new Set([...(previousDevices||[]),...Object.keys(memberKinds)])].sort()
      const policy=await readPriority({...state,devices:members},dir,key,action==='priority'?p:undefined)
      const changed=state.priority?.revision!==policy.priority.revision||
        canonical(state.deviceKinds)!==canonical(memberKinds)||canonical(previousDevices)!==canonical(policy.devices)
      Object.assign(state,policy,{deviceKinds:memberKinds})
      // CLI-only callback cannot cross the desktop IPC bridge. Expose bounded
      // encrypted messages, never pairing material or arbitrary file names.
      if(action==='luna-coordination'){
        requireThat(typeof p==='function'&&state.scope==='all'&&state.protocol===2,
          '共享规则或委托提醒需要新版 all 空间，包含日记。未更改现有范围，请先确认隐私选择。 / Rules and delegated alerts need a current all space including journals. Scope unchanged.')
        requireThat(state.priority?.deviceId&&!state.priority.conflicts,'请先选定唯一主设备 / Select one paired primary device')
        const primary=state.priority.deviceId===state.deviceId
        const message=async(topic,value)=>{
          requireThat(/^(preferences|delivery-[a-f0-9]{64})$/.test(topic),errorText)
          const name=sha(state.spaceId+'-'+topic)+'.hkc'
          const file=path.join(dir,name),aad=state.spaceId+'/coordination/'+name
          if(value!==undefined){
            requireThat(primary&&Buffer.byteLength(JSON.stringify(value))<131072,errorText)
            await write(file,seal(key,aad,value))
          }
          try{return unseal(key,aad,await bytes(file))}
          catch(e){if(e.code==='ENOENT'&&value===undefined)return null;throw e}
        }
        return await p({primary,deviceId:state.deviceId,leader:state.priority.deviceId,
          spaceId:state.spaceId,revision:state.priority.revision,message})
      }
      if(action==='devices'||action==='priority'){
        if(action==='priority'||changed)await save()
        return {deviceId:state.deviceId,devices:state.devices,deviceKinds:state.deviceKinds,priority:state.priority}
      }
      const previous=decodeLog(state.log,key)
      if(action==='review'){
        requireThat(!state.pending,'同步尚未完成，请再次同步 / Sync again to finalize delivery first.')
        return reviewRecords(state,previous,dir,key,p.key)
      }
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
      if(action==='exchange'||action==='priority')await save()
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
module.exports={createSyncStore,accountName,credential,describeScope,mirrorVerifier,readVerifiedMirror}

