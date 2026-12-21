import {webcrypto} from 'node:crypto';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {duplicateReason,entryMatches} from './entryDuplicates';
import {previewAssistantImport,previewAssistantEntry,commitAssistantEntry} from './assistantEntry';
import {createArchiveRepository} from './archives';
import {financeReminders} from './financeReminders';
import {db} from './db';

const owner='duplicate-test-owner';
const contact={name:'Ada Lee',phone:'(415) 555-0123',email:'',description:'',category:'other'};
const person={id:'person',userId:owner,createdAt:'2026-10-20',updatedAt:'2026-10-20',...contact};
const formatted={...contact,name:' ADA   Lee ',phone:'+1 415.555.0123'};
const reminder={text:'车险续费',date:'2026-11-22'};
const existing={id:'car',...reminder,completedAt:'2026-11-22T14:00:00.000Z'};
const user={id:owner,username:'测试',financeReminders:[existing]};
const backup=vi.fn(async()=>({fileName:'synthetic',digest:'verified'}));
const archives=createArchiveRepository(()=>{});
const batch=(module:string,data:unknown)=>({version:1,batchId:'sample',operations:[{module,action:'create',data}]});
const profile=()=>JSON.parse(localStorage.getItem('chronos_current_user')!);
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto);
  vi.stubGlobal('katanos',{assistantEntryBackup:backup,saveSnapshot:vi.fn(async()=>true)});
  vi.spyOn(db,'autosave').mockImplementation(()=>{});
  localStorage.setItem('chronos_users',JSON.stringify([user]));
  localStorage.setItem('chronos_current_user',JSON.stringify(user));
  localStorage.setItem('chronos_archives',JSON.stringify([person,{...person,id:'another',userId:'another-owner'}]));
});
afterEach(()=>{localStorage.clear();backup.mockClear();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('shared duplicate review',()=>{
  it('normalizes names, emails and US phone formatting, keeping different numbers separate',()=>{
    expect(duplicateReason('archives',formatted,contact)).toBeTruthy();
    expect(duplicateReason('archives',{...contact,phone:'4155550124'},contact)).toBe('');
    expect(duplicateReason('archives',{...contact,phone:'',email:'ADA@example.com'},{...contact,email:'ada@EXAMPLE.COM'})).toBeTruthy();
    expect(duplicateReason('archives',{name:'Ada Lee'},{name:'Ada Lee'})).toBeTruthy();
    expect(duplicateReason('reminders',{...reminder,text:' 车险续费 '},reminder)).toBeTruthy();
    expect(duplicateReason('reminders',{...reminder,date:'2026-11-23'},reminder)).toBe('');
  });

  it('checks the latest saved records before creating a separate contact and ignores another profile',async()=>{
    const matches=entryMatches('archives',formatted,await archives.list(owner));
    expect(matches.map(m=>m.id)).toEqual(['person']);
    await expect(archives.save(owner,formatted)).rejects.toThrow('重复');
    const saved=await archives.save(owner,formatted,undefined,matches);
    expect(saved.id).not.toBe(person.id);
    await expect(archives.save(owner,formatted,undefined,matches)).rejects.toThrow('重复');
    await archives.save(owner,{...formatted,description:'Only notes'},saved.id);
    await archives.save(owner,{...formatted,phone:'4155550124'});
    expect(await archives.list(owner)).toHaveLength(3);
  });

  it('includes completed reminders, rechecks queued writes, and leaves the original untouched',async()=>{
    await expect(financeReminders.save(owner,reminder)).rejects.toThrow('重复');
    const checked=entryMatches('reminders',reminder,[existing]);
    await financeReminders.save(owner,reminder,checked);
    await expect(financeReminders.save(owner,reminder,checked)).rejects.toThrow('重复');
    expect(profile().financeReminders).toHaveLength(2);
    expect(profile().financeReminders[0]).toEqual(existing);
    await financeReminders.save(owner,{...reminder,date:'2026-11-23'});
    expect(profile().financeReminders).toHaveLength(3);
  });

  it('keeps the automated bridge strict and requires explicit approval of an interactive duplicate import',async()=>{
    const input=batch('archives',formatted);
    await expect(previewAssistantEntry(owner,input,true)).rejects.toThrow('相同记录');
    await expect(previewAssistantEntry(owner,{...input,confirmSeparate:true})).rejects.toThrow('不支持');
    const preview=await previewAssistantImport(owner,input);
    expect(preview.operations[0].matches).toEqual(entryMatches('archives',formatted,[person]));
    await expect(commitAssistantEntry(owner,preview)).rejects.toThrow('重复');
    expect(backup).not.toHaveBeenCalled();
    expect((await commitAssistantEntry(owner,preview,true)).applied).toBe(1);
    expect((await commitAssistantEntry(owner,preview)).skipped).toBe(1);
    expect((await previewAssistantImport(owner,input)).alreadyApplied).toBe(true);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(await archives.list(owner)).toHaveLength(2);
  });

  it('does not accept stale or edited import confirmations',async()=>{
    const input=batch('reminders',{...reminder,text:'   车险续费 '});
    await expect(previewAssistantEntry(owner,input)).rejects.toThrow('相同记录');
    const preview=await previewAssistantImport(owner,input);
    expect(preview.operations[0].matches?.[0].id).toBe(existing.id);
    preview.operations[0].matches=[];
    await expect(commitAssistantEntry(owner,preview,true)).rejects.toThrow('预览无效');
    const fresh=await previewAssistantImport(owner,input);
    await financeReminders.save(owner,{...reminder,text:'其他事项'});
    await expect(commitAssistantEntry(owner,fresh,true)).rejects.toThrow('资料已变化');
    expect(backup).not.toHaveBeenCalled();
  });

  it('marks potential duplicates inside one import without suggesting an unsaved link',async()=>{
    const input=batch('reminders',{...reminder,text:'new'});
    input.operations.push({...input.operations[0],data:{...reminder,text:'NEW'}});
    const checked=await previewAssistantImport(owner,input);
    expect(checked.operations[1].matches?.[0].inBatch).toBe(true);
    await expect(previewAssistantEntry(owner,input)).rejects.toThrow('相同记录');
  });
});
