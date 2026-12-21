import {webcrypto} from 'node:crypto'
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import {executeAssistantCommand} from './assistantEntryBridge'
import {getAgentRecords} from './aiAgentRecords'
import {previewToolActions} from './aiToolActions'
import {localDateKey} from './localDate'
import {db} from './db'
const owner='demo-test',other={id:'other',username:'other',displayDensity:'comfortable'}
const backup=vi.fn(async()=>({fileName:'synthetic',digest:'verified'}))
const profile=()=>JSON.parse(localStorage.getItem('chronos_current_user')!)
function setUser(user:any){
 localStorage.setItem('chronos_users',JSON.stringify([user,other]))
 localStorage.setItem('chronos_current_user',JSON.stringify(user))
}
beforeEach(()=>{
 vi.stubGlobal('crypto',webcrypto)
 vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)})
 vi.spyOn(db,'autosave').mockImplementation(()=>{})
 setUser({id:owner,username:'测试',currency:'USD',financeCustomCategories:['餐饮','美国超市'],pageAppearance:{journal:{version:1,fonts:{body:17},elements:{},layouts:{}}}})
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals()})
const run=async (action:string,payload:any={}):Promise<any>=>executeAssistantCommand(owner,{action,id:webcrypto.randomUUID(),version:1,
 expiresAt:new Date(Date.now()+60_000).toISOString(),payload:{expectedUserId:owner,...payload}},undefined,'external')
async function post(batchId:string,operations:any[]){
 const raw={version:1,batchId,operations}
 const {baseRevision,planDigest}=await run('preview',{raw})
 const data={raw,baseRevision,planDigest}
 const saved=await run('commit',data)
 expect(saved.applied).toBe(operations.length)
 expect((await run('commit',data)).applied).toBe(0)
 expect((await run('result',{batchId})).batch).toBeTruthy()
 expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual(other)
 return saved
}

const module='pointAccounts',date=localDateKey()
const add={module,action:'create',data:{date,code:'hyatt',points:4500}}
it('creates once, calibrates and undoes independent points while keeping the ledger empty',async()=>{
 await post('create-hotel',[add])
 const list=async()=> (await run('query',{query:{module}})).records
 const account=(await list())[0]
 expect(account).toMatchObject({points:4500,manual:true})
 const update={module,action:'update',id:account.id,data:{date,points:8600,expectedPoints:4500,ownerConfirmed:true}}
 await post('adjust-hotel',[update])
 expect((await list())[0].points).toBe(8600)
 expect((await run('query',{query:{module:'transactions'}})).total).toBe(0)
 const preview=(op:any)=>run('preview',{raw:{version:1,batchId:'retry',operations:[op]}})
 await expect(preview(add)).rejects.toThrow()
 await expect(preview(update)).rejects.toThrow()
 await expect(preview({...add,data:{date,code:'cash'}})).rejects.toThrow()
 const undo={batchId:'adjust-hotel',reason:'撤销校准'}
 const {baseRevision,planDigest}=await run('undo-preview',{undo})
 await run('undo-commit',{undo,baseRevision,planDigest})
 expect((await list())[0].points).toBe(4500)
})
it('preserves card programs and blocks a duplicate independent addition',async()=>{
 await post('chase',[{module:'accounts',action:'create',data:{name:'Chase Sapphire Preferred',openingDate:date,accountType:'credit',openingBalanceCents:0}}])
 const raw={version:1,batchId:'manual-ur',operations:[{...add,data:{date,code:'ur'}}]}
 await expect(run('preview',{raw})).rejects.toThrow()
})

const redemption='pointRedemptions'
const accountId='program:ur'
const redeem=(data:object={})=>({module:redemption,action:'create',data:{accountId,date,points:300,expectedPoints:1200,ownerConfirmed:true,...data}})
const seed=(changes:any[]=[])=>setUser({...profile(),rewardAssets:{
 accounts:[{accountId,group:'bank',label:'Chase UR',unit:'UR',opening:{amount:1200,date:'2025-01-01'}},
   {accountId:'program:cash',group:'bank',label:'Cash',unit:'USD',opening:{amount:1200,date:'2025-01-01'}}],
 changes,vouchers:[]}})
const read=async(m:string,filters:object={})=>(await run('query',{query:{module:m,...filters}})).records
const preview=(...operations:any[])=>run('preview',{raw:{version:1,batchId:'test-preview',operations}})
describe('itemized point redemptions',()=>{
 it('records one dated debit, reads back the exact entry and balance, replays and undoes without changing cash',async()=>{
  seed()
  const before=profile().rewardAssets
  const draft=await preview(redeem())
  expect(draft.operations[0]).toMatchObject({module:redemption,before:{points:1200},after:{delta:-300,date,points:900}})
  expect(profile().rewardAssets).toEqual(before)
  await post('dot-20261220000001',[redeem()])
  const debits=await read(redemption,{accountId,date})
  expect(debits).toHaveLength(1)
  expect(debits[0]).toMatchObject({accountId,date,delta:-300,unit:'UR',id:expect.any(String)})
  expect(await read(redemption,{id:debits[0].id})).toEqual(debits)
  expect(await read(redemption,{accountId:'other'})).toEqual([])
  expect(await read(module,{id:accountId})).toMatchObject([{points:900}])
  expect(await read('transactions')).toEqual([])
  await expect(preview(redeem({expectedPoints:900}))).rejects.toThrow(/重复|相同/)
  const undo={batchId:'dot-20261220000001',reason:'误记'}
  const {baseRevision,planDigest}=await run('undo-preview',{undo})
  await run('undo-commit',{undo,baseRevision,planDigest})
  expect(await read(redemption)).toEqual([])
  expect(profile().rewardAssets).toEqual(before)
 })
 it('resolves a masked plan from a built-in AI query and leaves an auditable debit',async()=>{
  seed()
  const agent=await getAgentRecords(profile(),date,new AbortController().signal)
  const [result]:any=await agent.query([{module,filters:{}}])
  const id=result.rows[0].id
  expect(id).toMatch(/^@r/)
  const ops=agent.prepare([redeem({accountId:id})])
  expect(ops[0].data.accountId).toBe(accountId)
  const plan=await previewToolActions(profile(),'登记大通已兑换300积分',ops,date,agent.revision)
  expect(plan.metadata.auto).toBe(false)
  expect(plan.summary).toContain('1200 → 900')
  await plan.commit()
  expect(await read(redemption,{accountId})).toMatchObject([{date,delta:-300}])
 })
 it('reads existing UI debits without private notes and prevents repeat deduction, cash, or unsupported quantities',async()=>{
  seed([{accountId,id:'old',date,amount:-100,note:'private note'},{accountId:'program:cash',id:'cash',date,amount:-10}])
  expect(await read(redemption)).toEqual([{accountId,id:'old',date,delta:-100,unit:'UR'}])
  for(const data of [{points:100},{points:0},{points:0.001},{points:-5},{ownerConfirmed:false},{points:1101},{accountId:'program:cash',expectedPoints:1190},{date:'2099-01-01'},{date:'2024-12-31'},{expectedPoints:1200},{note:'private'}]){
   await expect(preview(redeem({expectedPoints:1100,...data}))).rejects.toThrow()
  }
  await expect(preview(redeem(),add)).rejects.toThrow()
  await expect(preview({...redeem(),id:'override'})).rejects.toThrow()
  expect(await read(module,{id:accountId})).toMatchObject([{points:1100}])
 })
 it('does not spend unconfirmed estimates, protects concurrent edits and reads fractional balances correctly',async()=>{
  seed([{accountId,id:'projected',date,amount:300.25,estimated:true}])
  await expect(preview(redeem({points:1201,expectedPoints:1500.25}))).rejects.toThrow(/预计积分/)
  const op=redeem({points:1200,expectedPoints:1500.25})
  const {baseRevision,planDigest}=await preview(op)
  seed()
  await expect(run('commit',{raw:{version:1,batchId:'test-preview',operations:[op]},baseRevision,planDigest})).rejects.toThrow()
  expect(await read(redemption)).toHaveLength(0)
 })
 it('redeems a linked hotel balance only once and preserves the card, offer book and vouchers',async()=>{
  const id='program:hotel'
  const card={id:'hyattcard',name:'World of Hyatt',accountType:'credit',active:true,openingBalanceCents:0,openingDate:date}
  const membership={accountId:id,program:'World of Hyatt',unit:'积分',label:'World of Hyatt',group:'hotel',
    opening:{date,amount:1200},member:{code:'hyatt',cardIds:[card.id]}}
  const vouchers=[{id:'night',accountId:id,count:1}]
  setUser({...profile(),financeAccounts:[card],rewardAssets:{accounts:[membership],changes:[],vouchers}})
  expect(await read(module)).toMatchObject([{id,linkedCardCount:1,points:1200}])
  await expect(preview(redeem({accountId:card.id}))).rejects.toThrow()
  await post('use-shared-hotel',[redeem({accountId:id,points:250})])
  expect(await read(module)).toMatchObject([{id,linkedCardCount:1,points:950}])
  expect(await read(redemption)).toMatchObject([{accountId:id,delta:-250,date}])
  expect(profile().financeAccounts).toEqual([card])
  expect(profile().rewardAssets.vouchers).toEqual(vouchers)
  expect(await read('transactions')).toEqual([])
 })
 it('records redemption on a credit card program without an independent membership or cash movement',async()=>{
  const id='credit-ur'
  const card={id,name:'Chase Sapphire Preferred',accountType:'credit',active:true,openingBalanceCents:0,openingDate:date}
  setUser({...profile(),financeAccounts:[card],rewardAssets:{accounts:[{accountId:id,unit:'UR',opening:{date,amount:1200}}],changes:[],vouchers:[]}})
  expect(await read(module)).toMatchObject([{id,manual:false,points:1200}])
  await post('debit-credit-ur',[redeem({accountId:id})])
  expect(await read(module)).toMatchObject([{id,manual:false,points:900}])
  expect(await read('transactions')).toEqual([])
 })
 it('keeps freshly added membership identifiers usable even for dated batch ids',async()=>{
  await post('new-2026122012345',[add])
  const [row]=await read(module)
  expect(row.id).toBeTruthy()
  await post('use-2026122012345',[redeem({accountId:row.id,expectedPoints:4500,points:4500})])
  expect(await read(module,{id:row.id})).toMatchObject([{points:0}])
 })
})
