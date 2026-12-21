import React from 'react';
import {webcrypto} from 'node:crypto';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import type {User} from '../types';
import {db} from '../services/db';
import Archives from '../pages/Archives';
import FinancePending from './FinancePending';
import AIExchangeActions from './AIExchangeActions';

vi.mock('./appearance/PageAppearanceEditor',()=>({default:({children})=>children}));
vi.mock('./ModalPortal',()=>({default:({children})=>children}));
const contact={id:'a',userId:'entry-ui',name:'Example',phone:'(415) 555-0123',category:'other',email:'',description:'',createdAt:'2026-10-01',updatedAt:'2026-10-01'};
const reminder={id:'r',date:'2026-11-22',text:'开会',completedAt:'2026-11-22T14:00:00.000Z'};
const user:User={id:'entry-ui',username:'测试',financeReminders:[reminder],language:'zh',currency:'USD'};
const backup=vi.fn(async()=>({fileName:'synthetic',digest:'verified'}));
const button=(name:string)=>screen.getByRole('button',{name}) as HTMLButtonElement;
const type=(input:Element,value:string)=>fireEvent.change(input,{target:{value}});

beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)});
  vi.spyOn(db,'autosave').mockImplementation(()=>{});
  HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
  HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')};
  localStorage.setItem('chronos_users',JSON.stringify([user]));
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
  localStorage.setItem('chronos_archives',JSON.stringify([contact]));
});
afterEach(()=>{cleanup();localStorage.clear();backup.mockClear();vi.restoreAllMocks();vi.unstubAllGlobals()});

describe('duplicate review controls',()=>{
  it('shows a normalized match, opens the existing contact and leaves records untouched',async()=>{
    render(<Archives user={user}/>);
    await waitFor(()=>expect(button('添加档案').disabled).toBe(false));
    fireEvent.click(button('添加档案'));
    type(screen.getByLabelText(/^姓名/),'EXAMPLE');
    type(screen.getByLabelText('电话'),'+1-415-555-0123');
    expect(screen.getByText('姓名和电话相同')).toBeTruthy();
    type(screen.getByLabelText('电话'),'4155550124');
    expect(screen.queryByText('打开原记录')).toBeNull();
    type(screen.getByLabelText('电话'),'4155550123');
    fireEvent.click(button('打开原记录'));
    expect(button('编辑档案')).toBeTruthy();
    expect(await db.archives.list(user.id)).toEqual([contact]);
  });

  it('requires confirmation before adding a reminder already completed on the same date',async()=>{
    const noop=()=>{};
    render(<FinancePending user={user} onBank={noop} onPlanning={noop} onAccount={noop} onTransactions={noop} onOpenSource={noop}/>);
    fireEvent.click(button('添加提醒'));
    type(screen.getByLabelText('提醒内容'),reminder.text);
    type(screen.getByLabelText('提醒日期'),reminder.date);
    expect(screen.getByText(/已完成/)).toBeTruthy();
    const form=button('保存提醒').form!;
    expect(form.checkValidity()).toBe(false);
    fireEvent.click(screen.getByLabelText('保留原提醒，仍然新建'));
    expect(form.checkValidity()).toBe(true);
    fireEvent.click(button('保存提醒'));
    await waitFor(()=>expect(screen.queryByText('保存提醒')).toBeNull());
    expect(JSON.parse(localStorage.getItem('chronos_current_user')!).financeReminders).toHaveLength(2);
  });

  it('requires review for each imported match before committing once',async()=>{
    render(<AIExchangeActions user={user} onNavigate={()=>{}}/>);
    fireEvent.click(button('助手录入'));
    type(screen.getByLabelText('或者粘贴助手提供的录入内容'),JSON.stringify({version:1,batchId:'ui-test',operations:[
      {module:'reminders',action:'create',data:{date:reminder.date,text:reminder.text}},
      {module:'archives',action:'create',data:{name:contact.name,phone:'4155550123'}},
    ]}));
    fireEvent.click(button('检查并预览'));
    const reviews=await screen.findAllByLabelText('保留原记录，仍然新建');
    expect(reviews).toHaveLength(2);
    await waitFor(()=>expect((reviews[0] as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(reviews[0]);
    expect(button('确认录入').disabled).toBe(true);
    expect(backup).not.toHaveBeenCalled();
    fireEvent.click(reviews[1]);
    fireEvent.click(button('确认录入'));
    await screen.findByText(/已保存 2 项，跳过 0 项/);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(await db.archives.list(user.id)).toHaveLength(2);
  });
});
