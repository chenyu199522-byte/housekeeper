import React from 'react'
import {expect,it,vi,afterEach} from 'vitest'
import {fireEvent,render,waitFor,within,cleanup} from '@testing-library/react'
import type {User,Transaction} from '../../types'
import {normalizeFinanceCatalog} from '../../services/financeCategories'
import {setWalletProfile} from '../../services/walletBenefits'
import {profileNodeId} from '../../services/cardFlowModel'
import {db} from '../../services/db'
import {PointsCenter} from './index'

afterEach(()=>{cleanup();vi.restoreAllMocks()})
it.each([undefined,1000])('shows only settled Amex purchases once in both monthly earnings and the balance (opening %s)',async(opening)=>{
 const id='gold',today='2026-12-20',date='2026-12-17',posted='2026-12-18'
 let user=normalizeFinanceCatalog({id:'owner',username:'sample',language:'zh',currency:'USD',
   financeAccounts:[{id,name:'American Express Gold',accountType:'credit',active:true,openingBalanceCents:0,openingDate:'2026-12-14'}],
   rewardAssets:{accounts:opening===undefined?[]:[{accountId:id,unit:'MR',opening:{date,amount:opening}}],changes:[],vouchers:[]}
 },['餐饮','洗车'])
 setWalletProfile(user,profileNodeId(id),{product:'amex',opened:'2026-12-14'},0)
 const charge=(key:string,amount:number,category:string):Transaction=>({id:key,userId:user.id,
   date,type:'expense',amount,category,description:'Demo '+key,assetAccountId:id,sourceType:'statement_import',
   statementLines:[{key,fingerprint:key,merchant:'Demo '+key,accountId:id,date:posted,amountCents:Math.round(amount*100)}]})
 const charges=[charge('diner',41.69,'餐饮'),charge('wash',6,'洗车')]
 const holds=charges.map(t=>({...t,statementLines:undefined,bankSpendingStatus:'pending' as const}))
 const snapshot=JSON.stringify([user,charges,holds])
 const save=vi.spyOn(db.profile,'updateSettings').mockImplementation(async(id,change)=>{
   expect(id).toBe(user.id)
   user={...user,...(typeof change==='function'?change(structuredClone(user)):change)}
   return user
 })
 const page=(transactions:Transaction[],pending=false,hidden=false)=><PointsCenter user={user} transactions={transactions}
    bankSpending={pending?holds:[]} today={today} hidden={hidden} onSelect={()=>{}}/>
 const p=render(page([],true))
 const values=()=>Array.from(p.container.querySelectorAll('.rp-amounts strong,.rp-amounts b')).map(x=>x.textContent)
 expect(values()).toEqual([opening?'1,000 MR':'待校准','0 MR','0 MR'])
 expect(p.container.textContent).toContain('待入账')
 p.rerender(page(charges))
 expect(values()).toEqual([opening?'1,173 MR':'173 MR','173 MR','0 MR'])
 const spent=()=>p.container.querySelectorAll('.rp-records .rp-log:not(.rp-legend)')
 expect(spent()).toHaveLength(2+(opening?1:0))
 expect(p.container.textContent).not.toContain('待入账')
 expect(p.container.textContent).toContain('2026/12/18')
 p.rerender(page(structuredClone(charges)))
 expect(values()).toEqual([opening?'1,173 MR':'173 MR','173 MR','0 MR'])
 expect(JSON.stringify([user,charges,holds])).toBe(snapshot)
 fireEvent.click(within(p.container.querySelector<HTMLElement>('.rp-actions')!).getByRole('button',{name:'兑换'}))
 const dialog=within(p.getByRole('dialog'))
 expect(dialog.queryByRole('checkbox')).toBeNull()
 fireEvent.change(dialog.getByRole('spinbutton'),{target:{value:String((opening??0)+1)}})
 expect(dialog.getByRole('checkbox').hasAttribute('required')).toBe(true)
 const btn=dialog.getByRole('button',{name:'保存'})
 fireEvent.click(btn)
 expect(save).not.toHaveBeenCalled()
 fireEvent.click(dialog.getByRole('checkbox'))
 fireEvent.click(btn)
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(1))
 expect(user.rewardAssets?.changes).toMatchObject([{amount:-((opening??0)+1)}])
 p.rerender(page(charges))
 expect(values()).toEqual(['172 MR','173 MR',opening?'1,001 MR':'1 MR'])
 p.rerender(page(charges,false,true))
 expect(p.container.textContent).not.toContain('173')
 expect(p.container.textContent).not.toContain('172 MR')
})
it('adds and corrects a standalone membership via the profile writer, preserving the cash ledger and masking sensitive fields',async()=>{
 const today='2026-12-14'
 const cash={accountId:'program:cash',label:'Test Cashback',unit:'USD',opening:{amount:100,date:today}}
 let user={id:'test',username:'test',currency:'USD',language:'zh',financeAccounts:[],rewardAssets:{accounts:[cash],changes:[],vouchers:[]}} as User
 const save=vi.spyOn(db.profile,'updateSettings').mockImplementation(async(id,change)=>{
  expect(id).toBe(user.id)
  user={...user,...(typeof change==='function'?change(structuredClone(user)):change)}
  return user
 })
 const page=(hidden=false)=><PointsCenter user={user} transactions={[]} today={today} bankSpending={[]} hidden={hidden} onSelect={()=>{}}/>
 const p=render(page())
 expect(p.container.textContent).not.toContain('Cashback')
 fireEvent.click(p.getByText('添加账户'))
 let pop=within(p.getByRole('dialog'))
 fireEvent.click(pop.getByText('Hilton Honors'))
 fireEvent.change(pop.getByPlaceholderText('仅填末四位'),{target:{value:'89AB'}})
 fireEvent.change(pop.getByPlaceholderText('留空待校准'),{target:{value:'7543'}})
 fireEvent.click(pop.getByText('添加账户'))
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(1))
 p.rerender(page())
 expect(p.container.textContent).toContain('7,543')
 expect(p.container.textContent).toContain('89AB')
 fireEvent.click(p.getByText('校准余额'))
 pop=within(p.getByRole('dialog'))
 fireEvent.change(pop.getByRole('spinbutton'),{target:{value:'7777'}})
 fireEvent.click(pop.getByText('保存'))
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(2))
 p.rerender(page())
 expect(p.container.textContent).toContain('7,777')
 expect(user.rewardAssets.accounts[0]).toEqual(cash)
 expect(user.rewardAssets.changes).toHaveLength(0)
 p.rerender(page(true))
 expect(p.container.textContent).not.toContain('89AB')
 expect(p.container.textContent).not.toContain('7,777')
})
