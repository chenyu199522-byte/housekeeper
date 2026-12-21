import SettingsSelect from "../components/SettingsSelect";
import {useAIContext} from '../services/aiContext';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ContactRound, Plus, X, Pencil, Trash2, ImagePlus } from 'lucide-react';
import {LocalSearch} from './LocalSearch';
import {archiveMatches} from '../services/searchText';
import {EntryConflict, entryMatches} from '../services/entryDuplicates';
import EntryMatches from '../components/EntryMatches';
import type { InformationArchive, ArchiveCatalog, User } from '../types';
import { defaultArchiveCatalog, type ArchiveInput, type ArchiveCatalogKind } from '../services/archives';
import { db } from '../services/db';
import { useRecordNavigation } from '../services/useRecordNavigation';
import { ArchiveCard, ArchiveDetails } from './ArchiveContact';
import { maxArchiveCoverBytes, validArchiveCover } from '../services/archives';
import ModalPortal from '../components/ModalPortal';
import './collection-pages.css';

const emptyDraft = (): ArchiveInput => ({ name: '', phone: '', email: '', description: '', category: 'other' });
const inputClass = 'w-full bg-slate-900/60 border border-white/10 rounded-xl px-4 py-3 text-white outline-none focus:border-primary';
const secondary = 'px-4 py-2 rounded-xl border border-white/10 text-slate-300 hover:bg-white/10 disabled:opacity-50';
const primary = 'px-4 py-2 rounded-xl bg-primary text-white font-bold hover:brightness-110 disabled:opacity-50';

function ArchiveDialog({ title, busy, onClose, children, wide = false, closeLabel = '关闭档案' }: { title: string; busy: boolean; onClose: () => void; children: React.ReactNode; wide?: boolean; closeLabel?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    return () => { dialog?.close(); previous?.focus(); };
  }, []);
  return <ModalPortal><dialog ref={ref} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} className={`fixed inset-0 m-auto w-[calc(100%-2rem)] ${wide ? "max-w-3xl" : "max-w-xl"} max-h-[90vh] overflow-y-auto rounded-3xl border border-white/10 bg-slate-900 text-white p-6 md:p-8 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm`}>
    <header className="flex items-center justify-between gap-4 mb-6"><h2 id={titleId} className="text-xl font-bold">{title}</h2><button type="button" aria-label={closeLabel} disabled={busy} onClick={onClose} className="p-2 rounded-full hover:bg-white/10 disabled:opacity-50"><X size={20}/></button></header>
    {children}
  </dialog></ModalPortal>;
}

function CatalogManager({userId, catalog, records, onChanged, onClose}: {userId:string; catalog:ArchiveCatalog; records:InformationArchive[]; onChanged:()=>Promise<void>; onClose:()=>void}) {
  const [kind,setKind]=useState<ArchiveCatalogKind>('categories');
  const [name,setName]=useState(''), [editing,setEditing]=useState<string>(), [deleting,setDeleting]=useState<string>();
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const label=kind==='categories'?'类别':'分组';
  const count=(id:string)=>records.filter(row=>(kind==='categories'?row.category:row.groupId)===id).length;
  const reset=()=>{setName('');setEditing(undefined);setDeleting(undefined);setError('');};
  const save=async (event:React.FormEvent)=>{
    event.preventDefault();if(busy)return;setBusy(true);setError('');
    try {await db.archives.saveCatalogItem(userId,kind,name,editing);await onChanged();reset();}
    catch(e){setError(e instanceof Error?e.message:'保存失败，请重试。');}finally{setBusy(false);}
  };
  const remove=async()=>{
    if(!deleting||busy)return;setBusy(true);setError('');
    try {await db.archives.deleteCatalogItem(userId,kind,deleting);await onChanged();reset();}
    catch(e){setError(e instanceof Error?e.message:'删除失败，请重试。');}finally{setBusy(false);}
  };
  return <ArchiveDialog title="类别与分组" closeLabel="关闭类别与分组" busy={busy} onClose={onClose}>
    <div className="flex gap-2 mb-5">{(['categories','groups'] as const).map(value=><button key={value} disabled={busy} aria-pressed={kind===value} className={kind===value?primary:secondary} onClick={()=>{setKind(value);reset();}}>{value==='categories'?'类别管理':'分组管理'}</button>)}</div>
    {error&&<p role="alert" className="text-rose-300 mb-4">{error}</p>}
    <form onSubmit={save} className="flex flex-wrap gap-2 mb-5"><input required maxLength={60} disabled={busy} aria-label={`${label}名称`} placeholder={`输入${label}名称`} value={name} onChange={e=>setName(e.target.value)} className={inputClass+' flex-1 min-w-[140px]'}/><button disabled={busy} className={primary}>{editing?'保存名称':`添加${label}`}</button>{editing&&<button type="button" disabled={busy} onClick={reset} className={secondary}>取消重命名</button>}</form>
    <div className="space-y-2">{catalog[kind].length===0&&<p className="text-slate-400 py-5 text-center">还没有{label}</p>}{catalog[kind].map(item=><div key={item.id} className="p-3 bg-white/5 border border-white/10 rounded-xl flex items-center gap-3"><div className="min-w-0 flex-1"><span className="text-white break-all">{item.name}</span><span className="text-xs text-slate-400 ml-2">{count(item.id)} 份档案</span></div><button aria-label={`重命名${label}：${item.name}`} disabled={busy} className="p-2 text-slate-300 hover:text-white" onClick={()=>{setEditing(item.id);setName(item.name);setDeleting(undefined);setError('');}}><Pencil size={16}/></button><button aria-label={`删除${label}：${item.name}`} disabled={busy} className="p-2 text-rose-300" onClick={()=>{setDeleting(item.id);setError('');}}><Trash2 size={16}/></button></div>)}</div>
    {deleting&&<div className="mt-5 border border-rose-400/30 rounded-xl p-4"><p className="break-words">删除“{catalog[kind].find(item=>item.id===deleting)?.name}”？其中 {count(deleting)} 份档案会保留，并转为{kind==='categories'?'未分类':'未分组'}。</p><div className="flex justify-end gap-3 mt-4"><button disabled={busy} className={secondary} onClick={()=>setDeleting(undefined)}>取消删除</button><button disabled={busy} className="px-4 py-2 rounded-xl bg-rose-600 text-white disabled:opacity-50" onClick={remove}>确认删除{label}</button></div></div>}
  </ArchiveDialog>;
}

export default function Archives({ user }: { user: User }) {
  const [records, setRecords] = useState<InformationArchive[]>([]);
  const [catalog, setCatalog] = useState(()=>defaultArchiveCatalog(user.id));
  const [group,setGroup]=useState('all');
  const [manager,setManager]=useState(false);
  const categories=Object.fromEntries(catalog.categories.map(item=>[item.id,item.name]));
  const groups=Object.fromEntries(catalog.groups.map(item=>[item.id,item.name]));
  const categoryLabel=(id:string)=>categories[id]||'未分类';
  const groupLabel=(id?:string)=>id?groups[id]||'未分组':'未分组';
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | ArchiveInput['category']>('all');
  const [sort, setSort] = useState('recent');
  const resetFilters=()=>{setQuery('');setCategory('all');setGroup('all');};
  const filtering=!!query.trim()||category!=='all'||group!=='all';
  const [selected, setSelected] = useState<InformationArchive | null>(null);
  const [draft, setDraft] = useState<ArchiveInput | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([db.archives.list(user.id),db.archives.catalog(user.id)]).then(([rows,definition]) => { if (active) {setRecords(rows);setCatalog(definition);} }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user.id]);
  useRecordNavigation('archives', target => {
    if (!target.recordId) return;
    const row = records.find(item=>item.id===target.recordId);
    if (!row) throw new Error('该档案已不存在，请重新搜索。');
    resetFilters(); setSelected(row); setDraft(null); setDeleting(false); setError('');
  }, !loading);
  const rows = useMemo(() => {
    const match = archiveMatches(query);
    return records.filter(row => {
      if(category!=='all'&&row.category!==category || group!=='all'&&(row.groupId||'')!==group)return false;
      return match(row);
    })
      .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, user.language || 'zh') : b.createdAt.localeCompare(a.createdAt));
  }, [records, query, category, group, sort, user.language]);
  useAIContext({id:user.id,key:JSON.stringify([query,category,group,selected?.id,!!draft]),label:'档案 · 仅选取的文字',
    missing:'不自动附上联系人或档案正文。可选取需要的文字，或直接提问。'});
  const refreshCatalog=async()=>{
    const [definition,items]=await Promise.all([db.archives.catalog(user.id),db.archives.list(user.id)]);
    setCatalog(definition);setRecords(items);
    setSelected(current=>current?items.find(row=>row.id===current.id)||null:null);
    setCategory(current=>current==='all'||current===''||definition.categories.some(item=>item.id===current)?current:'all');
    setGroup(current=>current==='all'||current===''||definition.groups.some(item=>item.id===current)?current:'all');
    setDraft(current=>current?{...current,category:definition.categories.some(item=>item.id===current.category)?current.category:'',groupId:definition.groups.some(item=>item.id===current.groupId)?current.groupId:undefined}:null);
  };
  const close = () => { if (busy) return; setDraft(null); setSelected(null); setDeleting(false); setError(''); };
  const open = (record: InformationArchive) => { setSelected(record); setDraft(null); setDeleting(false); setError(''); };
  const matches = useMemo(()=>draft ? entryMatches('archives',draft,records,selected??undefined) : [], [draft,records,selected]);
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!draft || busy) return;
    setBusy(true); setError('');
    try {
      const reviewed = new FormData(event.currentTarget).has('separateEntry');
      const row = await db.archives.save(user.id, draft, selected?.id, reviewed ? matches : undefined);
      setRecords(previous => [...previous.filter(item => item.id !== row.id), row]);
      setSelected(row); setDraft(null);
    } catch (e) {
      if (e instanceof EntryConflict) await db.archives.list(user.id).then(setRecords).catch(()=>{});
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!selected || busy) return;
    setBusy(true); setError('');
    try {
      await db.archives.delete(user.id, selected.id);
      setRecords(previous => previous.filter(item => item.id !== selected.id));
      setSelected(null); setDeleting(false);
    } catch (e) { setError(e instanceof Error ? e.message : '删除失败，请重试。'); }
    finally { setBusy(false); }
  };
  return <PageAppearanceEditor user={user} page="archives">
  <div className="collection-page archive-page h-full flex flex-col" data-testid="archives-page">
    <div className="collection-heading">
      <div><h1 className="text-3xl font-display font-bold text-white flex items-center gap-3"><ContactRound className="text-amber-400" size={32}/>档案</h1></div>
      <div className="archive-actions flex flex-wrap gap-3 items-center">
        <span className="studio-edit-slot" />
        <button className={secondary} disabled={loading} onClick={()=>setManager(true)}>管理类别与分组</button>
        <button disabled={loading} className={primary + ' flex items-center gap-2 shadow-lg shadow-primary/20'} onClick={() => { setSelected(null); setDraft({ ...emptyDraft(), category: category === 'all' ? (categories.other?'other':'') : category, groupId:group==='all'||group===''?undefined:group }); setError(''); setDeleting(false); }}><Plus size={18}/>添加档案</button>
      </div>
    </div>
    <div className="collection-tabs" aria-label="档案分类">
      {['all',...catalog.categories.map(item=>item.id),''].map(key => <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}><span className="inline-block max-w-[180px] truncate align-middle" title={key==='all'?'全部':categoryLabel(key)}>{key === 'all' ? '全部' : categoryLabel(key)}</span><span className="collection-count">{records.filter(row => key === 'all' || row.category === key).length}</span></button>)}
    </div>
    <div className="archive-filters">
      <LocalSearch label="搜索档案" placeholder="机构、身份、姓名或联系方式" value={query} onChange={setQuery}
        count={rows.length} total={records.length} clearLabel="清空搜索和筛选" onReset={filtering?resetFilters:undefined}/>
      <SettingsSelect aria-label="档案排序" value={sort} onChange={e => setSort(e.target.value)} className="bg-slate-900 text-slate-300 rounded-xl border border-white/10 px-3 py-3 text-sm"><option value="recent">最近添加</option><option value="name">姓名排序</option></SettingsSelect>
      <SettingsSelect aria-label="筛选分组" value={group} onChange={e=>setGroup(e.target.value)} className="max-w-full bg-slate-900 text-slate-300 rounded-xl border border-white/10 px-3 py-3 text-sm"><option value="all">全部分组</option><option value="">未分组</option>{catalog.groups.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</SettingsSelect>
    </div>
    {error && !draft && !selected && <p role="alert" className="text-rose-300">{error}</p>}
    <div className="archive-results flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-2">
      {loading ? <p className="text-slate-400 p-8">正在载入档案…</p> : rows.length === 0 ? <div className="collection-empty h-64 flex flex-col items-center justify-center"><ContactRound size={48} className="mb-4 opacity-50"/><p>{records.length ? '没有找到符合条件的档案' : '还没有档案，添加第一张信息卡片吧'}</p>{filtering && <button className="hk-clear-filter" onClick={resetFilters}>清除筛选</button>}</div> : <ul className="ar-grid">
        {rows.map(row => <li key={row.id}><ArchiveCard record={row} category={categoryLabel(row.category)} group={row.groupId ? groupLabel(row.groupId) : undefined} onOpen={() => open(row)}/></li>)}
      </ul>}
    </div>
    {(draft || selected) && <ArchiveDialog wide={!draft} title={draft ? (selected ? '编辑档案' : '添加档案') : '档案信息'} busy={busy} onClose={close}>
      {error && <p role="alert" className="text-rose-300 mb-4">{error}</p>}
      {draft ? <form onSubmit={save} className="space-y-4"><fieldset disabled={busy} className="space-y-4">
        <label className="block text-sm text-slate-300">姓名 <span className="text-rose-400">*</span><input autoFocus required maxLength={120} className={inputClass + ' mt-2'} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}/></label>
        <label className="block text-sm text-slate-300">卡片标题（机构或身份）<input maxLength={120} placeholder="例如 US BANK、家庭医生" className={inputClass + ' mt-2'} value={draft.affiliation || ''} onChange={e => setDraft({...draft, affiliation:e.target.value})}/></label>
        <div className="flex flex-wrap items-center gap-3">
          {draft.cover && <img className="h-16 max-w-32 object-contain" src={draft.cover} alt="当前封面"/>}
          <label className={secondary + ' inline-flex items-center gap-2 cursor-pointer focus-within:ring-2'}><ImagePlus size={16}/>{draft.cover ? '更换封面' : '添加封面'}
            <input type="file" className="sr-only" aria-label="选择档案封面" accept="image/jpeg,image/png,image/webp" onChange={async e => {
              const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
              setBusy(true); setError('');
              try {
                if (file.size > maxArchiveCoverBytes) throw new Error('请选择 2 MB 以内的封面。');
                const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('无法读取图片。')); reader.readAsDataURL(file); });
                if (!validArchiveCover(data)) throw new Error('请选择有效的 PNG、JPEG 或 WebP 图片。');
                setDraft(current => current && {...current, cover:data});
              } catch (e) { setError(e instanceof Error ? e.message : '封面读取失败'); } finally { setBusy(false); }
            }}/>
          </label>
          {draft.cover && <button type="button" className={secondary} onClick={() => setDraft({...draft,cover:''})}>移除封面</button>}
        </div>
        <label className="block text-sm text-slate-300">类别<SettingsSelect aria-label="分类" className={inputClass + ' mt-2'} value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })}><option value="">未分类</option>{catalog.categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</SettingsSelect></label>
        <label className="block text-sm text-slate-300">分组<SettingsSelect aria-label="分组" className={inputClass+' mt-2'} value={draft.groupId||''} onChange={e=>setDraft({...draft,groupId:e.target.value||undefined})}><option value="">未分组</option>{catalog.groups.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</SettingsSelect></label>
        <button type="button" className="text-sm text-primary hover:underline" onClick={()=>setManager(true)}>管理类别与分组</button>
        <label className="block text-sm text-slate-300">电话<input type="tel" maxLength={120} className={inputClass + ' mt-2'} value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })}/></label>
        <label className="block text-sm text-slate-300">邮箱<input type="email" maxLength={254} className={inputClass + ' mt-2'} value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })}/></label>
        <label className="block text-sm text-slate-300">简介<textarea aria-label="简介" rows={5} maxLength={20000} className={inputClass + ' mt-2 resize-y'} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })}/></label>
        <EntryMatches matches={matches} busy={busy} onOpen={id=>open(records.find(row=>row.id===id)!)}
          confirmation={selected?'保留两条档案，继续修改当前档案':'保留原档案，仍然新建'}/>
        <div className="flex justify-end gap-3 pt-2"><button type="button" className={secondary} onClick={() => { setError(''); if (selected) setDraft(null); else close(); }}>取消</button><button type="submit" className={primary}>{busy ? '保存中…' : '保存档案'}</button></div>
      </fieldset></form> : selected && <>
        <ArchiveDetails record={selected} category={categoryLabel(selected.category)} group={selected.groupId ? groupLabel(selected.groupId) : undefined}/>
        {deleting ? <div className="mt-6 rounded-xl border border-rose-400/30 p-4"><p>确定删除“{selected.name}”的档案？</p><div className="mt-4 flex justify-end gap-3"><button disabled={busy} className={secondary} onClick={() => setDeleting(false)}>取消删除</button><button disabled={busy} className="px-4 py-2 rounded-xl bg-rose-600 text-white disabled:opacity-50" onClick={remove}>{busy ? '删除中…' : '确认删除'}</button></div></div> : <div className="flex justify-between gap-3 mt-6"><button className="flex items-center gap-2 text-rose-300 px-3 py-2 rounded-xl hover:bg-white/5" onClick={() => setDeleting(true)}><Trash2 size={16}/>删除档案</button><button className={primary + ' flex items-center gap-2'} onClick={() => { setDraft({ affiliation:selected.affiliation, cover:selected.cover, name: selected.name, phone: selected.phone, email: selected.email, description: selected.description, category: selected.category, groupId:selected.groupId }); setError(''); }}><Pencil size={16}/>编辑档案</button></div>}
      </>}
    </ArchiveDialog>}
    {manager&&<CatalogManager userId={user.id} catalog={catalog} records={records} onChanged={refreshCatalog} onClose={()=>setManager(false)}/>}
  </div>
  </PageAppearanceEditor>;
}
