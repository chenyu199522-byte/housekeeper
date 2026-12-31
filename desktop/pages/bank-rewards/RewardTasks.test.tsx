import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import {emptyOffer,emptyState,type RewardState,type RewardOffer,type RewardTask} from '../../services/bank-rewards/types';
import type {User} from '../../types';
import {activityTotals} from '../../services/bank-rewards/logic';
import {emptyTask} from './RewardTaskEditor';
import LongTermActivities from './LongTermActivities';

const storage=vi.hoisted(()=>({
  state:null as RewardState|null,
  writes:0,
  owner:{id:'preview',language:'zh',currency:'USD',financeAccounts:[{id:'wallet',name:'测试账户',active:true}]} as User
}));
vi.mock('../../services/financeCatalog',()=>({readCollection:()=>[],currentFinanceUser:()=>storage.owner}));
vi.mock('../../services/db',()=>({db:{bankRewards:{
  read:()=>storage.state,
  commit:async(s:RewardState)=>{storage.writes++;storage.state=structuredClone(s);}
}}}));
vi.mock('../../components/FinanceArtwork',()=>({FinanceArtwork:({children}:{children:React.ReactNode})=>children}));
afterEach(cleanup);
const date='2022-01-01';
function panel({jobs=false,quarterly=false,projects=[]}:{jobs?:boolean;quarterly?:boolean;projects?:Partial<RewardTask>[]}={}){
  const owner=storage.owner;
  const state=emptyState(owner.id);
  const offer:RewardOffer={...emptyOffer(owner.id),id:'test',bankName:'测试平台',activityType:'long_term',activityGroup:jobs?'jobs':undefined,
    settlementMode:quarterly?'quarterly':'single',payoutAccountId:'wallet',updatedAt:date};
  state.offers.push(offer);
  state.entries=[{id:'old',offerId:offer.id,userId:owner.id,amountCents:5300,kind:'withdrawal',title:'历史',notes:'旧数据',date,createdAt:date,updatedAt:date}];
  state.tasks=projects.map((p,i)=>({...emptyTask(offer,date,'resale'),title:'项目'+i,id:'id'+i,expectedCents:8200,costCents:8000,createdAt:date,updatedAt:date,...p}));
  storage.state=structuredClone(state);storage.writes=0;
  function Page(){
    const [s,set]=React.useState(()=>structuredClone(storage.state));
    return <LongTermActivities state={s} user={owner} jobs={jobs} today={date} currency="USD" setCurrency={vi.fn()} onSaved={set} onEdit={vi.fn()} onDelete={vi.fn()}/>;
  }
  const view=render(<Page/>);
  return {view,Page,old:state.entries[0],earnings:()=>activityTotals(storage.state,[offer.id],date).total};
}
const button=(name:string)=>screen.getByRole('button',{name});
test('quick entry collects only an amount, ignores repeated submits, retains old history on remount',async()=>{
  const {view,Page,old,earnings}=panel();
  expect(screen.queryByText('记录存入')).toBeNull();
  expect(screen.queryByText('记录提取')).toBeNull();
  fireEvent.click(button('新增收益 测试平台'));
  const box=screen.getByRole('form',{name:'快速新增收益'});
  expect(box.querySelectorAll('input,textarea,select').length).toBe(1);
  const field=within(box).getByLabelText('到账金额');
  fireEvent.change(field,{target:{value:'0.001'}});fireEvent.submit(box);
  expect(storage.writes).toBe(0);
  fireEvent.change(field,{target:{value:'8.03'}});fireEvent.submit(box);fireEvent.submit(box);
  await waitFor(()=>expect(storage.writes).toBe(1));
  expect(earnings()).toBe(803);
  expect(storage.state.entries).toContainEqual(old);
  view.unmount();render(<Page/>);
  expect(screen.getByText('+$8.03',{selector:'.gfl-record strong'})).toBeDefined();
});
test('a single gift card posts its net earnings once and can undo a manual receipt',async()=>{
  const {view,Page,old,earnings}=panel({jobs:true,projects:[{faceValueCents:10000,payoutDate:'2022-01-14'},{costCents:null}]});
  expect(earnings()).toBe(0);
  expect(screen.getAllByText('还有 13 天').length).toBeGreaterThan(0);
  fireEvent.click(button('确认到账'));
  await waitFor(()=>expect(storage.writes).toBe(1));
  expect(earnings()).toBe(200);
  expect(storage.state.entries).toContainEqual(old);
  view.unmount();render(<Page/>);
  fireEvent.click(button('查看项目 项目1'));
  expect(screen.queryByText('确认到账')).toBeNull();
  expect(button('补充金额或成本')).toBeDefined();
  fireEvent.click(button('查看项目 项目0'));
  fireEvent.click(button('撤销到账'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'撤销到账'}));
  await waitFor(()=>expect(storage.writes).toBe(2));
  expect(earnings()).toBe(0);
  expect(storage.state.entries).toEqual([old]);
});
test('quarterly payout settles only qualified items with a matching account and date',async()=>{
  const item:Partial<RewardTask>={kind:'cashback',qualified:true,payoutDate:'2022-01-03',costCents:null,expectedCents:1250};
  const {earnings}=panel({jobs:true,quarterly:true,projects:[
    item,{...item,expectedCents:2300},{...item,payoutDate:undefined},{...item,payoutDate:'2022-04-03'},
    {...item,qualified:false},{...item,kind:'subscription',qualified:false,costDate:'2022-01-02',costCents:2000}
  ]});
  fireEvent.click(button('查看项目 项目0'));fireEvent.click(button('确认合并到账'));
  await waitFor(()=>expect(storage.writes).toBe(1));
  expect(earnings()).toBe(3550);
  expect(storage.state.tasks.filter(r=>r.receivedOn).map(r=>r.id)).toEqual(['id0','id1']);
  fireEvent.click(button('查看项目 项目5'));
  expect(screen.getAllByText('免费试用中').length).toBeGreaterThan(0);
});
test('adding an unqualified cashback item with no fixed date keeps both actual earnings and payout date empty',async()=>{
  const {earnings}=panel({jobs:true});
  fireEvent.click(button('新增项目 测试平台'));
  const modal=within(screen.getByRole('dialog'));
  fireEvent.change(modal.getByLabelText('项目名称'),{target:{value:'测试返现'}});
  fireEvent.change(modal.getByLabelText('预计返现 (USD)'),{target:{value:'12.34'}});
  fireEvent.click(modal.getByRole('button',{name:'保存项目'}));
  await waitFor(()=>expect(storage.writes).toBe(1));
  expect(storage.state.tasks[0].expectedCents).toBe(1234);
  expect(storage.state.tasks[0].payoutDate).toBeUndefined();
  expect(earnings()).toBe(0);
});
