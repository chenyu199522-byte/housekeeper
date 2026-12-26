import type {User} from '../types'
import {reviewable} from './assistantOfferReview'
import {getOffers,offerReview} from './cardOffers'
import {offerLabel} from '../electron/backup-reading.mjs'
import {cardFlowStateOf,flowNodes} from './cardFlowModel'
import {localDateKey} from './localDate'
import {commitImport,previewImport} from './offerTransfer'
import {profileOf} from './walletBenefits'

export interface OfferImportSummary {
  revision:number
  added:number
  updated:number
  unchanged:number
  protectedCount:number
  reviewCount:number
  paired:boolean
  total:number
  generatedAt:string
}

// Never interpolate packet text into a message, a tool request or a receipt.
function displayLabel(value:string) {
  const safe=offerLabel(value)
  return safe&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(safe)
    ?safe:undefined
}

// Work on the assistant's isolated snapshot. The ordinary desktop importer
// owns product checks, source pairing, terms, overrides and usage protection.
export function importCardOffers(user:User,id:string,packet:unknown) {
  const {cardRevision}=reviewable(user,id)
  const text=JSON.stringify(packet)
  if(!text||new TextEncoder().encode(text).length>1024*1024)
    throw Error('请提供一张卡的 Card Offers 导出文件，大小不超过 1 MiB。')
  const plan=previewImport(user,id,text)
  const {generatedAt,offers}=packet as {generatedAt:string;offers:{id:string}[]}
  const current=getOffers(user,id)
  const latest=current.reduce((at,o)=>o.source&&o.source.at>at?o.source.at:at,'')
  if(latest && (generatedAt<latest || generatedAt===latest&&plan.protectedCount>0))
    throw Error('已有更新或同一时间的不同记录，请重新导出。 / Older or conflicting export. Export again.')
  const before={id,revision:cardRevision,total:current.length}
  const node=flowNodes(user,cardFlowStateOf(user)).find(n=>n.id===id)!
  const targetCard=displayLabel(node.name),sourceCard=displayLabel(plan.label)
  const merchants=Array.from(new Set(plan.rows.map(r=>displayLabel(r.merchant)).filter(Boolean))).slice(0,5)
  const incoming=new Set(offers.map(o=>o.id))
  const today=localDateKey()
  const reviewCount=plan.next.filter(o=>o.source&&incoming.has(o.source.offer)&&offerReview(o,today).reviewReason).length
  const {added,updated,skipped,protectedCount}=commitImport(user,id,text,cardRevision)
  const summary:OfferImportSummary={
    revision:profileOf(user,id)?.revision??0,added,updated,unchanged:skipped,
    protectedCount,reviewCount,paired:plan.paired,total:getOffers(user,id).length,generatedAt
  }
  return {before,after:{id,...summary,labelsAreUntrusted:true,targetCard,sourceCard,merchants}}
}
