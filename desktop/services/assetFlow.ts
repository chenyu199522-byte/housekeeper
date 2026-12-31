import {accountCardDisplayName} from './cardDisplayName';
import {projectIncome,splitPosting,type IncomeRewards,type Matches} from './taxIncome';
export {splitPosting} from './taxIncome';
import type { FinanceAssetAccount, FinanceRecurring, StatementLine, Transaction, User } from '../types';
import {purchaseRates, purchaseRate, type PurchaseReward, type FlowPlatformReward} from './flowPurchaseReward'
import {uberPartnerLookup} from './uberPartners'
import { rewardCategory, estimateFlowPoints, type FlowPoints, type PointsProduct } from './assetFlowPoints';
import { readCardFlow, isPayoutChannel, type FlowNode } from './cardFlowModel';
import { readCardFlowActivityRange } from './cardFlowActivity';
import { bankSpendingPreview, type BankSpendingRow } from './financeBankSpending';
import { getFinanceCategoryLabel } from './financeCategories';
import { ledgerDescription } from './financeIncome';
import { financePeriodStatement } from './financePeriodStatement';
import { legacySubscriptionOrigin } from './requiredSubscriptions';
import { rangeFor } from './ub-ledger/view';
import { defaultDailyElectricAccountId, isDailyElectricExpense } from './ub-ledger/dailyElectricPayment';

export type AssetFlowMode = 'day' | 'week' | 'month' | 'year';
export function assetFlowPeriod(date:string, mode:AssetFlowMode, weekStartsOn:0|1=1) {
  return rangeFor(mode,date,weekStartsOn);
}

interface Source {
  brand:string;
  accountId?:string;
  accountType?:FinanceAssetAccount['accountType'];
}
interface Route {via:string; channels:string[]; configured?:true}
export interface AssetIncome extends Source {id:string; kind:string; cents:number; paths:Route[]; details?:{day:string;cents:number;description:string;receiptAccountId?:string}[]}
export interface AssetDailyRoute extends Source {id:string; paths:Route[]}
export interface AssetIncomeSource extends Source {id:string; items:AssetIncome[]; cents:number}

function incomeSourceId(brand:string,accountId?:string) {
  return accountId ? JSON.stringify(['account',accountId]) : JSON.stringify(['source',brand]);
}

/** A card is drawn once while each existing earnings category keeps its own amount and routes. */
export function groupAssetIncomeSources(incomes:readonly AssetIncome[]):AssetIncomeSource[] {
  const groups=new Map<string,AssetIncomeSource>();
  for(const row of incomes) {
    const id=incomeSourceId(row.brand,row.accountId);
    let group=groups.get(id);
    if(!group) {
      group={id,brand:row.brand,accountId:row.accountId,accountType:row.accountType,items:[],cents:0};
      groups.set(id,group);
    }
    group.items.push(row);
    group.cents+=row.cents;
  }
  return [...groups.values()];
}
export type ExpenseStatus = 'posted' | 'scheduled' | BankSpendingRow['bankSpendingStatus'];
export interface ExpenseDetail {
  reward?:PurchaseReward;
  platformReward?:FlowPlatformReward;
  merchant:string; day:string; cents:number; status:ExpenseStatus; count:number;
}
export interface AssetExpenseItem {
  details?:ExpenseDetail[];
  merchant:string; kind:string; cents:number; count:number;
  status:ExpenseStatus|'mixed';
  amountsByStatus?:Partial<Record<ExpenseStatus,number>>;
  points?:FlowPoints;
}
export interface AssetExpense extends Source {id:string; items:AssetExpenseItem[]; points?:FlowPoints; pointsProduct?:PointsProduct}

const all = {project:'all',type:'all' as const,income:'all',category:'all',tag:'all',search:''};
const channelNameOrder = new Intl.Collator('zh-CN',{numeric:true});
// These aliases affect the summary label only. Banking, reconciliation and ledger identities
// must continue to use the original description and transaction IDs.
const merchantBrands: ReadonlyArray<[RegExp, string]> = [
  [/^(?:mc\s?donald'?s|麦当劳)(?:\s+f\d+)?$/i, "McDonald's"],
  [/^(?:starbucks(?: coffee)?|星巴克)$/i, 'Starbucks'],
  [/^(?:wal[ -]?mart(?: supercent(?:er|re))?|wm supercenter|沃尔玛)$/i, 'Walmart'],
  [/^(?:tesla(?: supercharg(?:er|ing)| payment| service(?: cent(?:er|re))?)?|特斯拉(?:超充|超级充电站)?)$/i, 'Tesla'],
  [/^fastrak(?: toll payment)?$/i, 'FasTrak'],
  [/^steam(?: games)?$/i, 'Steam'],
  [/^apple(?: services)?$/i, 'Apple'],
];

function merchantWithoutStoreNumber(formatted:string) {
  // Strip an explicit store identifier. Keep plain numbers such as Studio 54 or 7-Eleven.
  return formatted
    .replace(/(?:\s+store\s*#?\s*|\s*#)\d{1,8}(?:\s+[A-Za-z .'-]+,?\s+[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?)?$/i,'')
    .replace(/\s*\([^()]{1,32}店\)$/,'').trim() || formatted;
}

function summaryMerchant(merchant:string) {
  const formatted=merchant.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/[‘’]/g,"'");
  // Banks may include two merchant labels. Both must resolve to the same brand.
  const brands=formatted.split(/\s*\/\s*/).map(part=>{
    const name=merchantWithoutStoreNumber(part);
    return merchantBrands.find(([alias])=>alias.test(name))?.[1] ?? name;
  });
  const first=brands[0];
  return brands.every(brand=>brand.toLowerCase()===first.toLowerCase())?first:merchantWithoutStoreNumber(formatted);
}

function mergeRoute(paths:Route[],via:string,channels:Iterable<string>=[]) {
  let route=paths.find(p=>p.via===via);
  if (!route) {route={via,channels:[]};paths.push(route);}
  for (const name of channels) if(name && !route.channels.includes(name)) route.channels.push(name);
}

function routeKey(owner:string,date:string,mode:AssetFlowMode) {
  return mode==='day' ? JSON.stringify([owner,date]) : owner;
}

// The reporting period supplies route activity. It never changes a receipt's posting date or amount.
function attachWalletRoutes(user:User,transactions:Transaction[],start:string,end:string,mode:AssetFlowMode,receipts:Map<string,Set<AssetIncome>>) {
  const daily=new Map<string,AssetDailyRoute>();
  if (!receipts.size && mode!=='day') return [];
  const {nodes,edges}=readCardFlow(user);
  const historical=user.cardFlow?.archivedNodes?.map(archive=>archive.node) || [];
  const byId=new Map([...historical,...nodes].map(n=>[n.id,n]));
  const accounts=new Map(user.financeAccounts?.map(a=>[a.id,a]));
  function addPath(source:FlowNode|undefined,brand:string,date:string,merchant:string,channel:string,attachReceipt=true) {
    const id=incomeSourceId(brand,source?.accountId);
    const candidates=attachReceipt && receipts.get(routeKey(id,date,mode));
    if (candidates) {
      // A wallet route has no cashback subtype. Do not assign it to an
      // arbitrary specific purchase when multiple branches share the card.
      const target=candidates.size===1?[...candidates][0]:[...candidates].find(row=>row.kind==='返现');
      if(target){mergeRoute(target.paths,merchant,[channel]);return;}
    }
    if (mode==='day') {
      const row=daily.get(id) || {id,brand,accountId:source?.accountId,
        accountType:source?.accountId?accounts.get(source.accountId)?.accountType:undefined,paths:[]};
      mergeRoute(row.paths,merchant,[channel]);
      daily.set(id,row);
    }
  }
  // Unpaired ledger purchases have no receiving channel. Avoid scanning them on every day in an empty flow.
  const hasActivity=user.cardFlow?.records?.length || user.financeAccountTransfers?.length || user.bankImport?.records?.length;
  const activity=hasActivity ? readCardFlowActivityRange(user,transactions,start,end) : [];
  const origins = new Map<string,Set<string>>();
  const exits: {key?:string;date:string;shop:FlowNode;channel:string}[]=[];
  const groupKey=(date:string,id:string,merchant:string)=>JSON.stringify([date,id,merchant]);
  for (const movement of activity) {
    if (movement.evidenceUnavailable) continue;
    const from=byId.get(movement.from||''),to=byId.get(movement.to||'');
    if (movement.evidenceType==='check-deposit' || movement.purpose==='check-deposit') {
      if (to) addPath(from,from?.name || '支票存入',movement.date,'',to.name,false);
      continue;
    }
    if (movement.kind!=='spend' || movement.phase==='received') continue;
    const payout=to && (isPayoutChannel(to) || movement.purpose==='channel-funding');
    if (from?.stage==='merchant' && to && payout) {
      const key=movement.groupId?groupKey(movement.date,movement.groupId,from.id):undefined;
      exits.push({key,date:movement.date,shop:from,channel:to.name});
      continue;
    }
    if (from?.stage!=='wallet') continue;
    const via=to?.stage==='merchant'?to:byId.get(movement.merchantId||'');
    const merchant=via?.name || movement.merchantName;
    if (!merchant) continue;
    if (movement.groupId && to?.stage==='merchant') {
      const key=groupKey(movement.date,movement.groupId,to.id);
      const bucket=origins.get(key) || new Set<string>();
      bucket.add(from.id);origins.set(key,bucket);
    }
    if (to && payout) addPath(from,from.name,movement.date,merchant,to.name);
  }
  for (const exit of exits) {
    const parents=exit.key ? origins.get(exit.key) : undefined;
    const wallet=parents?.size===1 ? byId.get([...parents][0]) : undefined;
    if (wallet) addPath(wallet,wallet.name,exit.date,exit.shop.name,exit.channel);
    else addPath(exit.shop,exit.shop.name,exit.date,'',exit.channel,false);
  }

  // A configured connection may explain the layout even when the bank supplies only a payout.
  // Keep it distinguishable from observed activity and never append guesses to an observed outlet.
  const links=new Map<string,FlowNode[]>();
  for (const edge of edges) {
    const target=byId.get(edge.to);
    if (!target?.active || !byId.get(edge.from)?.active) continue;
    const next=links.get(edge.from)||[];
    if (!next.includes(target)) next.push(target);
    links.set(edge.from,next);
  }
  const sourceWallets=new Map(nodes.filter(n=>n.active && n.stage==='wallet' && n.accountId).map(n=>[n.accountId!,n]));
  const rows=new Set([...receipts.values()].flatMap(group=>[...group]));
  for (const row of rows) {
    const wallet=row.accountId && sourceWallets.get(row.accountId);
    if (!wallet || row.paths.length) continue;
    const merchants=links.get(wallet.id)||[];
    for (const shop of merchants) {
      if (shop.stage!=='merchant') continue;
      const channels=[...new Set((links.get(shop.id)||[]).filter(n=>isPayoutChannel(n)).map(n=>n.name))];
      row.paths.push({via:shop.name,channels,configured:true});
    }
  }
  // Keep a channel in the same slot regardless of import order, both before and after cashback posts.
  const merchantIds=new Map<string,string|null>();
  for (const node of nodes) {
    if (node.stage==='merchant') merchantIds.set(node.name,merchantIds.has(node.name)?null:node.id);
  }
  for (const row of [...rows,...daily.values()]) {
    for (const path of row.paths) {
      const merchant=merchantIds.get(path.via || row.brand);
      const outlets=merchant?links.get(merchant):undefined;
      const order=new Map(outlets?.filter(isPayoutChannel).map((node,i)=>[node.name,i]));
      path.channels.sort((a,b)=>(order.get(a)??order.size)-(order.get(b)??order.size) || channelNameOrder.compare(a,b));
    }
  }
  return [...daily.values()];
}

export function buildAssetFlow(user:User,transactions:Transaction[],plans:FinanceRecurring[],
  rewards:IncomeRewards|null|undefined,start:string,end:string,today:string,mode:AssetFlowMode='day',
  bank:readonly BankSpendingRow[]=bankSpendingPreview(user,transactions,plans), matches:Matches={}) {
  // For a period in progress, only include dates reached so far.
  const through=end<today?end:today;
  const inRange=(date:string)=>date>=start && date<=through;
  const accounts=new Map((user.financeAccounts||[]).map(a=>[a.id,a]));
  const category=(id:string)=>getFinanceCategoryLabel(id,user.language||'zh',user)||'未分类';
  const source=(id:string|undefined,fallback:string):Source=>{
    const a=id?accounts.get(id):undefined;
    return a?{brand:accountCardDisplayName(a),accountId:a.id,accountType:a.accountType}:{brand:fallback,...(id?{accountId:id}:{})};
  };
  const incomes=new Map<string,AssetIncome>();
  const routeSources=new Map<string,Set<AssetIncome>>();
  function addIncome(date:string,owner:Source,kind:string,cents:number,via?:string) {
    if (!cents || !inRange(date)) return;
    const sourceId=incomeSourceId(owner.brand,owner.accountId);
    const id=JSON.stringify(['income',sourceId,kind]);
    const row:AssetIncome=incomes.get(id) || {...owner,id,kind,cents:0,paths:[]};
    row.cents+=cents; incomes.set(id,row);
    if (via) mergeRoute(row.paths,via);
    return row;
  }

  const projected=projectIncome(user,transactions,rewards,start,through,matches);
  const {excludedCurrencyCount}=projected,possibleOverlapCount=projected.questions.length;
  for(const {date,owner,branch,cents,via,description,route,receiptAccountId} of projected.income){
    const row=addIncome(date,owner,branch,cents,via);
    if(!row)continue;
    (row.details??=[]).push({day:date,cents,description,receiptAccountId});
    if(route){
      const key=routeKey(incomeSourceId(owner.brand,owner.accountId),date,mode);
      const branches=routeSources.get(key)??new Set<AssetIncome>();
      branches.add(row);
      routeSources.set(key,branches);
    }
  }
  const dailyRoutes=attachWalletRoutes(user,transactions,start,through,mode,routeSources);

  const statement=financePeriodStatement(transactions,plans,{userId:user.id,start,end:through,today},all,bank);
  const expenses=new Map<string,AssetExpense>();
  const expenseItems=new Map<string,AssetExpenseItem>();
  // Rows follow the expense date. A later settlement can qualify that same
  // expense, even when it falls just beyond the selected period.
  const points=estimateFlowPoints(user,transactions,bank,today,splitPosting);
  const partners=uberPartnerLookup(user,transactions,bank,today);
  function platformFor(posting:Transaction|StatementLine):FlowPlatformReward|undefined {
    const reward=partners.award(posting);
    // The lookup follows the exact split line, not its parent transaction.
    if(!reward)return;
    const {platform,partner,label,unit,state,amount,note}=reward;
    return {platform,partner,label:!reward.review&&reward.options.length>1?'平台':label,unit,state,amount,note};
  }
  const rateByCard=purchaseRates(user);
  const subscriptionPayments=new Set(statement.subscriptions.linkedTransactionIds);
  const expenseCategory=(id:string,isSubscription:boolean)=>{
    const label=category(id);
    return isSubscription && /^(数字服务|digital services?)$/i.test(label) ? '数字订阅' : label;
  };
  let expenseCount=0;
  const dailyElectricAccount=defaultDailyElectricAccountId(user);
  function addExpense(owner:Source,merchant:string,kind:string,cents:number,status:ExpenseStatus,count=1,transactionGroups?:Set<string>,posting?:Transaction|StatementLine,displayDay='',categoryId='') {
    if (!cents) return;
    const id=JSON.stringify(owner.accountId ? ['expense',owner.accountId] : ['expense',null,owner.brand]);
    const row=expenses.get(id)||{...owner,id,items:[]};
    const label=mode==='day'?merchant:summaryMerchant(merchant);
    const name=label===kind||label===owner.brand?'':label;
    const key=JSON.stringify([id,mode==='day'?label:label.toLowerCase(),kind,mode==='day'?status:null]);
    if(transactionGroups?.has(key)) count=0;
    transactionGroups?.add(key);
    const item=expenseItems.get(key);
    if(item) {
      if(item.status!==status) {
        const amounts=item.amountsByStatus ?? {[item.status]:item.cents};
        amounts[status]=(amounts[status]??0)+cents;
        item.amountsByStatus=amounts;
        item.status='mixed';
      }
      item.cents+=cents;
      item.count+=count;
    }
    else {
      const created={merchant:name,kind,cents,count,status};
      row.items.push(created);
      expenseItems.set(key,created);
    }
    // Retain the individual lines only in the read-only diagram model. Totals
    // and point attribution remain based on the original posting.
    const target=expenseItems.get(key)!;
    const day=displayDay||posting?.date.slice(0,10)||'';
    const award=posting&&points.displayAward(posting);
    const program=owner.accountId&&points.program(owner.accountId);
    const preview=status==='pending'||status==='posted-review';
    const reward:PurchaseReward|undefined=award&&program ? {type:'points',program,...award}
      : cents>0 && (status==='posted'||preview) && day<=today
        ? purchaseRate(rateByCard,owner.accountId,day,categoryId,kind,merchant) : undefined;
    if(status==='refund'&&reward&&posting&&!points.award(posting)){
      // An adjustment to a reviewed charge inherits its pending review.
      reward.settlement='posted-review';
    }else if(reward&&preview){
      reward.settlement=status;
      if(reward.type!=='points'&&reward.percent)reward.projectedCents=Math.round(cents*reward.percent/100);
    }
    const platformReward=posting&&platformFor(posting);
    (target.details??=[]).push({merchant,day,cents,status,count,...(reward?{reward}:{}),...(platformReward?{platformReward}:{})});
    points.add(row,target,posting);
    expenses.set(id,row);
  }
  let nettedCostCents=0;
  for (const row of statement.rows) {
    if (row.type!=='expense') continue;
    const cost=projected.settledCosts.get(row.id);
    if (cost && cost===Math.round(row.amount*100)) {
      // The confirmed project's earning has already absorbed this exact purchase.
      nettedCostCents+=cost;
      continue;
    }
    if (row.amount!==0) expenseCount++;
    const isSubscription=subscriptionPayments.has(row.id) || !!legacySubscriptionOrigin(row);
    const counted=new Set<string>(), kind=row.category==='food'&&!isSubscription?rewardCategory(user,row):expenseCategory(row.category,isSubscription);
    const dailyElectric=isDailyElectricExpense(row);
    const migratedPlaceholder=mode!=='day' && dailyElectric && row.sourceType==='uber_import' &&
      row.sourceDetails?.table==='daily-energy' && row.description==='迁移运营支出 · energy-electric';
    const description=migratedPlaceholder?'电费':ledgerDescription(row);
    splitPosting(row,(cents,account,postingDate,merchant,line)=>{
      // Existing bank lines and explicit accounts always take precedence over the diary default.
      const payment=account || (dailyElectric ? dailyElectricAccount : undefined);
      const owner=source(payment,payment?'未知付款账户':'未指定付款账户');
      const name=row.migratedExpenseCorrection==='category-and-name' ? description : merchant||description;
      addExpense(owner,name,kind,cents,'posted',1,counted,line??row,postingDate,row.category);
    });
  }
  for (const row of statement.bankRows) {
    if (row.amount!==0) expenseCount++;
    addExpense(source(row.assetAccountId,'银行'),row.description,category(row.category),Math.round(row.amount*100),row.bankSpendingStatus,1,undefined,row,'',row.category);
  }
  const planById=new Map(plans.filter(p=>p.userId===user.id).map(p=>[p.id,p]));
  for (const item of statement.subscriptions.items) {
    if (!item.remainingCents) continue;
    const plan=planById.get(item.planId)!;
    const paidByDue=new Map<string,number>();
    for (const link of item.links) if (inRange(link.dueDate)) {
      paidByDue.set(link.dueDate,(paidByDue.get(link.dueDate)||0)+link.amountCents);
    }
    const price=Math.round(plan.amount*100);
    const unpaid=item.occurrenceCount-[...paidByDue.values()].filter(cents=>cents>=price).length;
    expenseCount+=unpaid;
    const due=item.firstDueDate===item.lastDueDate?item.firstDueDate:[item.firstDueDate,item.lastDueDate].filter(Boolean).join(' – ');
    addExpense(source(plan.paymentAccountId,'订阅'),plan.description,expenseCategory(plan.category,true),item.remainingCents,'scheduled',unpaid,undefined,undefined,due);
  }
  const incomeRows=[...incomes.values()];
  const expenseRows=[...expenses.values()];
  points.finish(expenseRows);
  const incomeTotal=incomeRows.reduce((v,row)=>v+row.cents,0);
  const expenseTotal=Math.round(statement.expense*100)-nettedCostCents;
  return {...(dailyRoutes.length?{dailyRoutes}:{}),incomes:incomeRows,expenses:expenseRows,incomeTotal,expenseTotal,net:incomeTotal-expenseTotal,expenseCount,excludedCurrencyCount,possibleOverlapCount};
}
