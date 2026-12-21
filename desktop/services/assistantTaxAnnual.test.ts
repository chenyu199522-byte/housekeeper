import {randomUUID,webcrypto} from 'node:crypto'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {db} from './db'
import {executeAssistantCommand} from './assistantEntryBridge'
import {emptyOffer,emptyState} from './bank-rewards/types'
import {localDateKey} from './localDate'
import {blankMeta} from './taxAnnual'
import {getAgentRecords} from './aiAgentRecords'
import {previewToolActions} from './aiToolActions'

const owner='tax-assistant-fixture',other={id:'other',username:'other'},date=localDateKey(),year=date.slice(0,4)
const sample={id:owner,username:'sample',currency:'USD',modulesConfig:{finance:true}}
const backup=vi.fn(async()=>({fileName:'test-only',digest:'synthetic'}))
const save=(key:string,value:any)=>localStorage.setItem('chronos_'+key,JSON.stringify(value))
const profile=()=>JSON.parse(localStorage.getItem('chronos_current_user')!)
const put=(user:object)=>{save('users',[user,other]);save('current_user',user)}
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)})
  vi.spyOn(db,'autosave').mockImplementation(()=>{})
  put(sample)
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals();backup.mockClear()})
const run=(action:string,payload={}):Promise<any>=>executeAssistantCommand(owner,{version:1,action,id:randomUUID(),
  expiresAt:new Date(Date.now()+60_000).toISOString(),payload:{expectedUserId:owner,...payload}},undefined,'external')
const module='taxAnnual'
const data={name:'River Bank',date,kind:'利息',amountCents:1250,currency:'USD',ownerConfirmed:true}
const op=(fields={})=>({module,action:'create',data:{...data,...fields}})
const preview=(...operations:object[])=>run('preview',{raw:{version:1,batchId:randomUUID(),operations}})
const read=async(filters={})=>(await run('query',{query:{module,date,...filters}})).records
const commit=({raw,baseRevision,planDigest})=>run('commit',{raw,baseRevision,planDigest})
const undo=async(batchId:string)=>{
  const undo={batchId,reason:'模拟撤回'}
  const {baseRevision,planDigest}=await run('undo-preview',{undo})
  return run('undo-commit',{undo,baseRevision,planDigest})
}

it('publishes create, previews no ledger change, commits once, reads a stable ID and undoes only the supplement',async()=>{
  const caps=await run('capabilities')
  expect(Object.keys(caps.mutations.taxAnnual)).toEqual(['create'])
  expect(caps.mutations.taxAnnual.create.required).toContain('amountCents')
  const planner={revision:5,data:{plans:[]}}
  const prior={matches:{fixture:'same'},taxes:[{...blankMeta('工资',year,'Employer'),note:'private note',amount:100}]}
  put({...sample,financeModules:{planner,tax:{revision:3,data:prior}}})
  const plan=await preview(op({note:'private supplement'}))
  expect(await read()).toHaveLength(1)
  expect(backup).not.toHaveBeenCalled()
  expect(plan.moneyDelta).toEqual({incomeCents:0,expenseCents:0})
  expect(plan.operations[0].after).toMatchObject({amountCents:1250,linked:false,receiptCount:0,status:'待核对',form:'1099-INT',treatment:'report'})
  expect((await commit(plan)).applied).toBe(1)
  expect((await commit(plan)).applied).toBe(0)
  expect(backup).toHaveBeenCalledTimes(1)
  const {batch}=await run('result',{batchId:plan.batchId})
  const {id}=batch.targets[0]
  expect(id).toBe(plan.operations[0].id)
  expect(await read({id})).toEqual([plan.operations[0].after])
  expect(profile().financeModules.tax.revision).toBe(4)
  expect(profile().financeModules.tax.data.taxes[1].note).toBe('private supplement')
  expect(JSON.stringify(profile().assistantEntries)).not.toMatch(/private|Employer|River Bank/)
  expect(JSON.stringify(await read())).not.toMatch(/private|Employer/)
  expect((await run('query',{query:{module:'transactions'}})).total).toBe(0)
  expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual(other)
  await undo(plan.batchId)
  expect(await read({id})).toEqual([])
  expect(profile().financeModules.tax.data).toEqual(prior)
  expect(profile().financeModules.planner).toEqual(planner)
})

it('rejects manual duplicates and aliases of reconciled bank rewards, including pending saved corrections',async()=>{
  const offer={...emptyOffer(owner),id:'offer',bankName:'River Bank'}
  const account={userId:owner,id:'account',offerId:offer.id,name:'Checking',openedOn:date,minHoldDays:null,closedOn:null,exchangeRate:null,bonusReceivedOn:date,bonusReceivedCents:10000}
  save('bank_rewards',[{...emptyState(owner),offers:[offer],entries:[],accounts:[account]}])
  expect(await read()).toMatchObject([{linked:true,kind:'银行奖励'}])
  await expect(preview(op({kind:'银行奖励',name:'River'}))).rejects.toThrow(/重复/)
  const saved=await preview(op())
  await commit(saved)
  await expect(preview(op({name:'  Ｒiver   BANK ',amountCents:5}))).rejects.toThrow(/重复/)
  const second=await preview(op({kind:'活动奖励',amountCents:1000000}))
  await commit(second)
  expect((await read({id:saved.operations[0].id}))[0].amountCents).toBe(1250)
  const previous=(+year-1)+'-01-01'
  await commit(await preview(op({date:previous})))
  expect(await read({date:previous})).toHaveLength(1)
  const orphan={...blankMeta('利息',year,'Retired'),linked:true,amount:1250}
  put({...sample,financeModules:{tax:{revision:1,data:{taxes:[orphan],matches:{}}}}})
  await expect(preview(op({name:'Retired'}))).rejects.toThrow(/重复/)
})

it('merges a later payroll receipt without increasing the annual value or multiplying ledger entries',async()=>{
  const pay={name:'Example Factory',kind:'工资',amountCents:5000}
  await commit(await preview(op(pay)))
  const tx={id:'tx',userId:owner,date,type:'income',incomeType:'salary',incomeClass:'labor',amount:50,description:pay.name,category:'工资'}
  save('transactions',[tx,{...tx,id:'foreign',userId:'other'}])
  expect(await read()).toMatchObject([{linked:true,changed:true,kind:'工资',amountCents:5000,receiptCount:1}])
  expect((await run('query',{query:{module:'transactions'}})).total).toBe(1)
  await expect(preview(op(pay))).rejects.toThrow(/重复/)
  put(sample)
  await expect(preview(op(pay))).rejects.toThrow(/重复/)
})

it('forces currency, year, field, command, scope, and stale revision checks without any write',async()=>{
  for(const invalid of [{ownerConfirmed:false},{currency:'EUR'},{kind:'虚构'},{status:'虚构'},{form:'虚构'},{treatment:'虚构'},
    {name:'  '},{name:'a'.repeat(91)},{note:'b'.repeat(201)},{amountCents:0.01},{amountCents:-1},
    {amountCents:99999999901},{date:'2025-02-29'},{date:(+year+1)+'-01-01'},{linked:true},{id:'forged'}])
    await expect(preview(op(invalid))).rejects.toThrow()
  await expect(preview({...op(),action:'update',id:'tax:1'})).rejects.toThrow()
  await expect(preview({...op(),id:'tax:1'})).rejects.toThrow()
  await expect(preview(op(),op({name:'New'}))).rejects.toThrow()
  const first=await preview(op({amountCents:0,kind:'返现'}))
  expect(first.operations[0].after).toMatchObject({amountCents:0,treatment:'review',form:'不适用'})
  put({...sample,financeModules:{tax:{revision:2,data:{matches:{},taxes:[]}}}})
  await expect(commit(first)).rejects.toThrow(/变化/)
  expect(backup).not.toHaveBeenCalled()
  expect(await read()).toEqual([])
})

it('previews an explicit AI action, verifies its tax row, and keeps the note out of subsequent queries',async()=>{
  const ai=await getAgentRecords(profile(),date,new AbortController().signal)
  expect(ai.catalog).toContain('taxAnnual(')
  const step=op({status:'已收到',note:'仅本机备注'})
  const plan=await previewToolActions(profile(),'补录'+year+'年 River Bank 利息 $12.50，已收到税表',[step],date)
  expect(plan.summary).toContain('12.50')
  expect(plan.summary).toContain('已收到')
  expect(await read()).toEqual([])
  await plan.commit()
  expect(await read()).toMatchObject([{kind:'利息',amountCents:1250,status:'已收到'}])
  expect(JSON.stringify(await read())).not.toContain('仅本机备注')
  await undo(profile().assistantEntries.at(-1).batchId)
  expect(profile().financeModules?.tax).toBeUndefined()
})