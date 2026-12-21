import type {Transaction,User} from '../types';
import {bankRecordIdentityHold,bankSourceFingerprint} from './bankImportState';
import {californiaPostedDate,matchBankClassification} from './bankClassificationRules';
import {bankLedgerId} from './bankLedgerIndex';
import {matchesOriginalTransaction,sourceCents} from './bankSourceAdapter';
import {accountNode,cardFlowStateOf,flowNodes,profileNodeId} from './cardFlowModel';
import {applyBenefit,profileOf,setWalletProfile,walletProduct,walletSnapshot} from './walletBenefits';
import {walletProducts} from './walletProducts';
import {localDateKey} from './localDate';
import {assertWalletProductMatch,walletCardNameKey} from './walletCardType';

type BenefitInput=Parameters<typeof applyBenefit>[2] & {
  date:string;transactionId?:string;ownerConfirmed?:true;reason?:string;
};
type CardInput={walletProduct?:string;opened?:string;expectedRevision:number;bill?:number;due?:number;uberTier?:import('./walletBenefits').ProfileFields['uberTier']};

// An asset account already appears in the wallet. Never create another
// standalone card with the same identity, including archived entries.
export function assertNewWalletCard(user:User,name:string,kind:string,product?:string) {
  const state=cardFlowStateOf(user);
  const norm=walletCardNameKey;
  const known=product||walletProduct(accountNode({id:'new',name,accountType:kind==='信用卡'?'credit':'debit',
    active:true,openingBalanceCents:0,openingDate:localDateKey()}))?.key;
  const cards=[...flowNodes(user,state),...(state.archivedNodes||[]).map(a=>a.node)];
  if(cards.some(c=>c.cardType===kind && (norm(c.name)===norm(name) ||
    known&&walletProduct(c,profileOf(user,c.id))?.key===known)))
    throw Error('卡夹已有同名或同产品卡片，请核对已有账户和归档，勿重复创建。');
}

function card(user:User,id:string) {
  const matches=flowNodes(user,cardFlowStateOf(user)).filter(n=>n.id===id);
  if(matches.length!==1 || matches[0].inLibrary===false || user.cardFlow?.libraryDeletedIds?.includes(id))
    throw new Error('卡片未找到、已移出卡夹或原 ID 不唯一。');
  if(matches[0].accountId && id!==profileNodeId(matches[0].accountId))
    throw new Error('卡片原 ID 与关联账户不一致，请先核对卡夹。');
  return matches[0];
}

export function walletView(user:User,id:string,date:string) {
  const profile=profileOf(user,id);
  const snapshot=walletSnapshot(user,id,date);
  const terms=walletProducts.find(p=>p.key===snapshot?.product);
  return {date,product:snapshot?.product,productName:terms?.name,rewardPlan:terms?.plan,
    productMatch:terms?(profile?.product?'specified':'name'):undefined,opened:profile?.opened,bill:profile?.bill,due:profile?.due,uberTier:profile?.uberTier,revision:snapshot?.revision??profile?.revision??0,
    officialSources:terms?.sources.map(([title,url])=>({title,url})),
    benefits:snapshot?.items??[]};
}

export function updateWalletProfile(user:User,id:string,data:CardInput) {
  const current=card(user,id);
  if((data.due||data.bill) && current.cardType!=='信用卡') throw Error('每月账单日和还款日仅适用于信用卡。');
  const {walletProduct,opened,expectedRevision,bill,due,uberTier}=data;
  assertWalletProductMatch(current.name,walletProduct);
  const patch={...(walletProduct&&{product:walletProduct}),...(opened&&{opened}),...(bill&&{bill}),...(due&&{due}),...(uberTier&&{uberTier})};
  if(!Object.keys(patch).length) throw new Error('请指定卡片型号、开卡日期、账单日、还款日或 Uber 等级。');
  const summary=()=>{
    const profile=profileOf(user,id);
    return {product:profile?.product,opened:profile?.opened,bill:profile?.bill,due:profile?.due,uberTier:profile?.uberTier,revision:profile?.revision??0};
  };
  const before=summary();
  if(before.revision!==expectedRevision) throw new Error('卡片版本已变更，请重新查询 walletCards。');
  if(Object.keys(patch).every(k=>before[k]===patch[k]))
    return {before,after:before,changed:false};
  setWalletProfile(user,id,patch,expectedRevision);
  return {before,after:summary(),changed:true};
}

// Full issuer credit descriptions only. Merchant receipts and generic cash back
// cannot establish redemption, even if the amount is exactly the monthly cap.
const creditDescriptions:Record<string,RegExp>={
  'amex:dining':/^(?:AMEX|AMERICAN EXPRESS)(?: GOLD(?: CARD)?)? DINING (?:STATEMENT )?CREDIT$/,
  'amex:resy':/^(?:AMEX|AMERICAN EXPRESS)(?: GOLD(?: CARD)?)? RESY (?:STATEMENT )?CREDIT$/,
  'amex:dunkin':/^(?:AMEX|AMERICAN EXPRESS)(?: GOLD(?: CARD)?)? DUNKIN['’]? (?:STATEMENT )?CREDIT$/,
  'amex:venue':/^(?:AMEX|AMERICAN EXPRESS) VENUE COLLECTION (?:CONCESSIONS )?CREDIT$/,
  'sapphire:hotel':/^(?:(?:CHASE )?SAPPHIRE PREFERRED (?:ANNUAL )?(?:CHASE TRAVEL )?|CHASE TRAVEL )HOTEL (?:STATEMENT )?CREDIT$/,
  'sapphire:trusted-traveler':/^(?:CHASE )?SAPPHIRE PREFERRED (?:GLOBAL ENTRY|TSA PRECHECK|NEXUS) (?:APPLICATION )?FEE CREDIT$/,
  'apple:cashback':/^(?:APPLE CARD )?DAILY CASH$/,
  'chasedebit:cashback':/^CHASE OFFERS? (?:CASH ?BACK|STATEMENT CREDIT)$/,
  'paypal:cashback':/^PAYPAL DEBIT(?: CARD)? CASH ?BACK(?: REWARD)?$/,
  'venmo:cashback':/^VENMO STASH CASH ?BACK(?: REWARD)?$/,
  'varo:cashback':/^VARO CASH ?BACK(?: REWARD)?$/,
  'walmart:cashback':/^WALMART MONEYCARD CASH ?BACK(?: REDEMPTION)?$/,
  'onepay:cashback':/^ONEPAY (?:CASH ?BACK|REWARDS) REDEMPTION$/,
  'x:atm-first':/^X MONEY ATM FEE REIMBURSEMENT (?:1|FIRST)$/,
  'x:atm-second':/^X MONEY ATM FEE REIMBURSEMENT (?:2|SECOND)$/,
};
function bankEvidence(user:User,rows:readonly Transaction[],accountId:string|undefined,input:BenefitInput) {
  const {transactionId,sourceKey,amountCents,date,product,benefitId}=input;
  const bank=user.bankImport;
  if(!bank||!accountId||!!sourceKey===!!transactionId||!amountCents||input.clear||input.used!==undefined||input.ownerConfirmed)
    throw new Error('银行抵扣需已绑定的卡、一笔原来源键或交易 ID，以及该笔实际抵扣美分。不能混用本人确认。');
  const records=bank.records.filter(r=>sourceKey?r.key===sourceKey:r.transactionId===transactionId);
  if(records.length!==1) throw new Error('找不到唯一的银行原来源，请用 records-query 核对。');
  const record=records[0],s=record.source;
  if(record.state!=='applied'||!record.applied||!record.transactionId||s.pending||!s.postedDate||record.key!==s.key||
     !matchesOriginalTransaction(s)||bankRecordIdentityHold(bank,record)||record.awaitingPostingKey||record.reviewCause||
     record.ignoredEvidenceConflict||record.manualReviewFingerprint||record.recheckTicket||record.receiptChanges?.length||
     record.ownTransferDebit||record.ownTransferReceipt||record.transferId||record.rewardReceipt||record.internalPair||
     record.payoutGroup||record.weeklyCardIncomeLink||record.legacyKey||record.classificationPreservation||
     bank.records.some(r=>r!==record&&(r.key===record.key||r.source.key===record.key||r.transactionId===record.transactionId)))
    throw new Error('银行来源须为唯一、无重连隔离或冲突的已入账交易。');
  const bindings=bank.bindings.filter(b=>b.sourceAccountId===s.accountId);
  const accounts=user.financeAccounts?.filter(a=>a.id===accountId)??[];
  const type=walletProducts.find(p=>p.key===product)?.type;
  if(bindings.length!==1||bindings[0].accountId!==accountId||accounts.length!==1||accounts[0].deleted||
      accounts[0].active===false||accounts[0].accountType!==type)
    throw new Error('卡片与银行入账账户不一致或已失效。');
  const ledger=rows.filter(row=>row.id===record.transactionId||row.userId===user.id&&
    (row.sourceId===record.key||row.statementLines?.some(line=>line.key===record.key)));
  const row=ledger[0],line=row?.statementLines?.[0];
  if(ledger.length!==1||!line||row.userId!==user.id||row.id!==record.transactionId||row.id!==bankLedgerId(user.id,record.key)||
     row.sourceType!=='statement_import'||row.sourceId!==record.key||row.assetAccountId!==accountId||
     row.statementLines.length!==1||line.key!==record.key||line.fingerprint!==bankSourceFingerprint(s)||
     line.accountId!==accountId||line.merchant!==s.description||row.description!==s.description||
     JSON.stringify(row)!==JSON.stringify(record.applied))
    throw new Error('原账目已编辑、删除、存在重复或与银行入账快照不一致。');
  if(s.direction!=='inflow'||!['income','unknown'].includes(s.kind)&&!(product==='uber'&&s.kind==='settlement')||s.cents!==amountCents||
     row.type!=='income'||row.amount<=0||sourceCents(row.amount)!==amountCents||line.amountCents!==amountCents||
     row.incomeClass==='labor'||['interest','salary','uber','investment','other_labor'].includes(row.incomeType)||
     benefitId==='cashback'&&row.incomeType!=='cashback'||
     ['transfer_transaction_id','transfer_to_account_id','reversal_of_transaction_id','refund_of_transaction_id','original_transaction_id'].some(k=>s.raw[k]!=null)||
     line.date!==date||row.assetDate!==date||![s.postedDate,californiaPostedDate(s)].includes(date))
    throw new Error('抵扣金额、入账方向或账单日期与原流水不一致。');
  if(benefitId==='cashback'&&(product==='uber'||product==='x')) {
    // "Reward" is too broad on its own. Revalidate the exact existing bank
    // rule, its scope and weekday evidence rather than inferring from a brand.
    const match=matchBankClassification(bank.classification,s,{binding:bindings[0],bindings:bank.bindings});
    const preset=product==='uber'?'uber-reward':'x-cashback';
    if(match.action!=='income'||match.incomeType!=='cashback'||!match.ruleId||record.appliedRuleId!==match.ruleId||
       !bank.classification?.rules.some(r=>r.id===match.ruleId&&r.preset===preset)||
       match.postedLocalDate&&match.postedLocalDate!==date)
      throw new Error('返现流水与原先已确认的精确银行规则不一致，请本人确认。');
  }else {
    // The saved statement line may use merchant_name, while raw.name contains
    // a different narrative. Both must identify the same issuer credit.
    const pattern=creditDescriptions[product+':'+benefitId];
    const descriptions=[s.description,s.raw.name??s.description];
    if(!pattern||!descriptions.every(v=>typeof v==='string'&&pattern.test(v.normalize('NFKC').trim().toUpperCase().replace(/\s+/g,' '))))
      throw new Error('银行原文未明确此项权益返还。不能根据商户、消费或金额推断，需本人确认。');
  }
  return {sourceKey:record.key,transactionId:record.transactionId};
}

export function updateWalletBenefit(user:User,rows:readonly Transaction[],id:string,data:BenefitInput) {
  const node=card(user,id);
  const {product,benefitId,period,expectedRevision,date,amountCents,used,clear}=data;
  const value=()=>{
    const view=walletView(user,id,date);
    const item=view.benefits.find(i=>i.id===benefitId);
    if(view.product!==product||!item||item.period!==period) throw new Error('卡种、权益或周期不一致，请按日期重新查询 walletCards。');
    if(date>localDateKey()||view.opened&&date<view.opened) throw new Error('权益日期不能早于开卡日或晚于今天。');
    return {product,benefitId,period,date,revision:view.revision,title:item.title,kind:item.kind,
      amountCents:item.amountCents,used:item.used,origin:item.origin,sources:item.sources};
  };
  const before=value();
  if(expectedRevision!==before.revision) throw new Error('卡片版本已变更，请重新查询 walletCards。');
  if(Number(amountCents!==undefined)+Number(used!==undefined)+Number(!!clear)!==1||
     amountCents!==undefined&&before.kind!=='amount'||used!==undefined&&before.kind!=='toggle')
    throw new Error('金额权益填 amountCents，使用状态填 used，清空仅传 clear=true。');
  const proof=data.sourceKey||data.transactionId?bankEvidence(user,rows,node.accountId,data):undefined;
  if(!proof&&(!data.ownerConfirmed||!data.reason?.trim())) throw new Error('口述登记或更正须明确本人确认和原因。');
  if(proof&&(before.origin==='manual'||before.amountCents!==undefined&&!before.sources?.length))
    throw new Error('该权益已有手填或口述金额，不能用银行流水覆盖。');
  const changed=applyBenefit(user,id,{product,benefitId,period,expectedRevision,
    ...(amountCents!==undefined&&{amountCents}),...(used!==undefined&&{used}),...(clear&&{clear}),
    ...(proof&&{sourceKey:proof.sourceKey})},date,'assistant');
  return {before,after:{...value(),evidence:proof?'bank':'owner',...proof},changed};
}
