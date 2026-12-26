import {randomUUID,webcrypto} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {db} from './db'
import {executeAssistantCommand} from './assistantEntryBridge'

const owner='offer-fixture'
const date='2025-03-25T00:00:00.000Z'
const ref=randomUUID(),offerId=randomUUID()
const card={label:'Blue rewards',product:'sapphire',ref}
const offer={id:offerId,title:'Store credit',merchant:'Sample Cafe',channel:'store',status:'enrolled',
  rewardCents:500,minCents:1500,terms:'Spend $15 in store, get $5 back.'}
const packet={format:'housekeeper.card-offers',version:1,generatedAt:date,card,offers:[offer]}
const run=(action:string,payload={},origin:'external'|'local'='external'):Promise<any>=>
  executeAssistantCommand(owner,{version:1,action,id:randomUUID(),expiresAt:new Date(Date.now()+60_000).toISOString(),
    payload:{expectedUserId:owner,...payload}},undefined,origin)
const operation=(id:string,packet:unknown)=>({module:'flowNodes',action:'importCardOffers',id,data:{packet}})
const preview=(...operations:object[])=>run('preview',{raw:{version:1,batchId:randomUUID(),operations}})
const commit=({raw,baseRevision,planDigest})=>run('commit',{raw,baseRevision,planDigest})
const wallet=async(id:string)=>(await run('query',{query:{module:'walletCards',id}})).records[0]
const addAccount=(id:string)=>({module:'accounts',action:'create',id,data:{
  name:id==='one'?'Chase Sapphire Preferred':'American Express Gold',accountType:'credit',openingDate:'2024-01-01',
  openingBalanceKnown:true,openingBalanceCents:100000,creditLimitCents:100000
}})
const node='account:one'
beforeEach(async()=>{
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('katanos',{assistantEntryBackup:vi.fn(async()=>({fileName:'test-only',digest:'synthetic'})),
    saveSnapshot:vi.fn(async()=>true)})
  vi.spyOn(db,'autosave').mockImplementation(()=>{})
  const profile={id:owner,username:'fixture',currency:'USD'}
  localStorage.setItem('chronos_current_user',JSON.stringify(profile))
  localStorage.setItem('chronos_users',JSON.stringify([profile]))
  // Provision the card via the public bridge. No wallet profiles or offers are seeded.
  await commit(await preview(addAccount('one')))
})
afterEach(()=>{localStorage.clear();vi.restoreAllMocks();vi.unstubAllGlobals()})

it('previews a first binding, imports once and undoes without exposing source details in the receipt',async()=>{
  const caps=await run('capabilities')
  expect(caps.mutations.flowNodes.importCardOffers.required).toEqual(['packet'])
  expect((await run('capabilities',{},'local')).mutations.flowNodes.importCardOffers).toBeUndefined()
  const p=await preview(operation(node,packet))
  expect(p.warnings.length).toBeGreaterThan(0)
  expect(p.operations[0].after).toMatchObject({id:node,added:1,updated:0,protectedCount:0,unchanged:0,
    paired:false,targetCard:'Chase Sapphire Preferred',sourceCard:'Blue rewards',merchants:['Sample Cafe'],labelsAreUntrusted:true})
  expect(JSON.stringify(p.operations)).not.toContain(ref)
  expect(JSON.stringify(p.operations)).not.toContain(offer.terms)
  await expect(run('preview',{raw:p.raw},'local')).rejects.toThrow()
  expect((await wallet(node)).offers).toHaveLength(0)
  expect((await commit(p)).applied).toBe(1)
  expect((await commit(p)).applied).toBe(0)
  expect((await wallet(node)).offers).toMatchObject([{merchant:offer.merchant,rewardCents:500}])
  const result=await run('result',{batchId:p.batchId})
  expect(result.batch.targets[0].offerImport).toMatchObject({added:1,total:1})
  expect(result.batch.moneyDelta).toEqual({incomeCents:0,expenseCents:0})
  for(const secret of [ref,offerId,offer.terms,offer.merchant])expect(JSON.stringify(result)).not.toContain(secret)
  const undo={batchId:p.batchId,reason:'Synthetic test'}
  const {baseRevision,planDigest}=await run('undo-preview',{undo})
  expect((await run('undo-commit',{undo,baseRevision,planDigest})).undone).toBe(true)
  expect((await wallet(node)).offers).toHaveLength(0)
  await expect(commit(p)).rejects.toThrow()
})

it('rejects malformed files, stale previews, product mismatches and pairing changes in either direction',async()=>{
  await expect(preview(operation(node,{...packet,version:2}))).rejects.toThrow()
  await expect(preview(operation(node,{...packet,card:{...card,product:'amex'}}))).rejects.toThrow()
  await expect(preview(operation(node,{...packet,offers:[offer,offer]}))).rejects.toThrow()
  await expect(preview(operation(node,{...packet,offers:[{...offer,usedOn:'2024-01-01'}]}))).rejects.toThrow()
  await expect(preview(operation('account:missing',packet))).rejects.toThrow()
  await expect(preview(operation(node,packet),addAccount('second'))).rejects.toThrow()
  const old=await preview(operation(node,packet))
  await commit(await preview(addAccount('second')))
  await expect(commit(old)).rejects.toThrow()
  await commit(await preview(operation(node,packet)))
  await expect(preview(operation('account:second',{...packet,card:{...card,product:'other'}}))).rejects.toThrow()
  await expect(preview(operation(node,{...packet,card:{...card,ref:randomUUID()}}))).rejects.toThrow()
  expect((await wallet('account:second')).offers).toHaveLength(0)
})

it('prevents rollback and distinguishes an explicit zero minimum from an unknown one',async()=>{
  const missing={...offer,minCents:undefined,terms:'Store only.'}
  const first=await preview(operation(node,{...packet,offers:[missing]}))
  expect(first.operations[0].after.reviewCount).toBe(1)
  await commit(first)
  const next={...packet,generatedAt:'2025-03-26T00:00:00.000Z',offers:[{...missing,minCents:0}]}
  const update=await preview(operation(node,next))
  expect(update.operations[0].after).toMatchObject({paired:true,updated:1,added:0})
  await commit(update)
  const retry=await preview(operation(node,next))
  expect(retry.operations[0].after).toMatchObject({unchanged:1,updated:0,total:1})
  expect((await commit(retry)).applied).toBe(0)
  await expect(preview(operation(node,packet))).rejects.toThrow()
  await expect(preview(operation(node,{...next,offers:[offer]}))).rejects.toThrow()
  const later=await preview(operation(node,{...packet,generatedAt:'2025-03-27T00:00:00.000Z',offers:[missing]}))
  expect(later.operations[0].after).toMatchObject({protectedCount:1,unchanged:0,updated:0})
  await commit(later)
  expect((await wallet(node)).offers).toMatchObject([{minCents:0}])
})
