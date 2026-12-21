import React from 'react';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {User} from '../types';
import {db} from '../services/db';
import Layout from './Layout';

const data = vi.hoisted(() => new Map<string,string>());
vi.mock('./layout/FloatingPomodoro', () => ({default:()=>null}));
vi.mock('./layout/TimeUsageCard', () => ({default:()=>null}));
vi.mock('../services/storage', () => ({
  storageGetRaw: (key:string) => data.get(key) ?? null,
  storageKeyGeneration: () => undefined,
  readCollection: (key:string) => JSON.parse(data.get(key) ?? '[]'),
  storageSetBatch: async (entries:[string,string][]) => {
    for (const [key,value] of entries) data.set(key,value);
  }
}));
const setAppIdentity = vi.fn(async () => true);
function mount(user: User) {
  return render(<Layout activePage="finance" user={user} onUserUpdate={()=>{}} onNavigate={()=>{}}>
    <div>Content</div>
  </Layout>);
}
beforeEach(() => {
  data.clear();
  setAppIdentity.mockClear();
  vi.stubGlobal('katanos',{openDemo:vi.fn(),setAppIdentity});
  vi.stubGlobal('ResizeObserver',class { observe() {} disconnect() {} });
  vi.spyOn(document,'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('upgrades without enrollment and keeps the manual entry directly above preview', async () => {
  data.set('chronos_users', JSON.stringify([{id:'existing',username:'U',language:'zh'}]));
  const profile = await db.profile.ensureCurrent();
  expect(localStorage.getItem('hk:sponsor:v1:existing')).toBeNull();
  mount(profile);
  const support = screen.getByText('赞助开发').closest('button')!;
  expect(support.nextElementSibling?.textContent).toContain('预览模式');
  fireEvent.click(support);
  expect(screen.queryByText(/唯一一次自动提醒/)).toBeNull();
  expect(screen.getByText(/在 Ko-fi 上支持 YU/).closest('a')?.href).toBe('https://ko-fi.com/chenyu2027');
  fireEvent.click(screen.getByText('继续使用'));
  fireEvent.click(screen.getAllByText('设置')[0]);
  fireEvent.click(screen.getAllByText('个性化')[0]);
  fireEvent.change(await screen.findByLabelText(/^显示名称/), {target:{value:'我的小屋'}});
  fireEvent.click(screen.getByText('应用更改'));
  expect(document.getElementById('hk-sidebar-brand')?.textContent).toBe('我的小屋');
  expect(setAppIdentity).toHaveBeenLastCalledWith({name:'我的小屋',icon:''});
  fireEvent.click(screen.getByText('重置名称与图标'));
  expect(document.title).toBe('Housekeeper');
});

it('shows the automatic support dialog once for a new profile, across remounts',async () => {
  const user = await db.profile.ensureCurrent();
  const key = 'hk:sponsor:v1:'+user.id;
  expect(localStorage.getItem(key)).toBe('0');
  localStorage.setItem(key, '7199999');
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  const view = mount(user);
  act(()=>{vi.advanceTimersByTime(1);});
  expect(screen.getByText(/唯一一次自动提醒/)).toBeTruthy();
  expect(localStorage.getItem(key)).toBe('shown');
  fireEvent.click(screen.getByLabelText('关闭赞助窗口'));
  view.unmount();
  mount(await db.profile.ensureCurrent());
  expect(screen.queryByText(/唯一一次自动提醒/)).toBeNull();
  expect(localStorage.getItem(key)).toBe('shown');
});
