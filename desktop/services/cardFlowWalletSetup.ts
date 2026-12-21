import type { User } from '../types';
import { accountNode, walletFlowTemplates, type CardFlowState, type FlowNode, type FlowStage } from './cardFlowModel';

type Spec = {key:string; name:string; match:RegExp; stage:FlowStage; color:string};
const banks: Spec[] = [
  {key:'chase',name:'大通',match:/^(?:chase(?: checking)?|大通(?:银行)?)$/i,stage:'bank',color:'#d38d96'},
  {key:'pnc',name:'PNC',match:/^pnc(?: bank| checking)?$/i,stage:'bank',color:'#df9a65'},
  {key:'citi',name:'花旗',match:/^(?:citi(?:bank| checking)?|花旗(?:银行)?)$/i,stage:'bank',color:'#82bcd9'},
  {key:'us-bank',name:'US BANK',match:/^(?:u\.?s\.?\s*bank(?: checking)?|美国合众银行)$/i,stage:'bank',color:'#9bace0'},
];
const current:Spec = {key:'current',name:'Current',match:/^current(?:\s+(?:debit(?:\s+card)?|checking|card))?$/i,stage:'off',color:'#c88fae'};
const requested = new Set(['current','paypal','venmo','onepay','moneycard']);

function unique<T>(items:T[],name:string):T|undefined {
  if(items.length>1) throw new Error('有多个账户或节点符合「'+name+'」，请先核对名称。');
  return items[0];
}
function unusedId(prefix:string,used:Set<string>) {
  let id=prefix;
  for(let index=2;used.has(id);index++) id=prefix+'-'+index;
  used.add(id);
  return id;
}

/** Operates on the assistant batch's isolated snapshot, once for preview and again for commit. */
export function setupWalletFlow(user:User,openingDate:string) {
  const accounts=user.financeAccounts ||= [];
  const state:CardFlowState=user.cardFlow ||= {nodes:[],edges:[],records:[],hiddenAccountIds:[]};
  const accountIds=new Set(accounts.map(a=>a.id));
  const nodeIds=new Set([...state.nodes.map(n=>n.id),...state.records.flatMap(r=>[r.from,r.to,r.merchantId||''])]);
  const selected=new Map<string,FlowNode>();
  const replacements=new Map<string,string>();
  const created:string[]=[];
  const reused:string[]=[];
  for(const spec of [...banks,...walletFlowTemplates,current]) {
    const isCard=requested.has(spec.key);
    const matches=accounts.filter(a=>!a.deleted && spec.stage!=='merchant' && spec.key!=='check' && spec.match.test(a.name.trim()));
    let asset=unique(matches.filter(a=>a.accountType!=='credit' && (isCard || a.active!==false)),spec.name);
    if(isCard) {
      if(!asset) {
        if(matches.length) throw new Error('「'+spec.name+'」已用于其他账户类型，请先核对。');
        asset={id:unusedId('wallet-debit:'+spec.key,accountIds), name:spec.name, accountType:'debit',active:true,
          openingDate,openingBalanceKnown:false,openingBalanceCents:0,inFoldedGroup:true};
        accounts.push(asset);created.push(asset.name);
      } else {
        asset.accountType='debit';asset.inFoldedGroup=true;asset.active=true;
        reused.push(asset.name);
      }
    }
    const previous=asset && state.nodes.find(n=>n.id==='account:'+asset.id);
    const placeholder=unique(state.nodes.filter(n=>!n.accountId && spec.match.test(n.name.trim())),spec.name);
    let node:FlowNode;
    if(asset) {
      const original=accountNode(asset);
      node={...original,...placeholder,...previous,id:original.id,accountId:asset.id};
      if(placeholder) replacements.set(placeholder.id,node.id);
      if(isCard) {
        node.cardType='借记卡';node.inLibrary=true;node.active=true;
        state.hiddenAccountIds=state.hiddenAccountIds.filter(id=>id!==asset.id);
      }
      // Leave custom names, fees and styles intact. The library formats standard provider aliases for display.
      if(!previous && !placeholder) node.color=spec.color;
    } else {
      node=placeholder || {id:unusedId('wallet-flow:'+spec.key,nodeIds),name:spec.name,cardType:'',color:spec.color,stage:spec.stage,active:true,inLibrary:false};
    }
    node={...node,stage:spec.key==='current' && previous ? previous.stage : spec.stage};
    if(!node.cadence && spec.stage==='wallet') node.cadence=spec.key==='x'?'daily':'monthly';
    state.nodes=state.nodes.filter(n=>n.id!==node.id && n.id!==placeholder?.id);
    state.nodes.push(node);selected.set(spec.key,node);
  }
  const mapped=(id:string)=>replacements.get(id)??id;
  if(replacements.size) {
    if(state.libraryArchivedIds) state.libraryArchivedIds=[...new Set(state.libraryArchivedIds.map(mapped))];
    if(state.payoutAccountNodeIds) state.payoutAccountNodeIds=[...new Set(state.payoutAccountNodeIds.map(mapped))];
    if(state.disabledPayoutChannels) state.disabledPayoutChannels=state.disabledPayoutChannels.map(e=>({from:mapped(e.from),to:mapped(e.to)}));
    state.edges=state.edges.map(edge=>({from:mapped(edge.from),to:mapped(edge.to)}));
    state.records=state.records.map(row=>{
      const out={...row,from:mapped(row.from),to:mapped(row.to)};
      if(row.merchantId) out.merchantId=mapped(row.merchantId);
      if(row.bankEvidence) {
        out.bankEvidence={...row.bankEvidence};
        if(row.bankEvidence.from) out.bankEvidence.from=mapped(row.bankEvidence.from);
        if(row.bankEvidence.to) out.bankEvidence.to=mapped(row.bankEvidence.to);
      }
      return out;
    });
  }
  const edges=new Map(state.edges.map(edge=>[JSON.stringify([edge.from,edge.to]),edge]));
  function connect(source:string,target:string) {
    const from=selected.get(source)!,to=selected.get(target)!;
    const key=JSON.stringify([from.id,to.id]);
    if(!state.disabledPayoutChannels?.some(e=>e.from===from.id&&e.to===to.id) && !edges.has(key)) edges.set(key,{from:from.id,to:to.id});
  }
  for(const wallet of ['x','paypal','venmo']) {
    for(const bank of banks) connect(bank.key,wallet);
    connect(wallet,'walmart');
  }
  for(const channel of ['onepay','moneycard','check']) connect('walmart',channel);
  for(const channel of ['onepay','moneycard']) connect(channel,'x');
  for(const bank of banks) connect('check',bank.key);
  state.edges=[...edges.values()];
  state.templateAdded=true;state.templateCadences=true;
  return {created,reused};
}
