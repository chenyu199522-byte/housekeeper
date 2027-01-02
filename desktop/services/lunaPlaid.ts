import {hasBankTestMarker} from './bankImportSafety';
import {bankSourceFingerprint,type BankImportDetail,type BankImportState,type BankRecord} from './bankImportState';
import {normalizePlaidTransaction,sourceKey,validSourceDate,type SourceAccount,type SourceBatch} from './bankSourceAdapter';

type Fields=Record<string,unknown>;
type Event={key:string;id:string;accountId:string};
export type PlaidFile={
  format:'plaid-get'|'plaid-sync'; batch:SourceBatch; removed:Event[]; modified:Set<string>;
};
function check(value:unknown,message:string):asserts value {
  if(!value)throw Error('Plaid JSON · '+message);
}
function object(value:unknown):asserts value is Fields {
  check(value&&typeof value==='object'&&!Array.isArray(value),'对象无效 / Invalid object.');
}
function id(value:unknown):string {
  check(typeof value==='string'&&value.length&&value.length<=2000&&value.trim()===value&&
    !/[\u0000-\u001f\u007f]/.test(value),'标识或名称无效 / Invalid identifier or name.');
  return value;
}
export function isPlaidFile(body:Fields) {
  if(body.export_schema_version==='1.0'&&(body.source as Fields)?.name==='Finances')return false;
  return ['total_transactions','added','modified','removed','next_cursor','transactions_update_status']
    .some(k=>Object.hasOwn(body,k));
}

/** Parse the entire response before filtering to the selected account. Only
 * transaction evidence travels into the ledger. An undated account balance must
 * not replace a newer balance, or act as another financial transaction. */
export function parsePlaidFile(body:Fields,state:BankImportState,selected:string,request:string):PlaidFile {
  check(!hasBankTestMarker(body)&&!['export_schema_version','source','scope','error_code','error_type','error']
    .some(k=>k in body),'不能混用格式、错误响应或测试资料 / Mixed or non-importable response.');
  const get='transactions' in body||'total_transactions' in body;
  const format=get?'plaid-get':'plaid-sync';
  check(Array.isArray(body.accounts)&&body.accounts.length<=10000,'缺少账户 / Missing accounts.');
  let added:unknown[],modified:unknown[],removed:unknown[];
  if(get){
    check(Array.isArray(body.transactions)&&body.total_transactions===body.transactions.length&&
      !['added','modified','removed','next_cursor','has_more','transactions_update_status'].some(k=>k in body),
      '请提供完整的交易列表 / Incomplete GET or mixed formats.');
    added=body.transactions;modified=[];removed=[];
  }else{
    check(body.has_more===false&&Array.isArray(body.added)&&Array.isArray(body.modified)&&Array.isArray(body.removed)
      &&typeof body.next_cursor==='string'&&body.next_cursor.trim()&&body.transactions_update_status!=='NOT_READY',
      '请先获取完整增量 / Incomplete SYNC or more pages pending.');
    added=body.added;modified=body.modified;removed=body.removed;
  }
  check(added.length+modified.length+removed.length<=10000,'最多 10000 项 / Too many changes.');
  const item=body.item??{};object(item);
  const known=new Map(state.accounts.map(a=>[a.id,a]));
  const accounts=new Map<string,SourceAccount>();
  for(const input of body.accounts){
    object(input);
    const key=id(input.account_id),old=known.get(key);
    check(!accounts.has(key),'重复账户 / Repeated account.');
    if(input.balances!=null){
      object(input.balances);
      check(input.balances.iso_currency_code==='USD'&&input.balances.unofficial_currency_code==null,'仅支持 USD / USD only.');
    }
    if(input.mask!=null)check(typeof input.mask==='string'&&/^\d{1,5}$/.test(input.mask),'账号尾号无效 / Invalid mask.');
    const prior=old?.plaid;
    const itemId=item.item_id==null?prior?.itemId:id(item.item_id);
    const institutionId=item.institution_id==null?prior?.institutionId:id(item.institution_id);
    check(!old||prior&&(!prior.itemId||prior.itemId===itemId)&&(!prior.institutionId||prior.institutionId===institutionId)
      &&(!old.raw.subtype||!input.subtype||old.raw.subtype===input.subtype),
      '来源或账户身份变化 / Provider or account changed.');
    const institution=old?.institution??id(item.institution_name??input.institution_name??institutionId??'Plaid');
    const raw:Fields={account_id:key,name:id(input.name),type:id(input.type)};
    for(const field of ['mask','persistent_account_id','subtype']){
      const value=input[field]??old?.raw[field];
      if(value!=null)raw[field]=id(value);
    }
    accounts.set(key,{id:key,name:id(input.name),type:id(input.type),institution,raw,plaid:{itemId,institutionId}});
  }
  const ids=new Set<string>(),predecessors=new Set<string>(),posted=new Set<string>();
  const owners=new Map<string,string|null>();
  if(removed.some(r=>r&&typeof r==='object'&&!('account_id' in r))){
    for(const {source} of state.records)if(source.provider==='plaid'){
      owners.set(source.id,owners.has(source.id)?null:source.accountId);
    }
  }
  function event(input:Fields,removal=false):Event {
    const tx=id(input.transaction_id);
    if(removal&&!('account_id' in input))check(owners.get(tx)===selected&&
      state.bindings.some(b=>b.sourceAccountId===selected),'该撤销必须指向唯一的已绑定账户 / Ambiguous removal.');
    const accountId=id('account_id' in input?input.account_id:removal?owners.get(tx):undefined),key=sourceKey(accountId,tx);
    // A removed-only response can omit the account that disappeared. Only an
    // exact pre-existing Plaid identity can supply that missing metadata.
    const prior=known.get(accountId);
    if(removal&&!accounts.has(accountId)&&prior?.plaid)accounts.set(accountId,prior);
    check(accounts.has(accountId)&&!ids.has(key),'重复交易或账户缺失 / Duplicate event or unknown account.');
    ids.add(key);
    return {key,id:tx,accountId};
  }
  const changes=new Set<string>();
  const transactions=[...added,...modified].map((input,index)=>{
    object(input);
    const ref=event(input);
    if(index>=added.length)changes.add(ref.key);
    check(typeof input.pending==='boolean'&&validSourceDate(input.date)&&
      input.unofficial_currency_code==null&&input.posted_datetime==null&&
      (input.name==null||typeof input.name==='string')&&(input.merchant_name==null||typeof input.merchant_name==='string'),
      '交易日期、状态或描述无效 / Invalid transaction.');
    if(input.personal_finance_category!=null)object(input.personal_finance_category);
    if(!input.pending)posted.add(ref.key);
    if(input.pending_transaction_id!=null){
      const key=sourceKey(ref.accountId,id(input.pending_transaction_id));
      check(!input.pending&&key!==ref.key&&!predecessors.has(key),'待入账关联不明确 / Ambiguous pending ID.');
      predecessors.add(key);
    }
    return normalizePlaidTransaction(input);
  });
  for(const key of predecessors)check(!posted.has(key),'前身已正式入账 / Posted predecessor.');
  const removals=removed.map(input=>{object(input);return event(input,true);});
  const prior=known.get(selected);
  const dates=transactions.filter(t=>t.accountId===selected).map(t=>t.date).sort();
  // Plaid has no fetched_at. Use an ordering watermark, never file mtime or a
  // guessed balance time. The real receipt time is recorded by commit.
  const previous=Math.max(Date.parse(prior?.observedAt??'')||0,Date.parse(state.controlJobs?.at(-1)?.at??'')||0);
  const empty=!removals.length&&!transactions.length;
  if(empty&&prior?.plaid&&!accounts.has(selected))accounts.set(selected,prior);
  const to=dates.at(-1)??prior?.observedAt?.slice(0,10)??(empty?new Date().toISOString().slice(0,10):null);
  check(to,'请先导入本账户的原交易 / Missing baseline for this account.');
  const fetchedAt=new Date(Math.max(Date.parse(to+'T00:00:00Z'),previous+1)).toISOString();
  return {format,removed:removals,modified:changes,batch:{
    source:'plaid',batchId:request,fetchedAt,transactions,accounts:[...accounts.values()],
    coverage:{from:dates[0]??to,to,complete:true,freshness:format+'-offline'},
  }};
}

/** Offline responses have no trusted cursor chain. A changed posting can
 * never silently rewrite a previously committed or manually linked row. */
export function stagePlaidChanges(file:PlaidFile,batch:SourceBatch,account:string,state:BankImportState) {
  const records=new Map(state.records.map(r=>[r.key,r]));
  const notices=new Map<string,BankRecord['plaidReview']>();
  const request=batch.batchId;
  const postedFor=new Set<string>();
  batch.transactions=batch.transactions.filter(row=>{
    const old=records.get(row.key);
    check(!old||old.source.provider==='plaid','来源冲突 / Provider mismatch.');
    check(old||!file.modified.has(row.key),'更正缺少原始记录，请先导入历史 / Missing baseline for modification.');
    if(old?.plaidReview || old&&!old.source.pending&&bankSourceFingerprint(old.source)!==bankSourceFingerprint(row)){
      const review=old.plaidReview;
      if(review?.candidate&&review.action==='modified'){
        const incoming=bankSourceFingerprint(row);
        check(incoming===bankSourceFingerprint(old.source)||incoming===bankSourceFingerprint(review.candidate),
          '同一流水有多项更正，请核对 / Conflicting modifications.');
      }
      notices.set(row.key,review??{action:'modified',request,candidate:row});
      return false;
    }
    if(row.pendingId)postedFor.add(sourceKey(account,row.pendingId));
    return true;
  });
  for(const event of file.removed){
    if(event.accountId!==account)continue;
    const old=records.get(event.key);
    if(!old&&postedFor.has(event.key))continue;
    check(old?.source.provider==='plaid','找不到该账户的原交易 / Missing original for removal.');
    notices.set(event.key,{action:'removed',request});
  }
  return (next:BankImportState,details:BankImportDetail[])=>{
    for(const r of next.records){
      const notice=notices.get(r.key);
      if(!notice||r.state==='replaced')continue;
      r.plaidReview=notice;
      const reason=notice.action==='removed'?'Plaid 已撤销，保留原记录待核对 / Removed, original retained.'
        :'Plaid 正式流水已变化，保留原账待核对 / Posting changed, original retained.';
      if(r.state!=='ignored'){
        r.state='review';r.reviewCause='conflict';r.reason=reason;
        delete r.pendingSuggestion;
      }
      details.push({key:r.key,sourceId:r.source.id,result:'review',reason,ledgerEffect:'none',
        accountingOutcome:'review',amountCents:notice.candidate?.cents??r.source.cents});
    }
  };
}
