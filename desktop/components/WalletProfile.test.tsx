import React from 'react'
import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, waitFor} from '@testing-library/react'
import type {User} from '../types'
import {profileNodeId,readCardFlow} from '../services/cardFlowModel'
import {profileOf,setWalletProfile,walletProduct} from '../services/walletBenefits'
import {walletWrite} from '../services/walletWrite'
import {WalletOverview} from './WalletOverview'
import {walletAnnual} from './WalletAnnual'
import {WalletProfileDialog} from './WalletProfile'

function fixture() {
  const user={id:'profile-test',financeAccounts:[
    {id:'driver',name:'Uber Pro Card',accountType:'debit',active:true,openingBalanceCents:3400,openingDate:'2026-01-01'},
    {id:'credit',name:'Chase Sapphire Preferred',accountType:'credit',active:true,openingBalanceCents:0,openingDate:'2026-01-01'}
  ]} as User
  const [debit,credit]=['driver','credit'].map(id=>readCardFlow(user).nodes.find(n=>n.id===profileNodeId(id))!)
  return {user,debit,credit}
}

afterEach(()=>{cleanup();vi.restoreAllMocks()})

it('distinguishes the profile, financial settings, and disclosure controls',()=>{
  const {user,credit:node}=fixture()
  const edit=vi.fn(),editAccount=vi.fn(),toggle=vi.fn(),today='2026-12-20'
  const collection={editAccount,onRewards:vi.fn()}
  const product=walletProduct(node)
  const view=render(<WalletOverview {...{user,node,product,collection,today,edit,toggle}}
    annual={walletAnnual(user,node,product,'2026',today,collection)} select={vi.fn()} back={vi.fn()} saving={false} expanded={false}/>)
  fireEvent.click(view.getByRole('button',{name:'编辑这张卡'}))
  expect(edit).toHaveBeenCalledTimes(1)
  expect(editAccount).not.toHaveBeenCalled()
  expect(toggle).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button',{name:'账户设置'}))
  expect(editAccount).toHaveBeenCalledTimes(1)
  fireEvent.click(view.getByRole('button',{name:'卡片资料'}))
  expect(toggle).toHaveBeenCalledTimes(1)
  expect(edit).toHaveBeenCalledTimes(1)
})

it('saves leading zeroes and the Uber tier only for the selected card',async()=>{
  const {user,debit,credit}=fixture()
  const original=JSON.stringify(user.financeAccounts)
  const onClose=vi.fn()
  const write=vi.spyOn(walletWrite,'profile').mockImplementation(async(_,nodeId,fields,revision)=>setWalletProfile(user,nodeId,fields,revision))
  const view=render(<WalletProfileDialog user={user} node={debit} onClose={onClose}/>)
  fireEvent.change(view.getByLabelText('卡号末四位'),{target:{value:'0042'}})
  fireEvent.change(view.getByLabelText('充电返现比例'),{target:{value:'diamond'}})
  fireEvent.click(view.getByRole('button',{name:'保存资料'}))
  await waitFor(()=>expect(onClose).toHaveBeenCalledTimes(1))
  expect(write).toHaveBeenCalledTimes(1)
  expect(profileOf(user,debit.id)).toMatchObject({last4:'0042',uberTier:'diamond'})
  expect(profileOf(user,credit.id)).toBeUndefined()
  expect(JSON.stringify(user.financeAccounts)).toBe(original)
})

it('retains the draft and opening revision when a profile refreshes while editing',async()=>{
  const {user,credit}=fixture()
  const onClose=vi.fn()
  const latest={...user}
  const write=vi.spyOn(walletWrite,'profile').mockImplementation(async(_,nodeId,fields,revision)=>setWalletProfile(latest,nodeId,fields,revision))
  const view=render(<WalletProfileDialog user={user} node={credit} onClose={onClose}/>)
  fireEvent.change(view.getByLabelText('卡号末四位'),{target:{value:'0123'}})
  setWalletProfile(latest,credit.id,{last4:'4545'},0)
  view.rerender(<WalletProfileDialog user={latest} node={credit} onClose={onClose}/>)
  fireEvent.click(view.getByRole('button',{name:'保存资料'}))
  expect((await view.findByRole('alert')).textContent).toContain('草稿已保留')
  expect(profileOf(latest,credit.id)?.last4).toBe('4545')
  expect((view.getByLabelText('卡号末四位') as HTMLInputElement).value).toBe('0123')
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button',{name:'取消'}))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(write).toHaveBeenCalledTimes(1)
})