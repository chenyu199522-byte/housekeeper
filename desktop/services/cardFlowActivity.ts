import type { FinanceAccountTransfer, Transaction, User } from '../types';
import { classificationAnchor } from './bankClassificationRules';
import type { SourceTransaction } from './bankSourceAdapter';
import { bankRecordIdentityHold, type BankImportState, type BankRecord } from './bankImportState';
import { isPayoutChannel, isPayoutChannelEligible, readCardFlow, type FlowMovementInput, type FlowNode, type FlowRecord, type FlowActivityPurpose } from './cardFlowModel';

export type { FlowActivityPurpose } from './cardFlowModel';
export interface FlowActivityItem {
  id: string;
  date: string;
  time?: string;
  kind: 'transfer'|'spend'|'return';
  amountCents: number;
  from?: string;
  fromName?: string;
  merchantId?: string;
  merchantName?: string;
  to?: string;
  toName?: string;
  source: 'manual'|'transfer'|'bank';
  sourceLabel?: string;
  groupId?: string;
  phase?: 'sent'|'received';
  bankActivityId?: string;
  evidenceType?: 'merchant-spend'|'check-deposit';
  purpose?: FlowActivityPurpose;
  recordId?: string;
  evidenceUnavailable?: true;
}

// The ledger retains the provider's posting date. Where given, retain the clock that accompanies that same date.
function postedTime(value:unknown, date:string):string|undefined {
  if (typeof value !== 'string' || value.slice(0,10)!==date) return undefined;
  return /^\d{4}-\d\d-\d\d[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/i.exec(value)?.[1];
}

function merchantKey(name:string) {
  const key=name.normalize('NFKC').toLowerCase().trim().replace(/\s*#\s*\d+$/,'').replace(/[ ._-]/g,'');
  return key==='沃尔玛' || key==='walmart' ? 'walmart' : key;
}

function merchantFor(nodes:FlowNode[],name:string) {
  if (!name) return undefined;
  const matches=nodes.filter(n=>n.stage==='merchant' && merchantKey(n.name)===merchantKey(name));
  return matches.length===1 ? matches[0] : undefined;
}

function isCheckDeposit(record:BankRecord) {
  const {source}=record;
  if (source.direction!=='inflow') return false;
  const raw=source.raw;
  const label=[source.category,raw.name,raw.merchant_name,raw.transaction_type].filter(v=>typeof v==='string').join(' ');
  return /\b(?:mobile[ _-]+|remote[ _-]+)?(?:check|cheque)[ _-]+deposit\b|\bdeposit[ _-]+(?:of[ _-]+)?(?:a[ _-]+)?(?:check|cheque)\b|支票(?:存入|存款|入账)|存入(?:现金)?支票/i.test(label) ||
    (typeof raw.check_number==='string' && raw.check_number.trim()!=='' && /deposit|存入|存款/i.test(label));
}
function sourceUsable(record:BankRecord,state:NonNullable<User['bankImport']>,transferPreview=false) {
  const s=record.source;
  if (s.pending || !s.postedDate || !Number.isSafeInteger(s.cents) || s.cents<=0 || bankRecordIdentityHold(state,record) ||
    state.accountSync?.issues.some(i=>i.blocksTransactions && i.sourceAccountId===s.accountId) || record.internalPair || record.payoutGroup) return false;
  if (record.state==='applied') return true;
  if (record.state!=='review'||record.applied||record.appliedTransfer||record.resolution||record.transactionId||record.legacyKey) return false;
  if (transferPreview && (record.reason==='转账、UB结算或性质不明，不能自动计入收支' || record.reason==='未命中此账户、方向与精确描述的已确认规则')) return true;
  return record.reason==='尚未确认该账户的分类与项目规则' ||
    (isCheckDeposit(record) && record.reason==='转账、UB结算或性质不明，不能自动计入收支');
}
function sorted(rows:FlowActivityItem[]) {
  return rows.sort((a,b)=>b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '') || a.id.localeCompare(b.id));
}
function movementKind(from?:FlowNode,to?:FlowNode):FlowActivityItem['kind'] {
  if (from?.stage==='channel' && (to?.stage==='bank'||to?.stage==='wallet')) return 'return';
  if (from?.stage==='merchant'||to?.stage==='merchant') return 'spend';
  return 'transfer';
}

function transferMerchant(nodes:FlowNode[],sources:(SourceTransaction|undefined)[]) {
  const merchants=new Map<string,FlowNode>();
  for (const source of sources) {
    const merchant=typeof source?.raw.merchant_name==='string' && merchantFor(nodes,source.raw.merchant_name);
    if (merchant) merchants.set(merchant.id,merchant);
  }
  return merchants.size===1 ? [...merchants.values()][0] : undefined;
}

function transferRows(transfer:FinanceAccountTransfer, byAccount:Map<string,FlowNode>, nodes:FlowNode[], byKey:Map<string,BankRecord>, bank:User['bankImport']):FlowActivityItem[] {
  const from=byAccount.get(transfer.fromAccountId), to=byAccount.get(transfer.toAccountId);
  if (!from || !to || (from.stage==='off' && to.stage==='off')) return [];
  const id='transfer:'+transfer.id;
  const leftDate=transfer.fromDate || transfer.date, rightDate=transfer.toDate || transfer.date;
  const receipts=(transfer.sourceKeys || []).map(k=>byKey.get(k));
  if (receipts.length && (!bank || receipts.some(r=>!r || r.transferId!==transfer.id || r.state!=='applied' ||
    !sourceUsable(r,bank) || r.source.cents!==transfer.amountCents))) return [];
  const out=receipts.find(r=>r?.source.direction==='outflow')?.source, inc=receipts.find(r=>r?.source.direction==='inflow')?.source;
  // An explicitly paired posting can identify a new debit destination before the user sets a route.
  // A familiar merchant, matching amounts or an account display name alone cannot identify either end.
  const bound=(sourceAccount:string|undefined,account:string)=> {
    const matches=bank?.bindings.filter(b=>b.sourceAccountId===sourceAccount);
    return matches?.length===1 && matches[0].accountId===account;
  };
  const provenPair=receipts.length===2 && out && inc && out.postedDate===leftDate && inc.postedDate===rightDate &&
    bound(out.accountId,transfer.fromAccountId) && bound(inc.accountId,transfer.toAccountId);
  const shop=provenPair && from.stage==='wallet' && isPayoutChannelEligible(to) ? transferMerchant(nodes,[out,inc]) : undefined;
  const base:FlowActivityItem={id,date:rightDate,kind:shop?'spend':movementKind(from,to),amountCents:transfer.amountCents,
    from:from.id,fromName:from.name,to:to.id,toName:to.name,source:receipts.length?'bank':'transfer',
    sourceLabel:receipts.length?'DOT 核对':'账户转账',...(shop?{merchantId:shop.id,merchantName:shop.name}:{})};
  base.purpose=shop?'channel-funding':base.kind==='return'?'return':'transfer';
  const outTime=postedTime(out?.raw.posted_datetime,leftDate), inTime=postedTime(inc?.raw.posted_datetime,rightDate);
  if (leftDate===rightDate) return [{...base,time:inTime || outTime}];
  return [{...base,id:id+':sent',date:leftDate,time:outTime,phase:'sent'},
    {...base,id:id+':received',date:rightDate,time:inTime,phase:'received'}];
}

// A provider can explicitly identify the other bank transaction before a bookkeeping decision.
// Project that evidence into the diagram only; the transfer-pair action owns the money records.
function unpairedBankRoutes(bank:BankImportState,nodes:FlowNode[],byAccount:Map<string,FlowNode>,consumed:Set<string>):FlowActivityItem[] {
  const byProviderId=new Map<string,BankRecord[]>();
  const incomingLinks=new Map<BankRecord,BankRecord[]>();
  const partners=new Map<BankRecord,BankRecord>();
  for (const row of bank.records) {
    const same=byProviderId.get(row.source.id)||[];same.push(row);byProviderId.set(row.source.id,same);
  }
  // Include held or claimed neighbors when checking ambiguity, so filtering them cannot make another match unique.
  for (const row of bank.records) {
    const raw=row.source.raw,target=raw.transfer_transaction_id;
    if (typeof target!=='string' || !target) continue;
    const matches=(byProviderId.get(target)||[]).filter(other=>other!==row && (!raw.transfer_to_account_id || raw.transfer_to_account_id===other.source.accountId));
    for (const match of matches) {
      const inbound=incomingLinks.get(match)||[];inbound.push(row);incomingLinks.set(match,inbound);
    }
    if (matches.length===1) partners.set(row,matches[0]);
  }
  function endpoint(row:BankRecord) {
    const s=row.source,raw=s.raw,stamp=row.classificationPreservation;
    if (row.transferId || row.transactionId || row.applied || row.appliedTransfer || row.classificationOverride || row.resolution ||
      row.ownTransferDebit || row.ownTransferReceipt || row.weeklyCardIncomeLink || row.rewardReceipt || row.ignoredEvidenceConflict ||
      consumed.has(row.key) || (row.legacyKey && consumed.has(row.legacyKey)) || raw.reversal_of_transaction_id || raw.refund_of_transaction_id || raw.original_transaction_id ||
      s.kind!=='transfer' || !sourceUsable(row,bank,true)) return;
    if (row.state==='applied') {
      const preset=bank.classification?.rules.find(r=>r.id===stamp?.ruleId)?.preset;
      if (!stamp || !preset || !['own-transfer-in','own-transfer-out','x-walmart-cycle'].includes(preset) ||
        stamp.fingerprint!==classificationAnchor(s).fingerprint) return;
    }
    const bindings=bank.bindings.filter(b=>b.sourceAccountId===s.accountId);
    return bindings.length===1 && s.date>=bindings[0].startDate ? byAccount.get(bindings[0].accountId) : undefined;
  }
  const rows:FlowActivityItem[]=[],seen=new Set<string>();
  for (const [row,other] of partners) {
    if (other.source.raw.transfer_transaction_id && partners.get(other)!==row) continue;
    if ((incomingLinks.get(row)||[]).some(r=>r!==other) || (incomingLinks.get(other)||[]).some(r=>r!==row)) continue;
    const [out,inc]=row.source.direction==='outflow'?[row,other]:[other,row];
    if (seen.has(out.key) || out.source.direction!=='outflow' || inc.source.direction!=='inflow' || out.source.cents!==inc.source.cents ||
      (out.source.raw.iso_currency_code && inc.source.raw.iso_currency_code && out.source.raw.iso_currency_code!==inc.source.raw.iso_currency_code)) continue;
    const from=endpoint(out),to=endpoint(inc);
    if (from?.stage!=='wallet' || !to || !isPayoutChannelEligible(to)) continue;
    const shop=transferMerchant(nodes,[out.source,inc.source]);
    if (!shop) continue;
    seen.add(out.key);
    const date=out.source.postedDate!;
    rows.push({id:'bank-route:'+JSON.stringify([out.key,inc.key]),date,time:postedTime(out.source.raw.posted_datetime,date),amountCents:out.source.cents,
      kind:'spend',purpose:'channel-funding',from:from.id,fromName:from.name,to:to.id,toName:to.name,merchantId:shop.id,merchantName:shop.name,
      source:'bank',sourceLabel:'银行流水 · 两端编号一致'});
  }
  return rows;
}

/** Only identified source rows are coalesced; matching merchant, amounts or days is never a join key. */
export function readPostedFlowActivity(user:User, transactions:readonly Transaction[]):FlowActivityItem[] {
  const nodes=readCardFlow(user).nodes;
  const byAccount=new Map(nodes.flatMap(n=>n.accountId?[[n.accountId,n] as const]:[]));
  const bank=user.bankImport;
  const receipts=bank?.records || [];
  const byKey=new Map(receipts.map(r=>[r.key,r]));
  const owned=transactions.filter(tx=>tx.userId===user.id && !('bankSpendingStatus' in tx));
  const byTxId=new Map(owned.map(t=>[t.id,t]));
  const manualBySource=new Map((user.cardFlow?.records || []).filter(r=>r.bankActivityId).map(r=>[r.bankActivityId!,r]));
  const rows=(user.financeAccountTransfers || []).flatMap(t=>transferRows(t,byAccount,nodes,byKey,bank));
  if (bank && receipts.some(r=>r.source.raw.transfer_transaction_id && !r.transferId)) {
    const consumed=new Set((user.financeAccountTransfers||[]).flatMap(t=>t.sourceKeys||[]));
    for (const tx of owned) {
      if (tx.sourceId) consumed.add(tx.sourceId);
      for (const line of tx.statementLines||[]) consumed.add(line.key);
    }
    rows.push(...unpairedBankRoutes(bank,nodes,byAccount,consumed));
  }
  const claimed=new Set(receipts.flatMap(r=>r.legacyKey?[r.key,r.legacyKey]:[r.key]));
  for (const r of receipts) {
    if (!bank || !sourceUsable(r,bank) || r.transferId) continue;
    const s=r.source;
    const bindings=bank.bindings.filter(b=>b.sourceAccountId===s.accountId);
    if (bindings.length!==1) continue;
    const id='bank:'+(r.legacyKey || r.key);
    const saved=manualBySource.get(id);
    const node=byAccount.get(bindings[0].accountId);
    const check=isCheckDeposit(r);
    if ((!node || (node.stage==='off' && !isPayoutChannel(node) && !(check && isPayoutChannelEligible(node)))) && !saved) continue;
    const accountId='account:'+bindings[0].accountId;
    const accountName=node?.name || (s.direction==='outflow'?saved?.fromName:saved?.toName);
    const date=s.postedDate!;
    const base={id,date,time:postedTime(s.raw.posted_datetime,date),amountCents:s.cents,source:'bank' as const,sourceLabel:'DOT 银行流水'};
    if(r.ownTransferReceipt||r.ownTransferDebit){
      const receipt=r.ownTransferReceipt||byKey.get(r.ownTransferDebit!.receiptKey)?.ownTransferReceipt;
      if(!receipt)continue;
      const sender=receipt.fromAccountId||(receipt.counterpartKey?byKey.get(receipt.counterpartKey)?.ownTransferDebit?.accountId:undefined);
      rows.push({...base,kind:'transfer',purpose:'transfer',phase:r.ownTransferReceipt?'received':'sent',
        from:sender?byAccount.get(sender)?.id:undefined,fromName:receipt.fromName,to:byAccount.get(receipt.toAccountId)?.id,
        toName:byAccount.get(receipt.toAccountId)?.name,sourceLabel:r.ownTransferReceipt&&!receipt.counterpartKey?'本人转入 · 仅核实到账端':'已核对本人转账'});
      continue;
    }
    if (check) {rows.push({...base,kind:'return',to:accountId,toName:accountName,evidenceType:'check-deposit'});continue;}
    if (s.direction!=='outflow' || (r.classificationOverride?.kind || s.kind)!=='expense') continue;
    if (r.transactionId) {
      const tx=byTxId.get(r.transactionId);
      if (!tx || tx.type!=='expense' || !(tx.statementLines || []).some(l=>(l.key===s.key||l.key===r.legacyKey) && l.accountId===bindings[0].accountId && l.amountCents===s.cents)) continue;
    }
    const name=typeof s.raw.merchant_name==='string' && s.raw.merchant_name.trim() || s.description;
    const merchant=merchantFor(nodes,name);
    if (r.state==='review' && !merchant && !saved) continue;
    const sameMerchant=saved?.bankEvidence?.type==='merchant-spend' && merchantKey(saved.bankEvidence.merchantName || '')===merchantKey(name);
    rows.push({...base,kind:'spend',from:accountId,fromName:accountName,merchantId:merchant?.id || (sameMerchant?saved.merchantId:undefined),merchantName:name,
      ...(merchant || sameMerchant?{evidenceType:'merchant-spend' as const}:{})});
  }
  for (const tx of owned) {
    if (tx.type!=='expense') continue;
    for (const line of tx.statementLines || []) {
      if (claimed.has(line.key) || !line.key || line.amountCents<=0) continue;
      const node=byAccount.get(line.accountId);
      if (!node || (node.stage==='off' && !isPayoutChannel(node))) continue;
      claimed.add(line.key);
      const merchant=merchantFor(nodes,line.merchant);
      rows.push({id:'bank:'+line.key,date:line.date,amountCents:line.amountCents,kind:'spend',source:'bank',sourceLabel:'银行对账单',
        from:node.id,fromName:node.name,merchantId:merchant?.id,merchantName:line.merchant,...(merchant?{evidenceType:'merchant-spend' as const}:{})});
    }
  }
  return rows;
}

type Parts = ReadonlyArray<Pick<FlowMovementInput['parts'][number],'from'|'to'|'amountCents'>>;
export function bankActivityMatchesParts(item:FlowActivityItem|undefined,parts:Parts,merchantId?:string) {
  if (!item || parts.length===0 || parts.reduce((n,p)=>n+p.amountCents,0)!==item.amountCents) return false;
  if (item.evidenceType==='merchant-spend') return parts.every(p=>p.from===item.from && (p.to===item.merchantId || merchantId===item.merchantId));
  if (item.evidenceType==='check-deposit') return parts.every(p=>p.to===item.to);
  return false;
}
function resolvedEvidence(bank:FlowActivityItem[], manual:FlowRecord[]) {
  const linked=new Map<string,FlowRecord[]>();
  for (const r of manual) if (r.bankActivityId) {
    const entries=linked.get(r.bankActivityId) || [];
    entries.push(r); linked.set(r.bankActivityId,entries);
  }
  const resolved=new Set(bank.filter(item=>{
    const parts=linked.get(item.id);
    if (!parts || !parts.every(r=>r.date===item.date && r.groupId===parts[0].groupId && r.merchantId===parts[0].merchantId)) return false;
    const snapshot=parts[0].bankEvidence;
    if (!snapshot) return bankActivityMatchesParts(item,parts,parts[0].merchantId);
    return snapshot.amountCents===item.amountCents && snapshot.date===item.date && snapshot.from===item.from && snapshot.to===item.to &&
      merchantKey(snapshot.merchantName || '')===merchantKey(item.merchantName || '') &&
      parts.reduce((n,p)=>n+p.amountCents,0)===item.amountCents;
  }).map(r=>r.id));
  return {resolved,linked};
}
export function readCardFlowPending(user:User,transactions:readonly Transaction[]) {
  const bank=readPostedFlowActivity(user,transactions), {resolved,linked}=resolvedEvidence(bank,user.cardFlow?.records || []);
  return sorted(bank.filter(r=>r.evidenceType && !resolved.has(r.id)).map(r=>linked.has(r.id)?{...r,groupId:linked.get(r.id)![0].groupId,sourceLabel:'凭证已变更'}:r));
}
function manualItem(r:FlowRecord,nodes:Map<string,FlowNode>,origin?:FlowActivityItem):FlowActivityItem {
  const from=nodes.get(r.from),to=nodes.get(r.to);
  const kind=r.kind||movementKind(from,to);
  const purpose=r.purpose || (kind==='return'?'return':kind==='transfer'?'transfer':to?.stage==='merchant'?'ordinary-spend':to?.stage==='channel'?'channel-funding':undefined);
  return {...r,...(r.bankActivityId && !origin?{evidenceUnavailable:true as const}:{}),recordId:r.id,kind,purpose,time:origin?.time || r.time,sourceLabel:r.bankActivityId?(origin?'银行流水 · 已补充':'手动登记 · 原凭证待核对'):'手动登记'};
}
export function readCardFlowActivity(user:User,transactions:readonly Transaction[],date:string) {
  return readCardFlowActivityRange(user,transactions,date,date);
}
/** Reconcile the original bank evidence once, even for a monthly report. */
export function readCardFlowActivityRange(user:User,transactions:readonly Transaction[],start:string,end:string) {
  const inRange=(date?:string):date is string=>!!date && date>=start && date<=end;
  const model=readCardFlow(user);
  const bank=readPostedFlowActivity(user,transactions);
  const bankById=new Map(bank.map(r=>[r.id,r]));
  const day=bank.filter(r=>inRange(r.date));
  const manual=user.cardFlow?.records || [];
  const {resolved,linked}=resolvedEvidence(bank,manual);
  const byId=new Map(model.nodes.map(n=>[n.id,n]));
  const manualItems:FlowActivityItem[]=[];
  for (const r of manual) {
    if (!inRange(r.date) && !inRange(r.arrivedDate)) continue;
    const origin=r.bankActivityId?bankById.get(r.bankActivityId):undefined;
    if (origin && !resolved.has(origin.id)) continue; // A changed receipt takes precedence until corrected.
    const item=manualItem(r,byId,origin);
    if (r.status==='in-transit' && r.arrivedDate!==r.date) {
      if (inRange(r.date)) manualItems.push({...item,id:item.id+':sent',date:r.date,phase:'sent'});
      if (inRange(r.arrivedDate)) manualItems.push({...item,id:item.id+':received',date:r.arrivedDate,time:undefined,phase:'received'});
    } else manualItems.push(item);
  }
  return sorted([...day.filter(r=>!resolved.has(r.id)).map(r=>linked.has(r.id)?{...r,groupId:linked.get(r.id)![0].groupId,sourceLabel:'凭证已变更'}:r),...manualItems]);
}
export function readCardFlowInTransit(user:User,asOf:string) {
  const nodes=readCardFlow(user).nodes;
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const byAccount=new Map(nodes.flatMap(n=>n.accountId?[[n.accountId,n] as const]:[]));
  const byKey=new Map((user.bankImport?.records || []).map(r=>[r.key,r]));
  const transfers=(user.financeAccountTransfers || []).filter(t=>t.fromDate && t.toDate && t.fromDate<=asOf && asOf<t.toDate)
    .flatMap(t=>transferRows(t,byAccount,nodes,byKey,user.bankImport).filter(r=>r.phase==='sent'));
  const manual=(user.cardFlow?.records || []).filter(r=>r.status==='in-transit' && r.date<=asOf && (!r.arrivedDate || asOf<r.arrivedDate))
    .map(r=>({...manualItem(r,byId),phase:'sent' as const}));
  return sorted([...transfers,...manual]);
}

