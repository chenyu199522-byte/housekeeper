import React, {useState} from 'react';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {User} from '../types';
import {bankRewardsName} from '../services/financeButtonAppearance';
import Layout from './Layout';
import BankRewards from '../pages/bank-rewards/BankRewards';

// Exercise the settings draft and the real profile update, using only in-memory records.
const {data, write} = vi.hoisted(() => {
  const data = new Map<string,string>();
  const write = vi.fn(async (entries:[string,string][]) => {
    for (const [key,value] of entries) data.set(key,value);
  });
  return {data,write};
});
vi.mock('./layout/FloatingPomodoro', () => ({default:()=>null}));
vi.mock('./layout/TimeUsageCard', () => ({default:()=>null}));
vi.mock('../services/storage', () => ({
  storageGetRaw: (key:string) => data.get(key) ?? null,
  storageKeyGeneration: () => undefined,
  readCollection: (key:string) => JSON.parse(data.get(key) ?? '[]'),
  storageSetBatch: write,
}));
const profile:User = {id:'one',username:'测试用户',language:'zh',financeButtonColors:{bankRewards:'blue'}};
const other:User = {id:'two',username:'其他用户',bankRewardsName:'福利'};
const read = ():User => JSON.parse(data.get('chronos_current_user')!);
beforeEach(() => {
  data.clear();
  write.mockClear();
  data.set('chronos_current_user',JSON.stringify(profile));
  data.set('chronos_users',JSON.stringify([profile,other]));
  vi.stubGlobal('ResizeObserver',class { observe() {} disconnect() {} });
});
afterEach(() => {cleanup(); vi.unstubAllGlobals();});

function View() {
  const [user,setUser] = useState(read);
  return <Layout activePage="finance" user={user} onUserUpdate={setUser} onNavigate={()=>{}}>
    <BankRewards user={user}/>
  </Layout>;
}
it('defaults legacy and blank labels, keeping a Chinese name with internal spaces', () => {
  expect(bankRewardsName(profile)).toBe('额外收益');
  expect(bankRewardsName({bankRewardsName:'　 '})).toBe('额外收益');
  expect(bankRewardsName({bankRewardsName:'  开户 奖励　'})).toBe('开户 奖励');
});
it('previews, saves and resets the page name for this profile without updating reward records',async () => {
  const {container} = render(<View/>);
  const title = () => container.querySelector('.br-page-header h1')?.textContent;
  const click = (label:string) => fireEvent.click(screen.getAllByText(label)[0]);
  expect(title()).toBe('额外收益');
  click('设置');
  click('个性化');
  // The entire tab is behind Suspense. Wait for the real form on a cold CI worker.
  const input = await screen.findByLabelText('奖励活动显示名称', {}, {timeout: 10_000});
  fireEvent.change(input,{target:{value:' 开户奖励 '}});
  expect(screen.getByLabelText('开户奖励按钮颜色')).toBeTruthy();
  expect(title()).toBe('额外收益');
  expect(write).not.toHaveBeenCalled();
  click('保存更改');
  await waitFor(()=>expect(title()).toBe('开户奖励'));
  expect(read()).toEqual({...profile,bankRewardsName:'开户奖励'});
  expect(JSON.parse(data.get('chronos_users')!)).toEqual([read(),other]);
  click('恢复默认');
  click('保存更改');
  await waitFor(()=>expect(title()).toBe('额外收益'));
  expect(read()).toEqual(profile);
  expect(JSON.parse(data.get('chronos_users')!)).toEqual([profile,other]);
  expect(screen.queryByLabelText('规划按钮颜色')).toBeNull();
  fireEvent.click(screen.getByLabelText('显示规划'));
  expect(screen.getByLabelText('规划按钮颜色')).toBeTruthy();
  click('保存更改');
  await waitFor(()=>expect(read().showFinancePlanning).toBe(true));
  expect([...data.keys()].sort()).toEqual(['chronos_current_user','chronos_users']);
});
