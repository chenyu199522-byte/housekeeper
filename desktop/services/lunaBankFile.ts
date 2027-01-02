import type { FinanceRecurring, Transaction, User } from '../types';
import { activeProfile } from './assistantProfile';
import { db } from './db';
import { currentFinanceUser, profileEntries, readCollection, financeChanged } from './financeCatalog';
import { storageSetBatch, flushStorage } from './storage';
import { parseBankSnapshot } from './financeBankSync';
import { bankSpendingPreview } from './financeBankSpending';
import { financeCategory, matchesOriginalTransaction, parseFinancesExport, sourceKey, validSourceDate, type SourceBatch, type SourceTransaction } from './bankSourceAdapter';
import { bankSettlement } from './bankSettlement';
import {isPlaidFile,parsePlaidFile,stagePlaidChanges} from './lunaPlaid';
import { bankFetchCheckpoint, bankFetchPlan } from './bankFetchPlan';
import { classificationAnchor } from './bankClassificationRules';
import { prepareBankReview, type BankReviewDecision } from './bankReview';
import { rewardEvidence } from './bankRewardReceipts';
import {stageImportedRewards,rewardBatchEntries} from './bank-rewards/payouts';
import { nonPurchase } from './bankPurchaseEvidence';
import { bankLedgerId } from './bankLedgerIndex';
import {
  bankRecordIdentityHold, emptyBankState, readBankWeeklyCardLedger, reconcileBankBatch, type BankImportState, type BankRule
} from './bankImportState';

type Options = {
  op:string; accountId?:string; sourceAccountId?:string; raw?:unknown;
  baseRevision?:string; planDigest?:string;
};
type Body = Record<string,unknown>;
type FileReceipt = {request:string; baseRevision:string; portableSources?:string[]};
function check(value:unknown, reason:string):asserts value {
  if (!value) throw Error(reason);
}
function allowed(input:unknown, keys:string[]):asserts input is Body {
  check(input && typeof input==='object' && !Array.isArray(input) && Object.keys(input).every(k=>keys.includes(k)),
    '银行指令包含不支持的字段 / Unexpected bank command fields.');
}
function text(input:unknown):string {
  check(typeof input==='string' && input.trim() && input.length<=2000, '字段缺失或过长 / Missing or invalid field.');
  return input;
}
function safeFields(raw:unknown,depth=0) {
  if (!raw || typeof raw!=='object') return;
  check(depth<50,'文件嵌套过深 / Nested document limit exceeded.');
  for(const [k,v] of Object.entries(raw)){
    check(!/^(proto|constructor|prototype|userId|password|passcodeHash|apiKey|accessToken|refreshToken|clientSecret|clientId|secret|publicToken|linkToken|authorization|authRecoveryHash|cardNumber|accountNumber|cvv|cvc|pin)$/i.test(k.replace(/[_-]/g,'')),
      '请勿提供密钥、完整账户号码或配置文件 / Credentials, full account numbers and private configuration are not accepted.');
    safeFields(v,depth+1);
  }
}
async function hash(value:unknown) {
  const raw=JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),
    b=>b.toString(16).padStart(2,'0')).join('');
}

function bankId(value:unknown) {
  check(typeof value==='string' && value.trim()===value && value.length>0 && value.length<=2000 &&
    !/[\u0000-\u001f\u007f]/.test(value),'来源编号为空或含歧义字符 / Invalid bank source identifier.');
}
function bankType(value:unknown) {
  check(typeof value==='string','银行账户类型缺失 / Missing bank account type.');
  const type=value.toLowerCase();
  if(type==='credit')return 'credit';
  if(['depository','checking','debit','savings'].includes(type))return 'depository';
  throw Error('只支持信用卡、借记卡、支票和储蓄账户 / Unsupported bank account type.');
}

function selectSource(user:User, state:BankImportState, raw:Body, localId:string, sourceId:string, request:string) {
  // Parse and validate the entire original export before selecting a single source.
  // Don't accept normalized rows or silently import other cards listed in the file.
  bankId(sourceId);
  const plaid=isPlaidFile(raw)?parsePlaidFile(raw,state,sourceId,request):undefined;
  const parsed=plaid?.batch??parseFinancesExport(raw);
  const original=parsed.accounts.find(a=>a.id===sourceId);
  check(original && original.raw.account_id===sourceId,'导出中没有指定来源账户 / Source account missing from file.');
  // Preserve provider fields verbatim for later inspection. Only the UI-facing
  // type is canonicalized for the desktop importer and spending view.
  const source={...original,type:bankType(original.raw.type)};
  const snapshot=parseBankSnapshot(source,parsed.fetchedAt);
  const local=user.financeAccounts!.find(a=>a.id===localId)!;
  check(local.accountType===snapshot.accountType,'请核对信用卡或借记卡类型 / Card type mismatch.');
  const prior=state.accounts.find(a=>a.id===sourceId);
  check(!prior||!!prior.plaid===!!plaid,'请勿混用已绑定的银行来源 / Bank provider mismatch.');
  if(prior) {
    check(prior.raw.account_id===sourceId&&source.type===bankType(prior.raw.type)&&
      source.type===bankType(prior.type),'来源账户编号或类型改变 / Source account identity changed.');
    const before=String(prior.raw.type).toLowerCase(),after=original.type.toLowerCase();
    check(!(['checking','savings'].includes(before)&&['checking','savings'].includes(after)&&before!==after),
      '支票及储蓄账户类型冲突，请核对原账户。');
  }
  const binding=state.bindings.find(b=>b.sourceAccountId===sourceId);
  check(!state.bindings.some(b=>b.accountId===localId&&b.sourceAccountId!==sourceId) &&
    (!binding || (!binding.canonicalSourceAccountId && binding.accountId===localId)) &&
    state.bindings.filter(b=>b.sourceAccountId===sourceId).length<=1,
    '来源已有其他绑定，请先核对原账户 / Existing binding requires review.');
  check(!prior?.observedAt || Date.parse(parsed.fetchedAt)>=Date.parse(prior.observedAt),
    '银行文件早于上次核对时间 / Stale bank file.');
  const sameBank=(name:string)=>name.trim().toLowerCase()===source.institution.trim().toLowerCase();
  const wallet=user.cardFlow?.walletProfiles?.filter(p=>p.nodeId==='account:'+localId)||[];
  if(snapshot.mask)check((!prior?.raw.mask||prior.raw.mask===snapshot.mask) &&
    !wallet.some(p=>p.last4&&/^\d{4}$/.test(snapshot.mask!)&&p.last4!==snapshot.mask),
    '卡片尾号不符，请核对绑定 / Card suffix mismatch.');
  if(snapshot.persistentId)check(!state.accounts.some(a=>a.id!==sourceId && sameBank(a.institution) &&
    a.raw.persistent_account_id===snapshot.persistentId),'银行已有同一账户的另一来源编号，请核对重连。');
  for(const account of user.financeAccounts!)for(const old of account.bankSnapshots||[]){
    const duplicate=old.sourceAccountId===sourceId||
      (snapshot.persistentId&&old.persistentId===snapshot.persistentId&&sameBank(old.institution));
    check((!duplicate&&account.id!==localId) ||
      (account.id===localId&&old.sourceAccountId===sourceId&&(!old.mask||!snapshot.mask||old.mask===snapshot.mask)),
      '该来源或卡片已有其他绑定，请核对重连 / Check an existing card connection.');
  }
  const transactions=parsed.transactions.filter(t=>t.accountId===sourceId);
  const removals=plaid?.removed.filter(r=>r.accountId===sourceId).length??0;
  check(transactions.length||removals||plaid&&!parsed.transactions.length&&!plaid.removed.length,
    '指定账户没有交易 / No transactions for this account.');
  for(const t of transactions){
    bankId(t.id);
    if(t.raw.pending_transaction_id!=null)bankId(t.raw.pending_transaction_id);
    if(t.raw.refund_of_transaction_id!=null)bankId(t.raw.refund_of_transaction_id);
  }
  const batch:SourceBatch={...parsed,accounts:[source],transactions};
  if(!binding)state.bindings.push({sourceAccountId:sourceId,accountId:localId,startDate:local.openingDate});
  return {batch,plaid,source:{name:source.name,institution:source.institution,type:source.type,originalType:original.type,
    mask:snapshot.mask&&/^\d{4}$/.test(snapshot.mask)?snapshot.mask:undefined,
    fetchedAt:batch.fetchedAt,newBinding:!binding,startDate:binding?.startDate??local.openingDate,
    ...(plaid?{format:plaid.format,removed:removals,balancesImported:false}:{}),
    selected:transactions.length+removals,excluded:parsed.transactions.length-transactions.length+(plaid?.removed.length??0)-removals}};
}

async function overview(user:User, ledger:Transaction[], plans:FinanceRecurring[], accountId?:string) {
  const state=user.bankImport||emptyBankState();
  const bindings=state.bindings.filter(b=>!accountId||b.accountId===accountId);
  const ids=new Set(bindings.map(b=>b.sourceAccountId));
  const sources=state.records.filter(r=>ids.has(r.source.accountId));
  const posted=new Set(ledger.filter(t=>t.userId===user.id&&t.type==='expense'&&
    (!accountId||t.assetAccountId===accountId)).map(t=>t.id));
  const spending=bankSpendingPreview(user,ledger,plans).filter(t=>!accountId||t.assetAccountId===accountId);
  const refunds=spending.filter(t=>t.bankSpendingStatus==='refund'&&t.refundFor&&posted.has(t.refundFor.transactionId));
  const refundIds=new Map(refunds.map(r=>[r.sourceId,r.refundFor!.transactionId]));
  const lines=new Map(ledger.filter(t=>t.userId===user.id).map(t=>[t.id,t]));
  const sum=(list:Transaction[])=>list.reduce((n,t)=>{
    const value=n+Math.round(t.amount*100);
    check(Number.isSafeInteger(value),'金额合计超出安全范围。');
    return value;
  },0);
  const transactions=new Set(sources.flatMap(r=>r.transactionId&&posted.has(r.transactionId)?[r.transactionId]:[]));
  const expenseCents=sum([...transactions].map(id=>lines.get(id)!));
  const refundCents=-sum(refunds);
  return {bindings,rules:state.rules.filter(r=>ids.has(r.sourceAccountId)),summary:{
    pending:sources.filter(r=>r.state==='pending').length,review:sources.filter(r=>r.state==='review').length,
    replaced:sources.filter(r=>r.state==='replaced').length,appliedSources:sources.filter(r=>r.state==='applied').length,
    linkedExpenses:transactions.size,linkedExpenseCents:expenseCents,
    pendingExpenseCents:sum(spending.filter(r=>r.bankSpendingStatus==='pending')),
    confirmedRefundCents:refundCents,refundCount:refunds.length,netExpenseCents:expenseCents-refundCents,
  },records:await Promise.all(sources.map(async r=>{
    const row=r.transactionId?lines.get(r.transactionId):undefined;
    return {sourceAccountId:r.source.accountId,sourceId:r.source.id,pendingId:r.source.pendingId,
      ...(r.source.provider?{provider:r.source.provider,plaidChange:r.plaidReview?.action,
        proposedCents:r.plaidReview?.candidate?.cents,proposedDate:r.plaidReview?.candidate?.date,
        proposedDirection:r.plaidReview?.candidate?.direction}:{}),
      kind:r.source.kind,confirmedKind:r.classificationOverride?.kind,resolution:r.resolution,
      evidenceDigest:r.state==='review'||r.resolution?.action==='ignore'||r.classificationOverride||!r.source.pending&&r.source.postedDate
        ?await hash([user.id,r.source]):undefined,
      state:r.state,observedAt:r.observedAt,date:r.source.date,postedDate:r.source.postedDate,
      amountCents:r.source.cents,direction:r.source.direction,description:r.source.description,sourceCategory:r.source.category,
      reason:r.reason,reviewCause:r.reviewCause,ledgerId:row?.id,category:row?.category,projectId:row?.projectId,
      ledgerDate:row?.date,ledgerDescription:row?.description,ledgerPostedDate:row?.assetDate,ledgerType:row?.type,
      ledgerAmountCents:row?Math.round(row.amount*100):undefined,refundFor:refundIds.get(r.key)};
  }))};
}

// User decisions are separate commands. No field in the bank file grants
// authority to learn a rule, change a category or attach a manual transaction.
function changeRule(user:User,state:BankImportState,sourceId:string,raw:Body) {
  allowed(raw,['requestId','sourceCategory','direction','category','projectId','remove']);
  const sourceCategory=text(raw.sourceCategory);
  const direction=raw.direction;
  check(direction==='inflow'||direction==='outflow','请核对资金方向。');
  const matches=(r:BankRule)=>r.sourceAccountId===sourceId&&r.sourceCategory===sourceCategory&&r.direction===direction;
  const before=state.rules.filter(matches);
  check(before.length<=1,'已有多条分类规则，须先核对。');
  state.rules=state.rules.filter(r=>!matches(r));
  if(raw.remove===true){
    check(before.length===1&&raw.category===undefined&&raw.projectId===undefined,'请核对要移除的原规则。');
    return {removed:before[0]};
  }
  const category=text(raw.category),projectId=text(raw.projectId);
  check(raw.remove===undefined&&user.financeCategoryDefinitions?.some(c=>c.id===category&&c.active)&&
    user.financeProjects?.some(p=>p.id===projectId&&p.active),'分类或项目无效。');
  const rule:BankRule={sourceAccountId:sourceId,sourceCategory,direction,category,projectId};
  state.rules.push(rule);
  return {previous:before[0],rule};
}

function checkRisk(state:BankImportState,s:SourceTransaction) {
  // A credit or reversal may link back to this debit even when the debit
  // itself contains no reference. Never clear either side via a shortcut.
  const references=['refund_of_transaction_id','reversal_of_transaction_id','original_transaction_id'];
  check(!references.some(k=>s.raw[k])&&!state.records.some(r=>r.source.accountId===s.accountId&&
    references.some(k=>r.source.raw[k]===s.id||s.pendingId&&r.source.raw[k]===s.pendingId))&&
    !['is_refund','is_reversal','is_disputed','disputed','chargeback','fraud','is_fraud','risk_flag','risk_hold'].some(k=>s.raw[k])&&
    !/refund|reversal|reversed|chargeback|dispute|fraud|退款|冲正|撤销|拒付|争议|欺诈/i.test(
      [s.raw.name,s.raw.merchant_name,financeCategory(s.raw,'primary'),s.category].join(' ')),
    '涉及退款、冲正或风险标记，须单独核对。');
}

// A correction identifies an existing local posting from its exact, privately
// read source. Never accept the caller's own account, amount or ledger pointers.
async function verifiedPosting(user:User,localId:string,sourceId:string,id:unknown,digest:unknown) {
  bankId(id);
  const key=sourceKey(sourceId,text(id)),state=user.bankImport!;
  const bindings=state.bindings.filter(b=>b.sourceAccountId===sourceId);
  const records=state.records.filter(r=>r.key===key||r.source.accountId===sourceId&&r.source.id===id);
  const [record]=records;
  check(!record?.plaidReview,'请先核对银行更正或撤销 / Unresolved Plaid event.');
  check(bindings.length===1&&bindings[0].accountId===localId&&!bindings[0].canonicalSourceAccountId&&
    records.length===1&&record.key===key&&record.source.key===key&&record.source.accountId===sourceId&&
    record.source.id===id&&!record.source.pending&&record.source.postedDate&&record.source.cents>0&&
    !bankRecordIdentityHold(state,record)&&matchesOriginalTransaction(record.source)&&
    digest===await hash([user.id,record.source]),'请核对唯一绑定、正式流水及原始凭据摘要。');
  return record;
}

async function decision(user:User,ledger:Transaction[],localId:string,sourceId:string,raw:Body) {
  const action=raw.action;
  const fields=['requestId','sourceId','action','reason'];
  if(action==='confirm-distinct'||action==='mark-duplicate'||action==='undo-duplicate'||action==='edit-bank-entry'||action==='undo-bank-edit'){
    const extra=action==='confirm-distinct'?['confirmedKind','category','projectId']:
      action==='mark-duplicate'?['counterpartSourceId','counterpartEvidenceDigest']:
      action==='edit-bank-entry'?['category','projectId','businessDate','description','ledgerCents','ledgerType']:[];
    allowed(raw,[...fields,'evidenceDigest',...extra]);
    const record=await verifiedPosting(user,localId,sourceId,raw.sourceId,raw.evidenceDigest);
    const s=record.source;
    const input:BankReviewDecision={key:record.key,action,reason:text(raw.reason),expectedAccountId:localId,
      expectedAmountCents:s.cents,expectedFingerprint:classificationAnchor(s).fingerprint};
    if(action==='confirm-distinct'){
      const kind=s.direction==='inflow'?'income':'expense';
      checkRisk(user.bankImport!,s);
      check(raw.confirmedKind===kind&&!nonPurchase(s)&&s.kind!=='transfer'&&s.kind!=='settlement'&&
        [s.raw.name,s.raw.merchant_name].some(x=>typeof x==='string'&&x.trim())&&
        !/transfer|repayment|cash advance|转账|还款/i.test([s.raw.name,s.raw.merchant_name,s.category].join(' ')),
        '请核对本人确认的独立收支方向和原始性质。');
      input.confirmedKind=kind;
      input.category=text(raw.category);
      input.projectId=text(raw.projectId);
    }else if(action==='mark-duplicate'){
      const other=await verifiedPosting(user,localId,sourceId,raw.counterpartSourceId,raw.counterpartEvidenceDigest);
      checkRisk(user.bankImport!,s);
      checkRisk(user.bankImport!,other.source);
      check(other.key!==record.key&&other.state==='applied'&&other.transactionId,'必须指定另一笔已入账的原流水。');
      input.counterpartKey=other.key;
      input.counterpartFingerprint=classificationAnchor(other.source).fingerprint;
      if(record.transactionId)input.transactionId=record.transactionId;
    }else if(action==='edit-bank-entry'){
      if('businessDate' in raw){
        input.businessDate=text(raw.businessDate);
        check(validSourceDate(input.businessDate),'请提供有效的业务日期（YYYY-MM-DD）。');
      }
      if('description' in raw){
        input.description=text(raw.description);
        check(input.description.length<=120,'商家或说明不能超过 120 个字符。');
      }
      if('category' in raw)input.category=text(raw.category);
      if('projectId' in raw)input.projectId=text(raw.projectId);
      if('ledgerCents' in raw){
        check(typeof raw.ledgerCents==='number'&&Number.isSafeInteger(raw.ledgerCents)&&raw.ledgerCents>0,
          '账本金额须为正整数美分。');
        input.ledgerCents=raw.ledgerCents;
      }
      if('ledgerType' in raw){
        check(raw.ledgerType==='income'||raw.ledgerType==='expense','请核实个人账本收支方向。');
        check(record.applied?.type===raw.ledgerType||input.category&&input.projectId,'更正收支方向时须同时指定类别和项目。');
        input.ledgerType=raw.ledgerType;
      }
      check(input.businessDate||input.description||input.category||input.projectId||input.ledgerCents||input.ledgerType,'请指定要更正的账本字段。');
    }else if(action==='undo-bank-edit'){
      const history=record.receiptChanges||[],undone=new Set(history.map(h=>h.undoes));
      const latest=history.filter((event,i)=>event.action!=='undo-bank-edit'&&!undone.has(i)).at(-1);
      check(latest?.action==='edit-bank-entry','请核对最近一笔可撤销的个人账本更正。');
    }
    return input;
  }
  check(action==='ignore'||action==='apply'||action==='link'||action==='correct-expense-category'||action==='undo-expense-correction',
    '不支持此核对操作 / Unsupported decision.');
  const cycle=action==='ignore';
  const purchase=action==='apply'&&'confirmedKind' in raw;
  if(cycle)allowed(raw,[...fields,'confirmedCycle','evidenceDigest']);
  else if(purchase)allowed(raw,[...fields,'confirmedKind','evidenceDigest','category','projectId']);
  else allowed(raw,action==='link'?[...fields,'transactionId']:action==='undo-expense-correction'?fields:[...fields,'category','projectId']);
  const key=sourceKey(sourceId,text(raw.sourceId));
  const record=user.bankImport!.records.find(r=>r.key===key);
  check(!record?.plaidReview,'请先核对银行更正或撤销 / Unresolved Plaid event.');
  check(record && !record.source.pending && record.source.postedDate && record.source.cents>0,'请核对原银行正式流水。');
  const s=record.source;
  const input:BankReviewDecision={key,action,reason:text(raw.reason)};
  if(cycle||purchase){
    const state=user.bankImport!;
    const bindings=state.bindings.filter(b=>b.sourceAccountId===sourceId);
    check(bindings.length===1&&bindings[0].accountId===localId&&!bindings[0].canonicalSourceAccountId&&
      !state.bindings.some(b=>b.accountId===localId&&b.sourceAccountId!==sourceId&&!b.canonicalSourceAccountId)&&
      s.date>=bindings[0].startDate&&s.accountId===sourceId&&s.id===raw.sourceId&&
      state.records.filter(r=>r.key===key||r.source.accountId===sourceId&&r.source.id===s.id).length===1,
      '请核对来源唯一绑定及起始日期。');
    check(record.state==='review'&&record.reviewCause==='unclassified'&&!record.transactionId&&!record.applied&&
      !record.legacyKey&&!record.resolution&&!record.transferId&&!record.internalPair&&!record.payoutGroup&&
      !record.ownTransferReceipt&&!record.ownTransferDebit&&!record.manualReviewFingerprint&&!bankRecordIdentityHold(state,record)&&
      !record.classificationOverride&&!record.classificationPreservation&&!record.rewardReceipt&&
      !record.weeklyCardIncomeLink&&!record.recheckTicket&&!record.ignoredEvidenceConflict&&!record.appliedTransfer&&!record.legacyFingerprint&&!record.appliedRuleId&&
      !record.transferFingerprint&&!record.appliedFromHold&&!record.awaitingPostingKey&&!record.reopenedFrom&&
      !record.expenseAudit?.length&&!record.receiptChanges?.length&&!user.financeAccountTransfers?.some(t=>t.sourceKeys?.includes(key))&&
      !ledger.some(t=>t.userId===user.id&&(t.sourceId===key||t.id===bankLedgerId(user.id,key)||t.statementLines?.some(line=>line.key===key))),
      '仅可处理无关联、无冲突的待分类正式流水。');
    check(matchesOriginalTransaction(s)&&[s.raw.name,s.raw.merchant_name].some(x=>typeof x==='string'&&x.trim())&&
      raw.evidenceDigest===await hash([user.id,s]),'原始凭据不足或已变化，请重新核对。');
    checkRisk(state,s);
    if(cycle){
      check(raw.confirmedCycle===true&&(s.kind==='unknown'||s.kind==='transfer'||
        s.kind==='expense'&&s.direction==='outflow'&&!nonPurchase(s)),
        '须本人确认资金循环，仅保留来源。');
    }else{
      check(raw.confirmedKind==='expense'&&s.kind==='unknown'&&s.direction==='outflow'&&!nonPurchase(s)&&
        !/transfer|repayment|refund|reversal|cash advance|转账|还款|退款/i.test([s.raw.name,s.raw.merchant_name,s.category].join(' ')),
        '仅允许本人确认性质未知的实际消费。');
      input.confirmedKind='expense';
    }
  }
  if(action==='correct-expense-category'||action==='undo-expense-correction'){
    Object.assign(input,{expectedAccountId:localId,expectedFingerprint:classificationAnchor(s).fingerprint,expectedAmountCents:s.cents});
  }else{
    check(!record.transactionId&&!record.applied&&!record.legacyKey && !record.resolution &&
      (cycle||purchase||['expense','income','interest'].includes(s.kind)&&!nonPurchase(s)),
      '已有关联、退款、资金划转、工作结算或性质不明，不能通过普通入口记账。');
    if(action==='link'){
      const transactionId=text(raw.transactionId);
      const t=ledger.find(t=>t.userId===user.id&&t.id===transactionId);
      check(t && t.assetAccountId===localId && (!t.sourceType||t.sourceType==='manual') &&
        !t.statementLines?.length && Math.round(t.amount*100)===s.cents,
        '请核对已登记原流水的账户、金额和来源 / Check original manual transaction.');
      input.transactionId=transactionId;
    }else{
      check(record.reviewCause==='unclassified'&&s.date>=user.bankImport!.bindings.find(b=>b.sourceAccountId===sourceId)!.startDate,
        '请先核对可能重复的原流水、接入日期与资金归属。');
      const existing=ledger.some(t=>t.userId===user.id&&t.type===(s.direction==='outflow'?'expense':'income')&&
        Math.round(t.amount*100)===s.cents&&[t.date,t.assetDate].some(d=>d&&[s.date,s.postedDate!].some(date=>
          Math.abs(Date.parse(d.slice(0,10))-Date.parse(date))<=3*86400000)));
      check(!existing,'附近日期存在同额账目，须核对原流水并使用 link。');
    }
  }
  if(action==='apply'||action==='correct-expense-category'){
    input.category=text(raw.category);
    input.projectId=text(raw.projectId);
  }
  return input;
}

/** Local file operations run only inside Luna's serialized SQLite transaction.
 * The CLI never invokes a bank, grants a background job or changes its enabled flag.
 */
export async function lunaBankFile(userId:string,opt:Options) {
  activeProfile(userId);
  const user=currentFinanceUser(userId);
  const ledger=readCollection<Transaction>('chronos_transactions');
  const plans=readCollection<FinanceRecurring>('chronos_finance_recurring').filter(p=>p.userId===userId);
  const {op,accountId,sourceAccountId,raw}=opt;
  const target=user.financeAccounts?.find(a=>a.id===accountId);
  if(op==='status'){
    check(!accountId||target,'没有找到目标账户。');
    return {persisted:true,fetchPlan:bankFetchPlan(user.bankImport||emptyBankState(),new Date(),accountId),...await overview(user,ledger,plans,accountId)};
  }
  check(/^(?:rules-|review-)?(?:preview|commit)$/.test(op),'Unsupported bank operation.');
  check(accountId&&sourceAccountId&&target&&target.active&&!target.deleted,'请指定本人正在使用的账户。');
  check((user.currency||'USD')==='USD','当前银行导入只支持 USD。');
  const commit=op.endsWith('commit');
  const mode=op.startsWith('review-')?'review':op.startsWith('rules-')?'rules':'file';
  safeFields(raw);
  check(raw && typeof raw==='object'&&!Array.isArray(raw),'请提供 JSON 文件。');
  const body=raw as Body;
  const request=await hash([mode,accountId,sourceAccountId,body]);
  const id='luna-bank-'+(mode==='file'?request:await hash([mode,text(body.requestId)]));
  const state=structuredClone(user.bankImport||emptyBankState());
  const prior=state.controlJobs?.find(job=>job.id===id);
  if(prior){
    const receipt=prior.result as FileReceipt;
    check(receipt.request===request,'操作编号对应另一项银行请求，请核对原回执。');
    check(!commit||(prior.digest===opt.planDigest&&receipt.baseRevision===opt.baseRevision),'提交凭据与原回执不符。');
    return {alreadyApplied:true,applied:0,ledgerAdded:0,ledgerUpdated:0,persisted:true,
      receiptId:id,baseRevision:receipt.baseRevision,planDigest:prior.digest,...await overview(user,ledger,plans,accountId)};
  }
  const weekly=readBankWeeklyCardLedger(userId);
  const rewards=rewardEvidence(userId);
  const baseRevision=await hash([user,ledger,weekly,rewards,plans]);
  if(commit)check(opt.baseRevision===baseRevision,'资料已经变化，须重新预览 / Stale bank preview.');
  let next={...user,bankImport:state},rows=ledger;
  let changes:unknown,ledgerAdded=0,ledgerUpdated=0;
  let stagedRewards:ReturnType<typeof rewardEvidence>;
  if(mode==='file'){
    const {batch,source,plaid}=selectSource(user,state,body,accountId,sourceAccountId,request);
    if(plaid&&!source.selected){
      check(!commit,'没有变更，无需提交 / No changes to commit.');
      return {mode,noChanges:true,applied:0,persisted:false,ledgerAdded:0,ledgerUpdated:0,
        changes:{source,details:[]},...await overview(user,ledger,plans,accountId)};
    }
    const finishPlaid=plaid&&stagePlaidChanges(plaid,batch,sourceAccountId,state);
    const prepared=reconcileBankBatch(next,ledger,batch,undefined,weekly,rewards,undefined,plans);
    finishPlaid?.(prepared.state,prepared.details);
    stagedRewards=stageImportedRewards(next,prepared,batch,rewards);
    check(!prepared.result.failed&&!prepared.result.accountSync?.issues.length,
      prepared.result.accountSync?.issues[0]?.message||'文件含有无法安全处理的记录，已取消整批写入。');
    // Do not let a broad category mapping turn evidence of a refund,
    // transfer or repayment into independent earnings or expenses.
    const protectedKeys=new Set(batch.transactions.filter(t=>nonPurchase(t)).map(t=>t.key));
    check(!prepared.details.some(d=>protectedKeys.has(d.key)&&['added','updated'].includes(d.ledgerEffect||'')),
      '分类规则与退款、转账、还款或其他特殊凭据冲突，已暂停整批写入。请核对分类规则。');
    const settlement=bankSettlement(user.bankImport,prepared.state,prepared.details,batch.coverage.complete);
    if(!plaid)prepared.state.fetchProgress=bankFetchCheckpoint(prepared.state,batch,prepared.result,true);
    next={...next,bankImport:prepared.state,financeAccounts:prepared.financeAccounts};
    rows=prepared.rows;
    ledgerAdded=settlement.actualAdded;
    ledgerUpdated=settlement.updated+settlement.linked;
    changes={source,settlement,details:prepared.details.map(d=>({sourceId:d.sourceId,ledgerEffect:d.ledgerEffect,
      outcome:d.accountingOutcome,reason:d.reason,amountCents:d.amountCents,category:d.category,projectId:d.projectId}))};
  }else{
    check(state.bindings.some(b=>b.sourceAccountId===sourceAccountId&&b.accountId===accountId&&!b.canonicalSourceAccountId),
      '请先核对已绑定的来源账户和本地账户。');
    if(mode==='rules')changes=changeRule(user,state,sourceAccountId,body);
    else{
      const batch='decisions' in body;
      if(batch)allowed(body,['requestId','decisions']);
      const items=batch?body.decisions:[body];
      check(Array.isArray(items)&&items.length>0&&items.length<=100,'每批须有 1–100 项核对。');
      const selected:BankReviewDecision[]=[];
      const seen=new Set<string>();
      const purchases:typeof state.records[number]['source'][]=[];
      for(const item of items){
        if(batch)check(item&&typeof item==='object'&&!('requestId' in item)&&
          (item.action==='ignore'||item.action==='apply'&&item.confirmedKind==='expense'),'批次只接受消费确认或资金循环。');
        const d=await decision(next,ledger,accountId,sourceAccountId,item);
        check(!seen.has(d.key),'同一批次含重复来源。');
        seen.add(d.key);
        if(d.confirmedKind){
          const s=state.records.find(r=>r.key===d.key)!.source;
          check(!purchases.some(p=>p.cents===s.cents&&[p.date,p.postedDate!].some(a=>
            [s.date,s.postedDate!].some(b=>Math.abs(Date.parse(a)-Date.parse(b))<=3*86400000))),
            '批次内存在邻近同额消费，请核对。');
          purchases.push(s);
        }
        selected.push(d);
      }
      const prepared=prepareBankReview(next,ledger,selected,undefined,weekly,plans,rewards);
      const cycles=selected.filter(d=>d.action==='ignore');
      check(prepared.result.counts.ignored===cycles.length&&cycles.every(d=>prepared.state.records.some(r=>
        r.key===d.key&&r.state==='ignored'&&r.resolution?.action==='ignore'&&r.resolution.reason===d.reason&&
        !r.transactionId&&!r.transferId&&!r.applied&&!r.classificationOverride)),'资金循环核对失败。');
      rows=prepared.rows;
      // A review replays one source in the desktop engine. Do not advance any
      // other account's observation clock or refresh its balance in the process.
      next.bankImport={...state,records:prepared.state.records};
      changes=prepared.result;
      ledgerAdded=prepared.result.counts.added;
      ledgerUpdated=prepared.result.counts.linked+prepared.result.counts.corrected;
    }
  }
  const result=await overview(next,rows,plans,accountId);
  const planDigest=await hash(['luna-bank-v1',baseRevision,request,next,rows,changes,...(stagedRewards?[stagedRewards]:[])]);
  const preview={account:{id:accountId,name:target.name,type:target.accountType},sourceAccountId,mode,
    receiptId:id,baseRevision,planDigest,changes,ledgerAdded,ledgerUpdated,alreadyApplied:false};
  if(!commit)return {...preview,applied:0,persisted:false,...result};
  check(opt.planDigest===planDigest,'导入计划或目标不一致，须重新预览 / Bank import mismatch.');
  const native=window.katanos;
  check(native?.assistantEntryBackup&&native.saveSnapshot,'无法建立导入前快照。');
  const backup=await native.assistantEntryBackup({key:planDigest,payload:db.createFullBackupPayload()});
  check(backup?.fileName&&backup.digest,'备份验证失败，已停止。');
  activeProfile(userId);
  // Only rows created here may opt into the portable bank identity. Do not
  // rename existing desktop transactions or user-entered linked expenses.
  const existingIds=new Set(ledger.map(row=>row.id));
  const portableSources=rows.flatMap(row=>row.userId===userId&&!existingIds.has(row.id)&&
    row.sourceType==='statement_import'&&row.sourceId&&row.id===bankLedgerId(userId,row.sourceId)
      ? [row.sourceId] : []);
  const at=new Date().toISOString();
  if(mode==='review'&&typeof body.sourceId==='string'){
    const reviewed=next.bankImport.records.find(r=>r.key===sourceKey(sourceAccountId,body.sourceId as string));
    const event=body.action==='edit-bank-entry'||body.action==='undo-bank-edit'?reviewed?.receiptChanges?.at(-1):reviewed?.duplicateHistory?.at(-1);
    if(event&&event.action===body.action){event.at=at;event.requestId=id;}
  }
  (next.bankImport.controlJobs??=[]).push({id,digest:planDigest,at,
    result:{request,baseRevision,portableSources} satisfies FileReceipt});
  await storageSetBatch([...profileEntries(next),['chronos_transactions',JSON.stringify(rows)],...rewardBatchEntries(stagedRewards)]);
  financeChanged();
  await flushStorage();
  await native.saveSnapshot(db.createFullBackupPayload());
  const saved=currentFinanceUser(userId),savedRows=readCollection<Transaction>('chronos_transactions');
  if(stagedRewards)check((await hash(rewardEvidence(userId)))===(await hash(stagedRewards)),'额外收益读回不一致，已回滚。');
  check((await hash([saved.bankImport,saved.financeAccounts,savedRows]))===(await hash([next.bankImport,next.financeAccounts,rows])),
    '保存后读回失败，已回滚。');
  return {...preview,applied:1,persisted:true,...await overview(saved,savedRows,plans,accountId)};
}
