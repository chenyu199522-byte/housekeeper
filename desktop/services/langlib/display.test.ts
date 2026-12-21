import {it,expect,afterEach} from 'vitest'
import {displayProps,configureDisplayLanguage} from './display'
import {businessSapphire} from '../sapphireBusiness'
afterEach(()=>configureDisplayLanguage('zh'))
it('keeps raw form values, account names, codes and Chinese labels intact on return',()=>{
 const user={username:'月光',financeAccounts:[{name:'餐饮'}]} as any
 configureDisplayLanguage('en',user)
 expect(displayProps('button',{children:'餐饮'}).children).toBe('餐饮')
 expect(displayProps('option',{children:'信用卡'})).toEqual({value:'信用卡',children:'Credit cards'})
 expect(displayProps('input',{value:'工作',placeholder:'资产'})).toEqual({value:'工作',placeholder:'Assets'})
 for(const tag of ['textarea','code','pre'])expect(displayProps(tag,{children:'信用卡'}).children).toBe('信用卡')
 expect(displayProps('span',{children:'中文',translate:'no'}).children).toBe('中文')
 expect(displayProps(Symbol.for('react.fragment'),{children:'卡片福利'}).children).toBe('Card benefits')
 configureDisplayLanguage('zh',user)
 expect(displayProps('option',{children:'信用卡'})).toEqual({children:'信用卡'})
})
it('renders all five business card rate conditions with the original values',()=>{
 configureDisplayLanguage('en')
 for(const [,title,sub,detail] of businessSapphire.rewards){
   const original=[sub,detail].join('。')
   const result=displayProps('p',{children:original}).children
   expect(result).not.toMatch(/[一-龥]|^Ham /)
   expect(result.match(/\$[\d,]+/g)).toEqual(original.match(/\$[\d,]+/g))
   expect(displayProps('b',{children:title}).children).not.toMatch(/[一-龥]/)
 }
})
