import type {CardOffer} from './cardOffers';
import {merchantTypes} from './offerMerchantTypes';
import {offerProgress} from './offerUsage';

export type OfferSort='amount'|'rate'|'soon'|'late';
export function orderOffers(offers:CardOffer[],today:string,firstType:string,sort:OfferSort){
  // Dollars, percentages and points have different units. Unpriced deals
  // never sort as dollar amounts. Known dates precede undated rows.
  const rows=offers.map(o=>{
    const priority=firstType&&merchantTypes(o).includes(firstType)?1:0;
    let value=-1;
    if(sort==='amount'||sort==='rate'){
      const p=offerProgress(o,today);
      const r=p.rule;
      if(sort==='rate')value=r.rateBps??-1;
      else if(r.rewardCents!=null)value=Math.min(r.rewardCents,p.remainingCents??Infinity);
      else if(r.rateBps!=null)value=p.remainingCents??-1;
      if(p.exhausted&&value>=0)value=0;
    }
    return {o,priority,value};
  });
  return rows.sort((a,b)=>{
    if(a.priority!==b.priority)return b.priority-a.priority;
    if(a.value!==b.value)return b.value-a.value;
    if(!a.o.end||!b.o.end)return Number(!a.o.end)-Number(!b.o.end);
    return (sort==='late'?-1:1)*a.o.end.localeCompare(b.o.end);
  }).map(row=>row.o);
}
