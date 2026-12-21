import type { Transaction, User } from '../types';
import { currentFinanceUser, financeChanged, profileEntries, readCollection } from './financeCatalog';
import { bankActivityMatchesParts, readPostedFlowActivity } from './cardFlowActivity';
import {
  cardFlowStateOf, flowCanLink, flowNodes, isPayoutChannel, profileNodeId, sameEdge,
  setLibraryArchived, setMerchantPayoutChannel, templateCadence, walletFlowTemplates,
} from './cardFlowModel';
import type {
  CardFlowState, FlowActivityPurpose, FlowEdge, FlowMovementInput, FlowNode, FlowRecord, FlowRelations, FlowSnapshot, FlowStage,
} from './cardFlowModel';
import { financeWrite } from './financeWriteQueue';
import { assertCardNamePrivate } from './cardDisplayName';
import { classifyIncome } from './financeIncome';
import { isInstantPayoutFeeCategory } from './financeCategories';
import { storageSetBatch } from './storage';
import { db } from './db';
import { localDateKey as localToday, validDate } from './localDate';

export {
  accountNode, cardFlowStateOf, flowCanLink, isPayoutChannel, isPayoutChannelEligible,
  readCardFlow, setLibraryArchived, setMerchantPayoutChannel, walletFlowTemplates,
} from './cardFlowModel';
export type {
  ArchivedFlowNode, CardFlowState, FlowCadence, FlowEdge, FlowMovementInput, FlowNode, FlowRecord,
  FlowRelations, FlowSnapshot, FlowStage,
} from './cardFlowModel';

/** In a split posting only the cents actually credited to a participating account count. */
export function readCardFlowTotals(user: User, transactions: readonly Transaction[], start: string, end: string) {
  const accounts = new Set(flowNodes(user, cardFlowStateOf(user)).filter(n => n.stage !== 'off' && n.accountId).map(n => n.accountId!));
  const totals = {cashbackCents: 0, rewardCents: 0, feeCents: 0};
  const feeCategories = new Set(['手续费','银行手续费','转账手续费','资金流手续费','fee','fees','bank-fee','transfer-fee']);
  for (const tx of transactions) {
    if (tx.userId !== user.id || 'bankSpendingStatus' in tx) continue;
    let bucket: keyof typeof totals;
    if (tx.type === 'income') {
      const type = classifyIncome(tx).incomeType;
      if (type === 'cashback') bucket = 'cashbackCents';
      else if (type === 'promotion' || type === 'bank_reward') bucket = 'rewardCents';
      else continue;
    } else {
      const category = user.financeCategoryDefinitions?.find(c => c.id === tx.category)?.name || tx.category;
      const isFee = feeCategories.has(category.trim().toLowerCase()) || feeCategories.has(tx.category) ||
        isInstantPayoutFeeCategory(category) || tx.sourceId?.startsWith('bank-payout-fee:');
      if (!isFee) continue;
      bucket = 'feeCents';
    }
    const eligible = (id: string | undefined, date: string) => !!id && accounts.has(id) && date >= start && date <= end;
    let remainder = Math.round(tx.amount * 100);
    for (const line of tx.statementLines || []) {
      remainder -= line.amountCents;
      if (eligible(line.accountId, line.date)) totals[bucket] += line.amountCents;
    }
    if (remainder > 0 && eligible(tx.assetAccountId, tx.assetDate || tx.date.slice(0, 10))) totals[bucket] += remainder;
  }
  return totals;
}

async function writeFlow(userId: string, edit: (state: CardFlowState, user: User) => void) {
  await financeWrite(async () => {
    const user = currentFinanceUser(userId);
    const state = cardFlowStateOf(user);
    if (state.templateAdded && !state.templateCadences) {
      const cadenceNodes = flowNodes(user,state).filter(n=>n.stage==='wallet' && n.cadence && !state.nodes.some(x=>x.id===n.id && x.cadence));
      const ids = new Set(cadenceNodes.map(n=>n.id));
      state.nodes = [...state.nodes.filter(n=>!ids.has(n.id)), ...cadenceNodes];
      state.templateCadences = true;
    }
    edit(state, user);
    if (JSON.stringify(state) === JSON.stringify(cardFlowStateOf(user))) return;
    await storageSetBatch(profileEntries({...user, cardFlow: state}));
    financeChanged();
    db.autosave(userId);
  });
}

function relationIds(edges: FlowEdge[], id: string, side: 'incoming' | 'outgoing') {
  return side === 'incoming' ? edges.filter(e => e.to === id).map(e => e.from) : edges.filter(e => e.from === id).map(e => e.to);
}

function sameIds(left: string[], right: string[]) {
  const ids = new Set(left);
  return ids.size === new Set(right).size && right.every(id => ids.has(id));
}

function replaceRelations(state: CardFlowState, nodes: FlowNode[], node: FlowNode, side: 'incoming' | 'outgoing', ids: string[]) {
  const next = [...new Set(ids)].map(id => {
    const other = nodes.find(n => n.id === id);
    const incoming = side === 'incoming';
    if (state.disabledPayoutChannels?.some(e=>sameEdge(e,incoming?id:node.id,incoming?node.id:id))) throw new Error('这个收款渠道已停用，请从收款渠道设置中重新启用。');
    if (!other || !flowCanLink(incoming ? other : node, incoming ? node : other)) throw new Error('候选账户的流程层或连接方向已变化，请重新选择。');
    return incoming ? {from: id, to: node.id} : {from: node.id, to: id};
  });
  state.edges = [...state.edges.filter(e => side === 'incoming' ? e.to !== node.id : e.from !== node.id), ...next];
}

const stages = new Set<FlowStage>(['bank','wallet','merchant','channel','off']);
function cleanNode(node: FlowNode): FlowNode {
  if (!node.id || !node.name.trim() || node.name.trim().length > 80) throw new Error('请填写 1 至 80 字的名称。');
  if (!stages.has(node.stage) || !/^#[\da-f]{6}$/i.test(node.color) || typeof node.active !== 'boolean') throw new Error('卡片状态、颜色或流程层无效。');
  if (node.cadence !== undefined && node.cadence !== 'daily' && node.cadence !== 'monthly') throw new Error('使用频率无效。');
  if (node.monthlyFeeCents !== undefined && (!Number.isSafeInteger(node.monthlyFeeCents) || node.monthlyFeeCents < 0)) throw new Error('月费必须是非负金额。');
  const clean={...node, name:node.name.trim(), cardType:node.cardType.trim()};
  delete clean.payoutChannel;
  delete clean.payoutEligible;
  return clean;
}

function validateEndpointChange(user: User, input: FlowNode, previous?: FlowNode) {
  if (input.id.startsWith('account:') || input.accountId) {
    if (!input.accountId || input.id !== profileNodeId(input.accountId) || !previous || previous.accountId !== input.accountId ||
      !(user.financeAccounts || []).some(a => a.id === input.accountId && !a.deleted)) throw new Error('原资产账户不存在或已移除。');
  }
}

function persistMovements(userId: string, input: FlowMovementInput, expected?: FlowRecord[]) {
  return writeFlow(userId, (state, user) => {
    const transactions = input.parts.some(part => part.bankActivityId) ? readCollection<Transaction>('chronos_transactions') : [];
    state.records = movementRecords(state, user, input, transactions, localToday(), expected);
  });
}

export function movementRecords(state: CardFlowState, user: User, input: FlowMovementInput, transactions: readonly Transaction[],
  today: string, expected?: FlowRecord[]): FlowRecord[] {
    if (!input.id || !validDate(input.date) || input.date > today) throw new Error('请选择不晚于今天的实际日期。');
    const time = input.time || undefined;
    if (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('请输入有效的时分。');
    if (!input.parts.length || !Number.isSafeInteger(input.totalCents) || input.totalCents <= 0 ||
      input.parts.some(p => !Number.isSafeInteger(p.amountCents) || p.amountCents <= 0) ||
      input.parts.reduce((sum,p) => sum + p.amountCents, 0) !== input.totalCents) throw new Error('每笔金额必须大于零，分配金额之和须等于总额。');
    if (new Set(input.parts.map(p => p.from)).size > 1 && new Set(input.parts.map(p => p.to)).size > 1) throw new Error('同一组分配须共享一个来源或一个去向。');
    const previous = state.records.filter(r => r.groupId === input.id);
    const merchantId = input.merchantId || undefined;
    const same = previous.length===input.parts.length && previous.every((r,i)=>r.date===input.date && r.time===time && r.status===input.status &&
      r.merchantId===merchantId && r.from===input.parts[i].from && r.to===input.parts[i].to && r.amountCents===input.parts[i].amountCents && r.bankActivityId===input.parts[i].bankActivityId);
    if (same) return state.records;
    if (expected ? !previous.length || JSON.stringify(previous)!==JSON.stringify(expected) : previous.length>0) throw new Error('登记已被修改或移除，请重新打开。');
    const nodes = new Map(flowNodes(user,state).map(n=>[n.id,n]));
    const merchant = merchantId ? nodes.get(merchantId) : undefined;
    if (merchantId && (!merchant?.active || merchant.stage!=='merchant')) throw new Error('请选择在用的经办商户。');
    const evidenceIds = new Set(input.parts.flatMap(p=>p.bankActivityId?[p.bankActivityId]:[]));
    if (evidenceIds.size && (evidenceIds.size!==1 || input.parts.some(p=>!p.bankActivityId))) throw new Error('同一次银行确认只能分配同一张完整凭证。');
    if (expected && previous.some(r=>r.bankActivityId && !evidenceIds.has(r.bankActivityId))) throw new Error('编辑请保留原始银行凭证。如要撤销确认，请移除此登记。');
    const evidenceMap = new Map<string,NonNullable<FlowRecord['bankEvidence']>>();
    if (evidenceIds.size) {
      const bank = new Map(readPostedFlowActivity(user,transactions).map(r=>[r.id,r]));
      for (const id of evidenceIds) {
        const evidence=bank.get(id);
        if (state.records.some(r=>r.bankActivityId===id && r.groupId!==input.id)) throw new Error('这条银行流水已经确认，请打开原登记修改。');
        if (!evidence || evidence.date!==input.date || !bankActivityMatchesParts(evidence,input.parts.filter(p=>p.bankActivityId===id),merchantId))
          throw new Error('银行凭证与实际来源、日期、商户或分配金额不一致，请刷新后核对。');
        if (time && evidence.time && evidence.time!==time) throw new Error('银行已提供实际入账时刻，请保留凭证时刻。');
        evidenceMap.set(id,{amountCents:evidence.amountCents,date:evidence.date,from:evidence.from,to:evidence.to,merchantName:evidence.merchantName,type:evidence.evidenceType!});
      }
    }
    const records=input.parts.map((p,i):FlowRecord=>{
      const from=nodes.get(p.from),to=nodes.get(p.to);
      if (!from?.active || !to?.active || from.id===to.id) throw new Error('请选择两个不同的在用节点。');
      const purchaseAccount=from.stage==='wallet' || (!!p.bankActivityId && (from.stage==='bank' || from.stage==='channel'));
      const shop=merchant || (from.stage==='merchant'?from:undefined);
      if (shop && isPayoutChannel(to)) {
        const preservesRoute=previous.some(r=>r.from===p.from && r.to===p.to && (r.merchantId||'')===(merchant?.id||'') && r.date===input.date);
        if (!preservesRoute && (state.disabledPayoutChannels?.some(e=>sameEdge(e,shop.id,to.id)) ||
          (to.stage!=='channel' && !state.edges.some(e=>sameEdge(e,shop.id,to.id))))) throw new Error('该商户未启用这个收款渠道。');
      }
      const viaShop=!!merchant && purchaseAccount && (isPayoutChannel(to) || to.id===merchant.id);
      const simpleShop=purchaseAccount && to.stage==='merchant';
      if ((!flowCanLink(from,to) && !viaShop && !simpleShop) || (merchant && !viaShop)) throw new Error('来源、商户或去向与流程层不符。');
      const kind:FlowRecord['kind']=viaShop || simpleShop || from.stage==='merchant' ? 'spend' : from.stage==='channel'?'return':'transfer';
      if (input.status && (input.status!=='in-transit' || kind==='spend' || p.bankActivityId)) throw new Error('只有手工转账和回收可以标为在途。');
      const prior=previous[i];
      if (prior?.arrivedDate && (prior.from!==p.from || prior.to!==p.to || prior.amountCents!==p.amountCents || prior.date!==input.date || !input.status))
        throw new Error('该分笔已经确认到账，不能改变金额、日期或账户。');
      const purpose:FlowActivityPurpose=kind==='spend' ? (to.stage==='merchant'?'ordinary-spend':'channel-funding') :
        kind==='transfer'?'transfer':evidenceMap.get(p.bankActivityId || '')?.type==='check-deposit'?'check-deposit':'return';
      return {id:input.id+':'+i,groupId:input.id,date:input.date,from:from.id,to:to.id,fromName:from.name,toName:to.name,
        amountCents:p.amountCents,source:'manual',kind,purpose,...(input.status?{status:input.status}:{}),...(prior?.arrivedDate?{arrivedDate:prior.arrivedDate}:{}),
        ...(time?{time}:{}),...(merchant?{merchantId:merchant.id,merchantName:merchant.name}:{}),
        ...(p.bankActivityId?{bankActivityId:p.bankActivityId,bankEvidence:evidenceMap.get(p.bankActivityId)}:{})};
    });
    if (previous.slice(records.length).some(r=>r.arrivedDate)) throw new Error('已经确认到账的分笔不能从原组移除。');
    return [...state.records.filter(r=>r.groupId!==input.id), ...records];
}

export function receivedMovementRecords(records: FlowRecord[], recordId: string, date: string, today: string, expected?: FlowRecord): FlowRecord[] {
  const row=records.find(r=>r.id===recordId);
  if (!row || row.source!=='manual' || row.status!=='in-transit' || row.bankActivityId || row.kind==='spend') throw new Error('这条手工在途记录已变化或已移除。');
  if (!validDate(date) || date<row.date || date>today) throw new Error('到账日期须在发出日与今天之间。');
  if (row.arrivedDate===date) return records;
  if (row.arrivedDate || (expected && JSON.stringify(expected)!==JSON.stringify(row))) throw new Error('这笔在途记录已有变更，请刷新后核对。');
  return records.map(r=>r.id===recordId?{...r,arrivedDate:date}:r);
}

export function saveFlowNode(state:CardFlowState,user:User,input:FlowNode,relations?:FlowRelations,expected?:FlowSnapshot) {
  if(state.archivedNodes?.some(n=>n.id===input.id)) throw new Error('此节点 ID 已归档，请先恢复。');
  const before = flowNodes(user, state);
  const current = before.find(n => n.id === input.id);
  validateEndpointChange(user, input, current);
  if (expected && (!current || JSON.stringify(current) !== JSON.stringify(expected.node))) throw new Error('卡片已变更，请重新打开后再保存。');
  const node = cleanNode(input);
  if (node.inLibrary !== false || node.accountId || node.cardType) {
    const newlyListed = current?.inLibrary === false && node.inLibrary !== false;
    if (newlyListed || node.name !== current?.name) assertCardNamePrivate(node.name);
    if (newlyListed || node.cardType !== current?.cardType) assertCardNamePrivate(node.cardType);
  }
  const nodes = [...before.filter(n => n.id !== node.id), node];
  for (const side of ['incoming','outgoing'] as const) {
    const ids = relations?.[side];
    if (ids && expected && !sameIds(relationIds(state.edges, node.id, side), expected[side])) throw new Error('候选连接已变更，请重新打开后再保存。');
    if (ids) replaceRelations(state, nodes, node, side, ids);
  }
  state.nodes = [...state.nodes.filter(n => n.id !== node.id), node];
  if (current && current.stage !== node.stage) {
    state.edges = state.edges.filter(e => {
      if (e.from !== node.id && e.to !== node.id) return true;
      const from = nodes.find(n => n.id === e.from), to = nodes.find(n => n.id === e.to);
      return !!from && !!to && flowCanLink(from,to);
    });
  }
}

export function setFlowNodeRelations(state:CardFlowState,user:User,id:string,side:'incoming'|'outgoing',ids:string[]) {
  const nodes = flowNodes(user, state);
  const node = nodes.find(n => n.id === id);
  if (!node) throw new Error('卡片或流程节点已移除。');
  replaceRelations(state, nodes, node, side, ids);
}

export const cardFlow = {
  setLibraryArchived(userId: string, id: string, archived: boolean) {
    // A wallet preference must not materialize templates or migrate unrelated catalog fields.
    return financeWrite(async () => {
      const users = readCollection<User>('chronos_users');
      const user = users.find(u => u.id === userId);
      if (!user || db.profile.getCurrentUser()?.id !== userId) throw new Error('当前个人资料已变化，请刷新后重试。');
      const state = cardFlowStateOf(user);
      if (!setLibraryArchived(state, user, id, archived)) return;
      const next = {...user, cardFlow: state};
      await storageSetBatch([
        ['chronos_users', JSON.stringify(users.map(u => u === user ? next : u))],
        ['chronos_current_user', JSON.stringify(next)],
      ]);
      financeChanged();
      db.autosave(userId);
    });
  },
  saveNode(userId: string, input: FlowNode, relations?: FlowRelations, expected?: FlowSnapshot) {
    return writeFlow(userId, (state,user)=>saveFlowNode(state,user,input,relations,expected));
  },
  removeNode(userId: string, id: string) {
    return writeFlow(userId, (state, user) => {
      const node = flowNodes(user, state).find(n => n.id === id);
      if (!node) return;
      if (state.libraryArchivedIds?.includes(id)) {
        state.libraryArchivedIds = state.libraryArchivedIds.filter(value => value !== id);
        if (!state.libraryArchivedIds.length) delete state.libraryArchivedIds;
      }
      if (node.accountId) state.hiddenAccountIds = [...state.hiddenAccountIds, node.accountId];
      state.nodes = state.nodes.filter(n => n.id !== id);
      state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
    });
  },
  setPayoutChannel(userId:string,merchantId:string,channelId:string,enabled:boolean) {
    return writeFlow(userId,(state,user)=>setMerchantPayoutChannel(state,user,merchantId,channelId,enabled));
  },
  setEdges(userId: string, id: string, side: 'incoming'|'outgoing', ids: string[]) {
    return writeFlow(userId,(state,user)=>setFlowNodeRelations(state,user,id,side,ids));
  },
  addWalletTemplate(userId: string) {
    return writeFlow(userId, (state, user) => {
      if (state.templateAdded) return;
      const nodes = flowNodes(user, state);
      const selected = new Map<string, FlowNode>();
      for (const entry of walletFlowTemplates) {
        const matches = nodes.filter(n => entry.match.test(n.name.trim()));
        // Several matching real cards need a human choice; never silently bind one.
        if (matches.length > 1) continue;
        let node = matches[0];
        if (!node) {
          node = {id: crypto.randomUUID(), name: entry.name, color: entry.color, cardType: '', stage: entry.stage, active: true, inLibrary: false};
          state.nodes = [...state.nodes, node];
        }
        if (node.active && node.stage === entry.stage) {
          const cadence = node.cadence ?? templateCadence(entry.key);
          if (cadence && !node.cadence) {
            node = {...node,cadence};
            state.nodes = [...state.nodes.filter(n=>n.id!==node.id),node];
          }
          selected.set(entry.key, node);
        }
      }
      const connect = (fromKey: string, toKey: string) => {
        const from = selected.get(fromKey), to = selected.get(toKey);
        if (from && to && !state.disabledPayoutChannels?.some(e=>sameEdge(e,from.id,to.id)) && !state.edges.some(e => e.from === from.id && e.to === to.id)) state.edges = [...state.edges, {from: from.id, to: to.id}];
      };
      for (const wallet of ['x','paypal','venmo']) connect(wallet, 'walmart');
      for (const channel of ['onepay','moneycard','check']) connect('walmart', channel);
      connect('onepay','x'); connect('moneycard','x');
      state.templateAdded = true;
      state.templateCadences = true;
    });
  },
  saveMovements(userId: string, input: FlowMovementInput) {
    return persistMovements(userId, input);
  },
  replaceMovements(userId: string, input: FlowMovementInput, expectedRows: FlowRecord[]) {
    return persistMovements(userId,input,expectedRows);
  },
  receiveMovement(userId:string, recordId:string, date:string, expectedRow?:FlowRecord) {
    return writeFlow(userId,state=>{
      state.records=receivedMovementRecords(state.records,recordId,date,localToday(),expectedRow);
    });
  },
  removeMovement(userId: string, groupId: string) {
    return writeFlow(userId, state => { state.records = state.records.filter(r => r.groupId !== groupId); });
  },
};

