import {webcrypto,randomUUID} from 'node:crypto'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import {db} from './db'
import {getAgentRecords} from './aiAgentRecords'
import {enabledForAgent} from './aiAgentAccess'
import {executeAssistantCommand} from './assistantEntryBridge'
import {financeViewModules} from './assistantFinanceViews'
import {localDateKey} from './localDate'
import {defaults} from './cardPlanner'
import {blankMeta} from './taxAnnual'
import {emptyOffer} from './bank-rewards/types'

const owner='finance-view-tests', date='2023-08-11', asOf='2024-02-10'
const privateNote='sample@invalid.test 4242 4242 4242 4242'
const card={id:'cc',nodeId:'cc',name:'Card',originalProduct:'Blue',
  rules:[{...defaults(0),months:12},defaults(1)],
  history:[{id:'open',kind:'open',date,note:privateNote},
    {id:'upgrade',date:asOf,kind:'upgrade',product:'Gold',note:privateNote}]}
const planner={profiles:[card,{...card,id:'skipped',nodeId:'skipped'}],skip524:['skipped'],
  plans:[{id:'plan-'+randomUUID(),name:'Gold',date,bank:'A',note:privateNote}],
  inquiries:[{id:'inq',kind:'credit',date,name:privateNote,bureau:'Experian',method:'hard',note:privateNote},
    {id:'bank',kind:'bank',date:asOf,name:'Bank',bureau:'ChexSystems',method:'unknown',note:privateNote}]}
const user:any={id:owner,username:'fake',modulesConfig:{finance:true},currency:'USD',
  financeModules:{planner:{revision:1,data:planner},tax:{revision:2,data:{matches:{},taxes:[
    {...blankMeta('银行奖励','2023','River Bank'),amount:9000,linked:true,note:privateNote},
    {...blankMeta('工资','2023',privateNote),amount:5000},
  ]}}},
  rewardAssets:{accounts:[
    {accountId:'program:points',group:'hotel',label:'Hyatt',unit:'积分',opening:{date,amount:100},
      member:{alias:privateNote,last4:'7321',tier:privateNote,expires:'2028-01-02'}},
    {accountId:'program:cash',label:'Cash',unit:'USD',opening:{date,amount:300}},
  ],changes:[{id:'credit',date,accountId:'program:points',kind:'extra',amount:20,estimated:true,note:privateNote}]},
}
const call=(action:string,data:object={}):Promise<any>=>executeAssistantCommand(owner,{action,id:randomUUID(),version:1,
 expiresAt:new Date(Date.now()+60_000).toISOString(),payload:{expectedUserId:owner,...data}},undefined,'external')
const read=async(module:string,filters={})=>(await call('query',{query:{module,...filters}})).records
const put=(key:string,value:any)=>localStorage.setItem('chronos_'+key,JSON.stringify(value))

beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  vi.spyOn(db,'autosave').mockImplementation(()=>{})
  put('current_user',user)
  put('users',[user])
  const tx={id:'tx',userId:owner,amount:100,type:'income',incomeType:'bank_reward',incomeClass:'extra',date,description:'River Bank',category:'其他收入'}
  put('transactions',[tx,{...tx,id:'foreign',userId:'other',amount:200}])
  const account={userId:owner,id:'a',offerId:'o',bonusReceivedOn:date,bonusReceivedCents:10000}
  put('bank_rewards',[{userId:owner,offers:[{...emptyOffer(owner),id:'o',bankName:'River Bank'}],entries:[],
    accounts:[account,{...account,id:'b',userId:'other',bonusReceivedCents:50000}]}])
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals()})

it('publishes guarded finance reads in the same Dot and in-app catalogs, without free text or membership numbers',async()=>{
  const caps=await call('capabilities')
  const ai=await getAgentRecords(user,localDateKey(),new AbortController().signal)
  const before=localStorage.getItem('chronos_users')
  for(const module of Object.keys(financeViewModules)){
    expect(caps.queryModules[module]).toBeTruthy()
    expect(ai.catalog).toContain(module+'(')
    expect(enabledForAgent({...user,modulesConfig:{finance:false}},module)).toBe(false)
    const rows=await read(module,module==='taxAnnual'?{date}:{})
    expect(JSON.stringify(rows)).not.toMatch(/invalid\.test|4242|7321|last4|note|alias|basis|signature/)
  }
  expect(localStorage.getItem('chronos_users')).toBe(before)
  await expect(call('query',{expectedUserId:'other',query:{module:'cardHistory'}})).rejects.toThrow()
  await expect(read('cardEligibility',{from:date})).rejects.toThrow()
  const [q]=await ai.query([{module:'cardPlans',filters:{date}}])
  expect(q.rows[0].id).toMatch(/^@r/)
})

it('counts 5/24, distinguishes skipped cards and independent eligibility, and uses composite history IDs',async()=>{
  expect(await read('cardPlans',{date})).toMatchObject([{id:planner.plans[0].id,name:'Gold',status:'plan'}])
  expect(await read('cardInquiries',{from:asOf})).toMatchObject([{kind:'bank',bureau:'ChexSystems'}])
  const cards=await read('cardEligibility',{date:asOf})
  expect(cards).toMatchObject([{id:'cc',counts524:true,exit524:'2025-08-11',applyStatus:'冷却中',applyUntil:'2024-08-11',bonusStatus:'待核实'},
    {id:'skipped',skipped524:true,counts524:false}])
  const history=await read('cardHistory',{date})
  expect(history.map(h=>h.id)).toEqual(['cc:open','skipped:open'])
  expect(await read('cardHistory',{id:'cc:upgrade'})).toMatchObject([{kind:'upgrade',product:'Gold',cardId:'cc'}])
})

it('excludes cash from points and reports estimated credits only as a subset',async()=>{
  expect(await read('pointAccounts')).toMatchObject([{id:'program:points',group:'hotel',points:120,includedEstimate:20,expires:'2028-01-02'}])
})

it('selects the year, scopes owners, and returns one adjusted annual value without posting receipts twice',async()=>{
  const before=localStorage.getItem('chronos_transactions')
  const rows=await read('taxAnnual',{date:'2023-01-01'})
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({name:'River Bank',year:'2023',amountCents:9000,receiptCount:1,linked:true,adjusted:true})
  expect(rows[1].name).toBeUndefined()
  expect(await read('taxAnnual',{date:asOf})).toEqual([])
  expect(localStorage.getItem('chronos_transactions')).toBe(before)
})
