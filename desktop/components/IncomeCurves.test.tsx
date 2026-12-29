import React from 'react'
import {describe,it,expect,vi} from 'vitest'
import {render,fireEvent} from '@testing-library/react'
import {IncomeCurves} from './IncomeCurves'
import type {User} from '../types'
import type {AssetExpenseItem,buildAssetFlow} from '../services/assetFlow'

function sample(multiple=false){
 const user={id:'sample',currency:'USD',financeAccounts:[{id:'driver',name:'Uber Pro Card',accountType:'debit',active:true}]} as User
 const items:AssetExpenseItem[]=Array.from({length:18},(_,i)=>{
   const merchant='充电站 '+(i+1),day='2026-12-'+String(i+1).padStart(2,'0')
   return {merchant,kind:'充电',status:'posted',cents:1000,count:1,
    details:[{merchant,day,status:'posted',cents:1000,count:1,reward:{type:'charging',percent:12}}]}
 })
 if(multiple)items.push({merchant:'面馆',kind:'餐饮',status:'posted',cents:500,count:1})
 const cost=multiple?18500:18000
 const model:ReturnType<typeof buildAssetFlow>={incomes:[],expenses:[{id:'d',accountId:'driver',brand:'Uber Pro Card',items}],
   incomeTotal:0,expenseTotal:cost,net:-cost,expenseCount:items.length,excludedCurrencyCount:0,possibleOverlapCount:0}
 const onAccount=vi.fn()
 return {model,user,onAccount,nameFor:()=>undefined,cash:false,range:'本月',account:'',balances:new Map(),hidden:false,
   money:(v:number)=>'$'+(v/100).toFixed(2)}
}

describe('flow category boundaries',()=>{
 it('separates charging merchants in the overview and retains the card ledger',()=>{
   const props=sample()
   const page=render(<IncomeCurves {...props}/>)
   const get=(sel:string)=>page.container.querySelector(sel)!
   expect(get('.nf-origin').getAttribute('aria-expanded')).toBe('true')
   const branches=page.container.querySelectorAll('.nf-detail')
   expect(branches).toHaveLength(18)
   branches.forEach((branch,i)=>{
     expect(branch.querySelector('.nf-merchant')?.textContent).toBe('充电站 '+(i+1))
     expect(branch.querySelector('.nf-cat')?.textContent).toBe('充电1 笔')
     expect(branch.querySelector('.nf-amt')?.textContent).toBe('−$10.00')
     expect(branch.querySelector('.nf-line-reward')?.textContent).toBe('返现 12%')
   })
   expect(get('.nf-out .nf-sum b').textContent).toBe('−$180.00')
   for(const target of ['.nf-merchant','.nf-cat','.nf-line-reward','.nf-amt']){
     fireEvent.click(get(target))
     expect(page.container.querySelectorAll('.nf-detail')).toHaveLength(18)
     expect(document.querySelector('[role=dialog]')).toBeNull()
     expect(props.onAccount).not.toHaveBeenCalled()
   }
   fireEvent.click(get('.nf-origin'))
   expect(get('.nf-cat').textContent).toBe('充电18 笔')
   expect(get('.nf-amt').textContent).toBe('−$180.00')
   expect(get('.nf-line-reward').textContent).toBe('返现 12%')
   fireEvent.doubleClick(get('.nf-caption>span'))
   expect(props.onAccount).toHaveBeenCalledWith('driver')
   page.rerender(<IncomeCurves {...props} filterAccountId="driver"/>)
   expect(get('.nf-merchant')).toBeNull()
   fireEvent.click(get('.nf-origin'))
   expect(page.container.querySelectorAll('.nf-transaction')).toHaveLength(18)
   expect(page.container.textContent).toContain('充电站 18')
   page.unmount()
 })
 it('keeps pending markers, live details, privacy and final rewards in sync',()=>{
   const props=sample()
   const update=(pending:boolean)=>{
     const status=pending?'pending':'posted'
     props.model.expenses[0].items=[{merchant:'测试餐厅',kind:'餐饮',status,cents:4169,count:1,
       details:[{merchant:'测试餐厅',day:'2026-12-17',status,cents:4169,count:1,
         reward:{type:'points',units:16676,program:'MR',multiplier:4,settlement:pending?'pending':undefined}}]}]
     return {...props,model:{...props.model},filterAccountId:'driver'}
   }
   const pending=update(true)
   const page=render(<IncomeCurves {...pending}/>)
   const line=()=>page.container.querySelector('.nf-line-reward')
   expect(line()?.textContent).toContain('4× · 约 167 MR')
   expect(line()?.querySelector('small')?.textContent).toBe('待入账')
   fireEvent.click(line()!)
   const record=()=>document.querySelector('.fd-row')
   expect(record()?.textContent).toContain('待入账')
   expect(record()?.textContent).toContain('4× · 约 167 MR')
   page.rerender(<IncomeCurves {...pending} hidden/>)
   expect(line()).toBeNull()
   expect(record()?.textContent).not.toContain('MR')
   page.rerender(<IncomeCurves {...update(false)}/>)
   expect(line()?.textContent).toBe('4× · 约 167 MR')
   expect(record()?.textContent).toContain('4× · 约 167 MR')
   expect(record()?.textContent).not.toContain('待入账')
   page.rerender(<IncomeCurves {...props} filterAccountId="driver" model={{...props.model,expenses:[]}}/>)
   expect(record()).toBeNull()
   page.unmount()
 })
 it('makes the image, label and chevron toggle the same categories without navigation',()=>{
   const props=sample(true)
   const page=render(<IncomeCurves {...props}/>)
   const get=(sel:string)=>page.container.querySelector(sel)!
   for(const target of ['.nf-caption svg','.nf-picture','.nf-caption>span','.nf-head button']){
     fireEvent.click(get(target))
     expect(page.container.querySelectorAll('.nf-detail')).toHaveLength(1)
     expect(get('.nf-cat').textContent).toBe('充电 · 餐饮19 笔')
     expect(page.container.textContent).not.toMatch(/面馆|充电站|2026/)
     fireEvent.click(get(target))
     expect(page.container.querySelectorAll('.nf-detail')).toHaveLength(19)
     expect(get('.nf-merchant').textContent).toBe('充电站 1')
     expect(props.onAccount).not.toHaveBeenCalled()
   }
   page.unmount()
 })
 it('groups only within a card, merchant and category and computes rewards from the matching rows',()=>{
   const props=sample()
   const purchase=(merchant:string,kind:string,cents:number,status:'posted'|'pending'|'refund'='posted'):AssetExpenseItem=>({
     merchant,kind,cents,status,count:1,details:[{merchant,day:'2026-12-06',cents,status,count:1,
       reward:{type:'points',program:'MR',units:cents*4,multiplier:4,settlement:status==='pending'?'pending':undefined}}]
   })
   const items=[purchase('甲店','餐饮',1000),purchase('乙店','餐饮',2000,'pending'),purchase('甲店','餐饮',-250,'refund'),
     purchase('甲店','购物',300),purchase('','洗车',100)]
   props.model.expenses[0].items=items
   props.model.expenses.push({id:'b',accountId:'b',brand:'B',items:[purchase('甲店','餐饮',500)]})
   Object.assign(props.model,{expenseCount:6,expenseTotal:3650,net:-3650})
   const page=render(<IncomeCurves {...props}/>)
   const labels=()=>[...page.container.querySelectorAll('.nf-detail')].map(el=>
     ['.nf-merchant','.nf-cat','.nf-line-reward','.nf-amt'].map(sel=>el.querySelector(sel)?.textContent))
   expect(labels()).toEqual([
     ['甲店','餐饮2 笔','4× · 约 30 MR','−$7.50'],
     ['乙店','餐饮1 笔','4× · 约 80 MR待入账','−$20.00'],
     ['甲店','购物1 笔','4× · 约 12 MR','−$3.00'],
     ['—','洗车1 笔','4× · 约 4 MR','−$1.00'],
     ['甲店','餐饮1 笔','4× · 约 20 MR','−$5.00']
   ])
   expect(page.container.querySelector('.nf-out .nf-sum b')?.textContent).toBe('−$36.50')
   expect(page.container.querySelector('.nf-out .nf-head small')?.textContent).toBe('6 笔')
   page.rerender(<IncomeCurves {...props} hidden/>)
   expect(labels().every(([, ,reward,amount])=>!reward&&amount==='••••')).toBe(true)
   page.unmount()
 })
 it('adds a platform award alongside a card reward, with a private per-transaction note',()=>{
   const props=sample()
   props.model.expenses[0].items=[{merchant:'Uber Eats',kind:'餐饮',status:'posted',cents:1500,count:1,
     details:[{merchant:'Uber Eats',day:'2026-12-17',cents:1500,status:'posted',count:1,
       reward:{type:'points',program:'MR',multiplier:4,units:6000},
       platformReward:{platform:'Uber',partner:'delta',label:'达美',unit:'里程',state:'estimate',amount:45,note:'需在合作方确认'}}]}]
   const page=render(<IncomeCurves {...props}/>)
   const line=()=>page.container.querySelector('.nf-line-reward')
   expect(line()?.textContent).toContain('4× · 约 60 MR')
   expect(line()?.textContent).toContain('约 45 达美里程')
   expect(page.container.querySelector('.nf-amt')?.textContent).toBe('−$15.00')
   page.rerender(<IncomeCurves {...props} filterAccountId="driver"/>)
   fireEvent.click(line()!)
   expect(document.querySelector('.fd-platform')?.textContent).toContain('需在合作方确认')
   expect(document.querySelector('.fd-hint')?.textContent).toContain('积分与里程 → 平台奖励')
   page.rerender(<IncomeCurves {...props} filterAccountId="driver" hidden/>)
   expect(line()).toBeNull()
   expect(document.querySelector('.fd-content')?.textContent).not.toMatch(/达美|合作方确认|MR|平台奖励/)
   page.unmount()
 })
})
