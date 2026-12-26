import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {CardOffer} from '../services/cardOffers';
import {offerProgress} from '../services/offerUsage';
import {confirmUse,RecordFields} from './OfferUseFields';
import {ProgressView,UseHistory} from './OfferProgress';

const day='2026-12-21';
const sample:CardOffer={id:'test',merchant:'Demo',title:'Demo',status:'enrolled',end:'2026-12-31',
  usageRule:{mode:'repeat',maxUses:3,rateBps:1000,capCents:2000}};
const submit=(o:CardOffer,form:HTMLFormElement,id?:string)=>{
  const data=new FormData(form);
  return confirmUse(o,id,k=>String(data.get(k)??''),day);
};
afterEach(cleanup);
it('keeps the amount optional, shows an unverified history and distinguishes a second confirmed use',()=>{
  const view=render(<form><RecordFields o={sample} today={day}/></form>);
  const field=screen.getByLabelText(/消费金额/) as HTMLInputElement;
  expect(field.required).toBe(false);
  expect(screen.getByRole('status').textContent).toContain('不估算奖励');
  const first=submit(sample,view.container.querySelector('form')!);
  expect(first.uses).toEqual([{id:expect.any(String),usedOn:day,factOnly:true}]);
  view.rerender(<form><RecordFields o={first} today={day}/></form>);
  const form=view.container.querySelector('form')!;
  expect(()=>submit(first,form)).toThrow(/可能重复/);
  fireEvent.click(screen.getByRole('checkbox',{name:/另一次使用/}));
  const second=submit(first,form);
  const p=offerProgress(second,day);
  expect(p).toMatchObject({used:2,unverified:2,points:0,cashCents:0});
  view.rerender(<><ProgressView p={p}/><UseHistory o={second} open={vi.fn()} disabled={false}/></>);
  expect(screen.getAllByText('已用 · 奖励待核实')).toHaveLength(2);
  expect(view.container.textContent).not.toMatch(/确认到账|预计合计|\$0/);
});
it('allows correcting an attestation but refuses to forge a receipt before review',()=>{
  const v=(fields:Record<string,string>)=>(k:string)=>fields[k]||'';
  const first=confirmUse(sample,undefined,v({usedOn:day}),day);
  const id=first.uses![0].id;
  expect(()=>confirmUse(first,id,v({phase:'received',usedOn:day,receivedOn:day,actual:'5'}),day)).toThrow(/先核实/);
  const edited=confirmUse(first,id,v({phase:'used',usedOn:day,spendCents:'50'}),day);
  expect(edited.uses).toEqual([{id,usedOn:day,spendCents:5000}]);
  expect(offerProgress(edited,day)).toMatchObject({used:1,unverified:0,cashCents:500,pending:1});
  const pending=confirmUse({...sample,status:'available',end:'2026-12-01'},undefined,v({usedOn:day,spendCents:'50'}),day);
  expect(offerProgress(pending,day)).toMatchObject({used:1,unverified:1,cashCents:0});
});
