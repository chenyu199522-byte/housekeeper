import { webcrypto, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAssistantControl } from '../electron/assistant-entry-ipc.cjs'
import { db } from './db'
import { executeAssistantCommand } from './assistantEntryBridge'
import { runAgent } from './aiAgent'
import { purchaseRates } from './flowPurchaseReward'
import { localDateKey } from './localDate'
import { getAgentRecords } from './aiAgentRecords'

const owner='synthetic-funding'
const profile=()=>JSON.parse(localStorage.getItem('chronos_current_user')!)
const other={id:'other-profile',username:'other',currency:'USD'}
const sample={id:owner,username:'sample',currency:'USD',modulesConfig:{finance:true}}
const backup=vi.fn(async()=>({fileName:'test-only',digest:'synthetic'}))
const generateAI=vi.fn()
const today=localDateKey()
const save=(user:object)=>{
  localStorage.setItem('chronos_current_user',JSON.stringify(user))
  localStorage.setItem('chronos_users',JSON.stringify([user,other]))
}
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true),generateAI})
  vi.spyOn(db,'autosave').mockImplementation(()=>{})
  save(sample)
})
afterEach(()=>{
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  generateAI.mockReset()
  backup.mockClear()
})
const command=(action:string,payload={})=>({action,id:randomUUID(),version:1,
  expiresAt:new Date(Date.now()+60_000).toISOString(),payload:{expectedUserId:owner,...payload}})
const external=(action:string,payload={}):Promise<any>=>executeAssistantCommand(owner,command(action,payload),undefined,'external')
const query=async(module:string,fields={})=>(await external('query',{query:{module,...fields}})).records
const create=(module:string,data:object,id?:string)=>({module,action:'create',id,data})
const update=(module:string,id:string,data:object)=>({module,action:'update',id,data})
const preview=(...operations:object[])=>external('preview',{raw:{version:1,batchId:randomUUID(),operations}})
async function post(...operations:object[]){
  const {baseRevision,planDigest,raw,batchId}=await preview(...operations)
  const saved=await external('commit',{baseRevision,planDigest,raw})
  expect(saved.applied).toBe(operations.length)
  expect((await external('result',{batchId})).batch.targets).toHaveLength(operations.length)
  expect((await external('commit',{baseRevision,planDigest,raw})).applied).toBe(0)
  expect(JSON.parse(localStorage.getItem('chronos_users')!)[1]).toEqual(other)
}
function agent(text:string,...steps:[string,object][]) {
  for(const [name,args] of steps) generateAI.mockResolvedValueOnce({ok:true,call:{callId:randomUUID(),name,args:JSON.stringify(args)}})
  return runAgent({user:{...profile(),apiKey:'synthetic'},text,history:[],page:'财务',signal:new AbortController().signal,
    status:vi.fn(),share:async()=>true})
}
const newCard={name:'Synthetic Card',accountType:'credit',openingDate:'2024-01-01',openingBalanceKnown:false,openingBalanceCents:0}
const meal={type:'expense',amount:12.75,category:'food',description:'Sample Diner',date:today,assetAccountId:'sample-card'}
describe('application and card records use the actual planner book',()=>{
  const common={ownerConfirmed:true,date:'2024-01-02'}
  const planned={...common,name:'Test Platinum',bank:'Example',status:'plan'}
  const opened={...common,cardId:'sample-card',kind:'open'}
  async function undoLast(){
    const undo={batchId:profile().assistantEntries.at(-1).batchId,reason:'模拟撤回'}
    const {baseRevision,planDigest}=await external('undo-preview',{undo})
    await external('undo-commit',{undo,baseRevision,planDigest})
  }
  it('writes a plan by tool without opening a credit account and requires actual filing and decision dates',async()=>{
    const {plan}=await agent('记录申请计划，Example 的 Test Platinum，2024-01-02',
      ['describe',{modules:['cardPlans']}],['prepare_changes',{operations:[create('cardPlans',planned)]}])
    expect(plan?.metadata?.auto).toBe(false)
    expect(plan?.summary).toContain('Test Platinum')
    expect(await query('cardPlans')).toHaveLength(0)
    await plan!.commit()
    const [item]=await query('cardPlans')
    expect(item).toMatchObject({name:planned.name,status:'plan'})
    await expect(preview(create('cardPlans',planned))).rejects.toThrow(/相同/)
    const patch={ownerConfirmed:true,expectedDate:planned.date,status:'approved'}
    await expect(preview(update('cardPlans',item.id,patch))).rejects.toThrow(/实际申请日期/)
    await expect(preview(update('cardPlans',item.id,{...patch,date:'2024-01-03',resultDate:planned.date}))).rejects.toThrow(/结果日/)
    await post(update('cardPlans',item.id,{...patch,date:'2024-01-03',resultDate:'2024-01-04'}))
    expect(await query('cardPlans')).toMatchObject([{status:'approved',resultDate:'2024-01-04'}])
    await expect(preview(update('cardPlans',item.id,{...patch,name:'other'}))).rejects.toThrow(/变化/)
    expect(await query('accounts')).toEqual([])
    expect(await query('cardHistory')).toEqual([])
    await undoLast()
    expect(await query('cardPlans')).toEqual([item])
  })
  it('guards credit and bank inquiry types, de-duplicates, preserves private notes and other module revisions',async()=>{
    const tax={revision:30,data:{name:'unrelated private tax data'}}
    save({...sample,financeModules:{tax}})
    const credit={...common,kind:'credit',name:'Example',method:'hard',bureau:'Experian'}
    await post(create('cardInquiries',credit))
    const [saved]=await query('cardInquiries')
    expect(saved).toMatchObject({method:'hard',bureau:'Experian'})
    expect(JSON.stringify(profile().assistantEntries)).not.toContain('private tax')
    await expect(preview(create('cardInquiries',credit))).rejects.toThrow(/相同/)
    await expect(preview(create('cardInquiries',{...credit,kind:'bank'}))).rejects.toThrow(/银行查询/)
    await expect(preview(create('cardInquiries',{...credit,bureau:'ChexSystems'}))).rejects.toThrow(/查询机构/)
    const change=update('cardInquiries',saved.id,{expectedDate:credit.date,ownerConfirmed:true,method:'soft'})
    const stale=await preview(change)
    const user=profile()
    user.financeModules.planner.revision++
    user.financeModules.planner.data.inquiries[0].note='private note'
    save(user)
    await expect(external('commit',stale)).rejects.toThrow(/变化/)
    expect(JSON.stringify((await preview(change)).operations)).not.toContain('private note')
    await post(change)
    expect(profile().financeModules.planner.data.inquiries[0]).toMatchObject({note:'private note',method:'soft'})
    await post(create('cardInquiries',{...common,kind:'bank',name:'Example',bureau:'ChexSystems'}))
    expect(await query('cardInquiries')).toHaveLength(2)
    const later=profile()
    later.financeModules.tax.revision++
    save(later)
    await undoLast()
    expect(await query('cardInquiries')).toHaveLength(1)
    expect(profile().financeModules.tax.revision).toBe(31)
  })
  it('resolves a card by assistant reference, confirms an actual opening, syncs and undoes without creating an inquiry or ledger',async()=>{
    await post(create('accounts',newCard,opened.cardId))
    expect((await query('cardEligibility'))[0].opened).toBeFalsy()
    const open=()=>agent('记录 Synthetic Card 在 2024-01-02 实际开卡',
      ['read_records',{queries:[{module:'cardEligibility',fields:['name','opened']}]}],
      ['prepare_changes',{operations:[create('cardHistory',{...opened,cardId:'@r1'})]}])
    const {plan}=await open()
    expect(plan?.metadata?.auto).toBe(false)
    expect(plan?.summary).toContain('开卡日期')
    await plan!.commit()
    const [history]=await query('cardHistory')
    expect(history).toMatchObject({date:opened.date,kind:'open',cardId:opened.cardId})
    expect(await query('cardEligibility')).toMatchObject([{opened:opened.date}])
    expect(await query('walletCards')).toMatchObject([{opened:opened.date}])
    expect(await query('cardInquiries')).toEqual([])
    expect(await query('transactions')).toEqual([])
    await undoLast()
    expect(await query('cardHistory')).toEqual([])
    expect((await query('walletCards'))[0].opened).toBeFalsy()
    await expect(agent('计划 2024-01-02 开卡',
      ['read_records',{queries:[{module:'cardEligibility',fields:['name','opened']}]}],
      ['prepare_changes',{operations:[create('cardHistory',{...opened,cardId:'@r1'})]}])).rejects.toThrow(/实际开卡/)
  })
  it('keeps wallet lifecycle constraints, suppresses duplicate events and preserves the account after closure',async()=>{
    await post(create('accounts',newCard,opened.cardId))
    await post(create('cardHistory',opened))
    await expect(preview(create('cardHistory',{...opened,date:'2024-01-10'}))).rejects.toThrow(/已有开卡/)
    await expect(preview(create('cardHistory',{...opened,kind:'upgrade'}))).rejects.toThrow(/产品/)
    await expect(preview(create('cardHistory',{...opened,kind:'close',date:'2024-01-01'}))).rejects.toThrow(/关卡/)
    const [first]=await query('cardHistory')
    await post(update('cardHistory',first.id,{...opened,expectedDate:first.date,date:'2024-01-03'}))
    expect(await query('walletCards')).toMatchObject([{opened:'2024-01-03'}])
    await post(create('cardHistory',{...opened,kind:'upgrade',product:'Example Gold',date:'2024-02-01'}))
    await post(create('cardHistory',{...opened,kind:'bonus',amount:19.99,date:'2024-03-01'}))
    await post(create('cardHistory',{...opened,kind:'close',date:'2024-04-01'}))
    await expect(preview(create('cardHistory',{...opened,kind:'downgrade',product:'Example Blue',date:'2024-04-02'}))).rejects.toThrow(/关卡后/)
    await expect(preview(create('cardHistory',{...opened,kind:'bonus',amount:19.99,date:'2024-03-01'}))).rejects.toThrow(/相同/)
    expect(await query('cardEligibility')).toMatchObject([{product:'Example Gold',closed:'2024-04-01'}])
    expect(await query('cardHistory')).toHaveLength(4)
    expect(await query('accounts')).toHaveLength(1)
    expect(await query('transactions')).toEqual([])
    expect(await query('rewardEntries')).toEqual([])
  })
  it('does not log a submitted application twice between a card timeline and a plan',async()=>{
    await post(create('accounts',newCard,opened.cardId))
    const filed={...common,name:newCard.name,status:'pending'}
    const apply={...opened,kind:'apply'}
    await post(create('cardPlans',filed))
    await expect(preview(create('cardHistory',apply))).rejects.toThrow(/申请记录/)
    await undoLast()
    await post(create('cardHistory',apply))
    await expect(preview(create('cardPlans',filed))).rejects.toThrow(/信用卡历史/)
    expect(await query('cardHistory')).toHaveLength(1)
  })
})
describe('business Sapphire user commands and external API',()=>{
  const names=['大通蓝宝石商业卡','大通商业蓝宝石卡','大同商业蓝宝石卡','Chase Sapphire Reserve for Business','Chase Sapphire Reserve® for Business']
  const credit=(name:string,id='business',extras={})=>create('flowNodes',{name,stage:'off',inLibrary:true,...extras},id)
  const bind=(id:string,walletProduct:string,expectedRevision=0)=>({module:'flowNodes',action:'setWalletProfile',id,
    data:{walletProduct,expectedRevision,ownerConfirmed:true,reason:'用户确认卡片产品'}})
  it.each(names)('resolves %s, including from old cards without a saved product, without changing them',async(name)=>{
    const flow={nodes:[{id:'old',name,cardType:'信用卡',stage:'off',active:true,inLibrary:true}],
      edges:[],records:[],hiddenAccountIds:[],walletProfiles:[{nodeId:'old',last4:'0101',revision:3}]}
    save({...sample,cardFlow:flow})
    for(const queryName of names) {
      const matches=await query('walletCards',{query:queryName})
      expect(matches).toMatchObject([{id:'old',name,cardType:'信用卡',revision:3,product:'sapphireBusiness',productMatch:'name',
        productName:expect.stringMatching(/Reserve.*Business/),rewardPlan:expect.stringMatching(/Ultimate Rewards/)}])
      expect(matches[0].officialSources.length).toBeGreaterThan(0)
      expect(matches[0].benefits.length).toBeGreaterThan(0)
    }
    expect(profile().cardFlow).toEqual(flow)
    await expect(preview(credit('大通商业蓝宝石卡'))).rejects.toThrow(/同名|同产品/)
    await expect(preview(bind('old','sapphire',3))).rejects.toThrow(/个人蓝宝石/)
    expect(profile().cardFlow).toEqual(flow)
  })
  it('exposes separate products and uses the correct profile on API create, query, activation, and reuse',async()=>{
    const caps=await external('capabilities')
    expect(caps.queryModules.walletCards.walletProducts).toEqual(expect.arrayContaining([
      expect.objectContaining({key:'sapphire',type:'credit'}),expect.objectContaining({key:'sapphireBusiness',type:'credit'})]))
    await post(credit(names[2]),credit('Chase Sapphire Preferred','personal',{cardType:'信用卡'}))
    expect(await query('walletCards',{id:'personal'})).toMatchObject([{product:'sapphire'}])
    expect(await query('walletCards',{query:names[3]})).toMatchObject([{id:'business',product:'sapphireBusiness',productMatch:'name'}])
    await expect(preview(bind('personal','sapphireBusiness'))).rejects.toThrow(/个人蓝宝石/)
    await expect(preview(credit('大通商业蓝宝石卡','wrong',{cardType:'debit card'}))).rejects.toThrow(/不一致/)
    await post(create('transactions',{type:'expense',amount:meal.amount,category:meal.category,date:today,description:meal.description,walletCardId:'business'}))
    const [card]=await query('walletCards',{id:'business'})
    expect(card).toMatchObject({product:'sapphireBusiness',originalWalletCardId:'business'})
    expect(await query('accounts',{query:names[0]})).toMatchObject([{id:card.accountId,accountType:'credit'}])
    expect(await query('transactions',{accountId:card.accountId})).toHaveLength(1)
  })
  it('supports explicit business aliases on custom card names and never rewrites a saved product on read',async()=>{
    await post(credit('采购卡','custom',{cardType:'信用卡'}))
    await post(bind('custom',names[0]))
    expect(await query('walletCards',{query:names[1]})).toMatchObject([{id:'custom',name:'采购卡',product:'sapphireBusiness',productMatch:'specified'}])
    const saved=profile()
    saved.cardFlow.nodes[0].name=names[1]
    saved.cardFlow.walletProfiles[0].product='amex'
    save(saved)
    await query('walletCards',{id:'custom'})
    expect(profile().cardFlow.walletProfiles).toEqual(saved.cardFlow.walletProfiles)
    expect((await query('walletCards',{id:'custom'}))[0].product).not.toBe('sapphireBusiness')
  })
  it('keeps generic Reserve and issuer-only names unbound, and lets an explicit product select a credit ledger',async()=>{
    await post(credit('Chase Sapphire Reserve','reserve',{cardType:'信用卡'}),credit('蓝宝石','unknown',{cardType:'信用卡'}))
    for(const row of await query('walletCards'))expect(row.product).toBeUndefined()
    await post(create('accounts',{name:'公司差旅卡',walletProduct:names[3],openingDate:'2024-01-01',openingBalanceKnown:false,openingBalanceCents:0},'travel'))
    expect(await query('walletCards',{accountId:'travel'})).toMatchObject([{cardType:'信用卡',product:'sapphireBusiness',productMatch:'specified'}])
    expect(await query('accounts',{id:'travel'})).toMatchObject([{accountType:'credit'}])
  })
  it('recognizes the original offline command and rejects adding a translated duplicate',async()=>{
    const {previewLocalAction}=await import('./aiLocalAction')
    const plan=await previewLocalAction(profile(),'请添加一张大同商业蓝宝石卡',today)
    expect(plan.summary).toMatch(/Reserve.*Business/)
    await plan.commit()
    expect(await query('walletCards',{query:names[3]})).toMatchObject([{name:names[2],product:'sapphireBusiness'}])
    await expect(previewLocalAction(profile(),'请添加一张 Chase Sapphire Reserve for Business',today)).rejects.toThrow(/已有/)
  })
  it('rejects a model dropping the business qualifier or renaming a business profile as Preferred',async()=>{
    await expect(agent('添加 Chase Sapphire Reserve for Business',['add_card',{name:'Chase Sapphire Reserve',cardType:'信用卡'}])).rejects.toThrow(/完整商业/)
    expect(await query('walletCards')).toHaveLength(0)
    await post(credit('差旅卡','custom',{walletProduct:'sapphireBusiness'}))
    await expect(preview(update('flowNodes','custom',{name:'Chase Sapphire Preferred'}))).rejects.toThrow(/个人蓝宝石/)
    await expect(preview(update('flowNodes','custom',{cardType:'debit card'}))).rejects.toThrow(/不一致/)
    expect(await query('walletCards')).toMatchObject([{name:'差旅卡',product:'sapphireBusiness'}])
  })
  it.each([['Chase Sapphire Reserve for Business','信用卡'],['Orion','借记卡']])('adds and books in English on %s with a verified payment reference',async(name,cardType)=>{
    const kind=cardType==='信用卡'?'credit card':'debit card'
    const request='Please add my '+name+' '+kind+' to my wallet.'
    const result=await agent(request,['add_card',{name,cardType}])
    await result.plan!.commit()
    expect(await query('walletCards')).toMatchObject([{name,cardType}])
    const text='Book a $12.75 dining expense at Sample Diner on my '+name+' '+kind+' today.'
    const data={type:'expense',amount:12.75,category:'food',description:'Sample Diner',date:today}
    await expect(agent(text,['add_card',{name,cardType}])).rejects.toThrow(/原卡/)
    await expect(agent(text,['prepare_changes',{operations:[create('transactions',data)]}])).rejects.toThrow(/付款卡/)
    const pay=(instruction:string)=>agent(instruction,['read_records',{queries:[{module:'walletCards',fields:['name','cardType','product'],filters:{query:name}}]}],
      ['prepare_changes',{operations:[create('transactions',{...data,walletCardId:'@r1'})]}])
    await expect(pay("Don't "+text)).rejects.toThrow(/否定/)
    const paid=await pay(text)
    expect(paid.plan!.metadata?.auto).toBe(false)
    await paid.plan!.commit()
    const [card]=await query('walletCards')
    expect(await query('transactions')).toMatchObject([{assetAccountId:card.accountId,...data}])
  })
  it('interprets an English add request locally, verifies the date and refuses use of a personal card',async()=>{
    const {previewLocalAction}=await import('./aiLocalAction')
    const {checkInterpretation}=await import('./aiUnderstanding')
    const raw='Add a credit card named Chase Sapphire Reserve for Business to my wallet, opened today.'
    const interpreted=checkInterpretation(raw,JSON.stringify({intent:'card',fields:{name:names[3],opened:'today'}}))
    const plan=await previewLocalAction(profile(),interpreted.text,today)
    await plan.commit()
    expect(await query('walletCards')).toMatchObject([{name:names[3],opened:today,product:'sapphireBusiness'}])
    await post(credit('Chase Sapphire Preferred','personal'))
    const text='I spent $12.75 on Chase Sapphire Reserve for Business at Sample Diner today'
    await expect(agent(text,
      ['read_records',{queries:[{module:'walletCards',filters:{query:'Preferred'},fields:['name','cardType']}]}],
      ['prepare_changes',{operations:[create('transactions',{type:'expense',amount:12.75,category:'food',description:'Sample Diner',date:today,walletCardId:'@r1'})]}])).rejects.toThrow(/付款卡/)
    expect(await query('transactions')).toHaveLength(0)
    await expect(previewLocalAction(profile(),'Do not add a debit card named Orion',today)).rejects.toThrow()
    await expect(previewLocalAction(profile(),'Add a $14 expense on my debit card',today)).rejects.toThrow()
  })
  it('accepts an AI tool operation for a business credit ledger and reads the same product back',async()=>{
    const result=await agent('帮我添加大通商业蓝宝石卡，以后要记消费',['add_card',{name:names[1],cardType:'信用卡'}])
    await result.plan!.commit()
    expect(await query('walletCards',{query:names[3]})).toMatchObject([{name:names[1],product:'sapphireBusiness',cardType:'信用卡'}])
    expect(await query('accounts')).toMatchObject([{accountType:'credit'}])
  })
})
describe('financial workflows using isolated fixtures',()=>{
  it('handles a typed add_card tool call with a ledger request and keeps the unprovided balance unknown',async()=>{
    const text='帮我添加信用卡 Chase Sapphire Preferred，以后要记消费'
    const step:[string,object]=['add_card',{name:'Chase Sapphire Preferred',cardType:'信用卡'}]
    const result=await agent(text,step)
    expect(result.text).toContain('期初金额未知')
    expect(result.plan?.metadata?.auto).toBe(false)
    expect(await query('accounts')).toHaveLength(0)
    await result.plan!.commit()
    const accounts=await query('accounts')
    expect(accounts).toHaveLength(1)
    expect(accounts[0]).toMatchObject({accountType:'credit',openingBalanceKnown:false,debtCents:null,availableCents:null})
    expect(await query('walletCards')).toMatchObject([{accountId:accounts[0].id,product:'sapphire'}])
    await post(create('transactions',{...meal,assetAccountId:accounts[0].id}))
    expect(await query('transactions',{accountId:accounts[0].id})).toHaveLength(1)
    await expect(agent(text,step)).rejects.toThrow(/已有/)
  })
  it('preserves the wallet-only path and refuses a duplicate account behind a standalone card',async()=>{
    const {plan}=await agent('只在卡夹添加 Synthetic Card 信用卡，不要记账',['add_card',{name:newCard.name,cardType:'信用卡'}])
    await plan!.commit()
    expect(await query('walletCards')).toHaveLength(1)
    expect(await query('accounts')).toHaveLength(0)
    await expect(preview(create('accounts',newCard))).rejects.toThrow(/已有/)
  })
  it.each([['大通蓝宝石商业卡','信用卡'],['Aurora','借记卡']])('uses the original %s card for a purchase without a bank connection',async(name,cardType)=>{
    if(cardType==='信用卡'){
      const {plan}=await agent('帮我添加一张大通蓝宝石商业卡',['add_card',{name,cardType}])
      await plan!.commit()
    }else{
      const {previewLocalAction}=await import('./aiLocalAction')
      const plan=await previewLocalAction(profile(),'添加一张 debit card Aurora',today)
      await plan.commit()
    }
    const [w]=await query('walletCards')
    expect(w).toMatchObject({name,cardType})
    expect(await query('accounts')).toHaveLength(0)
    const text='用'+name+cardType+'记一笔餐饮消费 $12.75 Sample Diner'
    const data={type:'expense',amount:12.75,category:'food',description:'Sample Diner',date:today}
    await expect(agent(text,['prepare_changes',{operations:[create('transactions',data)]}])).rejects.toThrow(/付款卡/)
    const paid=await agent(text,['describe',{modules:['walletCards','transactions']}],
      ['read_records',{queries:[{module:'walletCards',fields:['name','cardType','accountId']}]}],
      ['prepare_changes',{operations:[create('transactions',{...data,walletCardId:'@r1'})]}])
    expect(paid.plan!.summary).toContain(name)
    expect(paid.plan!.metadata!.auto).toBe(false)
    expect(await query('accounts')).toHaveLength(0)
    expect(await query('transactions')).toHaveLength(0)
    await paid.plan!.commit()
    const cards=await query('walletCards')
    expect(cards).toHaveLength(1)
    const [account]=await query('accounts')
    expect(account).toMatchObject({name,accountType:cardType==='信用卡'?'credit':'debit',openingBalanceKnown:false})
    expect(cards[0]).toMatchObject({name,cardType,accountId:account.id})
    expect(await query('transactions')).toMatchObject([{...data,assetAccountId:account.id}])
    expect(profile().bankImport?.bindings??[]).toHaveLength(0)
    if(name==='大通蓝宝石商业卡')expect(cards[0].product).toBe('sapphireBusiness')
  })
  it('keeps quick entry atomic and resolves a cached card reference after the first save',async()=>{
    const {plan}=await agent('帮我添加一张大通蓝宝石商业卡',['add_card',{name:'大通蓝宝石商业卡',cardType:'信用卡'}])
    await plan!.commit()
    const [card]=await query('walletCards')
    const data={userId:owner,type:'expense' as const,amount:22.35,category:'food',description:'Sample Diner',date:today}
    await expect(db.transactions.add(data,'wrong-id')).rejects.toThrow()
    expect(await query('accounts')).toHaveLength(0)
    expect(await query('transactions')).toHaveLength(0)
    const first=await db.transactions.add(data,card.id)
    const next=await db.transactions.add({...data,amount:11.01},card.id)
    expect(first.assetAccountId).toBeTruthy()
    expect(next.assetAccountId).toBe(first.assetAccountId)
    expect(await query('walletCards')).toHaveLength(1)
    expect(await query('accounts')).toHaveLength(1)
    expect(await query('transactions')).toHaveLength(2)
  })
  it('can update a bill via model tools with masked IDs, preserves the ledger and rejects stale requests',async()=>{
    await post(create('accounts',newCard,'sample-card'))
    const data={dueDate:'2026-12-28',remainingDueCents:2234,debtCents:5578}
    const {plan}=await agent('Synthetic Card 还款日改为 2026-12-28，账单剩余应还 $22.34，消费欠款 $55.78',
      ['describe',{modules:['accounts']}],['read_records',{queries:[{module:'accounts',fields:['name','debtCents','remainingDueCents']}]}],
      ['prepare_changes',{operations:[update('accounts','@r1',data)]}])
    expect(plan!.summary).toContain('账单剩余应还')
    await expect(agent('把账单金额改成 $12.75',['prepare_changes',{operations:[create('transactions',{...meal,assetAccountId:undefined})]}])).rejects.toThrow(/不重复生成/)
    expect(plan!.metadata!.auto).toBe(false)
    const stale=await preview(update('accounts','sample-card',{repaymentDay:5}))
    await plan!.commit()
    expect(await query('accounts')).toMatchObject([{...data,billSource:'manual'}])
    expect(await query('transactions')).toEqual([])
    await expect(external('commit',stale)).rejects.toThrow(/变化/)
    await expect(preview(update('accounts','sample-card',{dueDate:'2027-01-28'}))).rejects.toThrow(/重新输入/)
    await post(update('accounts','sample-card',{remainingDueCents:0}))
    expect(await query('accounts')).toMatchObject([{remainingDueCents:0,debtCents:5578}])
  })
  it('honors bank zero, omits provider identity in preview and never replaces bank evidence',async()=>{
    const snapshot={sourceAccountId:'private-id',mask:'private-mask',observedAt:new Date().toISOString(),currentCents:0,
      statement:{remainingDueCents:0,dueDate:'2026-04-30',status:'paid'}}
    save({...sample,financeAccounts:[{...newCard,id:'sample-card',active:true,bankSynced:true,bankSnapshots:[snapshot],
      manualStatement:{dueDate:'2026-04-30',remainingDueCents:30000}}]})
    expect(await query('accounts')).toMatchObject([{billSource:'bank',remainingDueCents:0,debtCents:0}])
    const p=await preview(update('accounts','sample-card',{repaymentDay:3}))
    expect(JSON.stringify(p.operations)).not.toMatch(/private-id|private-mask|bankSnapshots/)
    for(const data of [{remainingDueCents:100},{dueDate:'2027-01-30'},{debtCents:5000},{accountType:'debit'}])
      await expect(preview(update('accounts','sample-card',data))).rejects.toThrow(/银行/)
    expect(profile().financeAccounts[0].bankSnapshots).toEqual([snapshot])
  })
  it('updates a posted manual transaction in place and declines edits to imported rows',async()=>{
    await post(create('accounts',newCard,'sample-card'),create('transactions',meal,'meal'))
    const {plan}=await agent('把 Sample Diner 的账单金额改为 $17.65',
      ['describe',{modules:['transactions']}],['read_records',{queries:[{module:'transactions',fields:['amount','description']}]}],
      ['prepare_changes',{operations:[update('transactions','@r1',{amount:17.65})]}])
    await plan!.commit()
    expect(await query('transactions')).toMatchObject([{id:'meal',amount:17.65,assetAccountId:'sample-card'}])
    localStorage.setItem('chronos_transactions',JSON.stringify([{...meal,userId:owner,id:'bank',sourceType:'statement_import'}]))
    await expect(preview(update('transactions','bank',{amount:18}))).rejects.toThrow(/银行/)
  })
  it('exposes the selected charging tier to the same diagram engine without creating income',async()=>{
    await post(create('accounts',{...newCard,name:'Uber Pro Card',accountType:'debit'},'uber'))
    const {plan}=await agent('把 Uber Pro Card 等级改成钻石',
      ['read_records',{queries:[{module:'walletCards',fields:['name','revision']}]}],
      ['prepare_changes',{operations:[{module:'flowNodes',id:'@r1',action:'setWalletProfile',data:{ownerConfirmed:true,expectedRevision:0,reason:'本人指定',uberTier:'diamond'}}]}])
    await plan!.commit()
    expect(await query('walletCards')).toMatchObject([{uberTier:'diamond',revision:1}])
    expect(purchaseRates(profile()).get('uber')?.percent).toBe(12)
    expect(await query('transactions')).toEqual([])
  })
  it('asks for terms on a bare bank request and blocks an incorrect add_card tool response',async()=>{
    const text='我要做大通银行开户奖励'
    await expect(agent(text,['add_card',{name:'大通银行',cardType:'借记卡'}])).rejects.toThrow(/活动/)
    expect(generateAI.mock.calls[0][0].prompt).toContain('具体产品')
    await expect(agent(text,['prepare_changes',{operations:[create('rewardOffers',{bankName:'Chase'})]}])).rejects.toThrow(/活动/)
    expect(backup).not.toHaveBeenCalled()
  })
  it('registers confirmed example terms through in-app API and keeps projection separate from receipts',async()=>{
    const terms={bankName:'Chase',productName:'测试活动',bonusCents:10000,ddAmountCents:55000,deadlineDays:60,ddAmountMode:'total'}
    const {plan}=await agent('我要做大通银行开户奖励，请登记 Chase 测试活动，开户后 60 天内累计直存 $550，奖励 $100。',
      ['describe',{modules:['rewardOffers']}],['read_records',{queries:[{module:'rewardOffers',filters:{query:'Chase'}}]}],
      ['prepare_changes',{operations:[create('rewardOffers',terms)]}])
    expect(plan!.metadata!.auto).toBe(false)
    await plan!.commit()
    expect(await query('rewardOffers')).toMatchObject([terms])
    expect(await query('rewardAccounts')).toEqual([])
    expect(await query('transactions')).toEqual([])
    await expect(preview(create('rewardOffers',terms))).rejects.toThrow(/相同/)
    await expect(agent('登记样例银行开户奖励 $100',['prepare_changes',{operations:[create('rewardOffers',{...terms,bankName:'Example'})]}])).rejects.toThrow(/金额/)
  })
  it('captures a real opening date only when provided, following the same one-time account defaults as the UI',async()=>{
    const opening={openedOn:'2024-01-02',ownerConfirmed:true}
    const offer={bankName:'Chase',productName:'合成活动',bonusCents:10000,ddAmountCents:50000,
      rewardCycleCount:2,cycleBasis:'custom',minHoldDays:90,opening}
    const steps:[string,object]=['prepare_changes',{operations:[create('rewardOffers',offer)]}]
    const request='登记 Chase 合成开户奖励，奖励 $100，直存 $500，自定义 2 期，最低持有 90 天'
    await expect(agent(request+'，还没开户',steps)).rejects.toThrow(/已实际开户/)
    await expect(agent(request+'，已开户',steps)).rejects.toThrow(/已实际开户/)
    await expect(agent(request+'，已于 2024-01-03 开户',steps)).rejects.toThrow(/已实际开户/)
    const {plan}=await agent(request+'，我已于 2024-01-02 开户',steps)
    expect(plan!.summary).toContain('同时登记实际开户')
    expect(await query('rewardAccounts')).toHaveLength(0)
    await plan!.commit()
    const [offerRow]=await query('rewardOffers')
    expect(offerRow.applicationStatus).toBe('opened')
    const accounts=await query('rewardAccounts',{offerId:offerRow.id})
    expect(accounts).toMatchObject([{openedOn:opening.openedOn,minHoldDays:90,bonusReceivedCents:null}])
    const id=accounts[0].id
    await expect(preview(create('rewardAccounts',{offerId:offerRow.id,name:'另一个名称',openedOn:opening.openedOn}))).rejects.toThrow(/已/)
    const first={start:opening.openedOn,end:'2024-01-16'}, second={start:'2024-01-17',end:'2024-02-09'}
    await post(update('rewardAccounts',id,{periodRanges:{'0':first}}))
    await post(update('rewardAccounts',id,{periodRanges:{'1':second}}))
    expect(await query('rewardAccounts',{id})).toMatchObject([{periodRanges:{'0':first,'1':second}}])
    await expect(preview(update('rewardAccounts',id,{periodRanges:{'1':first}}))).rejects.toThrow(/重叠/)
    expect(await query('transactions')).toEqual([])
  })
  it('keeps deposit and direct-deposit parts distinct without duplicating their total or using regular income',async()=>{
    const terms={bankName:'Demo bank',rewardMode:'separate',ddAmountCents:25000,ddAmountMode:'total',ddBonusCents:12000,
      depositBonusCents:6000,depositGoalCents:100000,depositHoldBasis:'funded',depositHoldMonths:1,depositRestart:true,
      depositDeadlineDays:30,depositRequiresDd:true,deadlineDays:60}
    await post(create('rewardOffers',terms,'two-part'),
      create('rewardAccounts',{offerId:'two-part',name:'Demo',openedOn:'2024-01-01'},'two-part-account'))
    expect(await query('rewardOffers')).toMatchObject([{bonusCents:18000}])
    const depositBalances=[{date:'2024-01-10',amountCents:100000,note:'明确存款'}]
    const dd={date:'2024-01-22',cents:12000},deposit={date:'2024-03-01',cents:6000}
    await post(create('rewardDd',{accountId:'two-part-account',date:'2024-01-11',amountCents:25000,kind:'dd'}),
      update('rewardAccounts','two-part-account',{depositBalances,componentReceipts:{dd}}))
    await post(update('rewardAccounts','two-part-account',{componentReceipts:{deposit}}))
    expect(await query('rewardAccounts')).toMatchObject([{bonusReceivedCents:18000,bonusReceivedOn:deposit.date,
      componentReceipts:{dd,deposit},depositBalances}])
    await expect(preview(update('rewardAccounts','two-part-account',{bonusReceivedCents:18000}))).rejects.toThrow(/分项/)
    await expect(preview(update('rewardAccounts','two-part-account',{componentReceipts:{dd:{...dd,cents:5000}}}))).rejects.toThrow(/覆盖/)
    expect(await query('transactions')).toEqual([])
  })
  it('verifies exact eligibility conditions, three-period spend, direct deposit and transaction goals on round-trip',async()=>{
    const terms={bankName:'Test bank',bonusCents:33000,rewardCycleCount:3,cycleBasis:'opening',ddAmountCents:10000,
      cycleCreditCents:10000,cycleDebitCents:10000,transactionGoal:1,transactionMode:'periodic',transactionCycleCount:3,
      transactionCycleBasis:'calendar',feeMetric:'credit',feeGoalCents:12500,additionalConditions:'保持活跃',payoutAnchor:'qualification_month_end'}
    await post(create('rewardOffers',terms,'test-reward'))
    const rule={offerId:'test-reward',kind:'bonus_history',months:12,anchor:'bonus',description:'示例活动仅按核实条件记录'}
    await post(create('rewardRules',rule),create('rewardAccounts',{offerId:'test-reward',openedOn:'2024-01-01',name:'测试活动'},'test-acct'))
    expect(await query('rewardRules',{offerId:'test-reward'})).toMatchObject([rule])
    const event={date:'2024-01-03',amountCents:10000,sourceNote:'凭据',accountId:'test-acct'}
    const txn={date:event.date,note:'交易真凭据'}
    await post(...['dd','debit','credit'].map(kind=>create('rewardDd',{...event,kind},kind)),
      update('rewardAccounts','test-acct',{additionalConditionsMetOn:event.date,qualifyingTransactions:[txn]}))
    const [account]=await query('rewardAccounts')
    expect(account.periods).toHaveLength(3)
    expect(account.periods[0]).toMatchObject({metOn:event.date,deposits:10000,spending:10000,creditSpending:10000})
    expect(account.periods[1].metOn).toBeNull()
    expect(await query('rewardOffers')).toMatchObject([terms])
    expect(await query('transactions')).toEqual([])
    await expect(preview(update('rewardDd','credit',{kind:'dd'}))).rejects.toThrow(/记录类型/)
    await expect(preview(create('rewardDd',{...event,kind:'dd'}))).rejects.toThrow(/相同/)
    await expect(preview(update('rewardAccounts','test-acct',{qualifyingTransactions:[txn]}))).rejects.toThrow(/相同/)
    await expect(preview(update('rewardOffers','test-reward',{ddCount:3}))).rejects.toThrow(/冲突/)
    const db=await getAgentRecords(profile(),today,new AbortController().signal)
    expect(db.describe(['rewardRules'])[0].write!.create.fields).toContain('anchor')
  })
  it('runs through the Dot file bridge with the external gate, durable receipts and replay',async()=>{
    const root=await mkdtemp(join(tmpdir(),'hk-synthetic-assistant-'))
    let unlocked=false
    const control=createAssistantControl(root,{currentUser:()=>owner,externalAllowed:()=>unlocked,onRejected:vi.fn(),
      execute:(cmd)=>executeAssistantCommand(owner,cmd,undefined,'external')})
    async function send(action:string,payload={}){
      const cmd=command(action,payload)
      await writeFile(join(control.folders.requests,cmd.id+'.json'),JSON.stringify(cmd))
      await control.scan()
      const reply=JSON.parse(await readFile(join(control.folders.responses,cmd.id+'.json'),'utf8'))
      if(!reply.ok) throw Error(reply.errorCode+' '+reply.error)
      return reply.result
    }
    try {
      await mkdir(control.folders.requests,{recursive:true})
      await expect(send('capabilities')).rejects.toThrow(/external_locked/)
      unlocked=true
      expect((await send('capabilities')).mutations.accounts.update.fields).toContain('remainingDueCents')
      const batchId=randomUUID(),raw={version:1,batchId,operations:[
        create('accounts',newCard,'sample-card'),create('transactions',meal,'meal'),
        create('rewardOffers',{bankName:'Chase',productName:'测试活动',bonusCents:20000,ddAmountCents:50000,deadlineDays:75})]}
      const {baseRevision,planDigest}=await send('preview',{raw})
      expect(backup).not.toHaveBeenCalled()
      await expect(send('commit',{raw})).rejects.toThrow()
      expect((await send('commit',{raw,baseRevision,planDigest})).applied).toBe(3)
      expect((await send('commit',{raw,baseRevision,planDigest})).applied).toBe(0)
      expect((await send('result',{batchId})).batch.moneyDelta).toEqual({incomeCents:0,expenseCents:1275})
      const bills={version:1,batchId:randomUUID(),operations:[update('accounts','sample-card',{dueDate:today,remainingDueCents:985}),update('transactions','meal',{amount:9.85})]}
      const p=await send('preview',{raw:bills})
      expect((await send('commit',{raw:bills,baseRevision:p.baseRevision,planDigest:p.planDigest})).applied).toBe(2)
      expect((await send('query',{query:{module:'accounts'}})).records).toMatchObject([{remainingDueCents:985}])
      expect((await send('query',{query:{module:'transactions'}})).records).toMatchObject([{id:'meal',amount:9.85}])
      expect((await send('query',{query:{module:'rewardOffers'}})).records).toMatchObject([{bankName:'Chase',ddAmountCents:50000}])
      const card=(await send('query',{query:{module:'cardEligibility'}})).records[0]
      const entry={version:1,batchId:randomUUID(),operations:[
        create('cardHistory',{cardId:card.id,kind:'open',date:'2024-01-05',ownerConfirmed:true})]}
      const planned=await send('preview',{raw:entry})
      expect(planned.moneyDelta).toEqual({incomeCents:0,expenseCents:0})
      await send('commit',{raw:entry,baseRevision:planned.baseRevision,planDigest:planned.planDigest})
      const [target]=(await send('result',{batchId:entry.batchId})).batch.targets
      expect((await send('query',{query:{module:'cardHistory',id:target.id}})).records)
        .toMatchObject([{cardId:card.id,date:'2024-01-05',kind:'open'}])
    } finally {
      await rm(root,{recursive:true,force:true})
    }
  })
})

describe('Extra earnings through the external assistant',()=>{
  it('reads and edits a paid job once, including retry and undo of the receipt',async()=>{
    await post(create('rewardOffers',{bankName:'Example',productName:'Resale',activityType:'long_term',activityGroup:'jobs',settlementMode:'single',currency:'USD'}))
    const [o]=await query('rewardOffers')
    expect(o).toMatchObject({activityGroup:'jobs',settlementMode:'single'})
    const fields={offerId:o.id,title:'Example card',kind:'resale',reference:'order-1',startedOn:today,expectedCents:8200,costCents:8000,faceValueCents:10000,stages:[]}
    await expect(preview(create('rewardTasks',{...fields,payoutAccountId:'foreign'}))).rejects.toThrow(/账户/)
    await post(create('rewardTasks',fields))
    expect(await query('rewardEntries')).toHaveLength(0)
    const [t]=await query('rewardTasks',{offerId:o.id})
    expect(t).toMatchObject({...fields,earningCents:null})
    await expect(preview(create('rewardTasks',fields))).rejects.toThrow()
    await post(update('rewardTasks',t.id,{receivedOn:today,receivedCents:8200}))
    expect(await query('rewardTasks',{id:t.id})).toMatchObject([{status:'completed',earningCents:200,receivedCents:8200}])
    expect(await query('rewardEntries',{offerId:o.id})).toMatchObject([{amountCents:200}])
    expect(await query('transactions')).toHaveLength(0)
    await post(update('rewardTasks',t.id,{feeCents:50}))
    expect(await query('rewardEntries')).toMatchObject([{amountCents:150}])
    await post(update('rewardTasks',t.id,{status:'active',receivedOn:null,receivedCents:null}))
    expect(await query('rewardEntries')).toHaveLength(0)
  })
})
