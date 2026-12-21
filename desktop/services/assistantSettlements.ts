import type {User,Transaction} from '../types';
import type {UBState,Settlement} from './ub-ledger/state';
import {validateUBState} from './ub-ledger/migration';
import {usdTransactionAmount} from './ub-ledger/financeSync';
import {saveSettlementRow,removeSettlementRow} from './ub-ledger/settlementChanges';

interface Patch extends Partial<Omit<Settlement,'matchedTransaction'|'id'>> {
  reason?:string;
  matchTransactionId?:string;
  unlinkTransactionId?:string;
}
export function settlementView(s:Settlement|undefined) {
  if(!s) return;
  const {matchedTransaction,...fields}=s;
  return {...fields,matchedTransactionId:matchedTransaction?.id, allocatedAmount:s.allocations.reduce((sum,a)=>sum+Math.round(a.amount*100),0)/100};
}
function sameSource(a:Transaction,b:Transaction) {
  const canonical=(obj:Transaction)=>JSON.stringify(obj,(_key,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v);
  return canonical(a)===canonical(b);
}
function protectSource(t:Transaction,user:User) {
  if(t.userId!==user.id || t.type!=='income' || (t.sourceType && t.sourceType!=='manual') || t.sourceId || t.statementLines?.length || t.ubDailyExpense ||
    user.bankImport?.records?.some(r=>r.transactionId===t.id || r.applied?.id===t.id || r.payoutGroup?.incomeIds?.includes(t.id)))
    throw new Error('结算仅可显式关联无银行来源的本人手工收入。银行工资请使用银行入卡核对。');
}
export function updateSettlement(state:UBState, user:User, sourceRows:Transaction[], id:string,
  action:string, patch:Patch, stamp:string) {
  if(state.userId!==user.id || state.mode!=='unified') throw new Error('结算须在当前资料的统一工作账本操作。');
  const old=state.settlements?.find(s=>s.id===id);
  const archived=state.archivedSettlements?.find(s=>s.id===id);
  let rows=sourceRows;
  let after:Settlement|undefined;
  if(action==='archive') {
    if(!old || archived) throw new Error('结算不存在或已归档，请查询原始 ID。');
    if(old.matchedTransaction) protectSource(old.matchedTransaction,user);
    rows=removeSettlementRow(state,id,rows);
    (state.archivedSettlements??=[]).push({id,archivedAt:stamp,reason:patch.reason,settlement:old});
  } else if(action==='restore') {
    if(!archived || old) throw new Error('结算归档不存在或原编号已占用。');
    const match=archived.settlement.matchedTransaction;
    if(match) {
      const current=rows.find(t=>t.userId===user.id && t.id===match.id);
      if(!current || !sameSource(current,match)) throw new Error('归档期间关联手工收入已变化，不能恢复。');
      protectSource(current,user);
    }
    const restored=saveSettlementRow(state,archived.settlement,rows,match?.id);
    after=restored.settlement;rows=restored.transactions;
    state.archivedSettlements=state.archivedSettlements.filter(s=>s!==archived);
  } else {
    if(archived || (action==='create'?!!old:!old)) throw new Error('结算记录 ID 冲突、已归档或不存在。');
    const {reason,matchTransactionId,unlinkTransactionId,...fields}=patch;
    const input={allocations:[],notes:'',...old,...fields,id} as Settlement;
    if(matchTransactionId && unlinkTransactionId) throw new Error('关联与解除须分两次操作。');
    if(matchTransactionId || unlinkTransactionId) {
      if(!reason?.trim()) throw new Error('关联或解除已有手工收入须提供逐笔核实原因。');
    } else if(reason) throw new Error('此操作没有指定需要关联或解除的收入。');
    if(unlinkTransactionId) {
      if(old?.matchedTransaction?.id!==unlinkTransactionId) throw new Error('已关联手工收入 ID 不匹配。');
      protectSource(old.matchedTransaction,user);
      rows=removeSettlementRow(state,id,rows);
      delete input.matchedTransaction;
    } else if(old?.matchedTransaction && (input.paidOn!==old.paidOn || input.amount!==old.amount || input.platform!==old.platform || matchTransactionId)) {
      throw new Error('该结算已关联手工收入，请先按原收入 ID 解除关联。');
    }
    if(matchTransactionId) {
      const match=rows.find(t=>t.userId===user.id && t.id===matchTransactionId);
      if(!match) throw new Error('手工收入记录不存在，请按精确 ID 核对。');
      protectSource(match,user);
      if(![match.date.slice(0,10),match.assetDate].includes(input.paidOn) || usdTransactionAmount(match,user)!==input.amount || (match.platform && match.platform!==input.platform))
        throw new Error('手工收入的入账日期、金额或平台与结算不一致。');
    }
    const saved=saveSettlementRow(state,input,rows,matchTransactionId);
    rows=saved.transactions;after=saved.settlement;
  }
  state.revision++;
  validateUBState(state);
  const priorAmount=old?.matchedTransaction?.amount||0, absorbedAmount=after?.matchedTransaction?.amount||0;
  return {transactions:rows,before:settlementView(old),after:{...settlementView(after),archived:action==='archive',
    incomeDeltaCents:Math.round(priorAmount*100)-Math.round(absorbedAmount*100)}};
}
