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

it.each([
  ['MacIntel', '⌘ K', 'metaKey'],
  ['Win32', 'Ctrl K', 'ctrlKey'],
] as const)('keeps search and window actions accessible on %s', async (platform, shortcut, key) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const minimize = vi.fn();
  vi.stubGlobal('katanos', {minimize});
  const user = await db.profile.ensureCurrent();
  const {container} = mount({...user, borderlessFullscreen:false, language:'zh'});
  const bar = container.querySelector('.hk-window-titlebar')!;
  expect(bar.classList.contains('window-drag')).toBe(true);
  expect([...container.querySelectorAll('kbd.hk-shell-key')].map(k => k.textContent)).toEqual([shortcut, shortcut]);
  const mac = platform === 'MacIntel';
  const buttons = bar.querySelectorAll<HTMLButtonElement>(mac ? '.hk-mac-controls button' : '.hk-window-control');
  expect(buttons.length).toBe(3);
  expect(mac ? bar.firstElementChild?.classList.contains('hk-mac-controls') : bar.lastElementChild?.classList.contains('window-no-drag')).toBe(true);
  const close = vi.fn();
  window.addEventListener('katanos:openExitPrompt', close, {once:true});
  fireEvent.click(buttons[mac ? 0 : 2]);
  fireEvent.click(buttons[mac ? 1 : 0]);
  expect(close).toHaveBeenCalledOnce();
  expect(minimize).toHaveBeenCalledOnce();
  const keys = {key:'k', [key]:true};
  // jsdom has no layout engine, so it omits scrollIntoView.
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    fireEvent.keyDown(document, keys);
  } finally {
    if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
  const search = await screen.findByLabelText('搜索记录和模块');
  fireEvent.keyDown(search, keys);
  expect(screen.queryByLabelText('搜索记录和模块')).toBeNull();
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
  // Wait for the whole lazy personalization tab, including its real identity form.
  const name = await screen.findByLabelText(/^显示名称/, {}, {timeout:10_000});
  fireEvent.change(name, {target:{value:'我的小屋'}});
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
