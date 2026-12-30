// @vitest-environment node
import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import type {Transaction, User} from '../types';
import {projectLite} from './financeLiteProjection';
import {planExport, planMerge} from './financeLiteMerge';
import {decodeFile, liteId, type LiteFile, type LiteRecord} from './financeLiteSchema';

function example(name='sample'):LiteFile{
  const json=readFileSync(new URL('../scripts/finance-lite/'+name+'.json',import.meta.url),'utf8');
  return decodeFile(JSON.parse(json));
}
const empty=(id='desktop-demo'):User=>({id,username:'模拟用户',currency:'USD',language:'zh',theme:'private-test-theme'});
const first=async()=>planMerge(empty(),[],example());
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const item=(n:number)=>example().records[n-1];
function update(n:number,data:Record<string,unknown>):LiteRecord{
  const src=item(n);
  return {...src,version:crypto.randomUUID(),baseVersion:src.version,data};
}
function delta(...records:LiteRecord[]):LiteFile{
  return {...example('note-delta'),batchId:crypto.randomUUID(),records};
}
function copy<T>(value:T){return JSON.stringify(value);}

it('round-trips the public synthetic fixture to the cent, preserving IDs, splits, work, transfers and two equal expenses',async()=>{
  const book=await first();
  expect(book.counts).toMatchObject({first:true,added:12,modified:0,deleted:0,conflicts:0,skipped:0});
  expect(book.rows).toHaveLength(4);
  const meals=book.rows.filter(t=>t.type==='expense'&&t.amount===12.5&&t.date==='2026-01-12');
  expect(meals.map(t=>t.id)).toEqual([item(6).id,item(7).id]);
  expect(book.rows.filter(t=>t.type==='income')).toMatchObject([{id:item(8).id,amount:523.45,liteOrigin:{source:'work'}}]);
  expect(book.rows.find(t=>t.id===item(9).id)?.statementLines?.map(l=>l.amountCents)).toEqual([1100,500]);
  expect(book.user.financeAccountTransfers).toMatchObject([{id:item(12).id,amountCents:3000,fromDate:'2026-01-14',toDate:'2026-01-15'}]);
  expect(book.user.financeLite!.snapshots.map(s=>s.id)).toEqual([item(10).id,item(11).id]);
  const amounts=(await projectLite(book.user,book.rows,'assets')).map(s=>s.data);
  expect(amounts).toEqual(example('assets').records.map(r=>r.data));
  expect(amounts).toMatchObject([{balance:142089,debt:null},{balance:null,debt:3511,due:2500,limit:300000},{balance:null}]);
  const full=(await planExport(book.user,book.rows,'ledger',true))!;
  expect(full.file.mode).toBe('full');
  expect(full.file.records).toHaveLength(12);
  for(const row of example().records){
    expect(full.file.records.find(f=>f.id===row.id)).toMatchObject({kind:row.kind,version:row.version,data:row.data});
  }
  const again=await planMerge(empty('independent-book'),[],full.file);
  expect(await projectLite(again.user,again.rows,'assets')).toEqual(await projectLite(book.user,book.rows,'assets'));
  expect(again.rows.every(t=>t.userId==='independent-book')).toBe(true);
});
it('replays the exact batch after a JSON restart with zero additions and no unnecessary delta',async()=>{
  const original=await first(),{user,rows}=clone(original);
  const before=copy([user,rows]);
  const replay=await planMerge(user,rows,example());
  expect(replay.counts).toMatchObject({added:0,modified:0,deleted:0,duplicates:12,conflicts:0});
  expect(await planExport(user,rows,'ledger')).toBeNull();
  expect(copy([user,rows])).toEqual(before);
});
it('a note-only phone update changes just the note and supports explicit clearing',async()=>{
  const {user,rows}=await first(),remote=example('note-delta');
  const before=copy({user,rows});
  const next=await planMerge(user,rows,remote);
  expect(next.counts).toMatchObject({added:0,modified:1,conflicts:0,skipped:0});
  expect(copy({user,rows})).toEqual(before);
  expect(next.rows).toEqual(rows.map(t=>t.id===item(6).id?{...t,liteNote:'补记餐费'}:t));
  expect(next.user.financeAccounts).toEqual(user.financeAccounts);
  expect(next.user.financeAccountTransfers).toEqual(user.financeAccountTransfers);
  expect(next.user.financeLite!.snapshots).toEqual(user.financeLite!.snapshots);
  expect((await planMerge(next.user,next.rows,remote)).counts).toMatchObject({added:0,modified:0,duplicates:1});
  expect(await planExport(next.user,next.rows,'ledger')).toBeNull();
  const cleared=delta({...update(6,{}),baseVersion:remote.records[0].version,clear:['note']});
  cleared.baseVersion=2;cleared.targetVersion=3;
  const final=await planMerge(next.user,next.rows,cleared);
  expect(final.rows.find(t=>t.id===item(6).id)).toEqual({...rows.find(t=>t.id===item(6).id),liteNote:''});
});
it('rejects concurrent edits and all other changes in the conflicting batch, independent of either clock',async()=>{
  const {user,rows}=await first();
  rows.find(t=>t.id===item(6).id)!.liteNote='桌面离线修改';
  const packet=delta(update(7,{note:'另一行'}),update(6,{note:'手机离线修改'}));
  const before=copy([user,rows]);
  const next=await planMerge(user,rows,packet);
  expect(next.counts.conflicts).toBe(1);
  expect(copy([next.user,next.rows])).toBe(before);
  const exported=(await planExport(user,rows,'ledger'))!;
  expect(exported.file.records.map(r=>r.id)).toEqual([item(6).id]);
  expect(exported.file).toMatchObject({baseVersion:1,targetVersion:2,mode:'delta'});
  const other=await planMerge({...user,financeLite:exported.state},rows,example('note-delta'));
  expect(other.counts.conflicts).toBeGreaterThan(0);
  expect(other.rows).toEqual(rows);
});
it('records an explicit deletion, adjusts debt exactly once, and neither side echoes the change back',async()=>{
  const a=await first(),b=clone(a);
  const remaining=a.rows.filter(t=>t.id!==item(6).id);
  const change=(await planExport(a.user,remaining,'ledger'))!;
  expect(change.file.records.map(r=>[r.kind,r.op]).sort()).toEqual([['account','put'],['transaction','delete']]);
  expect(change.file.records.find(r=>r.op==='delete')).toMatchObject({id:item(6).id,baseVersion:item(6).version});
  expect(await planExport({...a.user,financeLite:change.state},remaining,'ledger')).toBeNull();
  const next=await planMerge(b.user,b.rows,change.file);
  expect(next.counts).toMatchObject({deleted:1,added:0,conflicts:0});
  expect(next.rows).toEqual(remaining);
  expect((await projectLite(next.user,next.rows,'assets'))[1].data.debt).toBe(2261);
  expect((await planMerge(next.user,next.rows,change.file)).counts.added).toBe(0);
  expect(await planExport(next.user,next.rows,'ledger')).toBeNull();
});
it('keeps full asset snapshots read-only and null observations from erasing local amounts',async()=>{
  const seed=empty(),base=await planMerge(seed,[],example('assets'));
  expect(base.counts).toMatchObject({first:true,added:0,skipped:3,conflicts:0});
  expect(base.user).toEqual(seed);
  expect(base.user.financeLite).toBeUndefined();
  const {user,rows}=await first();
  const newest=example('assets');
  newest.records[0].data!.balance=1;
  newest.records[1].data!.debt=null;
  const read=await planMerge(user,rows,newest);
  expect(read.counts.balances).toMatchObject([{balance:1},{debt:null},{balance:null}]);
  expect(read.user).toEqual(user);
  const batch=delta(update(2,{due:null,limit:null,debt:null}),update(6,{note:'核对'}));
  const next=await planMerge(user,rows,batch);
  expect(next.counts.conflicts).toBe(0);
  expect(next.user.financeAccounts).toEqual(user.financeAccounts);
  expect(next.rows.find(t=>t.id===item(6).id)?.liteNote).toBe('核对');
});
it('explicitly clears a removed manual account link and its posting date on the peer, never by a null observation',async()=>{
  const a=await first(),b=clone(a);
  const change=a.rows.find(t=>t.id===item(6).id)!;
  delete change.assetAccountId;
  delete change.assetDate;
  const exported=(await planExport(a.user,a.rows,'ledger'))!;
  const sent=exported.file.records.find(t=>t.id===change.id)!;
  expect(sent.clear).toEqual(expect.arrayContaining(['accountId','postedDate']));
  expect(sent.data).not.toHaveProperty('accountId');
  expect(sent.data).not.toHaveProperty('postedDate');
  const merged=await planMerge(b.user,b.rows,exported.file);
  expect(merged.counts.conflicts).toBe(0);
  const target=merged.rows.find(t=>t.id===change.id)!;
  expect(target.assetAccountId).toBeUndefined();
  expect(target.assetDate).toBeUndefined();
  expect(target.amount).toEqual(change.amount);
  expect(await planExport(merged.user,merged.rows,'ledger')).toBeNull();
});
it('keeps native wage detail, bank allocations, other profiles and unrelated settings byte-identical',async()=>{
  const original=await first(),user=original.user,rows=original.rows;
  user.workIncome={version:1,revision:4,jobs:[{id:'local-job',kind:'salary',name:'Private job',config:{salary:'9000',basis:'年薪',cycle:'每月',payday:'月末'}}],
    entries:[{id:'period',jobId:'local-job',title:'Private payroll',date:'2026-01-12',values:{gross:'523.45',paid:'已到账'}}],
    links:[{id:item(8).id,type:'income',entryId:'period',cents:52345}]};
  const other:Transaction={...rows[0],userId:'other-owner',id:'private-id',description:'private-other'};
  rows.push(other);
  const before=copy([user.workIncome,user.financeAccounts,user.theme]);
  const next=await planMerge(user,rows,delta(update(8,{cents:999}),update(9,{merchant:'Wrong'}),update(6,{note:'OK'})));
  expect(next.counts).toMatchObject({modified:1,skipped:2,conflicts:0,added:0});
  expect(next.counts.issues.length).toBeGreaterThan(0);
  expect(next.rows).toEqual(rows.map(t=>t.id===item(6).id?{...t,liteNote:'OK'}:t));
  expect(copy([next.user.workIncome,next.user.financeAccounts,next.user.theme])).toBe(before);
  expect(copy((await planExport(next.user,next.rows,'ledger',true))!.file)).not.toMatch(/Private payroll|private-other|Private job|private-test-theme/);
});
it('protects manual income linked to native work history even without a provider flag',async()=>{
  const user=empty();
  user.workIncome={version:1,revision:1,jobs:[{id:'job',name:'Salary',kind:'salary',config:{salary:'5000',basis:'月薪',cycle:'每月',payday:'月末'}}],
    entries:[{id:'entry',jobId:'job',title:'Ordinary payment',date:'2026-01-12',values:{gross:'100',paid:'已到账'}}],
    links:[{id:'manual',entryId:'entry',type:'income',cents:10000}]};
  user.financeCategoryDefinitions=[{id:'pay',name:'薪资',active:true,order:0}];
  const rows:Transaction[]=[{id:'manual',userId:user.id,type:'income',amount:100,date:'2026-01-12',description:'Salary',category:'pay',sourceType:'manual'}];
  const out=(await planExport(user,rows,'ledger'))!;
  const source=out.file.records.find(r=>r.kind==='transaction')!;
  expect(source.id).toBe(await liteId('transaction','manual'));
  expect(source.data?.source).toBe('work');
  const altered=delta({...source,data:{cents:1},version:crypto.randomUUID(),baseVersion:source.version});
  altered.ledgerId=out.file.ledgerId;
  const next=await planMerge({...user,financeLite:out.state},rows,altered);
  expect(next.counts).toMatchObject({skipped:1,added:0,modified:0});
  expect(next.rows).toEqual(rows);
  expect(next.user.workIncome).toEqual(user.workIncome);
});
it('rejects wrong ledgers, stale requests, tampered replays, conflicting ownership and broken references without a write',async()=>{
  const {user,rows}=await first(),before=copy([user,rows]);
  const wrong=example('note-delta');wrong.ledgerId=await liteId('book','different');
  const replay=example();replay.records[0].data!.balance=100;
  const invalid=example();invalid.version=2 as 1;
  for(const bad of [wrong,replay,invalid,delta(update(6,{currency:'EUR'})),delta(update(6,{cents:12.01})),
    delta(update(6,{accountId:await liteId('account','absent')})),delta(update(6,{privateKey:'forbidden'})),
    delta(update(6,{note:'card 0000 0000 0000 0000'}))]){
    await expect(planMerge(user,rows,bad)).rejects.toThrow();
    expect(copy([user,rows])).toEqual(before);
  }
  await expect(planMerge(empty(),[],example('note-delta'))).rejects.toThrow();
  await expect(planMerge(empty(),[{...rows[0],userId:'different'}],example())).rejects.toThrow();
  const fake=example();
  fake.records.find(t=>t.data?.type==='refund')!.data!.cents=1251;
  await expect(planMerge(empty(),[],fake)).rejects.toThrow();
  expect(copy([user,rows])).toEqual(before);
});
it('refuses a second ID for the same source, or a reused version with a different payload',async()=>{
  const {user,rows}=await first();
  const impostor={...item(8),id:await liteId('transaction','repeated-source'),baseVersion:null,version:crypto.randomUUID()};
  for(const packet of [delta(impostor),delta({...item(6),data:{...item(6).data,note:'changed'},baseVersion:null})]){
    const read=await planMerge(user,rows,packet);
    expect(read.counts.conflicts).toBeGreaterThan(0);
    expect(read.rows).toEqual(rows);
    expect(read.user).toEqual(user);
  }
});
