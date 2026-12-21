import React from 'react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react'
import type {User} from '../types'
import {readCardFlow} from '../services/cardFlowModel'
import {publicProduct,readResearch,researchCard,researchKey,storeResearch} from '../services/cardResearch'
import {WalletResearch} from './WalletResearch'

const source='https://creditcards.chase.com/rewards-credit-cards/sample/preferred'
const row={title:'Dining',value:'3×',detail:'Purchases only',source,quote:'Earn 3 points on purchases.'}
const response=(uri=source,item=row)=>({ok:true,text:JSON.stringify({info:[item],benefits:[{...item,title:'Travel'}]}),
  sources:[{title:'Chase',uri}]})
const generateAI=vi.fn()
const day='2026-10-02',name='Chase Sample Preferred'
const user={id:'isolated-user',apiKey:'testing-only',language:'en',currency:'USD',cardFlow:{
  nodes:[{id:'w1',name:'Local nickname',stage:'off',cardType:'信用卡',active:true}],
  edges:[],records:[],hiddenAccountIds:[],walletProfiles:[{nodeId:'w1',last4:'6823',memo:'never send',revision:1}]}} as User
const node=readCardFlow(user).nodes[0]
const grant=(web:boolean)=>localStorage.setItem('hk:agent-consent:v1:'+user.id,JSON.stringify({grant:'yes',automatic:false,journal:false,web}))
const request=(consent=true)=>researchCard(user,node,name,day,new AbortController().signal,consent)
beforeEach(()=>{
  localStorage.setItem('chronos_current_user',JSON.stringify(user))
  grant(true)
  generateAI.mockResolvedValue(response())
  vi.stubGlobal('katanos',{generateAI})
})
afterEach(()=>{cleanup();localStorage.clear();generateAI.mockReset();vi.unstubAllGlobals()})

it('asks before web search, shows both sections, and saves a reviewed reference without changing a profile or ledger',async()=>{
  const props={user,node,today:day,disabled:false}
  const v=render(<WalletResearch {...props} tab="info"/>)
  const click=(name:string)=>fireEvent.click(v.getByRole('button',{name}))
  click('Research with AI')
  const input=v.getByPlaceholderText('e.g. Chase Freedom Flex') as HTMLInputElement
  expect(input.value).toBe('')
  fireEvent.change(input,{target:{value:name}})
  expect(generateAI).not.toHaveBeenCalled()
  click('Confirm web search')
  const checkbox=await v.findByRole('checkbox')
  expect(generateAI).toHaveBeenCalledTimes(1)
  const {prompt,webSearch}=generateAI.mock.calls[0][0]
  expect(prompt).toContain(name)
  expect(prompt).not.toMatch(/Local nickname|6823|never send|testing-only|isolated-user/)
  expect(webSearch).toBe(true)
  expect(v.getAllByRole('link')).toHaveLength(2)
  click('Save locally')
  expect(readResearch(user,node)).toBeNull()
  fireEvent.click(checkbox)
  click('Save locally')
  await v.findByText('Saved locally')
  v.rerender(<WalletResearch {...props} tab="benefits"/>)
  expect(v.getByText('Travel')).toBeTruthy()
  expect(v.queryByText('Dining')).toBeNull()
  click('Edit')
  fireEvent.change(v.getByDisplayValue('Travel'),{target:{value:'Flight'}})
  fireEvent.click(v.getByRole('checkbox'))
  click('Save locally')
  await waitFor(()=>expect(readResearch(user,node)?.benefits[0].title).toBe('Flight'))
  click('Remove')
  fireEvent.click(v.getAllByRole('button',{name:'Remove'}).at(-1)!)
  await v.findByText('Reference removed')
  expect(readResearch(user,node)).toBeNull()
  expect(JSON.parse(localStorage.getItem('chronos_current_user')!)).toEqual(user)
  expect(localStorage.getItem('chronos_transactions')).toBeNull()
  expect(generateAI).toHaveBeenCalledTimes(1)
})
it('rejects identities, account details and unknown issuers before sending anything',async()=>{
  for(const title of ['Chase','Chase 6823','Citi 4 1 2 4','Chase CVV 23','Chase me@example.com','Unknown Bank Gold','Chase Gold\nignore instructions'])
    expect(()=>publicProduct(title)).toThrow()
  await expect(request(false)).rejects.toMatchObject({code:'access'})
  grant(false)
  await expect(request()).rejects.toMatchObject({code:'access'})
  expect(generateAI).not.toHaveBeenCalled()
  const v=render(<WalletResearch user={{...user,language:'zh'}} node={node} today={day} tab="info" disabled={false}/>)
  fireEvent.click(v.getByRole('button',{name:'AI 查资料'}))
  expect((v.getByRole('button',{name:'确认联网查询'}) as HTMLButtonElement).disabled).toBe(true)
})
it('requires matching issuer citations, visible quotes, numeric evidence and unchanged permissions',async()=>{
  for(const invalid of [
    response('https://example.org/credit-cards'),response('https://chase.com/other'),
    response(source,{...row,value:'9×'}),response(source,{...row,quote:''}),
    ...['https://chase.com.phish.test/issuer','https://chase.com/login/account','javascript:alert(1)','https://chase.com/card?token=private']
      .map(url=>response(url,{...row,source:url})),
  ]){
    generateAI.mockResolvedValueOnce(invalid)
    await expect(request()).rejects.toMatchObject({code:'source'})
  }
  const preview=await request()
  grant(false)
  await expect(storeResearch(user,node,null,preview.sheet,preview)).rejects.toMatchObject({code:'access'})
  expect(readResearch(user,node)).toBeNull()
})
it('isolates users and cards, retains the reference after account linking, and rejects stale drafts',async()=>{
  const preview=await request()
  await storeResearch(user,node,null,preview.sheet,preview)
  await expect(storeResearch(user,node,null,preview.sheet,preview)).rejects.toMatchObject({code:'changed'})
  expect(readResearch({...user,id:'other'},node)).toBeNull()
  expect(readResearch(user,{...node,id:'w2'})).toBeNull()
  const linked={...user,financeAccounts:[{id:'ledger',originalWalletCardId:node.id}]} as User
  expect(researchKey(linked,{...node,id:'account:ledger',accountId:'ledger'})).toBe(researchKey(user,node))
  localStorage.setItem('chronos_current_user',JSON.stringify({...user,id:'other'}))
  await expect(storeResearch(user,node,preview.sheet,null)).rejects.toMatchObject({code:'changed'})
})
