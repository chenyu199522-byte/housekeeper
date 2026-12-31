import React from 'react';
import {act,cleanup,fireEvent,render} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {FinanceRecurring, Transaction, User} from '../types';
import {changeArtwork} from '../services/artwork';
import {subscriptionTiming} from '../services/subscriptionPresentation';
import {financeArtworkSlots, resolveFinanceArtwork} from './financeArtworkSlots';
import {walletFaces,productFaces} from './financeCardArtwork';
import FinanceWalletPicture from './FinanceWalletPicture';
import {WalletArt} from './WalletArt';
import {bankMark,expenseMark,incomeMark} from './FinanceCardMark';
import FinanceTransactionLedger from './FinanceTransactionLedger';
import {BankMark} from '../pages/bank-rewards/ui';
import SubscriptionCard from './SubscriptionCard';
import SubscriptionManager from './SubscriptionManager';

const mockURL=(label:string)=>'data:image/png;base64,'+btoa(label);
async function change(assets:Record<string,string>) {
  const result={packs:[],active:null,assets};
  vi.stubGlobal('katanos',{artwork:{confirm:async()=>result,defaults:async()=>result}});
  await act(async()=>changeArtwork(Object.keys(assets).length?'confirm':'defaults'));
}
afterEach(async()=>{cleanup();await change({});vi.unstubAllGlobals()});

it('registers every wallet face, bank and legacy icon and prefers explicit slots over shared sources',()=>{
  const legacy=[
    ...Object.keys({...walletFaces,...productFaces}).map(id=>'card.'+id),
    ...['bankofamerica','chase','current','spruce','uber','usbank','varo','wellsfargo','x'].map(id=>'bank.'+id),
    ...['apple','openai','tesla'].map(id=>'subscription.'+id),
    ...['burger','car','charge','coffee','dining','grocery','paper','shopping','soap','ticket','wash'].map(id=>'expense.'+id),
    'income.work',
  ];
  expect(legacy.length).toBe(42);
  const set=Object.fromEntries(legacy.map(k=>[k,mockURL(k)]));
  for (const key of legacy) {
    expect(financeArtworkSlots[key]).toBeTruthy();
    expect(resolveFinanceArtwork(set,key)).toBe(set[key]);
  }
  for(const brand of ['apple','openai','tesla']) {
    expect(resolveFinanceArtwork(set,expenseMark(brand).slot)).toBe(set['subscription.'+brand]);
  }
  expect(resolveFinanceArtwork(set,bankMark('Apple').slot)).toBe(set['subscription.apple']);
  expect(resolveFinanceArtwork(set,incomeMark('uber').slot)).toBe(set['bank.uber']);
  expect(resolveFinanceArtwork({...set,'income.uber':'override'},incomeMark('uber').slot)).toBe('override');
  expect(resolveFinanceArtwork(set,'constructor')).toBeUndefined();
  expect(resolveFinanceArtwork(set,bankMark('Unknown Bank').slot)).toBeUndefined();
});

it('replaces classic card decorations while retaining bank icons and explicit replacement packs',async()=>{
  const assets={'card.lion-red':mockURL('lion'),'bank.chase':mockURL('chase')};
  vi.stubGlobal('katanos',{artwork:{confirm:async()=>({assets,active:'classic',packs:[{key:'classic',id:'personal-classic',version:'1.0.0'}]})}});
  await act(async()=>changeArtwork('confirm'));
  const {container}=render(<><WalletArt name="Chase"/><BankMark name="Chase"/></>);
  expect(container.querySelector('[data-issuer-card="card.lion-red"]')).toBeTruthy();
  expect(container.querySelector('[data-artwork-slot="bank.chase"]')?.getAttribute('src')).toBe(assets['bank.chase']);
  await change(assets);
  expect(container.querySelector('[data-artwork-slot="card.lion-red"]')?.getAttribute('src')).toBe(assets['card.lion-red']);
});

it('switches and resets active wallet, product and reward images without stale canvas or failed image state',async()=>{
  const view=render(<><FinanceWalletPicture artwork="lion-blue"/><WalletArt product="amex"/>
    <WalletArt product="sapphire"/><BankMark name="Chase"/><BankMark name="Fifth Third"/></>);
  const selected=(slot:string)=>view.container.querySelector('[data-artwork-slot="'+slot+'"]');
  const art=(id:string)=>Object.fromEntries(['card.lion-blue','card.amex','card.sapphire','bank.chase','bank.fifththird']
    .map(k=>[k,mockURL(id+k)]));
  expect(view.container.querySelector('canvas')).toBeTruthy();
  expect(view.container.textContent).toContain('CH');
  await change(art('a'));
  expect(view.container.querySelector('canvas')).toBeNull();
  for (const [key,src] of Object.entries(art('a'))) expect(selected(key)?.getAttribute('src')).toBe(src);
  const old=selected('card.lion-blue')!;
  fireEvent.error(old);
  expect(view.container.querySelector('canvas')).toBeTruthy();
  await change(art('b'));
  fireEvent.error(old);
  expect(view.container.querySelector('canvas')).toBeNull();
  for (const [key,src] of Object.entries(art('b'))) expect(selected(key)?.getAttribute('src')).toBe(src);
  await change({});
  expect(view.container.querySelector('[data-artwork-slot]')).toBeNull();
  expect(view.container.querySelector('canvas')).toBeTruthy();
  const original=view.container.querySelector('.is-sapphire')!;
  expect(original.getAttribute('src')).toBe('./assets/cards/sapphire.png');
  fireEvent.error(original);
  expect(view.container.querySelector('.is-sapphire')?.getAttribute('src')).toBe(productFaces.sapphire);
  expect(view.container.textContent).toContain('CH');
});

it('updates memoized ledger rows and both subscription presentations while keeping amounts, names and saved data',async()=>{
  const date='2026-04-02';
  const plan:FinanceRecurring={id:'synthetic',userId:'demo',type:'expense',description:'OpenAI',amount:8,
    category:'digital',frequency:'monthly',startDate:date,nextDate:date};
  const rows:Transaction[]=['充电','洗车','咖啡','汉堡','超市','餐饮','卫生纸','个人护理','电影','购物','车辆服务','工资']
    .map((category,i)=>({id:String(i),userId:'demo',type:category==='工资'?'income':'expense',description:category,
      category,date,amount:i+1}));
  const before=JSON.stringify([plan,rows]);
  const view=render(<>
    <FinanceTransactionLedger rows={rows} categoryLabel={v=>v} projectName={()=>''} money={String} onEdit={vi.fn()} onDelete={vi.fn()}/>
    <SubscriptionCard plan={plan} timing={subscriptionTiming(plan,date)} showYear={false} currency="USD" language="zh" categoryLabel="数字服务" onOpen={vi.fn()}/>
    <SubscriptionManager user={{id:'demo',currency:'USD',language:'zh'} as User} recurring={[plan]} today={date} onChanged={vi.fn()}/>
  </>);
  const visible=view.container.textContent;
  const assets=Object.fromEntries(Object.keys(financeArtworkSlots).map(k=>[k,mockURL(k)]));
  await change(assets);
  expect(view.container.querySelectorAll('[data-artwork-slot="subscription.openai"]').length).toBe(2);
  const slots=()=>Array.from(view.container.querySelectorAll('.ledger-category img')).map(node=>node.getAttribute('data-artwork-slot')).sort();
  expect(slots()).toEqual(['expense.charge','expense.wash','expense.coffee','expense.burger','expense.grocery','expense.dining',
    'expense.paper','expense.soap','expense.ticket','expense.shopping','expense.car','income.work'].sort());
  await change({'expense.charge':mockURL('next')});
  expect(slots()).toEqual(['expense.charge']);
  expect(view.container.querySelector('.ledger-category img')?.getAttribute('src')).toBe(mockURL('next'));
  expect(view.container.textContent).toBe(visible);
  expect(JSON.stringify([plan,rows])).toBe(before);
});
