import type {User} from '../../types';
import type {RewardState} from './types';
import {validRewardAllocation} from '../bankRewardReceipts';

export function rewardParent(state:RewardState,module:string,record:{accountId?:string;offerId?:string}) {
  const offerId=module==='rewardDd'?state.accounts.find(a=>a.id===record.accountId)?.offerId:record.offerId;
  const offer=state.offers.find(o=>o.id===offerId);
  if(!offer) throw Error('原奖励账户或活动已移除，请核对归属。');
  return {offerId:offer.id,currency:offer.currency};
}

/** Protect only real (source-key bound) bank receipts; an equal amount or name is not an association. */
export function protectLinkedRewardChanges(bank:User['bankImport'],previous:RewardState|undefined,next:RewardState) {
  for(const r of bank?.records||[]){
    if(r.rewardReceipt?.allocation&&!validRewardAllocation(r.rewardReceipt,next,next.userId,r.key))
      throw Error('请先解除对应的银行到账关联。');
  }
  for(const account of previous?.accounts||[])if(account.payoutTransactionId){
    const current=next.accounts.find(a=>a.id===account.id);
    if(current?.payoutTransactionId!==account.payoutTransactionId||account.bonusReceivedOn!==current.bonusReceivedOn||
       account.bonusReceivedCents!==current.bonusReceivedCents)throw Error('请先核对已关联的银行奖励。');
  }
  for(const entry of previous?.entries||[])if(entry.payoutTransactionId){
    const current=next.entries?.find(e=>e.id===entry.id);
    if(current?.payoutTransactionId!==entry.payoutTransactionId||entry.date!==current.date||
       entry.amountCents!==current.amountCents||entry.kind!==current.kind)throw Error('请先核对已关联的活动收益。');
  }
  const links=bank?.records?.filter(r=>r.rewardReceipt).map(r=>r.rewardReceipt) || [];
  if(!links.length) return;
  const identity=(state?:RewardState)=>{
    const offers=new Map(state?.offers.map(o=>[o.id,o]));
    return new Map((state?.entries||[]).map(e=>[e.id,JSON.stringify([e.userId,e.offerId,e.kind,e.date,e.amountCents,offers.get(e.offerId)?.currency])]));
  };
  const before=identity(previous), after=identity(next);
  if(links.some(link=>!link.allocation&&before.get(link.entryId)!==after.get(link.entryId)))
    throw Error('活动收益已关联原始银行流水。请先用 unlink-existing-reward 核对并解除关联。');
}
