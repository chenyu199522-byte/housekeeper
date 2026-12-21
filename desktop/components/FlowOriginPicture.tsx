import React, {useState} from 'react'
import type {User} from '../types'
import type {buildAssetFlow} from '../services/assetFlow'
import type {RewardRow} from '../services/rewardAssets'
import {accountNode,cardFlowStateOf,flowNodes} from '../services/cardFlowModel'
import {profileOf,walletProduct} from '../services/walletBenefits'
import {WalletFace,walletIdentity,type WalletIdentity} from './WalletFace'
import {FinanceArtwork} from './FinanceArtwork'
import {bankMark,financeCardStyle} from './FinanceCardMark'
import {productFaces,walletFaces} from './financeCardArtwork'

const faces={...walletFaces,...productFaces}

// Match the wallet by the original source account. A platform can have a
// different receiving account, which is used for navigation only.
export function flowIdentities(user:User,balances:ReadonlyMap<string,RewardRow>,model:ReturnType<typeof buildAssetFlow>){
 const sources=new Set([...model.incomes,...model.expenses].map(row=>row.accountId))
 const nodes=new Map(flowNodes(user,cardFlowStateOf(user)).map(node=>[node.accountId,node]))
 const result=new Map<string,WalletIdentity>()
 for(const account of user.financeAccounts||[]){
  if(!sources.has(account.id))continue
  const node=nodes.get(account.id)??accountNode(account)
  const product=walletProduct(node,profileOf(user,node.id))
  const identity=walletIdentity(user,node,product,balances.get(account.id))
  result.set(account.id,{...identity,last4:undefined})
 }
 return result
}

function CardPicture({identity}:{identity:WalletIdentity}){
 const {artwork,face,demoKey}=identity
 const [failed,setFailed]=useState<string>()
 if(artwork&&faces[artwork]&&!face.custom&&!face.tone&&!demoKey&&failed!==artwork){
  return <FinanceArtwork slot={'card.'+artwork}>
   <img alt="" draggable={false} src={faces[artwork]} onError={()=>setFailed(artwork)}/>
  </FinanceArtwork>
 }
 return <WalletFace identity={identity} small/>
}

export const FlowOriginPicture=React.memo(function FlowOriginPicture({identity,name}:{identity?:WalletIdentity;name:string}){
 if(identity)return <span className="nf-picture" aria-hidden="true"><CardPicture identity={identity}/></span>
 const mark=bankMark(name)
 const slot=mark.key==='uber'?'income.uber':mark.slot!=='bank.bank'?mark.slot:undefined
 const label=name.trim()
 const initials=label.split(/[.\s-]+/).filter(Boolean).slice(0,2).map(word=>Array.from(word)[0]).join('')
 const short=mark.slot==='bank.fifththird'?'5/3':/^[a-z0-9]{2,4}$/i.test(label)?label:initials.toUpperCase()
 return <span className="nf-picture nf-platform" aria-hidden="true" style={financeCardStyle(mark)}>
  <FinanceArtwork slot={slot}><span>{short||'·'}</span></FinanceArtwork>
 </span>
})
