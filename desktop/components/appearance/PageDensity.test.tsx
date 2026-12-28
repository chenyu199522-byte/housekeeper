import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DisplayDensityContext, displayDensities } from '../../services/displayDensity';
import { emptyAppearance, normalizeAppearance, readAppearance, saveAppearance } from '../../services/pageAppearance';
import type { User } from '../../types';
import PageAppearanceEditor from './PageAppearanceEditor';
import { studioFor, studioStyles } from './studioModel';

// Keep the real finance queue and profile merge. Only storage and autosave are simulated.
const { data, save } = vi.hoisted(() => ({
  data: new Map<string,string>(),
  save: vi.fn(async (entries: [string,string][]) => { for (const [k,v] of entries) data.set(k,v); }),
}));
vi.mock('../../services/storage', () => ({
  readCollection: (key: string) => JSON.parse(data.get(key) ?? '[]'),
  storageGetRaw: (key: string) => data.get(key) ?? null,
  storageSetBatch: save,
}));
vi.mock('../../services/db', () => ({ db: { autosave: vi.fn() } }));
const user: User = { id:'one', username:'example', theme:'earth', displayDensity:'comfortable' };
const other: User = { id:'two', username:'elsewhere' };
function seed(profile: User) {
  data.set('chronos_users',JSON.stringify([other,profile]));
  data.set('chronos_current_user',JSON.stringify(profile));
}
const load = (): User => JSON.parse(data.get('chronos_current_user')!);
beforeEach(() => {
  data.clear();
  save.mockClear();
  seed(user);
  vi.stubGlobal('ResizeObserver',class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('selects only live finance modules and persists tax typography without replacing the other tabs',async()=>{
  vi.stubGlobal('innerWidth',1520);
  const page='finance.cardFlow';
  const original:User={...user,pageAppearance:{[page]:{...emptyAppearance(),studio:{
    base:{modules:{'points-account':{value:22}}}, narrow:{modules:{'planner-history':{body:13}}}
  }}}};
  seed(original);
  const {container}=render(<PageAppearanceEditor user={load()} page={page}>
    <div className="af-workspace">
      <div className="fm-flow">
        <aside className="tx-center"><div className="tx-title"><h2>税表管理中心</h2></div></aside>
        <section className="nf"><div className="nf-map"><div className="nf-group nf-in"><h3>收入</h3></div></div></section>
      </div>
      <div hidden><div className="rp-page"><div className="rp-info"/></div></div>
    </div>
  </PageAppearanceEditor>);
  fireEvent.click(screen.getByRole('button',{name:'编辑布局'}));
  const picker=()=>screen.getByLabelText<HTMLSelectElement>('调整范围');
  expect(picker().value).toBe('flow-layout');
  expect(Array.from(picker().options,o=>o.value)).not.toContain('points-layout');
  fireEvent.click(screen.getByRole('heading',{name:'税表管理中心'}));
  expect(picker().value).toBe('tax-center');
  fireEvent.change(screen.getByLabelText('模块标题'),{target:{value:'21'}});
  expect(container.querySelector('.ve-host')?.textContent).toContain('font-size:21px');
  fireEvent.click(screen.getByRole('button',{name:'宽窗'}));
  fireEvent.click(screen.getByRole('button',{name:'窄窗'}));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'保存布局'}));
  await waitFor(()=>expect(load().pageAppearance?.[page]?.studio).toEqual({
    base:{modules:{'points-account':{value:22},'tax-center':{heading:21}}},
    narrow:{modules:{'planner-history':{body:13}}}
  }));
});

it('merges concurrent module changes by field and protects a conflicting assistant edit',async()=>{
  const page='finance.cardFlow';
  const initial=readAppearance(user,page);
  const edited=(heading:number, body?:number)=>({...initial,studio:{base:{modules:{'tax-center':{heading,body}}}}});
  await saveAppearance(user.id,page,edited(18),initial);
  await saveAppearance(user.id,page,{...initial,studio:{base:{modules:{'tax-center':{body:16},'flow-net':{value:23}}}}},initial);
  expect(readAppearance(load(),page).studio?.base?.modules).toEqual({'tax-center':{heading:18,body:16},'flow-net':{value:23}});
  await expect(saveAppearance(user.id,page,edited(23),initial)).rejects.toThrow('同一项布局');
  expect(save).toHaveBeenCalledTimes(2);
});

it('includes the current activity, asset, reminder and work regions with responsive sidebar limits',()=>{
  for (const [page,ids] of [
    ['finance.cardFlow',['credit-cards','debit-cards','points-collection','planner-compare','tax-center','flow-income','flow-expense','wallet-history']],
    ['finance.bankRewards',['bonus-layout','bonus-phases','bonus-calendar','ongoing-layout','ongoing-history']],
    ['todo.reminders',['reminder-layout','reminder-detail','reminder-week']],
    ['work.hourly.calendar',['work-calendar','work-records']],
  ] as const){
    const modules=studioFor(page).modules;
    const keys=modules.map(m=>m.id);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining([...ids]));
    for(const m of modules) expect(()=>document.querySelector(m.selector)).not.toThrow();
  }
  const rules=studioStyles('#test','finance.cardFlow',{modules:{'flow-layout':{split:32},'planner-layout':{split:28}}},false,false);
  expect(rules).toContain('@container card-flow-workspace (min-width:1066px)');
  expect(rules).toContain('350px,32%');
  expect(rules).toContain('334px,28%');
});

it('inherits missing or invalid density and distinguishes an explicit auto choice', () => {
  for (const density of [undefined,null,'other',12,{}])
    expect(normalizeAppearance({...emptyAppearance(),density})).not.toHaveProperty('density');
  for (const density of displayDensities)
    expect(normalizeAppearance({...emptyAppearance(),density}).density).toBe(density);
});

it('saves density alone without writing projected historical geometry or stale profile fields',async () => {
  const original: User = {...user,pageAppearance:{
    'finance.overview':{...emptyAppearance(), layoutRevision:12,
      layouts:{main:{old:{x:0,y:40,w:0.5,h:60}}}, toolbarOrder:['toolbar-overview'],
      studio:{base:{page:{body:28}},narrow:{page:{gap:8}}}},
    'finance.transactions':{...emptyAppearance(),density:'auto',elements:{'text.transactions-0':{fontSize:19}}},
  }};
  const page='finance.overview';
  const initial=readAppearance(original,page);
  expect(initial.layouts.main).toBeUndefined();
  const latest={...original,username:'updated',theme:'stone'};
  seed(latest);
  await saveAppearance(user.id,page,{...initial,density:'compact'},initial);
  const edited=load();
  expect(edited).toEqual({...latest,pageAppearance:{
    ...latest.pageAppearance,[page]:{...latest.pageAppearance![page],density:'compact'},
  }});
  const reread=readAppearance(edited,page);
  await saveAppearance(user.id,page,{...reread,density:undefined},reread);
  expect(load()).toEqual(latest);
  expect(JSON.parse(data.get('chronos_users')!)).toEqual([other,latest]);
});

it('previews, compares, undoes, cancels and resets a real page draft, saving only on confirmation',async () => {
  const view = () => render(<DisplayDensityContext.Provider value="comfortable">
    <PageAppearanceEditor user={load()} page="journal"><div>日记</div></PageAppearanceEditor>
  </DisplayDensityContext.Provider>);
  const click=(name:string) => fireEvent.click(screen.getByRole('button',{name}));
  const pick=(value:string) => fireEvent.change(screen.getByLabelText('本页疏密'),{target:{value}});
  const surface=() => document.querySelector<HTMLElement>('.ve-surface')!;
  const check=(density?:string) => {
    expect(surface().dataset.density).toBe(density ?? 'comfortable');
    expect(surface().dataset.pageDensity).toBe(density);
    expect(document.querySelectorAll('[data-page-density]').length).toBe(density ? 1 : 0);
  };
  const first=view();
  check();
  click('编辑布局'); pick('compact'); check('compact');
  click('对比原版'); check(); click('对比原版'); check('compact');
  click('撤销'); check(); click('重做'); check('compact');
  fireEvent.keyDown(window,{key:'Escape'}); check();
  expect(save).not.toHaveBeenCalled();
  click('编辑布局'); pick('auto'); click('保存布局');
  await waitFor(()=>expect(screen.queryByLabelText('本页疏密')).toBeNull());
  first.unmount(); view(); check('auto');
  click('编辑布局'); pick(''); check(); click('取消'); check('auto');
  click('编辑布局'); click('恢复本页'); check();
  expect(load().pageAppearance?.journal?.density).toBe('auto');
  click('保存布局');
  await waitFor(()=>expect(load().pageAppearance?.journal).not.toHaveProperty('density'));
  expect(save).toHaveBeenCalledTimes(2);
  check();
});

it('keeps a failed draft, retries, and resets a narrow layer without removing page density',async () => {
  vi.stubGlobal('innerWidth',900);
  const base={page:{gap:19}};
  const initial: User = {...user,pageAppearance:{
    journal:{...emptyAppearance(),density:'compact',studio:{base,narrow:{page:{gap:9}}}},
  }};
  seed(initial);
  const {container}=render(<PageAppearanceEditor user={load()} page="journal"><div>日记<span className="studio-edit-slot"/></div></PageAppearanceEditor>);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  click('编辑布局');
  click('恢复窄窗设置');
  expect(screen.getByLabelText<HTMLSelectElement>('本页疏密').value).toBe('compact');
  fireEvent.change(screen.getByLabelText('本页疏密'),{target:{value:'custom'}});
  save.mockRejectedValueOnce(new Error('本地写入失败'));
  click('保存布局');
  await screen.findByText('本地写入失败');
  expect(screen.queryByText('已保存')).toBeNull();
  expect(load()).toEqual(initial);
  expect(container.querySelector<HTMLElement>('.ve-surface')?.dataset.pageDensity).toBe('custom');
  click('保存布局');
  await waitFor(()=>expect(screen.queryByLabelText('本页疏密')).toBeNull());
  expect(load().pageAppearance?.journal).toEqual({...emptyAppearance(),density:'custom',studio:{base}});
  // Inline entry pages must not grow a second toolbar just to show success.
  expect(container.querySelector('.ve-toolbar[data-inline-edit] .ve-message:empty')).toBeTruthy();
  expect(container.querySelector('.studio-edit-slot .studio-entry')?.textContent).toContain('已保存');
  expect(screen.getByRole('status').textContent).toBe('已保存此页面的布局');
  click('编辑布局');
  expect(screen.queryByText('已保存此页面的布局')).toBeNull();
});
