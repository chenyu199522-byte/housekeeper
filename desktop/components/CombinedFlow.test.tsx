import React from 'react'
import {describe,it,expect} from 'vitest'
import {render,fireEvent} from '@testing-library/react'
import {CombinedFlow} from './CombinedFlow'
import type {User} from '../types'
import type {RewardRow} from '../services/rewardAssets'
import type {AssetFlowMode} from '../services/assetFlow'

const row={accountId:'x',name:'X Money',manual:false,unit:'',events:[]} as RewardRow
const model={
 incomes:[
  {accountId:'x',brand:'X Money',id:'1',kind:'返现',cents:2450,paths:[]},
  {accountId:'x',brand:'X Money',id:'2',kind:'工作收入',cents:62000,paths:[]},
  {brand:'Interest',id:'3',kind:'利息',cents:140,paths:[]},
  {brand:'Vendor',id:'4',kind:'其他',cents:90,paths:[]}
 ],
 expenses:[{accountId:'x',brand:'X Money',id:'5',items:[{merchant:'Shop',kind:'餐饮',count:1,cents:4800,status:'posted' as const}]}],
 incomeTotal:64680,expenseTotal:4800,net:59880,expenseCount:1,excludedCurrencyCount:0,possibleOverlapCount:0
}
const empty=()=>{}
const display=(mode:AssetFlowMode,hideAmounts=false)=><CombinedFlow user={{currency:'USD'} as User} rows={[row]} model={model}
 mode={mode} label="本年" start="2026-01-01" end="2026-12-19" today="2026-12-19" money={String} toolbar={null}
 onCard={empty} onReward={empty} onAll={empty} onClassic={empty} hideAmounts={hideAmounts}/>
describe('combined cash flow',()=>{
 it('renders direct paths, aligns distinct earnings, allows changing layout and hides amounts',()=>{
   const {container,rerender}=render(display('year'))
   expect(container.querySelectorAll('.af-income .af-source')).toHaveLength(3)
   const left=container.querySelector('.cv-cards')!
   expect(left.querySelector('.cv-grid')?.getAttribute('data-layout')).toBe('gallery')
   expect(Array.from(left.querySelectorAll('.cv-band .cv-metric'),el=>el.textContent)).toEqual(['$24.50返现','$620.00工作收入'])
   expect(left.querySelector('.cv-activity[data-side=out]')?.textContent).toBe('支出$48.00')
   expect(left.textContent?.match(/\$24\.50/g)).toHaveLength(1)
   expect(left.textContent).not.toMatch(/变动|已到账|存款/)
   fireEvent.click(left.querySelector('[aria-label=横向对照]')!)
   for(const m of ['year','month','week','day'] as const){
     rerender(display(m))
     expect(left.querySelector('.cv-grid')?.getAttribute('data-layout')).toBe('strip')
   }
   rerender(display('month',true))
   expect(container.textContent).not.toContain('$')
 })
})
