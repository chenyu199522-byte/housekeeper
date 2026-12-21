import {describe,expect,it} from 'vitest'
import type {User} from '../types'
import {profileNodeId} from './cardFlowModel'
import {profileOf,setWalletProfile,uberChargeRates,uberTierNames,type UberTier} from './walletBenefits'

const card=profileNodeId('driver'),other=profileNodeId('second')
function makeUser():User {
  return {id:'test',financeAccounts:[
    {id:'driver',name:'Uber Pro Card',accountType:'debit',openingBalanceCents:3000,openingDate:'2026-09-10',active:true},
    {id:'second',name:'Chase Debit',accountType:'debit',openingBalanceCents:15000,openingDate:'2026-09-10',active:true}
  ]} as User
}

describe('Uber Pro card profile',()=>{
  it('stores only the registered tier on the selected card and allows clearing it',()=>{
    const user=makeUser(),before=JSON.stringify(user.financeAccounts)
    setWalletProfile(user,card,{last4:'0015',memo:'钻石目标'},0)
    expect(profileOf(user,card)?.uberTier).toBeUndefined()
    setWalletProfile(user,card,{uberTier:'diamond'},1)
    setWalletProfile(user,card,{opened:'2026-09-01'},2)
    const reloaded=JSON.parse(JSON.stringify(user))
    expect(profileOf(reloaded,card)).toMatchObject({last4:'0015',memo:'钻石目标',uberTier:'diamond',revision:3})
    expect(profileOf(reloaded,other)).toBeUndefined()
    expect(()=>setWalletProfile(reloaded,card,{uberTier:'blue'},2)).toThrow(/刷新/)
    setWalletProfile(reloaded,card,{uberTier:undefined},3)
    expect(profileOf(reloaded,card)).not.toHaveProperty('uberTier')
    expect(profileOf(reloaded,card)).toMatchObject({memo:'钻石目标',last4:'0015',revision:4})
    expect(JSON.stringify(reloaded.financeAccounts)).toBe(before)
  })

  it('accepts every registered tier for an explicitly selected product and drops it on switching',()=>{
    const user=makeUser()
    const tiers=Object.keys(uberTierNames) as UberTier[]
    expect(uberChargeRates).toEqual({blue:4,gold:6,platinum:8,diamond:12})
    tiers.forEach((uberTier,i)=>{
      setWalletProfile(user,other,{product:'uber',uberTier},i)
      expect(profileOf(user,other)?.uberTier).toBe(uberTier)
    })
    setWalletProfile(user,other,{product:undefined},tiers.length)
    expect(profileOf(user,other)).not.toHaveProperty('uberTier')
    setWalletProfile(user,other,{product:'uber'},tiers.length+1)
    expect(profileOf(user,other)).not.toHaveProperty('uberTier')
  })

  it('rejects unknown tiers and unrelated products before making a change',()=>{
    const user=makeUser(),before=JSON.stringify(user)
    expect(()=>setWalletProfile(user,other,{uberTier:'diamond'},0)).toThrow(/等级/)
    for(const bad of ['other','constructor','toString',42,null]){
      expect(()=>setWalletProfile(user,card,{uberTier:bad as UberTier},0)).toThrow(/等级/)
    }
    expect(JSON.stringify(user)).toBe(before)
  })
})
