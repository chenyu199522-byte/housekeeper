/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import WheelInput from './date/WheelInput';
import React, {useMemo, useRef, useState} from 'react';
import {ArrowUpRight, BookOpen, Check, ChevronRight, Upload, X} from 'lucide-react';
import type {Book} from '../types';
import {useTranslation} from '../services/useTranslation';
import {
  cleanBookAuthor, finishDate, finishSelection, matchingBooks, parseBookText,
  type FinishSelection
} from '../services/bookEntry';
import RequiredInput from './RequiredInput';

const field = 'w-full min-w-0 rounded-xl px-3 py-2 text-sm bg-slate-900/50 border border-white/10 text-white focus:border-primary';
const secondary = 'px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 text-sm font-medium';
const primary = 'px-4 py-2 rounded-xl bg-primary hover:bg-indigo-500 text-white text-sm font-bold disabled:opacity-50';
const shelfKey = {tobuy:'toBuy', toread:'toRead', read:'read'};

function Choices<T extends string>({label, options, value, change}:{
  label:string; options:Record<T,string>; value:T; change:(item:T)=>void;
}) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-1 bg-black/20 p-1 rounded-xl">
    {(Object.keys(options) as T[]).map(item =>
      <button type="button" key={item} aria-pressed={value===item} onClick={()=>change(item)}
        className={'flex-1 py-2 px-2 rounded-lg text-sm font-semibold whitespace-nowrap '+
          (value===item?'bg-primary text-white':'text-slate-300 hover:bg-white/10')}>
        {options[item]}
      </button>)}
  </div>;
}

export function FinishControls({value, change, today, startedAt, lang}:{
  value:FinishSelection; change:(value:FinishSelection)=>void; today:string; startedAt?:string; lang:string
}) {
  const cn = lang === 'zh';
  const {day,error} = finishDate(value,today,startedAt);
  const label = cn?'读完日期':'Finished on';
  const message = error === 'missing' ? (cn?'请选择读完日期':'Choose a date')
    : error === 'future' ? (cn?'读完日期不能晚于今天':'Choose today or an earlier date')
    : error === 'early' ? (cn?'读完日期不能早于开始日期':'Choose a date on or after the start date')
    : day ? (cn?day+' · 计入 '+day.slice(0,4)+' 年阅读目标':day+' · Counts toward '+day.slice(0,4))
    : (cn?'暂不计入年度目标，可稍后补填':'No yearly credit until you enter a date');
  return <div className="space-y-2">
    <p className="text-sm font-medium text-slate-200">{label}</p>
    <Choices label={label} value={value.mode} change={mode=>change({...value,mode})}
      options={cn?{today:'今天',custom:'自选日期',unknown:'未知'}:{today:'Today',custom:'Choose date',unknown:'Unknown'}}/>
    {value.mode==='custom' && <WheelInput type="date" className={field} value={value.date}
      aria-label={label} aria-invalid={!!error} max={today} min={startedAt?.slice(0,10)}
      onChange={e=>change({...value,date:e.target.value})}/>}
    <p role="status" className={'text-xs '+(error?'text-amber-300':'text-slate-300')}>{message}</p>
  </div>;
}

type Draft = Omit<Book,'id'|'addedAt'|'userId'>;
type Props = {
  books:Book[]; userId:string; today:string; lang:string; onClose:()=>void;
  onOpen:(book:Book)=>void; onSave:(book:Draft,confirmedIds:string[])=>Promise<void>;
};

export default function BookEntryForm({books,userId,today,lang,onClose,onOpen,onSave}:Props) {
  const {t} = useTranslation(lang);
  const cn = lang==='zh';
  const [mode,setMode] = useState<'manual'|'online'|'recent'>('manual');
  const [snippet,setSnippet] = useState('');
  const [title,setTitle] = useState('');
  const [author,setAuthor] = useState('');
  const [pages,setPages] = useState('');
  const [cover,setCover] = useState('');
  const [status,setStatus] = useState<Book['status']>('toread');
  const [finished,setFinished] = useState(finishSelection);
  const [busy,setBusy] = useState(false);
  const [uploadError,setUploadError] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const recent = useMemo(()=>books.filter(b=>b.userId===userId)
    .sort((a,b)=>(b.addedAt || '').localeCompare(a.addedAt || '')).slice(0,12),[books,userId]);
  const matches = useMemo(()=>matchingBooks(books,userId,{title,author}),[books,userId,title,author]);
  const info = parseBookText(snippet);
  const finish = finishDate(finished,today);
  const invalidPages = !!pages && (!Number.isSafeInteger(Number(pages)) || Number(pages)<1);
  const canSave = !!title.trim() && !invalidPages && (status!=='read' || !finish.error);

  function fromSearch() {
    setTitle(info.title);
    setAuthor(info.author);
    setPages(info.pages);
    setCover('');
    setUploadError(false);
    setMode('manual');
  }

  async function add() {
    if (busy || !canSave) return;
    setBusy(true);
    try {
      await onSave({title:title.trim(),author:cleanBookAuthor(author),pageCount:Number(pages)||undefined,
        cover:cover.trim()||undefined,status,finishedAt:status==='read'?finish.day:undefined},
        matches.map(b=>b.id));
    } finally { setBusy(false); }
  }

  function chooseCover(e:React.ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (file.size>500000) {setUploadError(true);return;}
    const reader = new FileReader();
    setBusy(true);
    reader.onload = ()=>{setCover(String(reader.result));setUploadError(false);};
    reader.onerror = ()=>setUploadError(true);
    reader.onloadend = ()=>setBusy(false);
    reader.readAsDataURL(file);
  }

  function shelfRecords(list:Book[]) {
    return list.map(book=>
      <button key={book.id} type="button" className="flex items-center gap-3 w-full text-left rounded-lg hover:bg-white/10 p-2"
        onClick={()=>onOpen(book)}>
        <BookOpen className="shrink-0 text-amber-300" size={17}/>
        <span className="min-w-0 flex-1">
          <strong translate="no" className="block truncate text-white">{book.title}</strong>
          <span translate="no" className="block text-xs text-slate-300 truncate">{[
            cleanBookAuthor(book.author)||(cn?'作者未知':'Unknown author'),
            book.pageCount && (book.pageCount+(cn?' 页':' pages')),book.addedAt?.slice(0,10)
          ].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="text-xs text-slate-300">{t(shelfKey[book.status])}</span>
        <span className="text-sm text-[color:var(--hk-accent-ink)]">{cn?'打开原书':'Open'}</span>
        <ChevronRight size={14}/>
      </button>);
  }

  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
    <div role="dialog" aria-modal="true" aria-label={t('addBook')} data-hk-modal-focus tabIndex={-1}
      className="glass-panel p-5 rounded-3xl w-full max-w-xl shadow-2xl animate-scale-in max-h-[90dvh] flex flex-col overflow-hidden gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-white">{t('addBook')}</h2>
        <button aria-label={t('vaultInfoClose')} onClick={onClose} disabled={busy}
          className="p-2 rounded-lg hover:bg-white/10 text-slate-300"><X size={18}/></button>
      </div>
      <div className="min-w-0 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar">
      <fieldset disabled={busy} className="min-w-0 space-y-3 p-1">
        <Choices label={t('addBook')} options={{manual:cn?'手动添加':t('manualEntry'),online:cn?'在线搜书':t('searchOnline'),
          recent:cn?'最近添加':'Recent'}} value={mode} change={setMode}/>
        {mode==='online' ? <>
          <div className="flex flex-wrap gap-2 justify-between items-center text-sm text-slate-300">
            <span>{cn?'在浏览器中查书，粘贴的文字仅在本机解析。':'Search in your browser. Pasted text stays on this device.'}</span>
            <a href="https://books.google.com/" target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center text-[color:var(--hk-accent-ink)] hover:underline">Google Books <ArrowUpRight size={15}/></a>
          </div>
          <label className="block text-sm text-slate-200">{cn?'粘贴书名和作者，每项一行':'Paste title and author on separate lines'}
            <textarea rows={4} value={snippet} maxLength={4000} onChange={e=>setSnippet(e.target.value)}
              placeholder={cn?'书名：夜航日志\n作者：沈川\n页数：280':'Title: Night Journal\nAuthor: Shen Chuan\nPages: 280'}
              className={field+' mt-2 resize-none'}/>
          </label>
          {info.title && <p translate="no" className="text-sm break-words text-slate-200">{[info.title,info.author,
            info.pages && info.pages+(cn?' 页':' pages')].filter(Boolean).join(' · ')}</p>}
        </> : mode==='recent' ? (
          recent.length ? shelfRecords(recent) : <p className="text-sm text-slate-300 p-4">{t('noBooks')}</p>
        ) : <>
          <RequiredInput label={cn?'书名':t('bookTitle')} value={title} onChange={setTitle}
            labelClassName="text-slate-200" inputClassName={field}/>
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 text-xs font-semibold text-slate-200">{t('bookAuthor')}
              <input value={author} onChange={e=>setAuthor(e.target.value)} className={field+' mt-1'}
                placeholder={cn?'作者未知可留空':'Optional'}/>
            </label>
            <label className="text-xs font-semibold text-slate-200">{t('bookPages')}
              <input type="number" min="1" step="1" value={pages} aria-invalid={invalidPages}
                onChange={e=>setPages(e.target.value)} className={field+' mt-1'}/>
            </label>
          </div>
          {invalidPages && <p role="alert" className="text-xs text-amber-300">{cn?'请输入正整数页数':'Use a positive whole page count.'}</p>}
          <div className="flex gap-2 items-end">
            <label className="flex-1 min-w-0 text-xs font-semibold text-slate-200">{t('bookCoverUrl')}
              <input value={cover.startsWith('data:')?'':cover} onChange={e=>{setCover(e.target.value);setUploadError(false);}}
                placeholder={cover.startsWith('data:')?(cn?'已上传封面':'Cover uploaded'):'https://…'} className={field+' mt-1'}/>
            </label>
            <input type="file" ref={upload} className="hidden" accept="image/*" onChange={chooseCover}/>
            <button type="button" aria-label={cn?'上传封面':'Upload cover'} onClick={()=>upload.current?.click()}
              className={secondary}><Upload size={18}/></button>
            {cover && <button type="button" aria-label={t('removeBookCover')} onClick={()=>setCover('')}
              className="relative group overflow-hidden rounded-md w-9 h-12 bg-black/30">
              <img key={cover} src={cover} alt="" onError={e=>{e.currentTarget.hidden=true;}} className="h-full w-full object-cover"/>
              <span className="absolute inset-0 bg-black/40 text-white grid place-items-center"><X size={14}/></span>
            </button>}
          </div>
          {uploadError && <p role="alert" className="text-xs text-amber-300">{cn?'请使用可读取且不超过 500 KB 的图片。':t('fileTooLarge')}</p>}
          <Choices label={t('selectCategory')} value={status} change={setStatus}
            options={{tobuy:t('toBuy'),toread:t('toRead'),read:t('read')}}/>
          {status==='read'&&<FinishControls value={finished} change={setFinished} today={today} lang={lang}/>}
          {!!matches.length && <div className="bg-amber-400/5 border border-amber-400/25 rounded-xl p-2">
            <p role="status" className="text-sm text-amber-300 px-2">{cn?(cleanBookAuthor(author)?'书架里已有同名同作者的书':'书架里有同名书，作者均未知'):'Title and author already on your shelf'}</p>
            {shelfRecords(matches)}
          </div>}
        </>}
      </fieldset>
      </div>
      {mode!=='recent' && <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={secondary} disabled={busy} onClick={onClose}>{t('cancel')}</button>
        {mode==='online' ?
          <button type="button" className={primary} disabled={!info.title||busy} onClick={fromSearch}>
            {title||author||cover||pages ? (cn?'替换草稿并核对':'Replace draft and review') : (cn?'填入并核对':'Fill and review')}
          </button>
          : <button type="button" className={(matches.length?secondary:primary)+' inline-flex items-center gap-2'}
            disabled={!canSave||busy} onClick={add}><Check size={15}/>
            {matches.length?(cn?'另存为不同版本':'Save as another edition'):(cn?'加入书架':t('addToLibrary'))}
          </button>}
      </div>}
    </div>
  </div>;
}
