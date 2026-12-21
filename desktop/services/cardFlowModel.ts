// Shared card graph and its read model. Keep this layer independent of bank
// activity, persistence and commands so those consumers can depend on it.
import type { FinanceAssetAccount, User } from '../types';

export type FlowActivityPurpose = 'ordinary-spend'|'channel-funding'|'check-deposit'|'transfer'|'return';
export type FlowStage = 'bank' | 'wallet' | 'merchant' | 'channel' | 'off';
export type FlowCadence = 'daily' | 'monthly';

export interface FlowNode {
  id: string;
  name: string;
  cardType: string;
  stage: FlowStage;
  color: string;
  active: boolean;
  inLibrary?: boolean;
  monthlyFeeCents?: number;
  accountId?: string;
  cadence?: FlowCadence;
  payoutChannel?: boolean;
  payoutEligible?: boolean;
}
export interface FlowEdge { from: string; to: string }
export interface FlowRecord extends FlowEdge {
  id: string;
  date: string;
  fromName: string;
  toName: string;
  amountCents: number;
  groupId?: string;
  source: 'manual' | 'transfer';
  time?: string;
  merchantId?: string;
  merchantName?: string;
  kind?: 'transfer' | 'spend' | 'return';
  bankActivityId?: string;
  bankEvidence?: {amountCents:number; date:string; from?:string; to?:string; merchantName?:string; type:'merchant-spend'|'check-deposit'};
  purpose?: FlowActivityPurpose;
  status?: 'in-transit';
  arrivedDate?: string;
}
export interface FlowMovementInput {
  id: string;
  date: string;
  totalCents: number;
  time?: string;
  merchantId?: string;
  status?: 'in-transit';
  parts: Array<FlowEdge & {amountCents: number; bankActivityId?:string}>;
}
export interface CardFlowState {
  nodes: FlowNode[];
  edges: FlowEdge[];
  records: FlowRecord[];
  archivedNodes?: ArchivedFlowNode[];
  archivedGroups?: {id:string; reason:string; archivedOn:string; records:FlowRecord[]}[];
  // Per-profile display choice. These cards remain full participants in the graph.
  libraryArchivedIds?: string[];
  /** Explicit wallet inclusion keyed by the linked finance account, never by name or digits. */
  walletConfirmedAccountIds?: string[];
  /** Only affects the wallet. The linked account and graph continue to operate. */
  libraryDeletedIds?: string[];
  walletProfiles?: import('./walletBenefits').WalletProfile[];
  hiddenAccountIds: string[];
  payoutAccountNodeIds?: string[];
  disabledPayoutChannels?: FlowEdge[];
  templateAdded?: boolean;
  templateCadences?: boolean;
}

export type FlowRelations = {incoming?: string[]; outgoing?: string[]};
export type FlowSnapshot = {node: FlowNode; incoming: string[]; outgoing: string[]};
export type ArchivedFlowNode = {id:string; node:FlowNode; override?:FlowNode; edges:FlowEdge[]; archivedOn:string; reason:string};

export function cardFlowStateOf(user: User): CardFlowState {
  return {nodes: [], edges: [], records: [], hiddenAccountIds: [], ...user.cardFlow};
}

export const profileNodeId = (id: string) => 'account:' + id;
export const walletFlowTemplates: {key: string; name: string; match: RegExp; stage: FlowStage; color: string}[] = [
  {key: 'x', name: 'X 钱包', match: /^(?:x|x\s*money|x\s*钱包)$/i, stage: 'wallet', color: '#bcc9d7'},
  {key: 'paypal', name: 'PayPal', match: /^paypal(?:\s+(?:debit|cash)(?:\s+card)?)?$/i, stage: 'wallet', color: '#87b6ee'},
  {key: 'venmo', name: 'Venmo', match: /^venmo(?:\s+(?:debit|cash)(?:\s+card)?)?$/i, stage: 'wallet', color: '#64bee6'},
  {key: 'walmart', name: '沃尔玛', match: /^(?:walmart|沃尔玛)$/i, stage: 'merchant', color: '#ffd160'},
  {key: 'onepay', name: 'OnePay', match: /^one\s*pay(?:\s+(?:cash|debit)(?:\s+card)?)?$/i, stage: 'channel', color: '#9adebe'},
  {key: 'moneycard', name: 'Walmart Card', match: /^(?:walmart\s*(?:money\s*)?card|wmc|沃尔玛借记卡)$/i, stage: 'channel', color: '#86b4e6'},
  {key: 'check', name: '现金支票', match: /^(?:现金支票|cash check)$/i, stage: 'channel', color: '#d8be98'},
];

export function accountNode(account: FinanceAssetAccount): FlowNode {
  const template = walletFlowTemplates.find(t => t.match.test(account.name.trim()));
  const bank = /\b(?:chase|pnc|ally|discover|bank)\b|大通|银行/i.test(account.name);
  const stage = template?.stage ?? (bank && account.accountType === 'debit' ? 'bank' : 'off');
  const palette = ['#92b6dd','#c4a0d6','#79bcac','#e3ad85','#c0c58b','#a5aedd'];
  const hash = [...account.id].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
  return {
    id: profileNodeId(account.id), accountId: account.id, name: accountCardDisplayName(account),
    cardType: account.accountType === 'credit' ? '信用卡' : account.accountType === 'debit' ? '借记卡' : '',
    active: account.active !== false, color: template?.color ?? palette[hash % palette.length], stage,
  };
}

export function templateCadence(key?:string): FlowCadence | undefined {
  return key === 'x' ? 'daily' : key === 'venmo' || key === 'paypal' ? 'monthly' : undefined;
}

export function isPayoutChannel(node?: FlowNode): boolean {
  return !!node && (node.stage==='channel' || node.payoutChannel===true);
}

export function isPayoutChannelEligible(node: FlowNode): boolean {
  return node.stage==='channel' || (!!node.accountId && (node.stage==='bank' || node.stage==='off') &&
    node.payoutEligible===true);
}

export function sameEdge(edge:FlowEdge,from:string,to:string) { return edge.from===from && edge.to===to; }

export function setMerchantPayoutChannel(state:CardFlowState,user:User,merchantId:string,channelId:string,enabled:boolean) {
  const nodes=flowNodes(user,state);
  const merchant=nodes.find(n=>n.id===merchantId),channel=nodes.find(n=>n.id===channelId);
  if (!merchant || merchant.stage!=='merchant' || !channel || !isPayoutChannelEligible(channel)) throw new Error('请选择有效商户和收款渠道或借记卡。');
  if (enabled && (!merchant.active || !channel.active)) throw new Error('该商户或收款账户已停用。');
  if (channel.stage!=='channel' && !user.financeAccounts?.some(a=>a.id===channel.accountId && !a.deleted && a.accountType==='debit'))
    throw new Error('请选择本人已建档的借记卡账户。');
  const matches=(e:FlowEdge)=>sameEdge(e,merchantId,channelId);
  const retired=state.disabledPayoutChannels||[];
  if (enabled) {
    if (channel.stage!=='channel' && !state.payoutAccountNodeIds?.includes(channelId)) {
      state.payoutAccountNodeIds=[...(state.payoutAccountNodeIds||[]),channelId];
    }
    if (!state.edges.some(matches)) state.edges=[...state.edges,{from:merchantId,to:channelId}];
    if (retired.some(matches)) state.disabledPayoutChannels=retired.filter(e=>!matches(e));
  } else {
    if (!state.edges.some(matches) && !retired.some(matches)) throw new Error('该商户尚未启用这个收款渠道。');
    state.edges=state.edges.filter(e=>!matches(e));
    if (!retired.some(matches)) state.disabledPayoutChannels=[...retired,{from:merchantId,to:channelId}];
  }
}

export function flowCanLink(from: FlowNode, to: FlowNode): boolean {
  if (from.id === to.id) return false;
  return (from.stage === 'bank' && to.stage === 'wallet') ||
    (from.stage === 'wallet' && to.stage === 'merchant') ||
    (from.stage === 'merchant' && isPayoutChannel(to)) ||
    (from.stage === 'channel' && (to.stage === 'wallet' || to.stage === 'bank'));
}

/** Only normalize card kinds. Keep unrecognized labels on custom flow nodes. */
export function canonicalCardType(value: string) {
  const kind = value?.normalize('NFKC').trim().toLowerCase().replace(/[ _-]+/g,'');
  if (kind==='credit' || kind==='creditcard' || kind==='信用卡') return '信用卡';
  if (kind==='debit' || kind==='debitcard' || kind==='借记卡' || kind==='储蓄卡') return '借记卡';
  return value;
}

export function flowNodes(user: User, state: CardFlowState) {
  const overrides = new Map(state.nodes.map(n => [n.id, n]));
  const hidden = new Set(state.hiddenAccountIds);
  const nodes = (user.financeAccounts || []).filter(a => !a.deleted && !hidden.has(a.id)).map(a => {
    const saved = overrides.get(profileNodeId(a.id));
    const node=saved?{...saved,name:accountCardDisplayName(a,saved.name),active:a.active!==false && saved.active}:accountNode(a);
    if (a.accountType==='debit' && (node.stage==='bank' || node.stage==='off'))
      return {...node,payoutEligible:true,...(state.payoutAccountNodeIds?.includes(node.id)?{payoutChannel:true}:{})};
    return node;
  });
  nodes.push(...state.nodes.filter(n => !n.accountId).map(n=>n.inLibrary===false||n.stage==='merchant'||n.stage==='channel'
    ?n:{...n,name:cardDisplayName(n.name)||'银行卡'}));
  return nodes.map(raw => {
    const cardType=raw.inLibrary===false||raw.stage==='merchant'||raw.stage==='channel'?raw.cardType:canonicalCardType(raw.cardType);
    const n=cardType===raw.cardType ? raw : {...raw,cardType};
    if (!state.templateAdded || state.templateCadences || n.stage !== 'wallet' || n.cadence) return n;
    const cadence = templateCadence(walletFlowTemplates.find(t => t.match.test(n.name.trim()))?.key);
    return cadence ? {...n, cadence} : n;
  });
}

export function setLibraryArchived(state: CardFlowState, user: User, id: string, archived: boolean): boolean {
  if (state.libraryDeletedIds?.includes(id)) throw new Error('请先从卡夹的已删除分组恢复该卡片。');
  if (!id?.trim() || typeof archived !== 'boolean') throw new Error('请选择卡片和明确的归档状态。');
  const matches = flowNodes(user, state).filter(node => node.id === id);
  if (matches.length !== 1 || matches[0].inLibrary === false ||
      state.archivedNodes?.some(item => item.id === id)) {
    throw new Error('当前卡夹中找不到唯一的卡片，请刷新后重试。');
  }
  const ids = state.libraryArchivedIds ?? [];
  if (ids.includes(id) === archived) return false;
  if (archived) state.libraryArchivedIds = [...ids, id];
  else {
    const remaining = ids.filter(value => value !== id);
    if (remaining.length) state.libraryArchivedIds = remaining;
    else delete state.libraryArchivedIds;
  }
  return true;
}

export function readCardFlow(user: User) {
  const state = cardFlowStateOf(user);
  const nodes = flowNodes(user, state);
  const known = new Map(nodes.map(n => [n.id, n]));
  const edges = state.edges.filter(e => !state.disabledPayoutChannels?.some(pair=>sameEdge(pair,e.from,e.to)) && known.has(e.from) && known.has(e.to) && flowCanLink(known.get(e.from)!, known.get(e.to)!));
  const accounts = new Map((user.financeAccounts || []).map(a => [a.id, a]));
  const records: FlowRecord[] = [...state.records];
  for (const transfer of user.financeAccountTransfers || []) {
    const from = accounts.get(transfer.fromAccountId), to = accounts.get(transfer.toAccountId);
    if (!from || !to) continue;
    const fromId = profileNodeId(from.id), toId = profileNodeId(to.id);
    records.push({
      id: 'transfer:' + transfer.id, source: 'transfer', from: fromId, to: toId,
      fromName: known.get(fromId)?.name || from.name, toName: known.get(toId)?.name || to.name,
      amountCents: transfer.amountCents, date: transfer.toDate || transfer.date,
    });
  }
  records.sort((a,b) => b.date.localeCompare(a.date));
  const libraryArchivedIds = (state.libraryArchivedIds ?? []).filter(id => {
    const node = known.get(id);
    return node && node.inLibrary !== false;
  });
  return {nodes, edges, records, libraryArchivedIds};
}

// A card label is not proof of identity. Only the local display name is redacted.
// Raw bank names, masks, identifiers and the owner's optional detail field stay separate.
export function cardDisplayName(name: string, mask?: string): string {
  let value = name.trim();
  // Older imports appended the last four characters of the provider's mask.
  const suffix = mask && ' · ' + mask.slice(-4);
  if (suffix && value.endsWith(suffix)) value = value.slice(0, -suffix.length).trim();
  const stripped = value
    // Whole masked or labelled numbers first, including labels embedded in issuer names.
    .replace(/(?:尾[号號码碼]|末[四五45]位|卡[号號]|\bending(?:\s+in)?|\blast\s*[45](?:\s+digits?)?|[xX＊*•●·]{2,}|\.{3,})[\s:：#-]*\p{Nd}+(?:[\s._\-–—\u200b]+\p{Nd}+)*/giu, ' ')
    // Handle grouped card numbers before removing isolated suffixes, so "360 1234" retains 360.
    .replace(/(?:\p{Nd}[\s._\-–—\u200b]*){11,}\p{Nd}|\p{Nd}{4,}/gu, ' ')
    .replace(/\p{Nd}(?:[\s._\-–—\u200b]*\p{Nd}){3,}/gu, ' ');
  if (stripped === value) return value;
  return stripped.replace(/[(（\[]\s*[)）\]]/g, ' ').replace(/^[\s·:：#•._\-–—]+|[\s·:：#•._\-–—]+$/g, '').replace(/\s+/g, ' ');
}

export function accountCardDisplayName(account: Pick<FinanceAssetAccount,'name'|'bankSnapshots'>, name = account.name) {
  const mask = account.bankSnapshots?.find(s => s.mask && name.trim().endsWith(' · ' + s.mask.slice(-4)))?.mask;
  return cardDisplayName(name, mask) || '银行卡';
}
