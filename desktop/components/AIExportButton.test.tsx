import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {render,fireEvent,screen,cleanup} from '@testing-library/react';
import AIExportButton from './AIExportButton';
import {backupService} from '../services/backup';
import {startActivity,finishActivity} from '../services/assistantActivity';

let owner='a';
const user={id:'a',username:'本地测试'};
vi.mock('../services/currentUser',()=>({getCurrentUserSettings:()=>({id:owner})}));
vi.mock('../services/backup',()=>({backupService:{exportAIReading:vi.fn(async()=>({path:'local/example.zip'}))}}));
vi.mock('../services/assistantActivity',()=>({startActivity:vi.fn(async()=>'e'),finishActivity:vi.fn(async()=>{})}));

beforeEach(()=>{
  owner='a';
  vi.clearAllMocks();
  vi.stubGlobal('katanos',{getAppInfo:async()=>({userDataPath:'D:\\Sample'}),exportAIReading:vi.fn()});
  // jsdom has no native modal controller. Desktop tests exercise the actual dialog.
  Object.assign(HTMLDialogElement.prototype,{
    showModal(this:HTMLDialogElement){this.open=true},
    close(this:HTMLDialogElement){this.open=false},
  });
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()});

describe('本机导出确认',()=>{
  it('shows owner and folder, allows cancellation without creating a file or starting an export',async()=>{
    render(<AIExportButton user={user}/>);
    fireEvent.click(screen.getByText('导出给 AI'));
    expect(await screen.findByText('D:\\Sample\\ai-exports')).toBeTruthy();
    expect(screen.getByText(/本地测试/)).toBeTruthy();
    fireEvent.click(screen.getByText('取消'));
    expect(backupService.exportAIReading).not.toHaveBeenCalled();
    expect(startActivity).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('submits only once even on repeated clicks',async()=>{
    render(<AIExportButton user={user}/>);
    fireEvent.click(screen.getByText('导出给 AI'));
    const button=screen.getByText('确认生成本机文件');
    fireEvent.click(button);fireEvent.click(button);
    expect(await screen.findByText('local/example.zip')).toBeTruthy();
    expect(backupService.exportAIReading).toHaveBeenCalledTimes(1);
    expect(backupService.exportAIReading).toHaveBeenCalledWith('a');
    expect(finishActivity).toHaveBeenCalledWith('a','e',{status:'ok'});
  });
  it('blocks a stale confirmation after a profile switch',async()=>{
    render(<AIExportButton user={user}/>);
    fireEvent.click(screen.getByText('导出给 AI'));
    owner='b';
    fireEvent.click(screen.getByText('确认生成本机文件'));
    expect((await screen.findByRole('alert')).textContent).toContain('切换');
    expect(backupService.exportAIReading).not.toHaveBeenCalled();
  });
});