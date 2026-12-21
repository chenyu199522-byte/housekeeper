import React,{useState} from 'react';
import {describe,it,expect,vi,afterEach} from 'vitest';
import {render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react';
import {TaxCenter} from './TaxCenter';
import {emptyTaxState,type IncomeRewards} from '../services/taxIncome';
import {emptyOffer} from '../services/bank-rewards/types';
import type {Transaction,User} from '../types';
const today='2026-11-05';
const user:User={id:'owner',username:'test',currency:'USD',bankRewardsName:'开户活动'};
const rewards:IncomeRewards={userId:user.id,offers:[{...emptyOffer(user.id),id:'e',bankName:'River Bank'}],accounts:[{
 id:'r',userId:user.id,offerId:'e',bonusReceivedOn:today,bonusReceivedCents:10000,
} as any]};
const deposit:Transaction={id:'tx',userId:user.id,amount:100,type:'income',incomeType:'bank_reward',incomeClass:'extra',date:today,description:'River Bank',category:'其他收入'};
const setup=(transactions:Transaction[]=[],hidden=false)=>{
 const saved=vi.fn();
 function App(){
   const [state,set]=useState(emptyTaxState);
   return <TaxCenter {...{user,rewards,transactions,today,hidden,state}} save={async next=>{saved(next);set(next)}}/>;
 }
 return {...render(<App/>),saved};
};
afterEach(cleanup);
describe('production annual review',()=>{
 it('edits one annual salary total for multiple paychecks and follows a renamed employer',async()=>{
   const salary:Transaction={...deposit,sourceType:'manual',sourceId:'work:a:income:10000',category:'salary',incomeClass:'labor',incomeType:'salary',projectId:'work:job',description:'北方公司 · 十月',date:'2026-10-01'};
   const transactions=[salary,{...salary,id:'second',sourceId:'work:b:income:10000',date:'2026-11-01',description:'北方公司 · 十一月'}];
   function App({name}:{name:string}){
     const [state,set]=useState(emptyTaxState);
     const profile:User={...user,workIncome:{version:1,revision:3,entries:[],links:[],jobs:[{id:'job',kind:'salary',name,config:{}}]}};
     return <TaxCenter {...{user:profile,transactions,today,hidden:false,state}} save={async next=>set(next)}/>;
   }
   const {rerender}=render(<App name="北方公司"/>);
   const row=screen.getByRole('button',{name:/北方公司/});
   expect(row.textContent).toContain('$200');
   fireEvent.click(row);
   fireEvent.change(screen.getByLabelText(/年核对金额/),{target:{value:'192.36'}});
   fireEvent.click(screen.getByText('保存'));
   await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
   rerender(<App name="改名后的公司"/>);
   expect(screen.getByRole('button',{name:/改名后的公司/}).textContent).toContain('$192.36');
   expect(screen.queryByRole('button',{name:/北方公司/})).toBeNull();
 });
 it('saves an annual override once and leaves underlying income untouched',async()=>{
   const {saved}=setup();
   fireEvent.click(screen.getByRole('button',{name:/River Bank/}));
   expect(screen.getByText(/开户活动 · 开户奖励/)).toBeTruthy();
   fireEvent.change(screen.getByLabelText(/年核对金额/),{target:{value:'92.36'}});
   fireEvent.change(screen.getByLabelText('收件状态'),{target:{value:'已收到'}});
   fireEvent.click(screen.getByText('保存'));
   await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
   expect(saved).toHaveBeenCalledOnce();
   expect(saved.mock.calls[0][0].taxes).toHaveLength(1);
   expect(saved.mock.calls[0][0].taxes[0]).toMatchObject({amount:9236,status:'已收到'});
   expect(screen.getByRole('button',{name:/River Bank/}).textContent).toContain('$92.36');
   expect(rewards.accounts[0].bonusReceivedCents).toBe(10000);
   fireEvent.change(screen.getByLabelText('纳税年度'),{target:{value:'2025'}});
   expect(screen.getByText('本年度暂无收入记录')).toBeTruthy();
 });
 it('privacy mode masks tax totals, disables source details and manual recording',()=>{
   const {container}=setup([],true);
   expect(container.textContent).not.toContain('$100');
   expect(screen.getByRole('button',{name:/自动汇总/}).hasAttribute('disabled')).toBe(true);
   expect(screen.getByRole('button',{name:/补录/}).hasAttribute('disabled')).toBe(true);
 });
 it('resolves a suspected duplicate in a separate read model',async()=>{
   const {saved}=setup([deposit]);
   fireEvent.click(screen.getByRole('button',{name:/1 项待核对/}));
   fireEvent.click(screen.getByText('两笔收入'));
   await waitFor(()=>expect(screen.getByText('已汇总 2 笔收入')).toBeTruthy());
   expect(Object.values(saved.mock.calls[0][0].matches)).toEqual(['separate']);
   fireEvent.click(screen.getByText('完成'));
   await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
   expect(screen.getByRole('button',{name:/River Bank/}).textContent).toContain('$200');
 });
});
