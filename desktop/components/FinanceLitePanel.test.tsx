import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import FinanceLitePanel from './FinanceLitePanel';
import {LiteCodecError,LITE_MAX_FILE_BYTES} from '../services/financeLiteCodec';
import {commitLite,exportLite,liteStatus,measureExtras,previewLite,type LitePreview,type LiteStats} from '../services/financeLite';

vi.mock('../services/financeLite',()=>({
  liteStatus:vi.fn(),commitLite:vi.fn(),exportLite:vi.fn(),previewLite:vi.fn(),measureExtras:vi.fn(),
}));

const stats:LiteStats={scope:'ledger',mode:'full',direction:'export',at:'2026-05-24T12:00:00-07:00',
  count:16,rawSize:15364,compressedSize:4430,fileSize:4494};
const incoming:LitePreview={...stats,direction:'import',added:8,modified:1,deleted:0,duplicates:6,conflicts:0,
  skipped:1,issues:[],first:true,balances:[{name:'Synthetic',currency:'USD',balance:0,debt:null,due:null,limit:null,
    dueDate:null,asOf:null}]};
const id=(s:string)=>screen.getByTestId('lite-'+s);
const click=(s:string)=>fireEvent.click(id(s));
const set=(s:string,value:string)=>fireEvent.change(id(s),{target:{value}});
const openFile=(size=20)=>{
  const file=new File([new Uint8Array(20)],'fixture.hkfin');
  Object.defineProperties(file,{
    size:{value:size},arrayBuffer:{value:async()=>new ArrayBuffer(20)},
  });
  fireEvent.change(id('file'),{target:{files:[file]}});
};
const showPreview=async (data:LitePreview)=>{
  vi.mocked(previewLite).mockResolvedValueOnce(data);
  openFile();set('password',crypto.randomUUID());click('open');
  return screen.findByTestId('lite-preview');
};

beforeEach(()=>{
  vi.stubGlobal('katanos',{demoMode:false});
  Object.defineProperties(HTMLDialogElement.prototype,{
    showModal:{configurable:true,value(){this.open=true;}},
    close:{configurable:true,value(){this.open=false;}},
  });
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.resetAllMocks();});

it('exports only the selected scope after confirmation and preserves the previous receipt on cancellation or no changes',async()=>{
  render(<FinanceLitePanel userId="alpha" lang="zh"/>);
  expect(id('assets').getAttribute('aria-pressed')).toBe('true');
  click('ledger');click('full');click('export');
  const secret=crypto.randomUUID();
  expect(id('password').getAttribute('type')).toBe('password');
  set('password',secret);set('repeat',crypto.randomUUID());click('open');
  expect(id('error').textContent).toContain('不一致');
  expect(exportLite).not.toHaveBeenCalled();
  vi.mocked(exportLite).mockResolvedValueOnce(stats);
  set('repeat',secret);click('open');
  await waitFor(()=>expect(id('status').textContent).toContain('4,494 B'));
  expect(exportLite).toHaveBeenCalledWith('alpha','ledger',secret,true);
  expect(id('status').textContent).toContain('15,364 B');
  expect(screen.queryByTestId('lite-password')).toBeNull();
  expect((id('full') as HTMLInputElement).checked).toBe(false);
  for(const result of ['cancelled','unchanged'] as const){
    vi.mocked(exportLite).mockResolvedValueOnce(result);
    click('export');set('password',secret);set('repeat',secret);click('open');
    await waitFor(()=>expect(screen.queryByTestId('lite-password')).toBeNull());
    expect(id('status').textContent).toContain('4,494 B');
  }
  expect(id('status').textContent).toContain('没有变更');
  expect(document.body.innerHTML).not.toContain(secret);
});

it('opens assets as read-only, distinguishes zero from unknown and never offers a merge for duplicate or conflicted data',async()=>{
  render(<FinanceLitePanel userId="alpha" lang="en"/>);
  const pane=await showPreview({...incoming,scope:'assets'});
  expect(pane.textContent).toContain('$0.00');
  expect(pane.textContent).toContain('Card debt—');
  expect(screen.queryByTestId('lite-commit')).toBeNull();
  click('cancel');
  for(const data of [{...incoming,first:false,added:0,modified:0,duplicates:16},{...incoming,conflicts:1}]){
    await showPreview(data);
    expect(screen.queryByTestId('lite-commit')).toBeNull();
    click('cancel');
  }
  expect(commitLite).not.toHaveBeenCalled();
});

it('binds the first ledger only on explicit opt-in and commits the same preview once',async()=>{
  render(<FinanceLitePanel userId="alpha" lang="zh"/>);
  await showPreview(incoming);
  expect(screen.queryByTestId('lite-password')).toBeNull();
  expect((id('commit') as HTMLButtonElement).disabled).toBe(true);
  click('commit');expect(commitLite).not.toHaveBeenCalled();
  click('bind');vi.mocked(commitLite).mockResolvedValueOnce({...stats,direction:'import'});
  click('commit');click('commit');
  await waitFor(()=>expect(id('status').textContent).toContain('上次成功导入'));
  expect(commitLite).toHaveBeenCalledTimes(1);
  expect(vi.mocked(commitLite).mock.calls[0][1]).toBe(incoming);
});

it('rejects empty, oversized, unauthenticated and mismatched files without changing the last receipt',async()=>{
  vi.mocked(liteStatus).mockReturnValue(stats);
  render(<FinanceLitePanel userId="alpha" lang="en"/>);
  for(const size of [0,LITE_MAX_FILE_BYTES+1]){
    openFile(size);expect(id('error')).toBeTruthy();
    expect(screen.queryByTestId('lite-password')).toBeNull();
  }
  openFile();set('password',crypto.randomUUID().slice(0,8));click('open');
  expect(id('error').textContent).toContain('10 characters');
  expect(previewLite).not.toHaveBeenCalled();
  for(const failure of [new LiteCodecError('authentication'),new Error('账本不符')]){
    vi.mocked(previewLite).mockRejectedValueOnce(failure);
    set('password',crypto.randomUUID());click('open');
    await screen.findByTestId('lite-error');
    expect((id('password') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('lite-commit')).toBeNull();
  }
  expect(commitLite).not.toHaveBeenCalled();
  expect(id('status').textContent).toContain('Last successful export');
});

it('drops preview and passphrases on profile change and lock, calculates local extras only when asked',async()=>{
  vi.mocked(measureExtras).mockResolvedValueOnce([{id:'benefits',count:4,rawSize:512,compressedSize:154,fileSize:218}]);
  const view=render(<FinanceLitePanel userId="alpha" lang="en"/>);
  expect(measureExtras).not.toHaveBeenCalled();click('extras');
  await screen.findByText('Card benefits');
  expect(measureExtras).toHaveBeenCalledWith('alpha');
  await showPreview(incoming);
  view.rerender(<FinanceLitePanel userId="beta" lang="en"/>);
  expect(screen.queryByTestId('lite-preview')).toBeNull();
  click('export');set('password',crypto.randomUUID());
  view.rerender(<FinanceLitePanel userId="beta" lang="en" locked/>);
  expect(screen.queryByTestId('lite-password')).toBeNull();
  expect(screen.queryByTestId('lite-export')).toBeNull();
  expect(commitLite).not.toHaveBeenCalled();
  expect(exportLite).not.toHaveBeenCalled();
});
