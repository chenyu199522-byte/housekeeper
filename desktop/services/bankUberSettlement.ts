import type {User} from '../types';
import type {BankImportDetail, BankImportState, BankWeeklyCardLedger} from './bankImportState';
import type {SourceTransaction} from './bankSourceAdapter';
import {californiaCalendarDay} from './bankClassificationRules';
import {isBoundUberCard} from './bankConfirmedWeeklyDeposit';
import {isWageDescription, queryUberCardDeposits} from './bankUberCardDeposit';
import {incomeWeekStart} from './ub-ledger/weeklyIncome';
import {validDate} from './ub-ledger/state';

export interface UberDepositReceipt {
  weekStart: string;
  /** Counts of existing Uber entries in the work week, not amounts or new wages. */
  weekEntries: number | null;
  weekMatched: number | null;
  /** Source outcomes for this batch, including an explicitly scoped prior week. */
  linked: number;
  retained: number;
  review: number;
  pending: number;
  inventoryAsOf?: 'original-receipt';
}

export function uberDepositCheck(user:User, bank:BankImportState, ledger:BankWeeklyCardLedger|undefined, fetchedAt:string) {
  // Use the bank observation, never retry time or the device's local calendar.
  const asOf=californiaCalendarDay(Date.parse(fetchedAt));
  const weekStart=incomeWeekStart(asOf);
  const owned=ledger?.userId===user.id ? ledger : undefined;
  const entries=owned?.weeklyCardIncome || [];
  const thisWeek=entries.filter(e=>e.platform==='uber' && validDate(e.date) && incomeWeekStart(e.date)===weekStart);
  const selected=new Set(thisWeek.filter(e=>e.bankSourceKey && e.date<=asOf).map(e=>e.bankSourceKey));
  const products=new Map<string,boolean>();
  const configured=new Set((Array.isArray(bank.classification?.rules)?bank.classification.rules:[])
    .filter(r=>r?.preset==='uber-wage').map(r=>r.sourceAccountId));

  function candidate(source:SourceTransaction) {
    if(source.direction!=='inflow' || !isWageDescription(source))return false;
    if(!products.has(source.accountId)){
      const binding=bank.bindings.find(b=>b.sourceAccountId===source.accountId);
      products.set(source.accountId,!!binding && isBoundUberCard(user,bank,source.accountId,binding.accountId));
    }
    return products.get(source.accountId)===true;
  }
  function receipt(details:BankImportDetail[]):UberDepositReceipt|undefined {
    const totals={linked:0,retained:0,review:0,pending:0};
    for(const detail of details) if(detail.uberDeposit)totals[detail.uberDeposit]++;
    if(!thisWeek.length && !Object.values(totals).some(Boolean) && !configured.size)return;
    const weekMatched=!owned ? null : !thisWeek.length ? 0 :
      queryUberCardDeposits({...user,bankImport:bank},owned,{week:weekStart,platform:'uber',matched:true,limit:1}).total;
    return {weekStart,weekEntries:owned ? thisWeek.length : null,weekMatched,...totals};
  }
  // A configured but disabled or narrower wage rule is not a grant to widen it.
  return {candidate,receipt,preselected:(s:SourceTransaction)=>!configured.has(s.accountId)&&selected.has(s.key)};
}
