import React from 'react'
import {afterEach,expect,it} from 'vitest'
import {fireEvent,render} from '@testing-library/react'
import type {FinanceAssetAccount,User} from '../types'
import {accountReport} from '../services/financeAccountModel'
import {preferenceKey} from './asset-metal/BoardCard'
import {overviewCard} from '../services/assetOverview'
import {AssetHome} from './AssetHome'
import {cardFlowStateOf,profileNodeId,readCardFlow,setLibraryArchived} from '../services/cardFlowModel'
import {walletGroups,walletOverview} from './WalletCollection'

const today='2026-12-19'
const debit:FinanceAssetAccount={id:'d',name:'Current',accountType:'debit',active:true,openingBalanceCents:70000,openingDate:'2026-01-01'}
const credit:FinanceAssetAccount={...debit,id:'c',name:'Chase',accountType:'credit',creditLimitCents:80000}
const user={id:'column-test',financeAccounts:[debit,credit]} as User
const key='hk.asset.layout.'+user.id
const noop=()=>{}
const home=(profile=user,hiddenCards?:Set<string>,openStandalone?:(id:string)=>void)=>render(<AssetHome user={profile} cards={accountReport(profile,[],[],today).cards}
  integrated={hiddenCards?{closed:new Set(),hiddenCards,side:null,open:()=>false,points:noop,cashback:noop,
    ...(openStandalone?{openStandalone,walletNodes:readCardFlow(profile).nodes,...walletOverview(
      walletGroups(profile,readCardFlow(profile).nodes,new Set()),
      new Map(accountReport(profile,[],[],today).cards.map(c=>[c.account.id,c])))}:{})}:undefined}
  transactions={[]} rows={[]} vouchers={[]} book={{accounts:[],changes:[],vouchers:[]}} today={today} start={today} end={today}
  toolbar={null} money={String} hidden={false} onHide={noop} onManage={noop} onTransfer={noop} onBalances={noop}
  onAdd={noop} onSelect={noop} open={noop} toggle={noop} busy={false} failure="">{null}</AssetHome>)

afterEach(()=>localStorage.clear())
it('archives and restores linked cards without changing debt, balance or bill reminders',()=>{
 const profile={...user,financeAccounts:[debit,{...credit,repaymentDay:25}],cardFlow:cardFlowStateOf(user)}
 const data=()=>accountReport(profile,[],[],today).cards
 const overview=()=>walletOverview(walletGroups(profile,readCardFlow(profile).nodes,new Set()),
   new Map(data().map(c=>[c.account.id,c])))
 const before=home(profile,overview().hiddenCards)
 const stats=before.container.querySelector('.ah-stats')?.textContent
 expect(before.container.querySelector('.ah-grid')).toBeTruthy()
 before.unmount()
 for(const account of profile.financeAccounts)setLibraryArchived(profile.cardFlow,profile,profileNodeId(account.id),true)
 const archived=home(profile,overview().hiddenCards)
 expect(archived.container.querySelector('.ah-grid,.pv-debit-cards')).toBeNull()
 expect(archived.container.querySelector('.ah-stats')?.textContent).toBe(stats)
 expect(archived.container.querySelector('.ah-side')?.textContent).toContain('Chase')
 fireEvent.click(archived.getByText(/待还款/,{selector:'.ah-switch button'}))
 expect(archived.container.querySelector('.ah-grid')).toBeTruthy()
 archived.unmount()
 setLibraryArchived(profile.cardFlow,profile,profileNodeId(debit.id),false)
 const restored=home(profile,overview().hiddenCards)
 expect(restored.container.querySelector('.pv-debit-cards')).toBeTruthy()
 expect(restored.container.querySelector('.ah-grid')).toBeNull()
 restored.unmount()
})
it('hides archived and wallet-deleted standalone cards from the wall',()=>{
 const nodes=['active','archive','removed'].map(id=>({id,name:id,cardType:'借记卡',stage:'wallet' as const,active:true,color:'#fff'}))
 const profile={...user,cardFlow:{...cardFlowStateOf(user),nodes,libraryArchivedIds:['archive'],libraryDeletedIds:['removed']}}
 const wall=walletOverview(walletGroups(profile,nodes,new Set()),new Map())
 expect(wall.standaloneCards.map(c=>c.node.id)).toEqual(['active'])
})
it('renders both kinds of standalone cards without adding accounts, bills or balances',()=>{
 const creditName='大通蓝宝石商业卡', debitName='Aurora Everyday'
 const nodes=[{id:'old',name:creditName,cardType:'信用卡'},{id:'debit',name:debitName,cardType:'Debit Card'}]
   .map(n=>({...n,stage:'off' as const,color:'#275989',active:true,inLibrary:true}))
 const profile={...user,cardFlow:{...cardFlowStateOf(user),nodes,
   walletProfiles:[{nodeId:'old',revision:1,bill:3,due:28,last4:'0110',limitCents:150000}]}}
 const base=home()
 const amounts=(root:HTMLElement)=>Array.from(root.querySelectorAll('.ah-stats strong'),e=>e.textContent)
 const totals=amounts(base.container)
 base.unmount()
 const original=JSON.stringify(profile)
 const clicked:string[]=[]
 const wall=home(profile,new Set(),id=>clicked.push(id))
 const root=wall.container
 expect(amounts(root)).toEqual(totals)
 expect(root.querySelectorAll('.ah-side')).toHaveLength(0)
 expect(root.querySelectorAll('.ah-credit')).toHaveLength(2)
 expect(root.querySelectorAll('.pv-cell')).toHaveLength(2)
 expect(root.textContent).not.toContain('其他卡片')
 const creditTile=root.querySelector('[data-cm-id="wallet:old"]')!
 const debitTile=root.querySelector('[data-cm-id="wallet:debit"]')!
 const business=creditTile.querySelector('.ah-face [data-issuer-card="card.sapphireBusiness"]')!
 expect(business.getAttribute('src')).toBe('./assets/cards/sapphire-business.png')
 fireEvent.error(business)
 expect(creditTile.querySelector('.ah-face .mt-face')?.textContent).toContain('CREDIT CARD')
 expect(creditTile.querySelector('.ah-pair')?.textContent).toContain('可用额度 待补')
 expect(creditTile.querySelector('.ah-bill')?.textContent).toContain('每月 3 日出账 · 28 日还款')
 expect(creditTile.querySelector('.card-last4')?.textContent).toBe('0110')
 expect(debitTile.querySelector('.mt-face')?.textContent).toContain('DEBIT CARD')
 expect(debitTile.querySelector('.mt-bottom strong')?.textContent).toBe('待补')
 fireEvent.click(creditTile.querySelector('.ah-upper')!)
 fireEvent.click(creditTile.querySelector('.ah-perk')!)
 fireEvent.click(debitTile.querySelector('.pv-card')!)
 expect(clicked).toEqual(['old','old','debit'])
 fireEvent.click(wall.getByText('信用卡',{selector:'.ah-switch button'}))
 expect(root.querySelector('.pv-cell')).toBeNull()
 fireEvent.change(wall.getByPlaceholderText('搜索账户或积分'),{target:{value:'蓝宝石'}})
 expect(root.querySelectorAll('.ah-credit')).toHaveLength(1)
 expect(root.querySelector('.ah-credit')?.textContent).toContain(creditName)
 fireEvent.click(wall.getByText('借记卡与钱包',{selector:'.ah-switch button'}))
 expect(root.querySelector('.ah-credit')).toBeNull()
 expect(root.querySelectorAll('.pv-cell')).toHaveLength(2)
 expect(JSON.stringify(profile)).toBe(original)
 wall.unmount()
})
it('keeps the local order and face key after a standalone card receives an account',()=>{
 const profile={...user,financeAccounts:[{...debit,originalWalletCardId:'old-id'}]}
 const item=overviewCard(accountReport(profile,[],[],today).cards[0],undefined,today)
 expect(item.id).toBe('d')
 expect(preferenceKey(item)).toBe('wallet:old-id')
})
it('preserves the original credit layout and saves debit columns independently',()=>{
 localStorage.setItem(key+'.cols','four')
 const p=home()
 expect(p.container.querySelector('.ah-grid.four')).toBeTruthy()
 expect(p.container.querySelector('.pv-debit-cards.pv-mixed')).toBeTruthy()
 expect(localStorage.getItem(key+'.debit.cols')).toBeNull()
 fireEvent.change(p.getByLabelText('借记卡排列方式'),{target:{value:'five'}})
 expect(localStorage.getItem(key+'.cols')).toBe('four')
 expect(p.container.querySelector('.pv-debit-cards.pv-five')).toBeTruthy()
 fireEvent.change(p.getByLabelText('信用卡排列方式'),{target:{value:'five'}})
 fireEvent.change(p.getByLabelText('借记卡排列方式'),{target:{value:'four'}})
 fireEvent.click(p.getByText('全景卡面'))
 expect(p.container.querySelector('.ah-grid.five .ah-art')).toBeTruthy()
 expect(p.container.querySelector('.pv-debit-cards.pv-four')).toBeTruthy()
 p.unmount()
 const restored=home()
 expect(restored.container.querySelector('.ah-grid.five .ah-art')).toBeTruthy()
 expect(restored.container.querySelector('.pv-debit-cards.pv-four')).toBeTruthy()
})
