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
 setUser({id:owner,username:'测试',currency:'USD',financeCategories:['餐饮','美国超市'],pageAppearance:{journal:{version:1,fonts:{body:17},elements:{},layouts:{}}}})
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

import {buildAssetFlow} from './assetFlow'
import {rewardHint} from './flowPurchaseReward'
import type {Transaction} from '../types'
const names=['Chase Sapphire Preferred','American Express Gold Card','Apple Card','Citi Double Cash']
const day=localDateKey()
const cards=names.map((name,i)=>({module:'accounts',action:'create',id:'new-'+i,data:{name,accountType:'credit',openingBalanceCents:500000,openingDate:day,creditLimitCents:500000}}))
const charge=(i:number,amount:number,description:string,category='food')=>({module:'transactions',action:'create',data:{type:'expense',description,category,...(description==='Café'?{tags:['餐饮']}:{}),date:day,amount,assetAccountId:cards[i].id}})
describe('US products through the official entry point and the flow display',()=>{
 it('keeps issuer, card and ledger data separate across new accounts, repeated batches and corrections',async()=>{
  await post('issuers',cards)
  const u=profile()
  expect(u.financeAccounts).toHaveLength(4)
  const receipts=[charge(0,28,'Café'),charge(1,28,'Café'),charge(2,46,'Apple Store'),charge(3,18,'Deli')]
  await post('post',receipts)
  const tx=()=>JSON.parse(localStorage.getItem('chronos_transactions')!) as Transaction[]
  const flow=()=>buildAssetFlow(profile(),tx(),[],undefined,day,day,day,'day',[])
  const hint=(i:number)=>rewardHint(flow().expenses.find(a=>a.accountId===cards[i].id)?.items.flatMap(i=>i.details??[])??[])?.text
  expect(tx()).toHaveLength(4)
  expect(flow().expenseTotal).toEqual(12000)
  expect(flow().incomeTotal).toBe(0)
  expect(hint(0)).toBe('3× · 约 84 UR')
  expect(hint(1)).toBe('4× · 约 112 MR')
  expect(hint(2)).toBe('返现 3%')
  // Split earn-on-purchase and earn-on-payment products must not book the combined rate as cash at swipe time.
  expect(hint(3)).toBeUndefined()
  const id=tx().find(r=>r.assetAccountId==='new-0')!.id
  await post('correct',[{module:'transactions',action:'update',id,data:{amount:31}}])
  expect(tx()).toHaveLength(4)
  expect(flow().expenseTotal).toBe(12300)
  expect(hint(0)).toBe('3× · 约 93 UR')
  expect(hint(1)).toBe('4× · 约 112 MR')
  expect(profile().financeAccounts).toEqual(u.financeAccounts)
 })
 it('uses different categories and annual caps without converting unconfirmed spending to points',async()=>{
   await post('new-cards',cards)
   const rows=[charge(1,24990,'Green Market','美国超市'),charge(1,20,'Town Market','美国超市'),
    charge(1,50,'Walmart','美国超市'),charge(0,30,'Unclassified grocery'),charge(2,45,'Apple Pay'),charge(0,35,'Annual fee','餐饮')]
   await post('limits',rows)
   const tx=JSON.parse(localStorage.getItem('chronos_transactions')!)
   const flow=buildAssetFlow(profile(),tx,[],undefined,day,day,day,'day',[])
   const details=(index:number)=>flow.expenses.find(a=>a.accountId==='new-'+index)?.items.flatMap(i=>i.details??[])??[]
   expect(rewardHint(details(1))?.text).toBe('约 100,060 MR')
   expect(rewardHint(details(2))).toBeUndefined()
   expect(rewardHint(details(0))).toBeUndefined()
   expect(flow.incomeTotal).toBe(0)
 })
})