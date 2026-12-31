import React from 'react'
import {act,fireEvent,render} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import type {User} from '../types'
import {navigateTo} from '../services/navigation'
import Finance from './Finance'

vi.mock('../services/financeViewData',()=>({
  lastFinanceView:()=>undefined,
  loadFinanceView:async()=>[[],[],[],[],[]],
}))
const user:User={id:'finance-entry-test',username:'sample',bankRewardsName:'积分活动'}
beforeEach(()=>{
  localStorage.setItem('chronos_users',JSON.stringify([user]))
  Element.prototype.scrollTo=vi.fn()
  Element.prototype.scrollIntoView=vi.fn()
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}))
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}})
})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear()})

it('opens asset flow on ordinary entry and re-entry, preserving targeted navigation',async()=>{
  const page=render(<Finance user={user}/>)
  const labels=()=>Array.from(page.container.querySelectorAll('.finance-button-row [data-finance-button]'),el=>el.textContent)
  expect(labels()).toEqual(['资产','支出明细','积分活动'])
  page.rerender(<Finance user={{...user,showFinancePlanning:true,bankRewardsName:undefined}}/>)
  expect(labels()).toEqual(['资产','支出明细','额外收益','规划'])
  fireEvent.click(page.container.querySelector('[data-finance-button=planning]')!)
  page.rerender(<Finance user={user}/>)
  expect(labels()).toEqual(['资产','支出明细','积分活动'])
  fireEvent.click(page.container.querySelector('[data-finance-button=cardFlow]')!)
  const active=()=>page.container.querySelector('[data-finance-button][aria-current=page]')?.getAttribute('data-finance-button')
  const view=()=>page.container.querySelector('[data-asset-tab][aria-pressed=true]')?.getAttribute('data-asset-tab')
  expect(active()).toBe('cardFlow')
  expect(view()).toBe('flow')
  expect(Array.from(page.container.querySelectorAll('[data-asset-tab]'),e=>e.getAttribute('data-asset-tab'))).toEqual(['flow','wallet','best','points','planner'])
  expect(page.container.querySelector('.hk-tax')).toBeTruthy()
  expect(page.container.querySelector('[data-finance-button=bankRewards]')?.textContent).toBe('积分活动')
  for(const [id,area] of [['wallet','.hk-assets'],['best','.fm-best:not([hidden]) .best-card-view'],['points','.hk-pts'],['planner','.hk-plan']]){
    fireEvent.click(page.container.querySelector('[data-asset-tab='+id+']')!)
    expect(view()).toBe(id)
    expect(page.container.querySelector(area)).toBeTruthy()
  }
  await act(async()=>navigateTo({page:'finance',financeFilter:{date:'2026-12-01'}}))
  expect(active()).toBe('overview')
  await act(async()=>navigateTo({page:'finance'}))
  expect(active()).toBe('cardFlow')
  expect(view()).toBe('flow')
  await act(async()=>navigateTo({page:'finance',goalId:'sample'}))
  expect(active()).toBe('planning')
  fireEvent.click(page.container.querySelector('[data-finance-button=cardFlow]')!)
  expect(view()).toBe('flow')
  page.unmount()
  const next=render(<Finance user={user}/>)
  expect(next.container.querySelector('[data-asset-tab=flow][aria-pressed=true]')).toBeTruthy()
})
