import type {User} from '../types';
import {cardFlowStateOf,profileNodeId,readCardFlow,flowCanLink,type FlowEdge,type FlowNode} from './cardFlowModel';
import {profileOf,walletProduct,walletQueue} from './walletBenefits';

export interface WalletDecision {accountId:string; ownerConfirmed:true; reason:string; expectedRevision?:number}
export function compatibleWalletCard(user:User,card:FlowNode,bank:FlowNode) {
  if(!bank.accountId||card.accountId||card.cardType!==bank.cardType||!card.active||!bank.active)return false;
  const known=walletProduct(bank),product=walletProduct(card,profileOf(user,card.id));
  return !known||!product||known.key===product.key;
}

// Change only the wallet graph. The financial account and bank binding are
// already authoritative. The caller commits the entire change in one write.
export function decideWalletAccount(user:User,id:string,action:'linkWalletAccount'|'confirmWalletCard',data:WalletDecision) {
  if(data.ownerConfirmed!==true||!data.reason?.trim()||!data.accountId)throw Error('请先确认卡片与账户。');
  const state=cardFlowStateOf(user);
  const {nodes}=readCardFlow(user);
  const bankId=profileNodeId(data.accountId);
  const {pending,standalone}=walletQueue(user,nodes);
  const target=pending.filter(n=>n.id===bankId&&n.accountId===data.accountId);
  const account=user.financeAccounts?.filter(a=>a.id===data.accountId&&!a.deleted);
  if(target.length!==1||account?.length!==1||!account[0].bankSynced||account[0].active===false||
    !user.bankImport?.bindings.some(b=>b.accountId===data.accountId))
    throw Error('银行账户已处理、未绑定或不属于当前资料。请刷新后核对。');
  const bank=target[0];
  const confirmed=[...(state.walletConfirmedAccountIds||[]),data.accountId];
  if(action==='confirmWalletCard'){
    if(id!==bankId)throw Error('卡片与银行账户不匹配。');
    user.cardFlow={...state,walletConfirmedAccountIds:confirmed};
    return {before:{nodeId:id,pending:true},after:{nodeId:id,accountId:data.accountId,pending:false}};
  }
  const from=standalone.filter(n=>n.id===id);
  if(id.startsWith('account:')||from.length!==1||!compatibleWalletCard(user,from[0],bank))
    throw Error('请确认同类型的原卡片和银行账户，不能跨卡或跨产品合并。');
  const profile=profileOf(user,id);
  const revision=profile?.revision??0;
  if(!Number.isSafeInteger(data.expectedRevision)||data.expectedRevision!==revision||
     (state.walletProfiles?.filter(p=>p.nodeId===id).length||0)>1)
    throw Error('原卡资料已变化，请重新核对。');
  if(profileOf(user,bankId)||state.nodes.some(n=>n.id===bankId))
    throw Error('银行端已有独立卡片资料，不能覆盖。');
  const ref=(e:FlowEdge)=>e.from===id||e.to===id;
  const references=(r:FlowEdge & {merchantId?:string})=>ref(r)||r.merchantId===id;
  if(state.records.some(references)||state.archivedGroups?.some(g=>g.records.some(references))||
     state.archivedNodes?.some(n=>n.edges.some(ref))||state.payoutAccountNodeIds?.includes(id)||
     state.disabledPayoutChannels?.some(ref))
    throw Error('原卡包含历史流程或渠道登记，请先核对，不自动改写历史。');
  const linked:FlowNode={...from[0],id:bankId,accountId:data.accountId,inLibrary:true};
  const live=new Map(nodes.map(n=>[n.id,n]));
  live.set(bankId,linked);
  const edges=state.edges.map(e=>!ref(e)?e:{...e,from:e.from===id?bankId:e.from,to:e.to===id?bankId:e.to});
  for(const e of edges.filter(e=>e.from===bankId||e.to===bankId)){
    const a=live.get(e.from),b=live.get(e.to);
    if(!a||!b||!flowCanLink(a,b)||edges.filter(x=>x.from===e.from&&x.to===e.to).length!==1)
      throw Error('已有流程连线冲突，未合并。');
  }
  const next={...profile,nodeId:bankId,revision:revision+1};
  user.cardFlow={...state,walletConfirmedAccountIds:confirmed,nodes:state.nodes.map(n=>n.id===id?linked:n),edges,
    walletProfiles:profile?state.walletProfiles!.map(p=>p.nodeId===id?next:p):[...(state.walletProfiles||[]),next]};
  const same={name:linked.name,product:profile?.product,opened:profile?.opened,usageCount:profile?.usage?.length||0};
  return {before:{...same,nodeId:id,revision},after:{...same,nodeId:bankId,accountId:data.accountId,revision:revision+1}};
}

