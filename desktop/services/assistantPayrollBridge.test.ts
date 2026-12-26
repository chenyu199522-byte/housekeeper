import {randomUUID,webcrypto} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {db} from './db'
import {executeAssistantCommand} from './assistantEntryBridge'

const owner='payroll-bridge-fixture'
const other={id:'other',username:'other'}
const work={kind:'hourly',effectiveDate:'2024-02-01',cycle:'weekly',name:'Library',rateCents:2000}
const date='2024-02-02'
const shift={date,start:'09:00',end:'17:00',breakMinutes:30}
const save=(key:string,value:unknown)=>localStorage.setItem('chronos_'+key,JSON.stringify(value))
const read=(key:string)=>JSON.parse(localStorage.getItem('chronos_'+key)!)
const profile=(user:object)=>{save('current_user',user);save('users',[user,other])}
const backup=vi.fn(async()=>({fileName:'test-only',digest:'synthetic'}))
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)})
  vi.spyOn(db,'autosave').mockImplementation(()=>{})
  profile({id:owner,username:'fixture',currency:'USD'})
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals();backup.mockClear()})

const call=(action:string,payload={},origin:'external'|'local'='external'):Promise<any>=>
  executeAssistantCommand(owner,{version:1,action,id:randomUUID(),expiresAt:new Date(Date.now()+60_000).toISOString(),
    payload:{expectedUserId:owner,...payload}},undefined,origin)
const preview=(action:string,data:object,id?:string)=>call('preview',{raw:{
  version:1,batchId:randomUUID(),operations:[{module:'payroll',action,id,data}]}})
const commit=({raw,baseRevision,planDigest})=>call('commit',{raw,baseRevision,planDigest})
const query=async(module:string,filters={})=>(await call('query',{query:{module,...filters}})).records
const create=async()=>{
  const p=await preview('create',work)
  expect((await commit(p)).applied).toBe(1)
  return p.operations[0].id
}

it('exposes payroll to the external bridge only and keeps the driver ledger separate',async()=>{
  const caps=await call('capabilities')
  expect(Object.keys(caps.mutations.payroll)).toEqual(['create','shift','business','link'])
  expect(caps.queryModules.payrollPeriods.filters).toContain('date')
  expect(caps.queryModules.payrollShifts.fields).toContain('breakMinutes')
  expect(caps.mutations.workIncome.create).toBeDefined()
  const local=await call('capabilities',{},'local')
  expect(local.mutations.payroll).toBeUndefined()
  expect(local.queryModules.payroll).toBeUndefined()
  const p=await preview('create',work)
  await expect(call('preview',{raw:p.raw},'local')).rejects.toThrow()
  await expect(call('query',{query:{module:'payroll'}},'local')).rejects.toThrow()
  expect(await query('payroll')).toHaveLength(0)
  expect(backup).not.toHaveBeenCalled()
  expect((await commit(p)).applied).toBe(1)
  expect((await commit(p)).applied).toBe(0)
  expect(backup).toHaveBeenCalledTimes(1)
  const id=p.operations[0].id
  expect((await query('payroll',{id}))[0]).toMatchObject({id,...work})
  expect(await query('payroll',{date})).toMatchObject([{id,active:true}])
  expect(await query('payroll',{date:'2024-01-31'})).toHaveLength(0)
  expect(await query('payroll',{from:date})).toHaveLength(0)
  expect((await call('result',{batchId:p.batchId})).batch.targets[0]).toMatchObject({module:'payroll',id})
  expect(await query('workIncome')).toHaveLength(0)
  expect(read('users')[1]).toEqual(other)
})

it('retains earlier pay periods across a salary to driver switch and does not forecast driver income',async()=>{
  const salary={kind:'salary',effectiveDate:'2024-02-01',basis:'annual',cycle:'monthly',salaryCents:6000000}
  const p=await preview('create',salary)
  await commit(p)
  const driver=await preview('create',{kind:'driver',effectiveDate:'2024-03-01',replaces:p.operations[0].id})
  await commit(driver)
  expect(await query('payroll',{date})).toMatchObject([{kind:'salary',endDate:'2024-02-29'}])
  expect(await query('payrollPeriods',{date})).toMatchObject([{grossCents:500000,receivedCents:0}])
  expect(await query('payroll',{date:'2024-03-02'})).toMatchObject([{kind:'driver'}])
  expect(await query('payrollPeriods',{date:'2024-03-02'})).toHaveLength(0)
  expect(await query('transactions')).toHaveLength(0)
  await expect(preview('shift',shift,p.operations[0].id)).rejects.toThrow()
  await expect(preview('create',{...salary,effectiveDate:'2024-03-01',replaces:driver.operations[0].id})).rejects.toThrow()
})

it('stops a stale shift, accepts its new preview once, and undoes the shift alone',async()=>{
  const id=await create()
  const p=await preview('shift',shift,id)
  const user=read('current_user')
  user.workIncome.revision++
  profile(user)
  await expect(commit(p)).rejects.toThrow()
  const next=await preview('shift',shift,id)
  expect(next.moneyDelta).toEqual({incomeCents:0,expenseCents:0})
  expect((await commit(next)).applied).toBe(1)
  expect((await commit(next)).applied).toBe(0)
  const entryId=next.operations[0].id
  expect(await query('payrollShifts',{id:entryId,date})).toMatchObject([{versionId:id,minutes:450,grossCents:15000}])
  expect(await query('payrollShifts',{date:'2024-02-03'})).toHaveLength(0)
  expect(await query('payrollShifts',{from:'2024-02-01',to:'2024-02-03'})).toHaveLength(1)
  expect(await query('payrollPeriods',{date})).toMatchObject([{versionId:id,minutes:450,grossCents:15000,shiftCount:1}])
  await expect(preview('shift',shift,id)).rejects.toThrow()
  const undo={batchId:next.batchId,reason:'Synthetic test'}
  const {baseRevision,planDigest}=await call('undo-preview',{undo})
  expect((await call('undo-commit',{undo,baseRevision,planDigest})).undone).toBe(true)
  expect(await query('payrollShifts')).toHaveLength(0)
  expect(await query('payroll')).toHaveLength(1)
  expect(await query('transactions')).toHaveLength(0)
})

it('links only existing pay received by this user, rejects wrong amounts and never adds a ledger row',async()=>{
  const id=await create()
  await commit(await preview('shift',shift,id))
  const pay={id:'test-deposit',userId:owner,type:'income',category:'salary',incomeClass:'labor',
    incomeType:'salary',description:'Synthetic wages',amount:150,date}
  const rows=[pay,{...pay,id:'not-mine',userId:other.id}]
  save('transactions',rows)
  const data={date,transactionId:pay.id,expectedAmountCents:15000}
  await expect(preview('link',{...data,expectedAmountCents:14999},id)).rejects.toThrow()
  await expect(preview('link',{...data,transactionId:'not-mine'},id)).rejects.toThrow()
  const p=await preview('link',data,id)
  expect(p.moneyDelta).toEqual({incomeCents:0,expenseCents:0})
  expect((await commit(p)).applied).toBe(1)
  expect((await commit(p)).applied).toBe(0)
  expect(await query('payrollPeriods',{date})).toMatchObject([{receivedCents:15000,transactionIds:[pay.id]}])
  await expect(preview('link',data,id)).rejects.toThrow()
  expect(read('transactions')).toEqual(rows)
})
