import { isWorkPlatform } from "./types";
import type {Transaction} from '../../types';
import type {UBState,Settlement} from './state';
import {requireDate} from './state';
import {validateNonNegative} from './calculations';

/** Shared by the repository and assistant preview on their independent transaction snapshots. */
export function saveSettlementRow(state:UBState, input:Settlement, rows:Transaction[], matchId?:string) {
  const s=structuredClone(input);
  requireDate(s.paidOn);
  validateNonNegative({打款金额:s.amount});
  if(!isWorkPlatform(s.platform)) throw new Error('打款平台无效');
  const seen=new Set<number>();
  for(const a of s.allocations) {
    validateNonNegative({匹配金额:a.amount});
    if(seen.has(a.dailyId)) throw new Error('同一收入不能重复匹配');
    seen.add(a.dailyId);
    if(!state.daily.some(r=>r.id===a.dailyId && r.platform===s.platform)) throw new Error('请选择同平台的有效每日收入');
  }
  const old=state.settlements?.find(r=>r.id===s.id);
  s.matchedTransaction=old?.matchedTransaction;
  let transactions=rows;
  if(matchId && !s.matchedTransaction) {
    const match=rows.find(t=>t.id===matchId && t.userId===state.userId && t.type==='income' &&
      (!t.sourceType || t.sourceType==='manual') && !t.sourceId && !t.statementLines?.length && !t.ubDailyExpense);
    if(!match) throw new Error('仅能显式匹配无银行来源关联的手工收入');
    s.matchedTransaction=match;
    transactions=rows.filter(r=>r!==match);
  }
  s.id ||= crypto.randomUUID();
  state.settlements=[...(state.settlements||[]).filter(r=>r.id!==s.id),s];
  return {settlement:s,transactions};
}

export function removeSettlementRow(state:UBState, id:string, rows:Transaction[]) {
  const old=state.settlements?.find(s=>s.id===id);
  if(!old) throw new Error('结算不存在');
  const match=old.matchedTransaction;
  if(match && rows.some(t=>t.id===match.id)) throw new Error('原手工交易 ID 冲突，不能恢复');
  state.settlements=state.settlements.filter(s=>s.id!==id);
  return match?[...rows,match]:rows;
}
