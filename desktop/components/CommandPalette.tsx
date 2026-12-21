/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React, { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react';
import { Search, ArrowRight, BriefcaseBusiness, Bell, Plus, FileText, Wallet, Car, Gift, BookOpen, CheckSquare, Calendar, Library, ContactRound, Loader2, Timer } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { User } from '../types';
import { searchText } from '../services/searchText';
import { modulesService } from '../services/modules';
import { bankRewardsName } from '../services/financeButtonAppearance';
import { loadSearchIndex, openSearchTarget, searchRecords, searchKindLabels, type SearchResult, type SearchKind } from '../services/globalSearch';
import { flushPendingEdits } from '../services/pendingEdits';
import type { NavigationRequest } from '../services/navigation';
import type { Language } from '../services/translations';
import ModalPortal from './ModalPortal';

interface CommandPaletteProps {
  user: User;
  onNavigate: (page: string) => void | Promise<void>;
  onClose: () => void;
}
interface Item { id: string; title: string; detail: string; group: string; icon: LucideIcon; page?: string; target?: NavigationRequest }
const icons: Record<SearchKind,LucideIcon> = {transaction:FileText,account:Wallet,subscription:Calendar,daily:Car,work:BriefcaseBusiness,reminder:Bell,reward:Gift,journal:BookOpen,todo:CheckSquare,checklist:CheckSquare,countdown:Timer,habit:Calendar,event:Calendar,book:Library,archive:ContactRound};

const CommandPalette: React.FC<CommandPaletteProps> = ({ user, onNavigate, onClose }) => {
  const [query,setQuery] = useState(''), [selectedIndex,setSelectedIndex] = useState(0);
  const [scope,setScope] = useState('');
  const [requested,setRequested] = useState(false);
  const [source,setSource] = useState<{ user: User; rows: SearchResult[] | null }>();
  const [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null), panelRef = useRef<HTMLDivElement>(null), running = useRef(false), mounted = useRef(true);
  const origin = useRef(typeof document === 'undefined' ? null : document.activeElement);
  const navigating = useRef(false);
  const deferredQuery = useDeferredValue(query);
  // Browsing commands needs no record reads. Invalidate results synchronously
  // on profile changes, even during a pending load.
  const index = source?.user === user ? source.rows : undefined;
  const loading = requested && index === undefined;
  const problem = error || (index === null ? '记录读取失败，请关闭搜索后重试。' : '');
  useEffect(() => {
    mounted.current = true;
    inputRef.current?.focus();
    return () => {
      mounted.current = false;
      if(!navigating.current && origin.current instanceof HTMLElement && origin.current.isConnected) origin.current.focus({preventScroll:true});
    };
  },[]);
  useEffect(() => {
    if (!requested) return;
    let active = true;
    loadSearchIndex(user).then(rows => {
      if (active) setSource({ user, rows });
    }, () => {
      if (active) setSource({ user, rows:null });
    });
    return () => { active = false; };
  },[requested,user]);
  const modules = useMemo(()=>modulesService.getNavItems(user,(user.language || 'zh') as Language),[user]);
  const scopedIndex = useMemo(()=>scope && index ? index.filter(row=>row.target.page===scope) : index,[index,scope]);
  const items = useMemo<Item[]>(() => {
    const nav = scope ? modules.filter(row=>row.id===scope) : modules;
    const term = searchText(deferredQuery);
    const commands: Item[] = nav.filter(row => !term || row.label.toLocaleLowerCase().includes(term)).map(row=>({id:`nav:${row.id}`,title:row.label,detail:'打开模块',group:'模块',icon:row.icon,page:row.id}));
    const actions: Item[] = [
      ...(nav.some(row=>row.id==='finance') ? [{id:'new:transaction',title:'新增财务记录',detail:'填写收入或支出',group:'快捷操作',icon:Plus,target:{page:'finance',action:'newTransaction'} as NavigationRequest}] : []),
      ...(nav.some(row=>row.id==='todo') ? [
        {id:'new:todo',title:'新增便签',detail:'进入看板输入框',group:'快捷操作',icon:Plus,target:{page:'todo',action:'newTodo'} as NavigationRequest},
        {id:'new:countdown',title:'新建倒计时',detail:'打开提醒看板编辑器',group:'快捷操作',icon:Plus,target:{page:'todo',action:'newCountdown'} as NavigationRequest},
      ] : []),
    ].filter(row=>!term || `${row.title} ${row.detail}`.toLocaleLowerCase().includes(term));
    if (!term || !scopedIndex) return [...actions,...commands];
    const records = searchRecords(scopedIndex,deferredQuery).map(row=>({id:row.id,title:row.title,detail:row.detail,group:row.kind==='reward'?bankRewardsName(user):searchKindLabels[row.kind],icon:icons[row.kind],target:row.target}));
    return [...records,...actions,...commands];
  },[scopedIndex,deferredQuery,user,scope,modules]);
  const browsing = !deferredQuery.trim();
  const selected = Math.min(selectedIndex,Math.max(0,items.length-1));
  useEffect(() => { panelRef.current?.querySelector(`[data-command-index="${selected}"]`)?.scrollIntoView({block:'nearest'}); },[selected,items]);
  const execute = async (item?: Item) => {
    if(!item || running.current || query !== deferredQuery) return;
    // Disabling the clicked option sends keyboard focus to body on Chromium.
    inputRef.current?.focus({preventScroll:true});
    running.current = true; setBusy(true); setError('');
    try {
      if(item.target) await openSearchTarget(item.target);
      else { await flushPendingEdits(); await onNavigate(item.page!); }
      navigating.current = true;
      onClose();
    } catch(e) {
      if(mounted.current) setError(`保存未完成，当前页面已保留。${e instanceof Error ? e.message : '请重试。'}`);
    } finally { running.current = false; if(mounted.current) setBusy(false); }
  };
  const close = () => { if(!running.current) onClose(); };
  const keyDown = (event: React.KeyboardEvent) => {
    if(event.nativeEvent.isComposing || event.keyCode === 229) return;
    if((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();event.stopPropagation();if(!event.repeat) close();return;
    }
    if(event.key === 'Tab') {
      const controls = [...(panelRef.current?.querySelectorAll<HTMLElement>('input,select:not(:disabled),button:not(:disabled)') || [])];
      const first = controls[0], last = controls.at(-1);
      if(event.shiftKey && document.activeElement === first) {event.preventDefault();last?.focus();}
      else if(!event.shiftKey && document.activeElement === last) {event.preventDefault();first?.focus();}
    }
    if(event.key === 'Escape') {event.preventDefault();event.stopPropagation();close();}
    if(event.target instanceof HTMLSelectElement) return;
    if(event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();setSelectedIndex(Math.max(0,Math.min(items.length-1,selected+(event.key==='ArrowDown'?1:-1))));inputRef.current?.focus();
    }
    // While a deferred query catches up, never open a result from the previous query.
    if(event.key === 'Enter' && event.target === inputRef.current) {event.preventDefault();if(query===deferredQuery) void execute(items[selected]);}
  };
  return <ModalPortal motion={false}>
    <div className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[12vh] bg-black/60 backdrop-blur-md" onClick={close}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="全局搜索" className="hk-command-palette w-full max-w-2xl glass-panel rounded-2xl shadow-2xl overflow-hidden flex flex-col" onClick={event=>event.stopPropagation()} onKeyDown={keyDown}>
        <div className="hk-command-header">
          <div className="hk-command-field">
            {loading||busy ? <Loader2 aria-hidden="true" className="animate-spin" size={19}/> : <Search aria-hidden="true" size={19}/>}
            <input ref={inputRef} role="combobox" aria-label="搜索记录和模块" aria-expanded="true"
              aria-controls="global-search-results" aria-activedescendant={items[selected] ? `command-result-${selected}` : undefined}
              autoComplete="off" value={query} readOnly={busy} onChange={event=>{
                const value=event.target.value;
                setQuery(value);
                if (value.trim()) setRequested(true);
                setSelectedIndex(0);
              }}
              placeholder="搜索名称、日期、工作记录或手机号…" className="hk-command-input flex-1 min-w-0 text-base"/>
          </div>
          <select aria-label="限定搜索模块" className="hk-command-scope" value={scope} disabled={busy}
            onChange={event=>{setScope(event.target.value);setSelectedIndex(0);inputRef.current?.focus()}}>
            <option value="">全部模块</option>
            {modules.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <button type="button" aria-label="关闭搜索" aria-keyshortcuts="Escape" disabled={busy} onClick={close} className="hk-command-close">Esc</button>
        </div>
        {problem && <p role="alert" className="px-5 py-3 text-sm">{problem}</p>}
        <div id="global-search-results" role="listbox" aria-label="搜索结果" aria-busy={loading||busy} className="max-h-[58vh] overflow-y-auto p-2 custom-scrollbar">
          {!items.length && index !== null && <div role="status" className="hk-command-meta p-6 text-center text-sm">{loading ? '正在读取本地记录…' : '未找到结果，试试名称、日期、金额或关键词。'}</div>}
          {items.map((item,i)=>{const Icon=item.icon;return <React.Fragment key={item.id}>
            {browsing && item.group !== items[i-1]?.group && <div aria-hidden="true" className="hk-command-heading">{item.group}</div>}
            <button id={`command-result-${i}`} type="button" role="option" aria-selected={selected===i} data-command-index={i} data-command-id={item.id} disabled={busy} onClick={()=>void execute(item)} onPointerMove={()=>{if(selected!==i)setSelectedIndex(i);}} onFocus={()=>setSelectedIndex(i)} className={`hk-command-result w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left ${selected===i?'bg-primary/90 text-white':'text-slate-300 hover:bg-white/5'}`}>
            <Icon size={19} className="shrink-0"/>
            <span className="min-w-0 flex-1"><span className="font-medium text-sm block truncate">{item.title}</span>{!item.page && item.detail && <span className="hk-command-meta text-xs block truncate mt-1">{item.detail}</span>}</span>
            {!browsing && <span className="hk-command-meta text-xs shrink-0">{item.group}</span>}<ArrowRight aria-hidden="true" size={15} className={selected===i ? "shrink-0" : "shrink-0 invisible"}/>
          </button></React.Fragment>;})}
        </div>
        <div className="hk-command-footer">
          <span>{busy ? '正在保存并打开…' : '仅搜索当前资料 · 本地处理'}</span>
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择　<kbd>Enter</kbd> 打开{items.length>=40?' · 请细化关键词':''}</span>
        </div>
      </div>
    </div>
  </ModalPortal>;
};
export default CommandPalette;
