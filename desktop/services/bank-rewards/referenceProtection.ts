import type {User} from '../../types';
import type {RewardState} from './types';

export function rewardParent(state:RewardState,module:string,record:{accountId?:string;offerId?:string}) {
  const offerId=module==='rewardDd'?state.accounts.find(a=>a.id===record.accountId)?.offerId:record.offerId;
  const offer=state.offers.find(o=>o.id===offerId);
  if(!offer) throw Error('原奖励账户或活动已移除，请核对归属。');
  return {offerId:offer.id,currency:offer.currency};
}

/** Protect only real (source-key bound) bank receipts; an equal amount or name is not an association. */
export function protectLinkedRewardChanges(bank:User['bankImport'],previous:RewardState|undefined,next:RewardState) {
  const links=bank?.records?.filter(r=>r.rewardReceipt).map(r=>r.rewardReceipt) || [];
  if(!links.length) return;
  const identity=(state?:RewardState)=>{
    const offers=new Map(state?.offers.map(o=>[o.id,o]));
    return new Map((state?.entries||[]).map(e=>[e.id,JSON.stringify([e.userId,e.offerId,e.kind,e.date,e.amountCents,offers.get(e.offerId)?.currency])]));
  };
  const before=identity(previous), after=identity(next);
  if(links.some(link=>before.get(link.entryId)!==after.get(link.entryId)))
    throw Error('活动收益已关联原始银行流水。请先用 unlink-existing-reward 核对并解除关联。');
}
