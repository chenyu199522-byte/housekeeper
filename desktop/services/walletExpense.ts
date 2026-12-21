import type {FinanceAssetAccount,Transaction,User} from '../types';
import {assertCardNamePrivate} from './cardDisplayName';
import {cardFlowStateOf,flowNodes,profileNodeId,type FlowEdge,type FlowRecord} from './cardFlowModel';
import {plannerBook} from './cardPlanner';
import {profileOf,walletQueue} from './walletBenefits';
import {validDate,localDateKey} from './localDate';

import {walletCardNameKey} from './walletCardType';

/** A same-day/amount match requires review. It cannot prove two purchases are identical. */
export function bankExpenseGuard(user:User,ledger:readonly Transaction[]) {
  const posted=new Set<string>(),pending=new Set<string>(),linked=new Set<string>();
  const key=(id:string,date:string,cents:number)=>JSON.stringify([id,date.slice(0,10),cents]);
  const index=(t:Transaction)=>{
    if(t.userId!==user.id||t.type!=='expense')return;
    for(const line of t.statementLines??[]) posted.add(key(line.accountId,line.date,line.amountCents));
    if(!t.assetAccountId||!(t.sourceType==='statement_import'||t.statementLines?.length||linked.has(t.id)))return;
    for(const day of [t.date,t.assetDate]) if(day) posted.add(key(t.assetAccountId,day,Math.round(t.amount*100)));
  };
  const bindings=new Map<string,string|null>();
  for(const b of user.bankImport?.bindings??[]) bindings.set(b.sourceAccountId,bindings.has(b.sourceAccountId)?null:b.accountId);
  for(const r of user.bankImport?.records??[]) {
    if(r.state==='ignored'||r.state==='replaced')continue;
    const s=r.source;
    const id=bindings.get(s.accountId);
    if(id&&s.kind==='expense'&&s.direction==='outflow'&&!r.transferId&&!r.internalPair){
      const set=s.pending||r.state==='pending'?pending:posted;
      for(const day of [s.date,s.postedDate]) if(day)set.add(key(id,day,s.cents));
    }
    if(r.transactionId) linked.add(r.transactionId);
    if(r.payoutGroup?.feeId) linked.add(r.payoutGroup.feeId);
    if(r.applied) {linked.add(r.applied.id);index(r.applied);}
  }
  for(const t of ledger) index(t);
  return (t:Transaction)=>{
    let hold=false;
    for(const day of [t.date,t.assetDate]) if(day&&t.assetAccountId) {
      const id=key(t.assetAccountId,day,Math.round(t.amount*100));
      if(posted.has(id)) throw Error('该卡已有同日同额的银行流水。请先核对交易或银行分笔，未自动合并，未新增消费。');
      if(pending.has(id))hold=true;
    }
    return hold;
  };
}

export function currentWalletCardId(user:User,requested:string) {
  const linked=user.financeAccounts?.filter(a=>a.originalWalletCardId===requested)??[];
  if (!linked.length) return requested;
  if (linked.length!==1 || user.cardFlow?.nodes.some(n=>n.id===requested))
    throw Error('卡片原 ID 对应多条记录，请先核对。');
  return profileNodeId(linked[0].id);
}

/**
 * Runs against a private draft only. Resolve the exact wallet card, never guess
 * by name. First spend adds a manual ledger and re-keys the same wallet card in
 * that draft so the expense, card references and history commit or undo together.
 */
export function resolveWalletExpense(user:User,walletCardId:string,date:string,newAccountId:string) {
  if (!validDate(date)||date>localDateKey()) throw Error('请提供已发生的实际消费日期。');
  const state=cardFlowStateOf(user),nodes=flowNodes(user,state);
  const id=currentWalletCardId(user,walletCardId);
  const matches=nodes.filter(n=>n.id===id),card=matches[0];
  if(matches.length!==1||!card.active||card.inLibrary===false||state.libraryArchivedIds?.includes(id)||
    state.libraryDeletedIds?.includes(id)||state.archivedNodes?.some(n=>n.id===id)||
    walletQueue(user,nodes).pending.some(n=>n.id===id))
    throw Error('未找到唯一可用的付款卡，请核对卡夹中的原 ID、归档和银行关联状态。');
  const {name,cardType}=card;
  const accountType=cardType==='信用卡'?'credit':cardType==='借记卡'?'debit':null;
  if(!accountType || !card.accountId&&(card.stage==='merchant'||card.stage==='channel'))
    throw Error('请选择明确的信用卡或借记卡，不能使用商户、渠道或其他流程节点。');
  const profile=profileOf(user,id);
  const plan=user.financeModules?.planner,book=plannerBook(plan?.data);
  const fileId=card.accountId||'node:'+id;
  const files=book.profiles.filter(p=>p.id===fileId||p.nodeId===id);
  if(files.length>1||files.some(f=>f.id!==fileId||f.nodeId!==id)||(state.walletProfiles?.filter(p=>p.nodeId===id).length??0)>1)
    throw Error('原卡资料有冲突，请先核对。');
  const opened=profile?.opened||files[0]?.history.find(h=>h.kind==='open')?.date;
  const closed=files[0]?.history.find(h=>h.kind==='close')?.date;
  if(opened&&date<opened||closed&&date>closed) throw Error('请核对消费日期与该卡的开卡或关卡日期。');
  const accounts=user.financeAccounts??[];
  if(card.accountId) {
    const found=accounts.filter(a=>a.id===card.accountId),a=found[0];
    if(found.length!==1||a.deleted||!a.active||a.accountType!==accountType||profileNodeId(a.id)!==id)
      throw Error('付款卡与账户不一致或已停用，请先核对。');
    // A late entry can predate the first manual movement. Do not change
    // a user-entered or bank-sourced opening balance or invent an open date.
    if(date<a.openingDate && a.originalWalletCardId && a.openingBalanceKnown===false &&
       !a.bankSynced && !user.bankImport?.bindings?.some(b=>b.accountId===a.id)) a.openingDate=date;
    return {accountId:a.id,nodeId:id,created:false,name,cardType};
  }

  const next=profileNodeId(newAccountId);
  if(id.startsWith('account:')||!newAccountId||next.length>180||state.nodes.filter(n=>n.id===id).length!==1||
    state.hiddenAccountIds.includes(newAccountId)||state.libraryArchivedIds?.includes(next)||state.libraryDeletedIds?.includes(next)||
    state.archivedNodes?.some(n=>n.id===next)||state.walletProfiles?.some(p=>p.nodeId===next)||
    state.nodes.some(n=>n.id===next||n.accountId===newAccountId)||accounts.some(a=>a.id===newAccountId)||
    book.profiles.some(p=>p.nodeId===next||p.id===newAccountId)||user.bankImport?.bindings?.some(b=>b.accountId===newAccountId))
    throw Error('新账本 ID 或卡片资料有冲突，未记账。');
  assertCardNamePrivate(name);
  if(!name.trim()||accounts.some(a=>!a.deleted&&walletCardNameKey(a.name)===walletCardNameKey(name)))
    throw Error('已有同名账户或名称无效。请核对是否为同一张卡，不能自动合并。');

  const account:FinanceAssetAccount={
    id:newAccountId,originalWalletCardId:id,name,accountType,active:true,
    openingDate:date,openingBalanceCents:0,openingBalanceKnown:false,
    ...(accountType==='credit'&&profile?.due?{repaymentDay:profile.due}:{}),
    ...(accountType==='credit'&&profile?.limitCents!=null?{creditLimitCents:profile.limitCents}:{}),
  };
  const map=(v:string)=>v===id?next:v;
  const edge=(e:FlowEdge)=>({...e,from:map(e.from),to:map(e.to)});
  const movement=(r:FlowRecord):FlowRecord=>({
    ...r,...edge(r),...(r.merchantId===id?{merchantId:next}:{}),
    ...(r.bankEvidence?{bankEvidence:{...r.bankEvidence,
      ...(r.bankEvidence.from===id?{from:next}:{}),...(r.bankEvidence.to===id?{to:next}:{})}}:{}),
  });
  state.nodes=state.nodes.map(n=>n.id===id?{...n,id:next,accountId:newAccountId,cardType}:n);
  if(state.walletProfiles) state.walletProfiles=state.walletProfiles.map(p=>p.nodeId===id?
    {...p,nodeId:next,revision:(p.revision??0)+1}:p);
  state.edges=state.edges.map(edge);
  state.records=state.records.map(movement);
  if(state.disabledPayoutChannels) state.disabledPayoutChannels=state.disabledPayoutChannels.map(edge);
  if(state.payoutAccountNodeIds) state.payoutAccountNodeIds=state.payoutAccountNodeIds.map(map);
  if(state.archivedGroups) state.archivedGroups=state.archivedGroups.map(g=>({...g,records:g.records.map(movement)}));
  if(state.archivedNodes) state.archivedNodes=state.archivedNodes.map(n=>({...n,edges:n.edges.map(edge)}));
  if(plan&&(files.length||book.skip524.includes(fileId))) {
    const data={...plan.data as object,
      profiles:book.profiles.map(f=>f.id===fileId?{...f,id:newAccountId,nodeId:next}:f),
      skip524:book.skip524.map(key=>key===fileId?newAccountId:key)};
    user.financeModules={...user.financeModules,planner:{data,revision:plan.revision+1}};
  }
  user.cardFlow=state;
  user.financeAccounts=[...accounts,account];
  return {accountId:newAccountId,nodeId:next,created:true,name,cardType};
}
