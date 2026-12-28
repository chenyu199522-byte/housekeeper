import {afterEach,expect,it} from 'vitest'
import {configureDisplayLanguage,displayProps} from './display'
import {walletProducts} from '../walletProducts'
import {offerRule} from '../cardOffers'

afterEach(()=>configureDisplayLanguage('zh'))
const shown=(children:string)=>displayProps('span',{children}).children

it('keeps offer thresholds, cash back, percentages and date order clear in English',()=>{
  const base={id:'one',merchant:'Example',title:'Sample',status:'enrolled' as const}
  const fixed=offerRule({...base,minCents:125000,rewardCents:12555})
  const percent=offerRule({...base,rateBps:1025})
  configureDisplayLanguage('en')
  expect(shown(fixed)).toBe('Spend $1,250, get $125.55 back')
  expect(shown(percent)).toBe('10.25% back')
  expect(shown('机翻')).toBe('Machine translated')
  expect(shown('12 月 1 日')).toBe('Dec 1')
  expect(shown('返现金额 ↓')).toBe('Cash back ↓')
  configureDisplayLanguage('zh')
  expect(shown(fixed)).toBe('满 $1,250 返 $125.55')
  expect(shown(percent)).toBe('返 10.25%')
})

it('renders the simulated card rates without losing amounts, dates or eligibility conditions',()=>{
  configureDisplayLanguage('en')
  for(const id of ['sapphire','amex','uber']) {
    const card=walletProducts.find(p=>p.key===id)!
    for(const [,title,sub,detail] of card.rewards) {
      const original=[sub,detail].filter(Boolean).join('。').replaceAll('。。','。')
      const displayed=shown(original)
      expect(shown(title)).not.toMatch(/[一-龥#]|Come on/)
      expect(displayed).not.toMatch(/[一-龥#]/)
      expect(displayed.match(/\$[\d,]+|\d{4}\/\d+\/\d+|\d+%/g)).toEqual(original.match(/\$[\d,]+|\d{4}\/\d+\/\d+|\d+%/g))
    }
  }
  expect(shown('餐饮 · 线上超市 · 精选影音')).toContain('Dining, online groceries')
  expect(shown('加油 · 电动车充电 · 度假屋')).toContain('Gas, EV charging')
})
