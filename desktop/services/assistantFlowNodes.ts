import type {User} from '../types';
import {walletQueue,profileOf} from './walletBenefits';
import {resolveNewCardType,isBusinessSapphire} from './walletCardType';
import {cardFlowStateOf,flowCanLink,readCardFlow,saveFlowNode,setFlowNodeRelations,setLibraryArchived,setMerchantPayoutChannel,type ArchivedFlowNode,type FlowNode} from './cardFlow';

type Input = Partial<Omit<FlowNode,'id'|'accountId'>> & {archived?:boolean;reason?:string;side?:'incoming'|'outgoing';nodeIds?:string[];channelId?:string;enabled?:boolean};

export function readableFlowNodes(user:User) {
  const {nodes,edges,libraryArchivedIds}=readCardFlow(user);
  const archived=new Set(libraryArchivedIds),deleted=new Set(user.cardFlow?.libraryDeletedIds);
  const pending=new Set(walletQueue(user,nodes).pending.map(n=>n.id));
  return nodes.map(node=>({...node,...(pending.has(node.id)?{walletLinkPending:true}:{}),libraryArchived:archived.has(node.id),libraryDeleted:deleted.has(node.id),
    ...(node.stage==='merchant'?{disabledPayoutChannels:(user.cardFlow?.disabledPayoutChannels||[]).filter(e=>e.from===node.id).map(e=>e.to)}:{}),
    incoming:edges.filter(e=>e.to===node.id).map(e=>e.from),
    outgoing:edges.filter(e=>e.from===node.id).map(e=>e.to)}));
}

export function readableArchivedNode(item:ArchivedFlowNode) {
  return {...item.node,archivedOn:item.archivedOn,reason:item.reason,
    incoming:item.edges.filter(e=>e.to===item.id).map(e=>e.from),
    outgoing:item.edges.filter(e=>e.from===item.id).map(e=>e.to)};
}

export function updateFlowNode(user:User,id:string,action:string,data:Input,timestamp:string) {
  const state=cardFlowStateOf(user);
  const live=readCardFlow(user);
  const node=live.nodes.find(n=>n.id===id);
  const archived=state.archivedNodes?.find(n=>n.id===id);
  const before=node?readableFlowNodes(user).find(n=>n.id===id):archived?readableArchivedNode(archived):undefined;
  if(action==='setLibraryArchived') {
    if(typeof data.archived!=='boolean') throw new Error('请明确指定卡夹归档状态。');
    if(!setLibraryArchived(state,user,id,data.archived)) return {before,after:before,cardFlow:state,changed:false};
  } else if(action==='restore') {
    if(!archived || node || state.nodes.some(n=>n.id===id)) throw new Error('该节点没有可恢复的归档，或原 ID 已被占用。');
    const {accountId}=archived.node;
    if(accountId && (!state.hiddenAccountIds.includes(accountId) || !user.financeAccounts?.some(a=>!a.deleted&&a.id===accountId)))
      throw new Error('原资产账户已移除或归属已变更，无法恢复节点。');
    if(accountId) state.hiddenAccountIds=state.hiddenAccountIds.filter(a=>a!==accountId);
    if(archived.override) state.nodes=[...state.nodes,archived.override];
    const nodes=new Map(readCardFlow({...user,cardFlow:state}).nodes.map(n=>[n.id,n]));
    if(!nodes.has(id)) throw new Error('原资产节点已无法定位。');
    for(const edge of archived.edges) {
      const from=nodes.get(edge.from),to=nodes.get(edge.to);
      if(!from || !to || !flowCanLink(from,to)) throw new Error('原连接的另一端已归档、移除或变更流程层。请先恢复关联节点。');
    }
    state.edges=[...state.edges,...archived.edges.filter(e=>!state.edges.some(p=>e.from===p.from&&e.to===p.to))];
    state.archivedNodes=state.archivedNodes.filter(n=>n.id!==id);
  } else if(action==='archive') {
    if(!node || archived) throw new Error('找不到待归档的活动节点。');
    // Capture only edges valid before the operation; unrelated legacy edges stay intact.
    const edges=state.edges.filter(e=>e.from===id||e.to===id);
    if(edges.length!==live.edges.filter(e=>e.from===id||e.to===id).length)
      throw new Error('节点含有已失效的历史连接，请先核对原连接。');
    state.archivedNodes=[...(state.archivedNodes||[]),{id,node,override:state.nodes.find(n=>n.id===id),edges,reason:data.reason!,archivedOn:timestamp}];
    state.nodes=state.nodes.filter(n=>n.id!==id);
    state.edges=state.edges.filter(e=>e.from!==id&&e.to!==id);
    if(node.accountId) state.hiddenAccountIds=[...state.hiddenAccountIds,node.accountId];
  } else if(action==='setPayoutChannel') {
    if(!data.channelId || typeof data.enabled!=='boolean') throw new Error('请提供精确渠道 ID 和启用状态。');
    setMerchantPayoutChannel(state,user,id,data.channelId,data.enabled);
  } else if(action==='setLinks') {
    if(!node || !data.side || !data.nodeIds) throw new Error('请提供活动节点和明确方向的完整目标 ID。');
    // Setting edges must not materialize derived account nodes or freeze their display attributes.
    setFlowNodeRelations(state,user,id,data.side,data.nodeIds);
  } else if(action==='create' || action==='update') {
    if(archived) throw new Error('此节点已归档，请先恢复。');
    if(action==='create'&&node) throw new Error('此节点 ID 已存在。');
    if(action==='update'&&!node) throw new Error('找不到要修改的节点。');
    if(!node && (id.startsWith('account:') || state.records.some(r=>r.from===id||r.to===id||r.merchantId===id) ||
      state.archivedGroups?.some(g=>g.records.some(r=>r.from===id||r.to===id||r.merchantId===id))))
      throw new Error('节点 ID 属于资产账户或已存在于历史流水，不能创建。');
    const next={cardType:'',active:true,color:'#81a7ba',stage:'off' as const,...node,...data,id};
    if(!next.name) throw new Error('请填写节点名称。');
    if(node&&(next.name!==node.name||next.cardType!==node.cardType)&&next.inLibrary!==false&&
       next.stage!=='merchant'&&next.stage!=='channel'){
      const product=profileOf(user,id)?.product;
      if(isBusinessSapphire(next.name)||product==='sapphireBusiness')
        next.cardType=resolveNewCardType(next.name,next.cardType,product)||next.cardType;
    }
    if(node && next.stage!==node.stage && live.edges.some(e=>e.from===id||e.to===id))
      throw new Error('此节点仍有流程连接，请先用 setLinks 明确调整连接再换层。');
    saveFlowNode(state,user,next as FlowNode);
  } else throw new Error('不支持此节点操作。');
  const nextUser={...user,cardFlow:state};
  const after=action==='archive'?readableArchivedNode(state.archivedNodes.find(n=>n.id===id)!):readableFlowNodes(nextUser).find(n=>n.id===id);
  return {before,after,cardFlow:state,changed:true};
}
