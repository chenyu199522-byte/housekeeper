import React from 'react'
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import type {User} from '../../types'
import {CardPlanner,CardArchive,WalletInsights} from './index'
vi.mock('../../services/db',()=>({db:{profile:{getCurrentUser:()=>JSON.parse(localStorage.getItem('chronos_current_user')!)},autosave:()=>{}}}))
vi.mock('../WalletArt',()=>({WalletArt:()=>null}))
const user={id:'plan-test',financeAccounts:[{id:'A',accountType:'credit',active:true,name:'Chase',openingBalanceCents:0,openingDate:'2026-10-08'}]} as User
const today='2026-12-19'
const current=()=>JSON.parse(localStorage.getItem('chronos_current_user')!)
const data=()=>current().financeModules?.planner?.data
const click=(s:string)=>fireEvent.click(screen.getByText(s))
const input=(selector:string,value:string)=>fireEvent.change(document.querySelector('dialog '+selector)!,{target:{value}})
beforeEach(()=>{
 localStorage.setItem('chronos_current_user',JSON.stringify(user))
 localStorage.setItem('chronos_users',JSON.stringify([user]))
 localStorage.setItem('chronos_transactions','[]')
 HTMLDialogElement.prototype.showModal=function(){this.open=true}
 HTMLDialogElement.prototype.close=function(){this.open=false}
})
afterEach(()=>{cleanup();localStorage.clear()})
it('records opening in the wallet, updates 5/24, and keeps other records outside of the ledger',async()=>{
 render(<><WalletInsights user={user} today={today}/><CardArchive user={user} today={today} accountId="A"/></>)
 click('开卡')
 input('input[type=date]','2025-01-16')
 click('保存记录')
 await waitFor(()=>expect(document.querySelector('dialog')).toBeNull())
 expect(current().cardFlow.walletProfiles[0].opened).toBe('2025-01-16')
 expect(document.querySelector('.wi-count').textContent).toBe('1')
 click('计入明细')
 click('排除')
 await waitFor(()=>expect(document.querySelector('.wi-count').textContent).toBe('0'))
 click('恢复')
 await waitFor(()=>expect(document.querySelector('.wi-count').textContent).toBe('1'))
 fireEvent.click(screen.getByLabelText('关闭'))
 click('登记查询')
 input('input[name=name]','Chase')
 input('select[name=method]','hard')
 click('保存')
 await waitFor(()=>expect(data().inquiries[0].method).toBe('hard'))
 click('银行开户')
 click('登记查询')
 input('input[name=name]','PNC')
 input('select[name=bureau]','ChexSystems')
 click('保存')
 await waitFor(()=>expect(data().inquiries).toHaveLength(2))
 expect(document.querySelector('.wi-count').textContent).toBe('1')
 expect(localStorage.getItem('chronos_transactions')).toBe('[]')
})
it('persists a plan and rule without adding an account or a transaction',async()=>{
 const page=render(<CardPlanner user={user} today={today}/>)
 click('新增计划')
 input('input[name=name]','Example')
 input('input[name=date]','2027-04-04')
 click('保存')
 await waitFor(()=>expect(data().plans[0].name).toBe('Example'))
 fireEvent.click(screen.getByLabelText('Chase · 编辑再次申请规则'))
 input('input[type=number]','24')
 click('保存规则')
 await waitFor(()=>expect(data().profiles[0].rules[0].months).toBe(24))
 page.unmount()
 const reread=render(<CardPlanner user={current()} today={today}/>)
 expect(within(reread.container).getByText('Example')).toBeTruthy()
 expect(current().financeAccounts).toEqual(user.financeAccounts)
 expect(localStorage.getItem('chronos_transactions')).toBe('[]')
})
