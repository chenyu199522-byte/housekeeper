import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import {emptyOffer,emptyState,type RewardState,type RewardOffer,type RewardTask} from '../../services/bank-rewards/types';
import type {User} from '../../types';
import {activityTotals} from '../../services/bank-rewards/logic';
import {emptyTask} from './RewardTaskEditor';
import {AccountSelect,PayoutCard} from './PayoutCard';
import LongTermActivities from './LongTermActivities';

const storage=vi.hoisted(()=>({
  state:null as RewardState|null,
  writes:0,
  owner:{id:'preview',language:'zh',currency:'USD',financeAccounts:[
    {id:'wallet',name:'Chase',accountType:'debit',active:true},
    {id:'second',name:'Chase',accountType:'debit',active:true},
    {id:'old',name:'Closed test',active:false},
  ],cardFlow:{walletProfiles:[
    {nodeId:'account:wallet',revision:1,last4:'1287'},
    {nodeId:'account:second',revision:1,last4:'0009'},
  ]}} as User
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
test('same-bank cards stay distinct; an override, remount and return to inheritance keep the platform and history intact',async()=>{
  const {view,Page,old}=panel({jobs:true,projects:[{}]});
  const detail=()=>document.querySelector<HTMLButtonElement>('.gft-account')!;
  expect(detail().querySelector('.wallet-face')).toBeTruthy();
  expect(detail().textContent).toContain('••1287');
  fireEvent.click(detail());
  expect(screen.queryByRole('radio',{name:/Closed test/})).toBeNull();
  const inherited=screen.getByRole('radio',{name:/沿用平台.*1287/}) as HTMLInputElement;
  const other=screen.getByRole('radio',{name:/Chase.*0009/}) as HTMLInputElement;
  expect(inherited.checked).toBe(true);
  expect(other.closest('label')?.querySelector('.wallet-face')).toBeTruthy();
  fireEvent.click(other);
  expect(storage.writes).toBe(0);
  fireEvent.click(button('保存'));
  await waitFor(()=>expect(detail().textContent).toContain('••0009'));
  expect(storage.state.tasks[0].payoutAccountId).toBe('second');
  expect(storage.state.offers[0].payoutAccountId).toBe('wallet');
  expect(button('收款账户 测试平台').textContent).toContain('••1287');
  view.unmount();render(<Page/>);
  expect(detail().textContent).toContain('••0009');
  fireEvent.click(detail());
  fireEvent.click(screen.getByRole('radio',{name:/沿用平台/}));
  fireEvent.click(button('保存'));
  await waitFor(()=>expect(detail().textContent).toContain('••1287'));
  expect(storage.state.tasks[0].payoutAccountId).toBeUndefined();
  expect(storage.state.entries).toEqual([old]);
  expect(storage.writes).toBe(2);
});
test('recurring account selection can be cancelled, saved or cleared without recording earnings',async()=>{
  const {earnings}=panel();
  const open=()=>fireEvent.click(button('收款账户 测试平台'));
  open();fireEvent.click(screen.getByRole('radio',{name:/0009/}));
  fireEvent.click(button('取消'));
  expect(storage.writes).toBe(0);
  open();fireEvent.click(screen.getByRole('radio',{name:/0009/}));fireEvent.click(button('保存'));
  await waitFor(()=>expect(button('收款账户 测试平台').textContent).toContain('••0009'));
  open();fireEvent.click(screen.getByRole('radio',{name:'待设置'}));fireEvent.click(button('保存'));
  await waitFor(()=>expect(storage.writes).toBe(2));
  expect(storage.state.offers[0].payoutAccountId).toBeUndefined();
  expect(earnings()).toBe(0);
});
test('picker uses wallet artwork, never an embedded number, and leaves missing or inactive bindings visible without enabling them',()=>{
  const owner={...storage.owner,language:'en' as const,financeAccounts:[...storage.owner.financeAccounts,
    {...storage.owner.financeAccounts[0],id:'redacted',name:'Example 1234 4321 6543 3456'}]};
  const onChange=vi.fn();
  const media='data:image/png;base64,'+btoa('sample');
  const key='hk.asset.face.hk.asset.layout.preview.second';
  localStorage.setItem(key,JSON.stringify({custom:media,alias:'Travel'}));
  try {
    const view=render(<><PayoutCard user={owner} accountId="second"/><AccountSelect user={owner} value="old" onChange={onChange} label="Payout account" expanded/></>);
    expect(view.container.querySelector('.br-pay-card img')?.getAttribute('src')).toBe(media);
    expect(view.container.querySelector('.br-pay-name')?.textContent).toBe('Travel · Chase');
    const inactive=screen.getByRole('radio',{name:/Closed test.*Inactive/}) as HTMLInputElement;
    expect(inactive.disabled&&inactive.checked).toBe(true);
    expect(screen.getByRole('radio',{name:'Example'})).toBeTruthy();
    expect(view.container.textContent).not.toContain('3456');
    view.rerender(<AccountSelect user={owner} value="gone" onChange={onChange} label="Payout account" expanded/>);
    const missing=screen.getByRole('radio',{name:'Account unavailable'}) as HTMLInputElement;
    expect(missing.checked&&missing.disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  }finally{localStorage.removeItem(key);}
});
test('project editor presents account images in its keyboard menu, which stays locked after receipt',async()=>{
  panel({jobs:true,projects:[{}]});
  fireEvent.click(button('编辑项目'));
  const picker=button('收款账户');
  expect(picker.querySelector('.wallet-face')).toBeTruthy();
  fireEvent.keyDown(picker,{key:'ArrowDown'});
  const choice=screen.getByRole('option',{name:/0009/});
  expect(choice.querySelector('.wallet-face')).toBeTruthy();
  fireEvent.click(choice);
  expect(picker.textContent).toContain('••0009');
  fireEvent.click(button('保存项目'));
  await waitFor(()=>expect(storage.state.tasks[0].payoutAccountId).toBe('second'));
  fireEvent.click(button('确认到账'));
  await waitFor(()=>expect(storage.writes).toBe(2));
  expect(document.querySelector<HTMLButtonElement>('.gft-account')?.disabled).toBe(true);
  fireEvent.click(button('编辑项目'));
  expect((button('收款账户') as HTMLButtonElement).disabled).toBe(true);
});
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
