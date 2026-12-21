import type {FinanceRecurring, Transaction, User} from '../types';
import {expenseInput, expenseSlots, linkedExpenses, saveDailyExpenses} from './ub-ledger/dailyExpenses';
import type {DailyRecord} from './ub-ledger/types';
import {usdTransactionAmount} from './ub-ledger/financeSync';

export interface WorkExpensePatch {
  energy?:number;
  wash?:number;
  toll?:number;
  energyType?:'electric'|'gas';
  energyPaymentAccountId?:string;
}
export function workExpenseHasBankLink(row:Transaction,user:User) {
  return !!(row.statementLines?.length || user.bankImport?.records?.some(r=>r.transactionId===row.id || r.applied?.id===row.id ||
    r.payoutGroup?.incomeIds?.includes(row.id) || r.payoutGroup?.feeId===row.id || r.payoutGroup?.appliedRows?.some(a=>a.id===row.id)));
}

export function protectWorkExpenseMove(user:User,rows:Transaction[],before:DailyRecord,after:DailyRecord,subscriptions:FinanceRecurring[]) {
  if(before.date===after.date && before.platform===after.platform && before.vehicleId===after.vehicleId) return;
  for(const row of linkedExpenses(rows,user.id,before.id)) {
    if(row.sourceId || (row.sourceType && row.sourceType!=='manual') || workExpenseHasBankLink(row,user) ||
      subscriptions.some(s=>s.userId===user.id && s.expenseLinks?.some(l=>l.transactionId===row.id)))
      throw new Error('该日报的关联支出已有来源或订阅凭证，请先逐笔核对，再修改日期、车辆或平台。');
  }
}

export function workExpenseView(day:DailyRecord,rows:Transaction[],user:User) {
  const amounts=expenseInput(rows,user);
  const ordered=rows.slice().sort((a,b)=>expenseSlots.indexOf(a.ubDailyExpense.slot)-expenseSlots.indexOf(b.ubDailyExpense.slot)||
    a.id.localeCompare(b.id));
  return {
    id:day.id,date:day.date,vehicleId:day.vehicleId,platform:day.platform || 'uber',
    energyUsd:Number(amounts.energy),washUsd:Number(amounts.wash),tollUsd:Number(amounts.toll),
    energyType:amounts.energyType,energyPaymentAccountId:amounts.energyPaymentAccountId,
    linkedCosts:ordered.map(row=>({transactionId:row.id,slot:row.ubDailyExpense!.slot,
      accountId:row.assetAccountId,amountUsd:usdTransactionAmount(row,user),
      ledgerAmount:row.amount,category:row.category})),
  };
}

export function updateWorkExpenses(rows:Transaction[],user:User,day:DailyRecord,patch:WorkExpensePatch,
  batchId:string,stamp:string,subscriptions:FinanceRecurring[]) {
  const current=linkedExpenses(rows,user.id,day.id);
  const input=expenseInput(current,user);
  const changed=expenseSlots.filter(slot=>Object.hasOwn(patch,slot) ||
    slot==='energy' && (patch.energyType!==undefined || patch.energyPaymentAccountId!==undefined));
  if(!changed.length) throw new Error('请提供能源、路桥或洗车费用。');
  for(const slot of changed) {
    const prior=current.filter(r=>r.ubDailyExpense.slot===slot);
    if(prior.length>1) throw new Error('该栏有多条已记支出，请按交易 ID 逐笔核对。');
    const row=prior[0];
    if(row && (row.type!=='expense' || row.sourceId || (row.sourceType && row.sourceType!=='manual') || workExpenseHasBankLink(row,user)))
      throw new Error('该笔已有银行或其他来源凭证，请通过银行逐笔核对。');
    if(row && subscriptions.some(s=>s.userId===user.id && s.expenseLinks?.some(link=>link.transactionId===row.id)))
      throw new Error('该笔是已核对的订阅扣款，请先核对该期订阅关联。');
    if(patch[slot]!==undefined) input[slot]=String(patch[slot]);
  }
  if(patch.energyType!==undefined) input.energyType=patch.energyType;
  if(patch.energyPaymentAccountId!==undefined) {
    if(input.energyType!=='electric' || Number(input.energy)<=0) throw new Error('只有正数电费可以选择扣款账户。');
    input.energyPaymentAccountId=patch.energyPaymentAccountId;
  }
  if(patch.energyType!==undefined && Number(input.energy)<=0) throw new Error('请提供实际能源金额再设置能源类型。');
  const edited=saveDailyExpenses(rows,user,day,input,current,[...changed]);
  const after=linkedExpenses(edited,user.id,day.id);
  const warnings:string[]=[];
  for(const row of after) {
    const slot=row.ubDailyExpense.slot;
    if(!changed.includes(slot)) continue;
    // Preserve desktop IDs on edits. New IDs are stable from preview through commit and retries.
    if(!current.some(r=>r.id===row.id)) {
      const id=`assistant-cost:${batchId}:${day.id}:${slot}`;
      if(rows.some(r=>r.id===id)) throw new Error('支出编号冲突，请核对原账目。');
      if(rows.some(r=>r.userId===user.id && r.type==='expense' && r.date===row.date && r.amount===row.amount &&
        !r.ubDailyExpense && r.category===row.category)) {
        warnings.push(`${row.date} 已有同类同额支出，请核对是否为另一笔，再确认新增日报费用。`);
      }
      row.id=id;
      row.createdAt=stamp;
    }
    row.updatedAt=stamp;
  }
  const sum=(tx:Transaction[])=>tx.reduce((total,r)=>total+Math.round(r.amount*100),0);
  // Keep the order used by the atomic storage writer and its undo revision.
  const updated=new Map(after.map(row=>[row.id,row]));
  const priorIds=new Set(current.map(row=>row.id));
  const transactions=rows.flatMap(row=>row.userId!==user.id || !priorIds.has(row.id) ? [row] :
    updated.has(row.id) ? [updated.get(row.id)] : []);
  transactions.push(...after.filter(row=>!priorIds.has(row.id)));
  return {transactions,warnings,before:workExpenseView(day,current,user),
    after:{...workExpenseView(day,after,user),expenseDeltaCents:sum(after)-sum(current),currency:user.currency||'USD'}};
}
