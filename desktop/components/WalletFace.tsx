import React, {useState} from 'react'
import type {User} from '../types'
import type {FlowNode} from '../services/cardFlowModel'
import {cardDisplayName} from '../services/cardDisplayName'
import {walletDisplayName} from '../services/cardFlowPresentation'
import {FinanceArtwork} from './FinanceArtwork'
import {productPicture} from './issuerCards'
import type {RewardRow} from '../services/rewardAssets'
import type {WalletProduct} from '../services/walletBenefits'
import {assetFaceOwner, readFace} from './asset-metal/Face'
import {faceKeyFor,standaloneKey} from './asset-metal/BoardCard'
import {baseColor,tones} from './asset-metal/Finishes'
import {Metal} from './asset-metal/Metal'
import {CardLast4,nodeLast4} from './asset-metal/CardLast4'
import {bankMark} from './FinanceCardMark'
import {walletPictureFor} from './FinanceWalletPicture'
import {demoRewardFaces} from './demoRewardFaces'
import {rewardVisual} from './RewardVisual'
import './asset-metal/metal.css'
import './wallet-face.css'

// Product-specific labels are display hints only. An account's own name and
// reward plan remain authoritative, including when its artwork is customized.
const accents:Record<string,string>={
  apple:'#715442',sapphire:'#184979',sapphireBusiness:'#244765',amex:'#71512e',x:'#4a5c76',chasedebit:'#763145',
  uber:'#235657',varo:'#523776',current:'#394d78',spruce:'#255743',applecash:'#533473',
  paypal:'#15487b',venmo:'#305584',walmart:'#3d5365'
}
const captions:Record<string,string>={
  x:'消费返现 · 利息',chasedebit:'Chase Debit',uber:'充电返现',applecash:'Daily Cash 转入',
  paypal:'消费返现',venmo:'消费返现',walmart:'Walmart Card'
}
const samples:Record<string,string>={
  amex:'gold',sapphire:'blue',hyatt:'hotel',bonvoy:'marriott',venture:'capital',strata:'citi',
  'demo-spare':'air', 'demo-travel':'blue', 'demo-checking':'uber','demo-gold':'gold',chase:'chasedebit'
}
const clean=(name?:string)=>cardDisplayName(name||'')

export function walletIdentity(user:User,node:FlowNode,product?:WalletProduct,row?:RewardRow){
  const id=node.accountId
  const credit=node.cardType==='信用卡'||(!node.cardType&&
    (product?.type??user.financeAccounts?.find(a=>a.id===id)?.accountType)==='credit')
  const source=id?user.financeAccounts?.find(a=>a.id===id)?.originalWalletCardId:undefined
  const face=readFace(assetFaceOwner(user.id),id?faceKeyFor(id,source):standaloneKey(node.id))
  const original=clean(walletDisplayName(node,product?.key))||clean(row?.name)||product?.short||'银行卡'
  const bank=bankMark(product?.name||original).key
  const productKey=product?.key || (credit?(row?.auto==='MR'?'amex':row?.auto==='UR'?'sapphire':undefined):undefined)
  const key=productKey || (!credit&&bank==='walmartcard'?'walmart':'')
  const artwork=productPicture(node.name,credit,product?.key) || productPicture(original,credit,key) || walletPictureFor(bank,credit?'credit':'debit')
  const sample=id&&window.katanos?.demoMode&&id.startsWith('demo-')?id.replace(/^demo-preview-/,''):''
  const demoKey=sample?(samples[key]||key||samples[sample]||sample):''
  const tone=face.tone??baseColor({name:product?.name||original,credit,reward:row})
  const accent=face.tone?tones[tone][2]:accents[key]||tones[tone][2]
  const alias=clean(face.alias)
  const name=alias||(
    key==='chasedebit'&&/^(大通|chase(?: debit(?: card)?)?)$/i.test(original)?'Chase':
    key==='uber'&&/^uber pro card$/i.test(original)?'Uber Pro':
    key==='x'&&/^xmoney$/i.test(original)?'X Money':
    key==='walmart'&&/^walmart card$/i.test(original)?'Walmart':original)
  const meta=id?user.rewardAssets?.accounts.find(a=>a.accountId===id):undefined
  const identity=row?rewardVisual(row,meta):undefined
  const plan=clean(meta?.program)||product?.plan||
    (identity?.program!=='银行积分'||(credit&&row?.unit)?clean(identity?.program):'')
  const sub=clean(meta?.program)||captions[key]||plan.replace(/[®™]$/,'')||
    clean(node.cardType)||(credit?'信用卡':'借记卡与钱包')
  const title=alias||product?.name||clean(row?.name)||original
  const issuer=sample&&identity?.card&&identity.card!==title?clean(identity.card):original!==title?original:product?.bank
  return {credit,face,tone,accent,artwork,demoKey,name,sub,title,issuer,plan,original,last4:nodeLast4(user,node.id)}
}
export type WalletIdentity=ReturnType<typeof walletIdentity>

export function WalletFace({identity,small=false}:{identity:WalletIdentity;small?:boolean}){
  const {face,artwork,demoKey,credit,name,tone}=identity
  const [failed,setFailed]=useState<string[]>([])
  const image=[face.custom, !artwork&&demoKey&&demoRewardFaces[demoKey]].find(src=>src&&!failed.includes(src))
  const background=image&&image===face.custom&&!credit&&face.placement==='edge'
  return <span className="aw-picture" aria-hidden={small||!identity.last4?true:undefined}>
    <span className="wallet-face" data-small={small||undefined}
      onErrorCapture={image?()=>setFailed(prev=>[...prev,image]):undefined}>
      {image&&!background?<img alt="" draggable={false} src={image}/>:
        <FinanceArtwork slot={!image&&!face.tone&&artwork?'card.'+artwork:undefined}>
          <Metal name={name} theme={tone} credit={credit} image={background?image:undefined}/>
        </FinanceArtwork>}
      <CardLast4 value={identity.last4}/>
    </span>
  </span>
}
