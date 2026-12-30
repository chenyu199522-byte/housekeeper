import type {FinanceRecurring, Transaction, User} from '../types';
import {classificationAnchor} from './bankClassificationRules';
import {bankSourceFingerprint} from './bankImportState';
import type {BankReviewDecision} from './bankReview';
import {validSourceDate,sourceKey} from './bankSourceAdapter';
import {normalizeTransaction} from './financeCatalog';
import {displayCandidates, type TransactionDisplayOverride} from './transactionDisplay';

export const receiptActions = ['edit-bank-entry','set-bank-display','clear-bank-display','undo-bank-edit'] as const;
export type ReceiptAction = typeof receiptActions[number];
export function isReceiptAction(action: string): action is ReceiptAction {
  return receiptActions.some(item=>item===action);
}
export interface ReceiptChange {
  action: ReceiptAction;
  reason: string;
  fingerprint: string;
  before: Transaction;
  after: Transaction;
  displayBefore?: TransactionDisplayOverride;
  displayAfter?: TransactionDisplayOverride;
  undoes?: number;
  at?: string;
  requestId?: string;
}
const same = (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const ledgerIncomeTypes = ['cashback','interest','promotion','investment','other_extra','salary','other_labor'];
const receiptFields = ['key','action','reason','expectedAccountId','expectedAmountCents','expectedFingerprint'];
export function stageReceiptEdit(user:User, rows:Transaction[], plans:FinanceRecurring[], d:BankReviewDecision) {
  if(!isReceiptAction(d.action))throw Error('请选择银行逐笔维护操作');
  const extra=d.action==='edit-bank-entry'?['category','projectId','entryIncomeType','businessDate','description','ledgerCents','ledgerType']:d.action==='set-bank-display'?['displayChoice']:[];
  if(Object.keys(d).some(k=>!receiptFields.includes(k)&&!extra.includes(k)))throw Error('此入口只接受该操作列出的字段');
  const state=user.bankImport;
  const records=state?.records.filter(r=>r.key===d.key)||[];
  const record=records[0], s=record?.source;
  if(!state||records.length!==1||!s||record.state!=='applied'||!s.postedDate||s.pending||
    s.key!==sourceKey(s.accountId,s.id)||s.key!==d.key||s.raw.transaction_id!==s.id||s.raw.account_id!==s.accountId||
    s.raw.pending!==false||s.cents!==d.expectedAmountCents||!Number.isSafeInteger(s.cents)||s.cents<=0||
    classificationAnchor(s).fingerprint!==d.expectedFingerprint||record.identityHold||record.ignoredEvidenceConflict||
    record.legacyKey||record.weeklyCardIncomeLink||record.internalPair||record.payoutGroup||record.transferId||
    record.ownTransferReceipt||record.ownTransferDebit||record.classificationPreservation||!record.applied||
    state.accountSync?.issues.some(i=>i.sourceAccountId===s.accountId&&i.blocksTransactions))
    throw Error('需要唯一、已正式入账且无其他资金关系的精确来源');
  const bindings=state.bindings.filter(b=>b.sourceAccountId===s.accountId);
  const linked=rows.filter(t=>t.userId===user.id&&(t.id===record.transactionId||t.sourceId===s.key||t.statementLines?.some(l=>l.key===s.key)));
  const row=linked[0],line=row?.statementLines?.[0];
  const previousEdit=record.receiptChanges?.at(-1);
  const overridden=!!previousEdit&&(previousEdit.fingerprint===d.expectedFingerprint||record.receiptPostingPins?.includes(previousEdit.fingerprint))&&same(previousEdit.after,row);
  if(!d.expectedAccountId||bindings.length!==1||bindings[0].accountId!==d.expectedAccountId||
    !user.financeAccounts?.some(a=>a.id===d.expectedAccountId&&!a.deleted&&a.active!==false)||
    linked.length!==1||row.id!==record.transactionId||row.sourceType!=='statement_import'||row.sourceId!==s.key||
    !same(row,record.applied)||row.statementLines?.length!==1||!line||line.key!==s.key||line.accountId!==d.expectedAccountId||
    line.amountCents!==Math.round(row.amount*100)||(line.fingerprint!==bankSourceFingerprint(s)&&(!record.priorProjection||line.fingerprint!==record.priorProjection))||
    row.assetAccountId!==d.expectedAccountId||(!overridden&&(Math.round(row.amount*100)!==s.cents||row.type!==(s.direction==='inflow'?'income':'expense')))||
    state.records.some(r=>r!==record&&(r.transactionId===row.id||r.classificationPreservation?.relatedSourceKey===s.key)))
    throw Error('请核对绑定、金额、原账和其他关联；该流水目前不能独立更正');
  const overrides=(user.transactionDisplay||[]).filter(o=>o.transactionId===row.id);
  if(overrides.length>1)throw Error('发现多个显示关联，须核对');
  let after=row, display:TransactionDisplayOverride|undefined=overrides[0], undoes:number|undefined;
  const history=record.receiptChanges||[];
  const hasAllocation=()=>plans.some(p=>p.userId===user.id&&p.expenseLinks?.some(l=>l.transactionId===row.id));
  if(d.action==='edit-bank-entry'){
    const type=d.ledgerType??row.type;
    const financial=d.ledgerType!==undefined||d.ledgerCents!==undefined;
    if(financial&&(!['income','expense'].includes(type)||d.ledgerCents!==undefined&&(!Number.isSafeInteger(d.ledgerCents)||d.ledgerCents<=0)||
       type!==row.type&&(!d.category||!d.projectId)||overrides.length||row.originalCurrency||
       hasAllocation()))throw Error('请核对个人账本金额、方向、分类、项目或相关分摊');
    if(d.category!==undefined&&!user.financeCategoryDefinitions?.some(c=>c.id===d.category&&c.active)||
       d.projectId!==undefined&&!user.financeProjects?.some(p=>p.id===d.projectId&&p.active)||
       d.entryIncomeType!==undefined&&(type!=='income'||!ledgerIncomeTypes.includes(d.entryIncomeType)))
      throw Error('指定的分类、项目或收入性质无效');
    if(d.businessDate!==undefined&&(typeof d.businessDate!=='string'||!validSourceDate(d.businessDate))||
       d.description!==undefined&&(typeof d.description!=='string'||!d.description.trim()||d.description.trim().length>120))
      throw Error('业务日期或商家名称无效');
    const allocation=d.ledgerCents!==undefined?{amount:d.ledgerCents/100,statementLines:[{...line,amountCents:d.ledgerCents}]}:{};
    after=normalizeTransaction({...row,...allocation,type,...(type!==row.type?{incomeClass:undefined,incomeType:undefined}:{}),date:d.businessDate??row.date,description:d.description?.trim()??row.description,category:d.category??row.category,projectId:d.projectId??row.projectId,
      ...(d.entryIncomeType?{incomeType:d.entryIncomeType,incomeClass:['salary','other_labor'].includes(d.entryIncomeType)?'labor':'extra'}:{})},user);
    if(!d.category&&!d.projectId&&!d.entryIncomeType&&!d.businessDate&&!d.description&&!financial)throw Error('请指定要更正的字段');
  }else if(d.action==='set-bank-display'){
    const c=d.displayChoice;
    if(!c||Object.keys(c).some(k=>!['planId','name','icon'].includes(k))||typeof c.name!=='string'||!c.name.trim()||c.name.trim().length>80||
      !['category','openai','apple','tesla'].includes(c.icon)||!displayCandidates(row,plans).some(p=>p.id===c.planId))
      throw Error('选择同一账户下已核实的单笔订阅及有效显示名称');
    display={transactionId:row.id,sourceKey:s.key,fingerprint:line.fingerprint,accountId:line.accountId,
      amountCents:s.cents,planId:c.planId,name:c.name.trim(),icon:c.icon};
  }else if(d.action==='clear-bank-display'){
    display=undefined;
  }else{
    const undone=new Set(history.map(e=>e.undoes));
    for(let i=history.length-1;i>=0;i--)if(history[i].action!=='undo-bank-edit'&&!undone.has(i)){undoes=i;break;}
    const last=undoes===undefined?undefined:history[undoes];
    if(!last||(last.fingerprint!==d.expectedFingerprint&&!record.receiptPostingPins?.includes(last.fingerprint))||!same(row,last.after)||!same(display,last.displayAfter))
      throw Error('原操作后账目或显示已改变，无法覆盖');
    const saved=last.before, savedLine=saved?.statementLines?.[0], priorDisplay=last.displayBefore;
    if(!saved||saved.userId!==user.id||saved.id!==row.id||saved.sourceType!==row.sourceType||saved.sourceId!==s.key||
       saved.assetAccountId!==row.assetAccountId||saved.statementLines?.length!==1||!savedLine||
       savedLine.key!==s.key||savedLine.accountId!==line.accountId||savedLine.fingerprint!==line.fingerprint||
       !Number.isSafeInteger(savedLine.amountCents)||savedLine.amountCents<=0||savedLine.amountCents!==Math.round(saved.amount*100)||
       (priorDisplay&&(priorDisplay.transactionId!==row.id||priorDisplay.sourceKey!==s.key||priorDisplay.accountId!==line.accountId)))
      throw Error('原账目、所属资料或来源不匹配，无法撤销');
    if((saved.type!==row.type||saved.amount!==row.amount)&&hasAllocation())
      throw Error('该账目已关联订阅分摊，不能撤销金额或方向更正');
    after=structuredClone(saved); display=priorDisplay;
  }
  if(same(row,after)&&same(display,overrides[0]))throw Error('这次操作没有变更');
  const entry:ReceiptChange={action:d.action,reason:d.reason,fingerprint:d.expectedFingerprint!,before:row,after,
    displayBefore:overrides[0],displayAfter:display,undoes};
  record.applied=structuredClone(after);record.receiptChanges=[...history,entry];
  if(!same(display,overrides[0])){
    user.transactionDisplay=(user.transactionDisplay||[]).filter(o=>o.transactionId!==row.id);
    if(display)user.transactionDisplay.push(display);
  }
  const fields=(tx:Transaction,o?:TransactionDisplayOverride)=>({category:tx.category,projectId:tx.projectId,
    type:tx.type,date:tx.date,description:tx.description,incomeType:tx.incomeType,name:o?.name,icon:o?.icon,planId:o?.planId});
  return {rows:rows.map(t=>t===row?after:t),change:{key:s.key,action:d.action,reason:d.reason,
    transactionId:row.id,beforeCents:Math.round(row.amount*100),afterCents:Math.round(after.amount*100),before:fields(row,overrides[0]),after:fields(after,display)}};
}
