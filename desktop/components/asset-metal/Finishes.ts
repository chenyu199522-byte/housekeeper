import type React from 'react'
import {bankMark} from '../FinanceCardMark'
import type {AssetCard} from '../../services/assetOverview'
export const tones={
 gold:['香槟金','#d8bd83','#987334','#443220','#ffdc97'],
 steel:['钛银','#94a2b3','#4a596b','#232e3d','#b2cfdf'],
 navy:['深海蓝','#5d8bc1','#264f89','#152743','#88bafd'],
 carbon:['石墨黑','#747982','#373a41','#181b22','#a7b3c3'],
 iris:['紫晶','#a389ba','#594e87','#29263e','#c4a0ec'],
 mist:['冰川蓝','#84acc2','#486e82','#213947','#9dd3ec'],
 pine:['松石绿','#6ca797','#295a55','#122e30','#70dfc0'],
 wine:['石榴红','#bd858a','#7c4351','#371e30','#eca3b2'],
 brass:['古铜金','#c7a681','#896644','#44332b','#f6c58d']
}

export type Tone=keyof typeof tones
const finishes: Record<string,Tone> = {
 x:'steel',chase:'navy',uber:'carbon',varo:'iris',current:'mist',spruce:'pine',apple:'wine',
 paypal:'navy',venmo:'iris',onepay:'mist',walmartcard:'brass',wellsfargo:'wine',citi:'mist'
}
export function baseColor(c:Pick<AssetCard,'name'|'credit'> & Partial<Pick<AssetCard,'reward'>>):Tone{
 const issuer=bankMark(c.name).key
 if(c.credit){
  if(c.reward?.auto==='MR'||/amex|american express|运通/i.test(c.name))return 'gold'
  if(c.reward?.auto==='UR')return 'navy'
  if(issuer==='apple')return 'brass'
 }
 return finishes[issuer] || (c.credit?'carbon':'steel')
}
export function surface(tone:Tone,original:Tone,hasImage:boolean){
 const [,hi,mid,low,accent]=tones[tone]
 return {'--cm-hi':hi,'--cm-mid':mid,'--cm-low':low,'--light':accent,'--ground':low,
  '--cm-tint':hasImage||tone===original?0:1,
  '--cm-shade':tone==='carbon'?.49:tone==='steel'?.1:.18} as React.CSSProperties
}
