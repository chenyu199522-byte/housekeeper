import type {Transaction,User} from '../types'
import {accountReport,accountSyncState,creditStatementSummary} from './financeAccountModel'
import {accountCardDisplayName} from './cardFlowModel'
import {splitPosting} from './assetFlow'
import type {RewardRow} from './rewardAssets'

export type CardState=ReturnType<typeof accountReport>['cards'][number]
export type Movement={date:string;title:string;cents:number;cashback:boolean;transfer?:boolean}

// Split deposits once. A cashback posting belongs only to the receiving account.
// Estimates never affect cash, debt, or the repayment calendar.
export function postedMovements(user:User,transactions:Transaction[],today:string){
 const map=new Map<string,Movement[]>()
 const add=(id:string|undefined,m:Movement)=>{
   if(!id||m.date>today)return
   if(!map.has(id))map.set(id,[])
   map.get(id)!.push(m)
 }
 for(const t of transactions)if(t.userId===user.id)splitPosting(t,(amount,id,date,merchant)=>{
   add(id,{date,title:merchant||t.description||t.category,cents:t.type==='income'?amount:-amount,cashback:t.type==='income'&&t.incomeType==='cashback'})
 })
 for(const t of user.financeAccountTransfers||[]){
   add(t.toAccountId,{date:t.toDate||t.date,title:'转入',cents:t.amountCents,cashback:false,transfer:true})
   if(t.fromAccountId!==t.toAccountId)add(t.fromAccountId,{date:t.fromDate||t.date,title:'转出',cents:-t.amountCents,cashback:false,transfer:true})
 }
 for(const {ownTransferReceipt:credit,ownTransferDebit:debit} of user.bankImport?.records||[]){
   const e=(credit||debit)?.evidence
   if(e?.postedDate)add(credit?.toAccountId||debit?.accountId,{date:e.postedDate,title:credit?'银行转入':'银行转出',cents:credit?e.cents:-e.cents,cashback:false,transfer:true})
 }
 return map
}
export function overviewCard(state:CardState,reward:RewardRow|undefined,today:string,movements:Movement[]=[]){
 const {account,bank,amounts}=state
 const credit=account.accountType==='credit'
 const sync=accountSyncState(account,bank)
 const reliable=sync.status==='success'
 const {bills,due,date,billNote}=creditStatementSummary(account,bank,today)
 const month=today.slice(0,7)
 const cashback=movements.reduce((sum,m)=>m.cashback&&m.date.startsWith(month)?sum+m.cents:sum,0)
 return {id:account.id,name:reward?.name||accountCardDisplayName(account),account,amounts,credit,bills,due,date,billNote,
   pending:reliable?bank!.pendingCents:null,reward,bank,movements,cashback,sync}
}
export type AssetCard=ReturnType<typeof overviewCard>
export function overviewTotals(list:AssetCard[]){
 const debit=list.filter(a=>!a.credit),credit=list.filter(a=>a.credit)
 function sum(values:(number|null)[]){
   const missing=values.filter(n=>n==null).length
   return {missing,total:missing&&missing===values.length?null:values.reduce<number>((a,b)=>a+(b??0),0)}
 }
 const cash=sum(debit.map(c=>c.amounts.balanceCents))
 const debt=sum(credit.map(c=>c.amounts.debtCents))
 const bill=sum(credit.map(c=>c.due))
 const net=cash.missing||debt.missing?null:cash.total!-debt.total!
 return {cash,debt,bill,net}
}

