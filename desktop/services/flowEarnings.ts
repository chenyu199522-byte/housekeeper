import {groupAssetIncomeSources,type AssetIncome} from './assetFlow'

// Presentation only. The original ledger and its reconciliation paths stay intact.
const rebate=/(?:返现|返利|cash\s*back|rebate)/i
const intermediate=/(?:沃[尔爾][玛瑪]|wal[ -]?mart|one\s*pay)/i
const priority=['返现','活动奖励','利息']
export function earningLabel(kind:string){
 return rebate.test(kind)?'返现':kind
}
// A website is the origin, not necessarily the receiving account. Filter
// individual receipts before grouping, including split deposits to two cards.
export function incomeRowsForAccount(incomes:readonly AssetIncome[],account:string):AssetIncome[]{
 return incomes.flatMap(row=>{
  if(!account)return [row]
  if(!row.details?.length)return row.accountId===account?[row]:[]
  const details=row.details.filter(d=>(d.receiptAccountId||row.accountId)===account)
  return details.length?[{...row,details,cents:details.reduce((sum,d)=>sum+d.cents,0)}]:[]
 })
}
export function cashbackRows(incomes:readonly AssetIncome[],account:string):AssetIncome[]{
 return incomeRowsForAccount(incomes.filter(row=>earningLabel(row.kind)==='返现'),account)
}
export function earnedSources(incomes:readonly AssetIncome[]){
 return groupAssetIncomeSources(incomes).map(group=>{
  const types=new Map<string,AssetIncome>()
  const brand=group.brand.trim()
  const xMoney=/^(?:x|x\s*钱包|x\s*money)(?:\s|$)/i.test(brand)
  const wallet=/^(?:pay\s*pal|venmo)(?:\s|$|借记卡)/i.test(brand)
  for(const entry of group.items){
   const label=earningLabel(entry.kind)
   const generic=intermediate.test(entry.kind)||/^(?:返现|返利|cash\s*back|rebate)$/i.test(entry.kind)
   const plain=label==='返现'&&(wallet||xMoney||/^(?:pay\s*pal|venmo)\s*返现$/i.test(entry.kind))
   const kind=plain?(xMoney?'消费返现':'返现'):label==='返现'&&generic?'返现':entry.kind
   const paths=plain?[]:label==='返现'?entry.paths.filter(path=>!indirectCashbackPath(path)):[...entry.paths]
   const existing=types.get(label)
   if(existing){
    existing.cents+=entry.cents
    if(entry.details)existing.details=[...(existing.details||[]),...entry.details]
    if(label==='返现'&&existing.kind!==kind)existing.kind='返现'
    existing.paths.push(...paths)
    continue
   }
   types.set(label,{...entry,kind,paths})
  }
  const rank=(row:AssetIncome)=>{const i=priority.indexOf(earningLabel(row.kind));return i<0?priority.length:i}
  return {...group,items:[...types.values()].sort((a,b)=>rank(a)-rank(b))}
 })
}
export function indirectCashbackPath(path:{via:string;channels:string[]}){
 return intermediate.test(path.via)||path.channels.some(label=>intermediate.test(label))
}
