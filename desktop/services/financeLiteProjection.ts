import type {FinanceRecurring, Transaction, User} from '../types';
import {assertLedgerAmount} from '../electron/backup-constraints.mjs';
import {accountCardStates, bankTransferOwnership, creditStatementSummary, validateAccountLink} from './financeAccountModel';
import {bankSpendingPreview, type BankSpendingRow} from './financeBankSpending';
import {localDateKey} from './localDate';
import {readCollection} from './storage';
import {linkedAmount, workRows} from './workIncome';
import {liteId, liteText, validateData, type LiteItem, type LiteKind, type LiteScope} from './financeLiteSchema';

function text(value:string|undefined,max:number){
  if(value!==undefined&&typeof value!=='string')throw Error('财务显示字段类型异常');
  return liteText(value??'').slice(0,max);
}
const ownPlans=(id:string)=>readCollection<FinanceRecurring>('chronos_finance_recurring').filter(p=>p.userId===id);
function dateTime(value:string|undefined|null){
  return value && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

/** This projection copies only the listed scalars. Native IDs, statement keys,
 * payroll detail, provider evidence and workstation state never enter the payload. */
export async function projectLite(user:User,rows:Transaction[],scope:LiteScope):Promise<LiteItem[]>{
  if(!user.id || !['ledger','assets'].includes(scope))throw Error('请选择本人资料和有效的财务范围');
  const today=localDateKey(),currency=user.currency||'USD',ledger=scope==='ledger';
  const own=rows.filter(t=>t.userId===user.id);
  for(const row of own)assertLedgerAmount(row.amount);
  const previews=ledger&&user.bankImport ? bankSpendingPreview(user,own,ownPlans(user.id)) : [];
  const transfers=ledger?user.financeAccountTransfers||[]:[];
  const neededAccounts=new Set<string>(),neededCategories=new Set<string>();
  const entries=ledger ? [...own,...previews] : [];
  for(const t of entries){
    if(t.assetAccountId)neededAccounts.add(t.assetAccountId);
    for(const line of t.statementLines||[])neededAccounts.add(line.accountId);
    if(t.category)neededCategories.add(t.category);
  }
  for(const t of transfers){
    neededAccounts.add(t.fromAccountId);
    neededAccounts.add(t.toAccountId);
  }
  const ids=new Map<string,Promise<string>>();
  const id=(kind:LiteKind|'split'|'source',value:string)=>{
    if(!value)throw Error('财务记录缺少稳定编号');
    const key=kind+':'+value;
    if(!ids.has(key))ids.set(key,liteId(kind,value));
    return ids.get(key)!;
  };
  const output:LiteItem[]=[];
  const accounts=(user.financeAccounts||[]).filter(a=>!a.deleted||neededAccounts.has(a.id));
  const accountIds=new Set(accounts.map(a=>a.id));
  if([...neededAccounts].some(k=>!accountIds.has(k)))throw Error('流水或转账关联的账户缺失，请先核对');
  for(const {account:a,bank,amounts} of accountCardStates(user,own,today,accounts)){
    const credit=a.accountType==='credit',statement=creditStatementSummary(a,bank,today);
    const previous=!bank ? a.liteDue : undefined;
    const reportedDate=statement.bills.length===1 ? statement.bills[0].bill?.dueDate : null;
    const balance=credit?null:amounts.balanceCents,debt=credit?amounts.debtCents:null;
    const time=bank?.updatedAt??(!bank?a.liteAsOf:null);
    output.push({kind:'account',id:await id('account',a.id),data:{
      name:text(a.name,128),kind:credit?'credit':'debit',currency,balance,debt,
      due:credit ? statement.due??previous?.due??null : null,
      limit:credit?amounts.limitCents:null,
      dueDate:credit ? statement.date??reportedDate??previous?.dueDate??null : null,
      asOf:dateTime(time),active:a.active!==false&&!a.deleted
    }});
  }
  if(!ledger)return checked(output);
  const definitions=user.financeCategoryDefinitions||[];
  for(const c of definitions){
    if(!neededCategories.has(c.id)&&c.system)continue;
    output.push({kind:'category',id:await id('category',c.id),data:{name:text(c.name,128),active:c.active!==false}});
    neededCategories.delete(c.id);
  }
  // Legacy ledgers used the category label as the identifier.
  for(const c of neededCategories)output.push({kind:'category',id:await id('category',c),data:{name:text(c,128),active:true}});

  const workLinks=new Set(user.workIncome?.links.map(l=>l.id));
  const sourceIndex=new Map(user.bankImport?.records.map(r=>[r.key,r.source]));
  const linkedIds=new Set(user.bankImport?.records.map(r=>r.transactionId).filter(Boolean));
  for(const t of entries){
    const origin=t.liteOrigin;
    const preview=(t as Partial<BankSpendingRow>).bankSpendingStatus;
    const refund=(t as Partial<BankSpendingRow>).refundFor;
    const autoWork=t.sourceType==='uber_daily'||t.sourceType==='uber_import'||!!t.ubDailyExpense||
      t.sourceType==='manual'&&/^work:.+:(income|expense):[1-9]\d*$/.test(t.sourceId||'');
    const bank=!!preview||t.sourceType==='statement_import'||!!t.statementLines?.length||linkedIds.has(t.id);
    const source=origin?.source??(autoWork||workLinks.has(t.id)?'work':bank?'bank':
      t.sourceType&&t.sourceType!=='manual'||t.repaymentDebtId?'other':'manual');
    const cents=Math.round(Math.abs(t.amount)*100);
    assertLedgerAmount(preview==='refund'?-t.amount:t.amount);
    validateAccountLink(t,user);
    const sourceKey=origin ? origin.sourceId : t.sourceId||t.statementLines?.[0]?.key||(source!=='manual'?t.id:null);
    const sourceId=sourceKey?await id('source',sourceKey):null;
    const status=origin?.status??(preview==='pending'?'pending':preview==='posted-review'?'unknown':'posted');
    const postedDate=t.assetDate??(preview&&status!=='pending'?sourceIndex.get(t.sourceId!)?.postedDate:null)??null;
    const splits=await Promise.all((t.statementLines||[]).map(async line=>({
      id:await id('split',line.key),accountId:await id('account',line.accountId),date:line.date,cents:line.amountCents
    })));
    output.push({kind:'transaction',id:await id('transaction',t.id),data:{
      type:preview==='refund'||origin?.refund?'refund':t.type,currency,cents,date:t.date.slice(0,10),postedDate,
      merchant:autoWork&&!origin?(t.type==='income'?'工作收入':'工作支出'):text(t.description,512),
      note:text(t.liteNote,2048),accountId:t.assetAccountId?await id('account',t.assetAccountId):null,
      categoryId:t.category?await id('category',t.category):null,status,source,sourceId,splits,
      previewOnly:!!preview||!!origin?.previewOnly,refundForId:refund||origin?.refundForId?
        await id('transaction',refund?.transactionId||origin!.refundForId!):null
    }});
  }
  // Unposted wages are snapshots. A posted amount and every already allocated
  // part belong to the original transaction, never to a second cash entry.
  const work=user.workIncome;
  if(work?.entries.length&&currency==='USD'){
    const wageJobs=new Set(work.jobs.filter(j=>j.kind==='salary'||j.kind==='hourly').map(j=>j.id));
    if(wageJobs.size)for(const row of workRows(work)){
      if(!wageJobs.has(row.jobId))continue;
      const cents=Math.round(row.gross*100)-linkedAmount(work,row.id,'income');
      if(cents<=0)continue;
      const ref='unposted-wage:'+row.id;
      output.push({kind:'transaction',id:await id('transaction',ref),data:{
        type:'income',currency,cents,date:row.date,postedDate:null,merchant:'工作收入',note:'',
        accountId:null,categoryId:null,status:row.due>0?'pending':'unknown',source:'work',
        sourceId:await id('source',ref),splits:[],previewOnly:true,refundForId:null
      }});
    }
  }
  const isBank=bankTransferOwnership(user.bankImport?.records);
  for(const t of transfers){
    const linked=!t.liteManual&&(!!t.liteSourceId||isBank(t));
    output.push({kind:'transfer',id:await id('transfer',t.id),data:{
      currency,cents:t.amountCents,date:t.date,fromId:await id('account',t.fromAccountId),toId:await id('account',t.toAccountId),
      fromDate:t.fromDate??null,toDate:t.toDate??null,note:text(t.note,2048),source:linked?'bank':'manual',
      sourceId:t.liteSourceId||linked?await id('source',t.liteSourceId||t.id):null
    }});
  }
  return checked(output);
}

function checked(items:LiteItem[]){
  const seen=new Set<string>();
  for(const {kind,id,data} of items){
    validateData(kind,data);
    if(seen.has(kind+id))throw Error('同一资料下有重复的财务记录编号，请先核对');
    seen.add(kind+id);
  }
  return items;
}

type OptionalModule={id:'benefits'|'offers'|'points'|'subscriptions',records:unknown[]};
/** Local-only size probes. Index numbers replace card references. Do not
 * include the public product catalogue, private evidence, offer terms or art. */
export function optionalLite(user:User,_rows:Transaction[]):OptionalModule[]{
  const cards=user.cardFlow?.walletProfiles||[],points=user.rewardAssets;
  return [
    {id:'benefits',records:cards.flatMap((card,cardIndex)=>(card.usage||[]).map(u=>({
      cardIndex,period:u.period,date:u.date,cents:u.amountCents,used:u.used
    })))},
    {id:'offers',records:cards.flatMap((card,cardIndex)=>(card.offers||[]).map(o=>({
      cardIndex,title:text(o.title,128),start:o.start,end:o.end,rate:o.rateBps,reward:o.rewardCents,
      threshold:o.minCents,cap:o.capCents,status:o.status,used:o.usedOn,received:o.receivedCents
    })))},
    {id:'points',records:[
      ...(points?.accounts||[]).map(a=>({unit:text(a.unit,32),program:text(a.program,128),date:a.opening?.date,amount:a.opening?.amount})),
      ...(points?.changes||[]).map(c=>({date:c.date,amount:c.amount,kind:c.kind})),
      ...(points?.vouchers||[]).map(v=>({name:text(v.name,128),expires:v.expires,used:v.used}))
    ]},
    {id:'subscriptions',records:ownPlans(user.id).map(p=>({
      type:p.type,description:text(p.description,512),currency:user.currency||'USD',cents:Math.round(p.amount*100),
      frequency:p.frequency,start:p.startDate,next:p.nextDate
    }))}
  ];
}
