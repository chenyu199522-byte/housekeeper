import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import type {Book, User} from '../types';
import {countsTowardGoal, finishDate, matchingBooks, parseBookText} from '../services/bookEntry';
import Bookshelf from './Bookshelf';

const sample = {title:'夜航日志', author:'Unknown', userId:'u', id:'a', addedAt:'2026-01-01', status:'toread'} as Book;
const shelf: Book[] = [];
const today = '2026-04-12';

vi.mock('../components/appearance/PageAppearanceEditor',()=>({default:({children}:React.PropsWithChildren)=>children}));
vi.mock('../components/ModalPortal',()=>({default:({children}:React.PropsWithChildren)=>children}));
vi.mock('../services/useLocalToday',()=>({useLocalToday:()=>today}));
vi.mock('../services/useRecordNavigation',()=>({useRecordNavigation:()=>{}}));
vi.mock('../services/aiContext',()=>({useAIContext:()=>{}}));
vi.mock('../services/currentUser',()=>({getCurrentUserSettings:()=>({language:'zh'})}));
vi.mock('../services/db',()=>({db:{books:{
  list:async (id:string)=>shelf.filter(book=>book.userId===id),
  add:async (book:Omit<Book,'id'>)=>{
    const created = {...book,id:String(shelf.length+1)};
    shelf.push(created);
    return created;
  },
  update:async (id:string,changes:Partial<Book>)=>{
    const i=shelf.findIndex(book=>book.id===id);
    shelf[i]={...shelf[i],...changes};
  }
}}}));

beforeEach(()=>{shelf.length=0;});
afterEach(cleanup);

function dialog() {return within(screen.getByRole('dialog'));}
function click(label:string|RegExp) {fireEvent.click(dialog().getByRole('button',{name:label}));}
function add() {fireEvent.click(screen.getByRole('button',{name:'添加图书'}));}
function show() {render(<Bookshelf user={{id:'u',language:'zh'} as User}/>);}

describe('book entries',()=>{
  it('matches missing authors and spacing only for the same reader',()=>{
    const records=[sample,{...sample,userId:'other'}, {...sample,author:'沈川'}];
    expect(matchingBooks(records,'u',{title:' 夜航日志 ',author:''})).toEqual([sample]);
    expect(matchingBooks(records,'u',{title:' 夜航日志 ',author:'作者未知'})).toEqual([sample]);
    expect(parseBookText('《夜航日志》\tBy 沈川\n280 pages')).toEqual({title:'夜航日志',author:'沈川',pages:'280'});
    expect(parseBookText('https://example.com').title).toBe('');
  });

  it('counts only real, known, already completed dates from the chosen year',()=>{
    const counts=(finishedAt?:string)=>countsTowardGoal({status:'read',finishedAt},today);
    expect([undefined,'2026-02-29','2026-04-13','2025-11-10'].map(counts)).toEqual([false,false,false,false]);
    expect(counts(today)).toBe(true);
    expect(counts('2026-01-01T00:00:00.000Z')).toBe(true);
    expect(countsTowardGoal({status:'toread',finishedAt:today},today)).toBe(false);
    expect(finishDate({mode:'custom',date:'2026-04-10'},today,'2026-04-11').error).toBe('early');
  });

  it('reviews browser text in the same form, then opens an existing copy without saving',async()=>{
    shelf.push(sample);
    show();
    await screen.findByRole('button',{name:/夜航日志/});
    add();
    click('在线搜书');
    fireEvent.change(dialog().getByRole('textbox'),{target:{value:'书名：夜航日志\n作者：Unknown\n页数：99'}});
    click('填入并核对');
    expect((dialog().getByLabelText('书名') as HTMLInputElement).value).toBe('夜航日志');
    expect((dialog().getByLabelText('作者') as HTMLInputElement).value).toBe('');
    expect((dialog().getByLabelText('页数') as HTMLInputElement).value).toBe('99');
    click(/打开原书/);
    expect(screen.getByRole('dialog',{name:sample.title})).toBeTruthy();
    expect(shelf).toEqual([sample]);
  });

  it('allows explicitly keeping another edition with a chosen finish date',async()=>{
    shelf.push(sample);
    show();
    await screen.findByRole('button',{name:/夜航日志/});
    add();
    fireEvent.change(dialog().getByLabelText('书名'),{target:{value:' 夜航日志 '}});
    click('已读');
    click('自选日期');
    const date=dialog().getByLabelText('读完日期',{selector:'input'});
    fireEvent.change(date,{target:{value:'2027-01-01'}});
    expect((dialog().getByRole('button',{name:'另存为不同版本'}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(date,{target:{value:'2026-04-10'}});
    click('另存为不同版本');
    await waitFor(()=>expect(shelf.length).toBe(2));
    expect(shelf[1]).toMatchObject({title:sample.title,author:'',status:'read',finishedAt:'2026-04-10'});
  });

  it('requires confirmation for a duplicate inserted while the form was open',async()=>{
    show();
    add();
    fireEvent.change(dialog().getByLabelText('书名'),{target:{value:sample.title}});
    shelf.push(sample);
    click('加入书架');
    await screen.findByRole('button',{name:'另存为不同版本'});
    expect(shelf.length).toBe(1);
  });

  it('marks a book read with an unknown date and credits it only after correction',async()=>{
    shelf.push(sample);
    show();
    fireEvent.click(await screen.findByRole('button',{name:/夜航日志/}));
    click('已读');
    click('未知');
    click('确认已读');
    await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    expect(shelf[0].status).toBe('read');
    expect(shelf[0].finishedAt).toBeUndefined();
    fireEvent.click(screen.getByRole('button',{name:/夜航日志/}));
    click('未知');
    expect(dialog().getByRole('button',{name:'未知',pressed:true})).toBeTruthy();
    click('今天');
    click('保存');
    await waitFor(()=>expect(shelf[0].finishedAt).toBe(today));
    expect(screen.getByText('今年读过:').parentElement?.textContent).toContain('1');
  });
});
