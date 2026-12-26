import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {User} from '../types';
import type {CardOffer} from '../services/cardOffers';
import {setWalletProfile} from '../services/walletBenefits';
import {BestCardView} from './WalletOffers';

afterEach(cleanup);
const base:CardOffer={id:'local',merchant:'Test store',title:'Cash back',status:'enrolled',minCents:0};
function show(offers:CardOffer[],other:CardOffer[]=[],store=false){
  const user={id:'test',financeAccounts:[
    {id:'a',name:'Card A',accountType:'credit',active:true},
    {id:'b',name:'Card B',accountType:'credit',active:true},
  ]} as User;
  setWalletProfile(user,'account:a',{offers},0);
  setWalletProfile(user,'account:b',{offers:other},0);
  const onCard=vi.fn();
  const {container}=render(<BestCardView user={user} today="2026-12-19" onCard={onCard} onCompare={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('消费商家'),{target:{value:base.merchant}});
  expect(screen.getByRole('button',{name:'不限'}).getAttribute('aria-pressed')).toBe('true');
  if(store){
    fireEvent.change(screen.getByLabelText('预计消费（美元）'),{target:{value:'100'}});
    fireEvent.click(screen.getByRole('button',{name:'门店'}));
  }
  const search=()=>fireEvent.click(screen.getByRole('button',{name:'查全部卡片'}));
  search();
  return {onCard,search,winner:()=>container.querySelector('[data-offer-winner]'),
    card:(id:string)=>container.querySelector('[data-offer-card="account:'+id+'"]')!};
}
it('keeps an imported offer with no channel accessible for review without recommending it',()=>{
  const {onCard,search,winner,card}=show([{...base,rewardCents:2000,source:{card:'one',offer:'one',at:'2026-12-07'}}]);
  expect(winner()).toBeNull();
  expect(card('a').textContent).toContain('适用渠道待核实');
  expect(screen.getByRole('status').textContent).toContain('以下为全部候选');
  fireEvent.change(screen.getByLabelText('预计消费（美元）'),{target:{value:'100'}});
  fireEvent.click(screen.getByRole('button',{name:'线上'}));
  search();
  expect(winner()).toBeNull();
  expect(card('a').querySelector('.wo-refund')?.textContent).toBe('—');
  fireEvent.click(card('a'));
  expect(onCard).toHaveBeenCalledWith('account:a','local');
});
it('lists multiple offers for the same card with only a merchant name, without inferring any earnings',()=>{
  const {winner,onCard}=show([
    {...base,channel:'store',rewardCents:500},
    {...base,id:'web',channel:'online',rewardCents:900},
    {...base,id:'other',rewardCents:2000},
  ]);
  expect(winner()).toBeNull();
  expect(screen.getByText('2 张信用卡')).toBeTruthy();
  const items=document.querySelectorAll('[data-offer-card="account:a"]');
  expect(items).toHaveLength(3);
  expect(Array.from(items,r=>r.querySelector('.wo-refund')?.textContent)).toEqual(['门店','线上','未注明']);
  fireEvent.click(items[1]);
  expect(onCard).toHaveBeenCalledWith('account:a','web');
});
it('shows remaining cash back, clears the old winner and recomputes when changing channels',()=>{
  const {search,winner,card}=show([{...base,rateBps:1000,capCents:1000,channel:'both',
    usageRule:{mode:'ongoing',rateBps:1000,capCents:1000,minCents:0},
    uses:[{id:'used',usedOn:'2026-12-01',spendCents:8000}]}],[
    {...base,channel:'store',rewardCents:500},{...base,id:'online',channel:'online',rewardCents:2000},
  ],true);
  expect(card('a').textContent).toContain('剩余返现 $2');
  expect(winner()?.querySelector('.wo-pay')?.textContent).toContain('$5.00');
  fireEvent.click(screen.getByRole('button',{name:'线上'}));
  expect(winner()).toBeNull();
  search();
  expect(winner()?.querySelector('.wo-pay')?.textContent).toContain('$20.00');
});
