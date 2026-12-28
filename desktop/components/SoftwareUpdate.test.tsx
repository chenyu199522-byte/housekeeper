import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SoftwareUpdate from './SoftwareUpdate';

const { save, flush }=vi.hoisted(()=>({save:vi.fn(),flush:vi.fn()}));
vi.mock('../services/pendingEdits',()=>({flushPendingEdits:save}));
vi.mock('../services/storage',()=>({flushStorage:flush}));
afterEach(()=>{
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function fixture(phase:SoftwareUpdateStatus['phase']='ready'){
  const state:SoftwareUpdateStatus={
    phase, current:'1.0.6', latest:'1.0.7', automatic:true, progress:42,
    notes:{zh:'修复布局',en:'Keep your <layout>'},
    history:[{at:'2026-06-01T03:01:00Z',version:'1.0.5',result:'rollback'}],
  };
  const invoke=vi.fn(async(action:SoftwareUpdateAction)=>{
    if(action==='enable'||action==='disable')state.automatic=action==='enable';
    if(action==='skip')state.phase='skipped';
    if(action==='later')state.phase='deferred';
    if(action==='check')state.phase='available';
    if(action==='download')state.phase='downloading';
    if(action==='install')state.phase='installing';
    return {...state};
  });
  vi.stubGlobal('katanos',{softwareUpdate:invoke});
  return {invoke,state};
}
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));

it('shows both versions, localized plain text notes and history, switches automation and skips a version',async()=>{
  const {invoke}=fixture();
  const view=render(<SoftwareUpdate lang="zh"/>);
  await screen.findByText('1.0.7');
  expect(screen.getByText('1.0.6')).toBeTruthy();
  expect(screen.getByText('已回滚')).toBeTruthy();
  expect(screen.getByText('修复布局')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch',{name:'自动更新',checked:true}));
  await screen.findByRole('switch',{checked:false});
  expect(invoke).toHaveBeenCalledWith('disable');
  view.rerender(<SoftwareUpdate lang="en"/>);
  expect(screen.getByText('Keep your <layout>')).toBeTruthy();
  expect(screen.getByText('Rolled back')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch',{name:'Automatic updates',checked:false}));
  await screen.findByRole('switch',{checked:true});
  click('Skip this version');
  await screen.findByText('You skipped this version.');
  expect(invoke).toHaveBeenCalledWith('skip');
  expect(screen.queryByRole('button',{name:'Restart and install'})).toBeNull();
});

it('checks manually and polls download progress only while mounted',async()=>{
  const {state,invoke}=fixture('idle');
  const view=render(<SoftwareUpdate lang="en"/>);
  await screen.findByText('1.0.7');
  click('Check for updates');
  await screen.findByText('Download update');
  click('Download update');
  const progress=await screen.findByRole('progressbar',{name:'Download progress'});
  expect(progress.getAttribute('value')).toEqual('42');
  state.progress=82;
  await waitFor(()=>expect(progress.getAttribute('value')).toBe('82'),{timeout:3500});
  view.unmount();
  const n=invoke.mock.calls.length;
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'));});
  expect(invoke.mock.calls.length).toBe(n);
});

it('allows installation after deferral, waits for edits and storage, and protects settings drafts',async()=>{
  const {invoke}=fixture();
  const view=render(<SoftwareUpdate lang="zh" dirty/>);
  const install=await screen.findByRole('button',{name:'重启并安装'});
  expect(install.hasAttribute('disabled')).toBe(true);
  click('稍后安装');
  await screen.findByText('已保留下载，可随时重启安装。');
  expect(invoke).not.toHaveBeenCalledWith('install');
  view.rerender(<SoftwareUpdate lang="zh"/>);
  click('重启并安装');
  await screen.findByText('正在安装，请勿关闭电脑。');
  expect(save.mock.invocationCallOrder[0]).toBeLessThan(flush.mock.invocationCallOrder[0]);
  expect(flush.mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder.at(-1)!);
  expect(invoke).toHaveBeenCalledWith('install');
});

it('stays open after a failed save and never echoes filesystem errors',async()=>{
  const {invoke}=fixture();
  flush.mockRejectedValueOnce(new Error('private path'));
  render(<SoftwareUpdate lang="en"/>);
  await screen.findByText('Restart and install');
  click('Restart and install');
  const alert=await screen.findByRole('alert');
  expect(alert.textContent).toContain('Restart canceled');
  expect(alert.textContent).not.toContain('private path');
  expect(invoke).not.toHaveBeenCalledWith('install');
});

it('reports verification failure without exposing a restart action',async()=>{
  const {state}=fixture('error');
  state.error='trust';
  render(<SoftwareUpdate lang="en"/>);
  expect((await screen.findByRole('alert')).textContent).toContain('verification failed');
  expect(screen.queryByText('Restart and install')).toBeNull();
});
