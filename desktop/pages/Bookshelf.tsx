/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import {localDateKey} from '../services/localDate';
import {useLocalToday} from '../services/useLocalToday';
import {countsTowardGoal, finishDate, finishSelection, matchingBooks, type FinishSelection} from '../services/bookEntry';
import BookEntryForm, {FinishControls} from '../components/BookEntryForm';
import {useAIContext} from '../services/aiContext';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { User, Book } from '../types';
import { db } from '../services/db';
import { useRecordNavigation } from '../services/useRecordNavigation';
import { registerPendingEdit } from '../services/pendingEdits';
import { useTranslation } from '../services/useTranslation';
import { Plus, Trash2, BookOpen, ShoppingCart, CheckCircle, Star, X, Library, Calendar, Target, BarChart3, Download, ArrowUpDown, TrendingUp } from 'lucide-react';
import ModalPortal from '../components/ModalPortal';
import DatePicker from '../components/DatePicker';
import Select from '../components/Select';
import {useReducedMotion} from '../components/useReducedMotion';
import './collection-pages.css';
import {LocalSearch, searchText} from './LocalSearch';

interface BookshelfProps {
  user: User;
}
function BookCover({ book }: { book: Book }) {
  const ink = (book.title.charCodeAt(0) || 0) % 4;
  return <>
    <div className="shelf-edition" data-ink={ink} aria-hidden="true">
      <span translate="no" className="shelf-edition-title">{book.title}</span>
      <span translate="no" className="shelf-edition-author">{book.author}</span>
    </div>
    {book.cover && <img
      key={book.cover}
      src={book.cover}
      translate="no" alt={book.title}
      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      onError={e => { e.currentTarget.hidden = true; }}
    />}
  </>;
}

const Bookshelf: React.FC<BookshelfProps> = ({ user }) => {
  const { t } = useTranslation();
  const [books, setBooks] = useState<Book[]>([]);
  const [activeTab, setActiveTab] = useState<'tobuy' | 'toread' | 'read'>('toread');
  const [localQuery,setLocalQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [finishEdit, setFinishEdit] = useState<FinishSelection | null>(null);
  const today = useLocalToday();
  // Book detail editing state
  const [editingNotes, setEditingNotes] = useState('');
  const noteDrafts = useRef(new Map<string, string>());
  const noteSave = useRef<Promise<void> | null>(null);
  const flushNoteDrafts = () => {
    if (!noteSave.current) {
      noteSave.current = (async () => {
        while (noteDrafts.current.size) {
          const [id, notes] = noteDrafts.current.entries().next().value!;
          await db.books.update(id, {notes});
          if (noteDrafts.current.get(id) === notes) noteDrafts.current.delete(id);
          setSelectedBook(current => current?.id === id ? {...current, notes} : current);
        }
      })().finally(() => { noteSave.current = null; });
    }
    return noteSave.current;
  };
  useEffect(() => registerPendingEdit(flushNoteDrafts), []);
  const [editingStartedAt, setEditingStartedAt] = useState('');

  // Drag & drop state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [draggingBook, setDraggingBook] = useState<Book | null>(null);
  const dragImageRef = useRef<HTMLDivElement | null>(null);
  const lang = user.language || 'zh';
  const persist = async (write: () => Promise<unknown>) => {
    try { await write(); return true; }
    catch {
      window.dispatchEvent(new CustomEvent('katanos:notify', {detail:{
        title:t('error', lang), message:'保存失败，请重试。当前内容已保留。', type:'error'
      }}));
      return false;
    }
  };

  // Pointer motion changes only this cover's compositor transform. It must not
  // rerender the entire shelf or repaint a moving shadow for every mouse event.
  const reduceMotion = useReducedMotion();
  const tilt = useRef<{cover:HTMLElement;shadow:HTMLElement|null;frame:number;transform:string}|null>(null);

  const handleMouseLeave = () => {
    const current = tilt.current;
    if (!current) return;
    cancelAnimationFrame(current.frame);
    current.cover.style.transition = reduceMotion ? 'none' : 'transform 200ms var(--ease-out)';
    current.cover.style.transform = 'rotateX(0deg) rotateY(0deg) translateZ(0px) scale(1)';
    current.cover.style.willChange = 'auto';
    if (current.shadow) {current.shadow.style.opacity = '0.3'; current.shadow.style.transform = 'scale(0.95)';}
    tilt.current = null;
  };
  useEffect(() => {if (reduceMotion) handleMouseLeave();}, [reduceMotion]);
  useEffect(() => () => {if (tilt.current) cancelAnimationFrame(tilt.current.frame);}, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (draggingId || reduceMotion || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const cover = e.currentTarget.querySelector<HTMLElement>('[data-book-cover]');
    if (!cover) return;
    if (tilt.current?.cover !== cover) {
      handleMouseLeave();
      const shadow = e.currentTarget.querySelector<HTMLElement>('[data-book-shadow]');
      tilt.current = {cover,shadow,frame:0,transform:''};
      cover.style.transition = 'none'; cover.style.willChange = 'transform';
      if (shadow) {shadow.style.opacity = '0.7'; shadow.style.transform = 'scale(1.05)';}
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const centerX = Math.max(1, rect.width / 2);
    const centerY = Math.max(1, rect.height / 2);
    const rotateY = ((x - centerX) / centerX) * 15; // Max 15 degrees
    const rotateX = ((centerY - y) / centerY) * 10; // Max 10 degrees
    const current = tilt.current!;
    current.transform = `rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateZ(20px) scale(1.05)`;
    if (!current.frame) current.frame = requestAnimationFrame(() => {
      current.frame = 0;
      current.cover.style.transform = current.transform;
    });
  };

  // Filters & Sorting state
  const [sortBy, setSortBy] = useState<'title' | 'addedAt' | 'rating' | 'pages'>('addedAt');
  const [filterRating, setFilterRating] = useState<number | null>(null);
  const resetFilters = () => { setLocalQuery(''); setFilterRating(null); };
  const [showFilters, setShowFilters] = useState(false);

  // Reading Goal
  const readingGoalKey = `katanos.readingGoal.${user.id}`;
  const [readingGoal, setReadingGoal] = useState<number>(() => {
    const stored = localStorage.getItem(readingGoalKey);
    return stored ? parseInt(stored) : 0;
  });
  const [showGoalInput, setShowGoalInput] = useState(false);
  const [goalInputValue, setGoalInputValue] = useState('');

  // Save reading goal
  useEffect(() => {
    if (readingGoal > 0) {
      localStorage.setItem(readingGoalKey, readingGoal.toString());
    }
  }, [readingGoal, readingGoalKey]);

  // Stats with useMemo
  const stats = useMemo(() => {
    const readBooks = books.filter(b => b.status === 'read');
    const booksThisYear = readBooks.filter(book=>countsTowardGoal(book, today));
    const totalPages = readBooks.reduce((sum, b) => sum + (b.pageCount || 0), 0);
    const ratedBooks = readBooks.filter(b => b.rating);
    const avgRating = ratedBooks.length > 0
      ? (ratedBooks.reduce((sum, b) => sum + (b.rating || 0), 0) / ratedBooks.length).toFixed(1)
      : '-';

    const booksWithDuration = readBooks.filter(b => b.startedAt && b.finishedAt);
    let avgDays = '-';
    if (booksWithDuration.length > 0) {
      const totalDays = booksWithDuration.reduce((sum, b) => {
        const start = new Date(b.startedAt!);
        const end = new Date(b.finishedAt!);
        return sum + Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      }, 0);
      avgDays = Math.round(totalDays / booksWithDuration.length).toString();
    }

    return {
      total: books.length,
      read: readBooks.length,
      toread: books.filter(b => b.status === 'toread').length,
      tobuy: books.filter(b => b.status === 'tobuy').length,
      booksThisYear: booksThisYear.length,
      totalPages,
      avgRating,
      avgDays
    };
  }, [books,today]);

  // Export CSV
  const exportCSV = () => {
    const headers = ['Title', 'Author', 'Status', 'Rating', 'Pages', 'Added', 'Started', 'Finished', 'Notes'];
    const rows = books.map(b => [
      `"${b.title.replace(/"/g, '""')}"`,
      `"${b.author.replace(/"/g, '""')}"`,
      b.status,
      b.rating || '',
      b.pageCount || '',
      b.addedAt?.split('T')[0] || '',
      b.startedAt?.split('T')[0] || '',
      b.finishedAt?.split('T')[0] || '',
      `"${(b.notes || '').replace(/"/g, '""')}"`
    ].join(','));

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bookshelf_${localDateKey()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    loadBooks();
  }, [user.id]);



  useRecordNavigation('bookshelf', async target => {
    if (!target.recordId) return;
    const book = (await db.books.list(user.id)).find(row=>row.id===target.recordId);
    if (!book) throw new Error('该书目已不存在，请重新搜索。');
    resetFilters(); setActiveTab(book.status); setSelectedBook(book);
  });

  const loadBooks = async () => {
    const userBooks = await db.books.list(user.id);
    setBooks(userBooks);
  };

  const saveBook = async (draft: Omit<Book,'id'|'userId'|'addedAt'>, confirmedIds:string[]) => {
    // Reread before writing so a book added elsewhere while the form was open
    // also requires explicit acknowledgement as a separate edition.
    await persist(async () => {
      const current = await db.books.list(user.id);
      if (matchingBooks(current,user.id,draft).some(book=>!confirmedIds.includes(book.id))) {
        setBooks(current);
        return;
      }
      const added = await db.books.add({...draft, userId:user.id, addedAt:new Date().toISOString()});
      setBooks([...current,added]);
      resetFilters();
      setActiveTab(added.status);
      setIsSearchOpen(false);
      window.dispatchEvent(new CustomEvent('katanos:notify', {
        detail:{title:t('success',lang),message:t('bookAdded',lang),type:'success'}
      }));
    });
  };

  const handleDeleteBook = async (id: string) => {
    if (!await persist(() => db.books.delete(id))) return;
    await loadBooks();
    setSelectedBook(null);
    setShowDeleteConfirm(false);
  };

  const handleMoveBook = async (book: Book, status: Book['status'], choice?:FinishSelection) => {
    const changes:Partial<Book> = {status};
    if (status==='read') {
      if (!choice) return;
      const result = finishDate(choice, today, book.startedAt);
      if (result.error) return;
      changes.finishedAt = result.day;
    }
    if (!await persist(() => db.books.update(book.id, changes))) return;
    await loadBooks();
    setFinishEdit(null);
    setActiveTab(status);
    setSelectedBook(null);
  };

  const handleRateBook = async (book: Book, rating: number) => {
    if (!await persist(() => db.books.update(book.id, { rating }))) return;
    setSelectedBook(prev => prev?.id === book.id ? { ...prev, rating } : prev);
    await loadBooks();
  };

  // Update book notes
  const handleUpdateNotes = async (book: Book, notes: string) => {
    noteDrafts.current.set(book.id, notes);
    if (!await persist(flushNoteDrafts)) return;
    await loadBooks();
  };

  const handleStart = async (book: Book, value:string) => {
    if (value && book.finishedAt && value>book.finishedAt.slice(0,10)) {
      window.dispatchEvent(new CustomEvent('katanos:notify', {detail:{title:t('error',lang),
        message:lang==='zh'?'开始日期不能晚于读完日期。':'Start date must not follow finish date.',type:'error'}}));
      return;
    }
    const startedAt = value || undefined;
    if (!await persist(() => db.books.update(book.id, {startedAt}))) return;
    setEditingStartedAt(value);
    setSelectedBook(prev=>prev?.id===book.id ? {...prev,startedAt} : prev);
    await loadBooks();
  };

  // Calculate reading duration in days
  const getReadingDuration = (book: Book): number | null => {
    if (!book.startedAt || !book.finishedAt) return null;
    const start = new Date(book.startedAt);
    const end = new Date(book.finishedAt);
    const diffTime = Math.abs(end.getTime() - start.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays;
  };

  // Drag & Drop handlers for reordering
  const handleDragStart = (e: React.DragEvent, book: Book) => {
    if (activeTab === 'read') return; // No reordering for "read" tab
    handleMouseLeave();
    setDraggingId(book.id);
    setDraggingBook(book);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', book.id);

    // Create custom drag image with actual book cover
    if (dragImageRef.current) {
      e.dataTransfer.setDragImage(dragImageRef.current, 55, 82);
    }
  };

  const handleDragOver = (e: React.DragEvent, bookId: string) => {
    e.preventDefault();
    if (draggingId && draggingId !== bookId) {
      setDragOverId(bookId);
    }
  };

  const handleDragLeave = () => {
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverId(null);
    setDraggingBook(null);
  };

  const handleDrop = async (e: React.DragEvent, targetBook: Book) => {
    e.preventDefault();
    if (!draggingId || draggingId === targetBook.id) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }

    const sameStatusBooks = books
      .filter(b => b.status === activeTab)
      .sort((a, b) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity));

    const draggedBook = sameStatusBooks.find(b => b.id === draggingId);
    if (!draggedBook) return;

    const draggedIndex = sameStatusBooks.findIndex(b => b.id === draggingId);
    const targetIndex = sameStatusBooks.findIndex(b => b.id === targetBook.id);

    // Remove dragged book and insert at target position
    const reordered = [...sameStatusBooks];
    reordered.splice(draggedIndex, 1);
    reordered.splice(targetIndex, 0, draggedBook);

    // One atomic write: a failed reorder cannot leave half the shelf moved.
    const saved = await persist(() => db.books.reorder(user.id, reordered.map(book => book.id)));
    handleDragEnd();
    if (saved) await loadBooks();
  };

  // Initialize editing state when selecting a book
  useEffect(() => {
    if (selectedBook) {
      setEditingNotes(noteDrafts.current.get(selectedBook.id) ?? selectedBook.notes ?? '');
      setEditingStartedAt(selectedBook.startedAt ? selectedBook.startedAt.split('T')[0] : '');
      setFinishEdit(null);
    }
  }, [selectedBook?.id]);

  const needle = searchText(localQuery);
  const filtering = !!needle || filterRating !== null;
  const matches = useMemo(() => books.filter(book =>
    (filterRating === null || (book.rating || 0) >= filterRating) &&
    (!needle || [book.title, book.author, ...(book.categories || [])].some(field => searchText(field).includes(needle)))
  ), [books,needle,filterRating]);
  const filteredBooks = useMemo(() => matches.filter(b => b.status === activeTab)
    .sort((a, b) => {
      // First, respect manual sortOrder for drag & drop (only in tobuy/toread)
      if (activeTab !== 'read' && sortBy === 'addedAt') {
        return (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity);
      }
      // Then apply selected sort
      switch (sortBy) {
        case 'title':
          return a.title.localeCompare(b.title);
        case 'rating':
          return (b.rating || 0) - (a.rating || 0);
        case 'pages':
          return (b.pageCount || 0) - (a.pageCount || 0);
        case 'addedAt':
        default:
          return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
      }
    }), [matches,activeTab,sortBy]);
  const shelfLabel={tobuy:'想买',toread:'待读',read:'已读'}[activeTab];
  const currentBook=selectedBook?.userId===user.id?selectedBook:null;
  useAIContext({id:user.id,key:JSON.stringify([activeTab,localQuery,filterRating,currentBook?.id]),label:'书架 · '+shelfLabel,
    optional:currentBook?{label:'附上当前书名和作者',read:()=>currentBook.title+' · '+currentBook.author}:{
      label:'附上本页书名和作者（最多 20 本）',read:()=>[shelfLabel,...filteredBooks.filter(b=>b.userId===user.id)
        .slice(0,20).map(b=>b.title+' · '+b.author)].join('\n')
    }});

  return (
    <PageAppearanceEditor user={user} page="bookshelf">
    <div className="collection-page shelf-page h-full flex flex-col">
      {/* Header */}
      <div className="collection-heading">
        <div>
          <h1 className="text-3xl font-display font-bold text-white flex items-center gap-3">
            <Library className="text-amber-400" size={32} />
            {t('bookshelfTitle', lang)}
          </h1>
        </div>
        <div className="shelf-actions flex flex-wrap gap-3 items-center">
          <span className="studio-edit-slot" />
          <button
            onClick={() => setIsSearchOpen(true)}
            className="flex items-center gap-2 px-4 py-2 whitespace-nowrap bg-primary hover:bg-indigo-500 text-white rounded-xl font-bold transition-colors shadow-lg shadow-primary/20"
          >
            <Plus size={18} />
            {t('addBook', lang)}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="shelf-navigation">
      <div className="collection-tabs">
        {([
          ['tobuy', 'toBuy', ShoppingCart],
          ['toread', 'toRead', BookOpen],
          ['read', 'read', CheckCircle],
        ] as const).map(([status, label, Icon]) => (
          <button key={status} type="button" aria-pressed={activeTab === status} onClick={() => setActiveTab(status)}>
            <Icon size={15} />
            {t(label, lang)}
            <span className="collection-count">{matches.filter(book => book.status === status).length}</span>
          </button>
        ))}
      </div>
      <LocalSearch label={lang==='zh'?'搜索书架':t('searchBook',lang)}
        placeholder={lang==='zh'?'书名、作者或分类':t('searchBook',lang)}
        value={localQuery} onChange={setLocalQuery} count={matches.length} total={books.length}
        clearLabel={t('clearFilters',lang)} onReset={filtering?resetFilters:undefined}/>
      </div>

      {/* Stats Bar & Controls */}
      <div className="shelf-toolbar">
        {/* Left: Quick Stats */}
        <div className="shelf-stats flex flex-wrap text-xs">
          <div className="flex items-center gap-2">
            <BarChart3 size={14} className="text-amber-400" />
            <span className="text-slate-400">{t('totalBooks', lang)}:</span>
            <span className="text-white font-bold">{stats.total}</span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle size={14} className="text-emerald-400" />
            <span className="text-slate-400">{t('booksThisYear', lang)}:</span>
            <span className="text-white font-bold">{stats.booksThisYear}</span>
          </div>
          <div className="flex items-center gap-2">
            <BookOpen size={14} className="text-indigo-400" />
            <span className="text-slate-400">{t('pagesRead', lang)}:</span>
            <span className="text-white font-bold">{stats.totalPages.toLocaleString()}</span>
          </div>
          <div className="flex items-center gap-2">
            <Star size={14} className="text-yellow-400" />
            <span className="text-slate-400">{t('avgRating', lang)}:</span>
            <span className="text-white font-bold">{stats.avgRating}</span>
          </div>
          <div className="flex items-center gap-2">
            <TrendingUp size={14} className="text-cyan-400" />
            <span className="text-slate-400">{t('avgReadingTime', lang)}:</span>
            <span className="text-white font-bold">{stats.avgDays} {t('daysToRead', lang)}</span>
          </div>
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`p-2 rounded-lg transition-colors ${showFilters ? 'bg-primary text-white' : 'bg-white/10 text-slate-300 hover:text-white'}`}
            aria-expanded={showFilters} data-shelf-filter={filterRating!==null}
            title={t('filters',lang)}
          >
            <ArrowUpDown size={16} />
          </button>
          <button
            onClick={exportCSV}
            className="p-2 rounded-lg bg-white/10 text-slate-300 hover:text-white transition-colors"
            title={t('exportCsvBooks', lang)}
          >
            <Download size={16} />
          </button>
        </div>
      </div>

      {/* Reading Goal */}
      {readingGoal > 0 && (
        <div className="shelf-goal bg-gradient-to-r from-amber-500/10 to-orange-500/10 rounded-xl p-4 border border-amber-500/20">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Target size={16} className="text-amber-400" />
              <span className="text-sm font-bold text-white">{t('readingGoal', lang)}</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">
                {stats.booksThisYear} {t('booksOfGoal', lang)} {readingGoal}
              </span>
              <button
                onClick={() => {
                  setReadingGoal(0);
                  localStorage.removeItem(readingGoalKey);
                }}
                className="text-slate-500 hover:text-red-400 transition-colors"
                title="重置目标"
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <div className="h-2 bg-black/30 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${stats.booksThisYear >= readingGoal ? 'bg-gradient-to-r from-emerald-400 to-green-400' : 'bg-gradient-to-r from-amber-400 to-orange-400'}`}
              style={{ width: `${Math.min(100, (stats.booksThisYear / readingGoal) * 100)}%` }}
            />
          </div>
          {stats.booksThisYear >= readingGoal && (
            <p className="text-xs text-emerald-400 mt-2 font-bold text-center animate-pulse">🎉 {t('goalReached', lang)}</p>
          )}
        </div>
      )}

      {/* Goal Input (if no goal set) */}
      {readingGoal === 0 && (
        <div className="shelf-goal bg-white/5 rounded-xl p-3 border border-white/5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Target size={16} className="text-slate-400" />
            <span className="text-sm text-slate-400">{t('readingGoalDesc', lang)}</span>
          </div>
          {showGoalInput ? (
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={goalInputValue}
                onChange={(e) => setGoalInputValue(e.target.value)}
                placeholder="12"
                className="w-16 bg-slate-900/50 border border-white/10 rounded-lg px-2 py-1 text-sm text-white outline-none focus:border-primary text-center"
                min="1"
                max="100"
              />
              <button
                onClick={() => {
                  const goal = parseInt(goalInputValue);
                  if (goal > 0) {
                    setReadingGoal(goal);
                    setShowGoalInput(false);
                  }
                }}
                className="px-3 py-1 rounded-lg bg-primary text-white text-xs font-bold"
              >
                OK
              </button>
            </div>
          ) : (
            <button
              onClick={() => setShowGoalInput(true)}
              className="px-3 py-1 rounded-lg bg-white/10 text-slate-300 hover:text-white text-xs font-bold transition-colors"
            >
              {t('setGoal', lang)}
            </button>
          )}
        </div>
      )}

      {/* Filters Panel */}
      {showFilters && (
        <div className="shelf-filters bg-white/5 rounded-xl p-4 border border-white/5 flex flex-wrap gap-4 animate-fade-in">
          {/* Sort By */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">{t('sortBy', lang)}:</span>
            <Select
              value={sortBy}
              onChange={(val) => setSortBy(val as 'title' | 'addedAt' | 'rating' | 'pages')}
              options={[
                { value: 'addedAt', label: t('sortDateAdded', lang) },
                { value: 'title', label: t('sortTitle', lang) },
                { value: 'rating', label: t('sortRating', lang) },
                { value: 'pages', label: t('sortPages', lang) },
              ]}
              className="min-w-[140px]"
            />
          </div>

          {/* Filter by Rating */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">{t('filterByRating', lang)}:</span>
            <div className="flex gap-1">
              {[null, 1, 2, 3, 4, 5].map((r) => (
                <button
                  key={r ?? 'all'}
                  aria-pressed={filterRating === r} aria-label={r === null ? t('all', lang) : t('filterByRating', lang) + ' ' + r + '+'}
                  onClick={() => setFilterRating(r)}
                  className={`w-7 h-7 rounded-lg text-xs font-bold transition-colors flex items-center justify-center ${filterRating === r ? 'bg-primary text-white' : 'bg-white/10 text-slate-400 hover:text-white'}`}
                >
                  {r === null ? '★' : `${r}+`}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bookshelf Grid */}
      <div className="shelf-results flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-2">
        {filteredBooks.length === 0 ? (
          <div className="collection-empty h-64 flex flex-col items-center justify-center">
            <Library size={48} className="mb-4 opacity-50" />
            {filtering ? <>
              <p>{lang==='zh'&&matches.length?'当前书架没有匹配项，其他书架有结果':t('noResults', lang)}</p>
              <button className="hk-clear-filter" onClick={resetFilters}>{t('clearFilters', lang)}</button>
            </> : <p>{t('noBooks', lang)}</p>}
          </div>
        ) : (
          <div className="shelf-book-grid">
            {filteredBooks.map((book) => {
              const isDragging = draggingId === book.id;
              const isDragOver = dragOverId === book.id;
              const canDrag = activeTab !== 'read';

              return (
                <button
                  key={book.id}
                  type="button"
                  translate="no" aria-label={[book.title, book.author].filter(Boolean).join(' · ')}
                  draggable={canDrag}
                  onDragStart={(e) => handleDragStart(e, book)}
                  onDragOver={(e) => handleDragOver(e, book.id)}
                  onDragLeave={handleDragLeave}
                  onDragEnd={handleDragEnd}
                  onDrop={(e) => handleDrop(e, book)}
                  onClick={() => !isDragging && setSelectedBook(book)}
                  onMouseMove={handleMouseMove}
                  onMouseLeave={handleMouseLeave}
                  className={`group relative rounded-lg transition-[transform,opacity] duration-200 motion-reduce:transition-none ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                    } ${isDragging ? 'opacity-40 scale-95' : ''} ${isDragOver ? 'scale-105' : ''}`}
                  style={{ perspective: '800px' }}
                >
                  {/* Drop indicator */}
                  {isDragOver && (
                    <div className="absolute -left-2 top-0 bottom-0 w-1 bg-primary rounded-full animate-pulse z-20" />
                  )}

                  {/* Book with 3D Tilt */}
                  <div
                    data-book-cover
                    className={`relative aspect-[2/3] rounded-lg bg-slate-800 border ${isDragOver ? 'border-primary' : 'border-white/10'} overflow-hidden`}
                    style={{
                      transformStyle: 'preserve-3d',
                      transition: reduceMotion ? 'none' : 'transform 200ms var(--ease-out)',
                      transform: 'rotateX(0deg) rotateY(0deg) translateZ(0px) scale(1)',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.3)'
                    }}
                  >
                    <BookCover book={book} />

                    {/* Spine Effect */}
                    <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-r from-white/20 to-transparent pointer-events-none"></div>

                    {/* Hover Shine Effect */}
                    <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"></div>

                    {/* Rating Badge */}
                    {book.rating && (
                      <div className="absolute top-2 right-2 bg-[#181d2b]/95 px-1.5 py-0.5 rounded flex items-center gap-1">
                        <Star size={10} className="text-[#f5cf69] fill-current" />
                        <span className="text-[10px] font-bold text-[#fff]">{book.rating}</span>
                      </div>
                    )}
                  </div>

                  {/* Book Shadow */}
                  <div
                    data-book-shadow
                    className="absolute -bottom-2 left-2 right-2 h-3 bg-black/40 blur-md rounded-full transition-[transform,opacity] duration-100 motion-reduce:transition-none"
                    style={{
                      opacity: 0.3,
                      transform: 'scale(0.95)'
                    }}
                  />
                </button>
              );
            })}
          </div>
        )}

        {/* Hidden drag image - shows actual book cover */}
        <div
          ref={dragImageRef}
          className="fixed -left-[9999px] w-[110px] h-[165px] bg-slate-700 rounded-lg shadow-2xl border-2 border-primary overflow-hidden opacity-80"
        >
          {draggingBook && <BookCover book={draggingBook} />}
        </div>

        {/* Shelf Visuals */}
        {filteredBooks.length > 0 && <div className="shelf-ledge" aria-hidden="true" />}
      </div>

      <ModalPortal onEscape={() => setIsSearchOpen(false)}>
        {isSearchOpen && <React.Fragment key={user.id}><BookEntryForm books={books} userId={user.id} lang={lang} today={today}
          onClose={()=>setIsSearchOpen(false)} onSave={saveBook}
          onOpen={book=>{setIsSearchOpen(false);resetFilters();setActiveTab(book.status);setSelectedBook(book);}}/></React.Fragment>}
      </ModalPortal>
      {/* Book Details Modal */}
      <ModalPortal onEscape={() => showDeleteConfirm ? setShowDeleteConfirm(false) : finishEdit ? setFinishEdit(null) : setSelectedBook(null)}>{selectedBook && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
            <div role="dialog" aria-modal="true" translate="no" aria-label={selectedBook.title} data-hk-modal-focus tabIndex={-1} className="glass-panel p-6 rounded-3xl w-full max-w-lg shadow-2xl animate-scale-in max-h-[90vh] overflow-y-auto custom-scrollbar relative">
              <button
                aria-label={t('vaultInfoClose', lang)} onClick={() => setSelectedBook(null)}
                className="absolute top-4 right-4 text-slate-300 hover:text-white z-10"
              >
                <X size={20} />
              </button>

              <div className="flex flex-col items-center mb-6">
                <div className="relative w-32 h-48 rounded-lg shadow-2xl overflow-hidden mb-4 border border-white/10">
                  <BookCover book={selectedBook} />
                </div>
                <h2 translate="no" className="text-xl font-bold text-white text-center">{selectedBook.title}</h2>
                <p translate="no" className="text-slate-400 text-center">{selectedBook.author}</p>
                {selectedBook.pageCount && (
                  <p className="text-xs text-slate-500 mt-1">{selectedBook.pageCount} {t('pages', lang)}</p>
                )}
              </div>

              <div className="space-y-6">
                {/* Rating */}
                <div className="flex justify-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      aria-label={t('bookRatingLabel', lang) + ' ' + star + ' / 5'} aria-pressed={selectedBook.rating === star}
                      onClick={() => handleRateBook(selectedBook, star)}
                      className={`p-1 transition-transform hover:scale-110 ${(selectedBook.rating || 0) >= star ? 'text-yellow-400 fill-yellow-400' : 'text-slate-600'
                        }`}
                    >
                      <Star size={24} className={(selectedBook.rating || 0) >= star ? 'fill-current' : ''} />
                    </button>
                  ))}
                </div>

                {/* Move Actions */}
                <div>
                  <p className="text-xs text-slate-400 uppercase font-bold mb-2 text-center">{t('moveBook', lang)}</p>
                  <div className="flex gap-2 justify-center">
                    {selectedBook.status !== 'tobuy' && (
                      <button
                        onClick={() => handleMoveBook(selectedBook, 'tobuy')}
                        className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 transition-colors"
                      >
                        {t('toBuy', lang)}
                      </button>
                    )}
                    {selectedBook.status !== 'toread' && (
                      <button
                        onClick={() => handleMoveBook(selectedBook, 'toread')}
                        className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 transition-colors"
                      >
                        {t('toRead', lang)}
                      </button>
                    )}
                    {selectedBook.status !== 'read' && (
                      <button
                        aria-expanded={!!finishEdit}
                        onClick={() => setFinishEdit(finishEdit ? null : finishSelection(selectedBook.finishedAt))}
                        className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 transition-colors"
                      >
                        {t('read', lang)}
                      </button>
                    )}
                  </div>
                </div>

                {/* Reading Timeline */}
                <div className="bg-white/5 rounded-xl p-4 border border-white/5 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-slate-400 uppercase font-bold">
                    <Calendar size={14} />
                    {t('readingDuration', lang)}
                  </div>
                  <div className={selectedBook.status === 'read' && !finishEdit ? 'grid grid-cols-2 gap-3' : ''}>
                    <div>
                      <label className="text-xs text-slate-300 block mb-1">{t('startedReading', lang)}</label>
                      <DatePicker
                        value={editingStartedAt}
                        onChange={value => handleStart(selectedBook,value)}
                        lang={lang}
                        inputClassName="w-full bg-slate-900/50 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white outline-none focus:border-primary"
                      />
                    </div>
                    {selectedBook.status === 'read' && !finishEdit && <div>
                      <p className="text-xs text-slate-300 mb-1">{lang==='zh'?'读完日期':t('finishedReading',lang)}</p>
                      <button type="button" className="w-full flex items-center justify-between bg-slate-900/50 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white"
                        onClick={() => setFinishEdit(!selectedBook.finishedAt ? {mode:'unknown',date:''}:finishSelection(selectedBook.finishedAt))}>
                        {selectedBook.finishedAt?.slice(0,10) || (lang==='zh'?'未知':'Unknown')}
                        <Calendar size={14}/>
                      </button>
                    </div>}
                  </div>
                  {finishEdit && <>
                    <FinishControls value={finishEdit} change={setFinishEdit} lang={lang} today={today} startedAt={selectedBook.startedAt}/>
                    <div className="flex flex-wrap gap-2 justify-end">
                      <button type="button" className="px-3 py-2 rounded-lg text-sm bg-white/10" onClick={()=>setFinishEdit(null)}>{t('cancel',lang)}</button>
                      <button type="button" className="px-3 py-2 rounded-lg text-sm font-bold bg-primary text-white disabled:opacity-50"
                        disabled={!!finishDate(finishEdit,today,selectedBook.startedAt).error}
                        onClick={()=>handleMoveBook(selectedBook,'read',finishEdit)}>
                        {selectedBook.status==='read' ? t('save',lang) : lang==='zh'?'确认已读':'Mark read'}
                      </button>
                    </div>
                  </>}
                  {!finishEdit && getReadingDuration(selectedBook) !== null && (
                    <p className="text-center text-sm text-emerald-400 font-medium">
                      {getReadingDuration(selectedBook)} {t('daysToRead', lang)}
                    </p>
                  )}
                </div>

                {/* Personal Notes */}
                <div className="bg-white/5 rounded-xl p-4 border border-white/5">
                  <label className="text-xs text-slate-400 uppercase font-bold block mb-2">{t('personalNotes', lang)}</label>
                  <textarea
                    value={editingNotes}
                    onChange={(e) => {setEditingNotes(e.target.value);noteDrafts.current.set(selectedBook.id,e.target.value);}}
                    onBlur={() => handleUpdateNotes(selectedBook, editingNotes)}
                    placeholder={t('notesPlaceholder', lang)}
                    rows={3}
                    className="w-full bg-slate-900/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-primary resize-none"
                  />
                </div>

                {/* Description */}
                {selectedBook.description && (
                  <div className="bg-white/5 rounded-xl p-4 border border-white/5">
                    <p className="text-sm text-slate-300 leading-relaxed max-h-40 overflow-y-auto custom-scrollbar">
                      {selectedBook.description.replace(/<[^>]*>/g, '')}
                    </p>
                  </div>
                )}

                {/* Delete */}
                <div className="pt-4 border-t border-white/10 flex justify-center">
                  <button
                    onClick={() => setShowDeleteConfirm(true)}
                    className="flex items-center gap-2 px-4 py-2 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors text-sm font-bold"
                  >
                    <Trash2 size={16} />
                    {t('delete', lang)}
                  </button>
                </div>
              </div>

              {/* Delete Confirmation Overlay */}
              {showDeleteConfirm && (
                <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-md flex flex-col items-center justify-center p-4 animate-fade-in" onClick={() => setShowDeleteConfirm(false)}>
                  <div className="bg-slate-900 border border-white/10 p-6 rounded-3xl shadow-2xl max-w-sm w-full animate-scale-in" onClick={e => e.stopPropagation()}>
                    <h3 className="text-xl font-bold text-white mb-2 text-center">{t('confirmDeleteBook', lang)}</h3>
                    <p className="text-slate-400 text-sm mb-6 text-center">{t('actionCannotBeUndone', lang)}</p>
                    <div className="flex gap-3 justify-center">
                      <button
                        onClick={() => setShowDeleteConfirm(false)}
                        className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-bold transition-colors"
                      >
                        {t('cancel', lang)}
                      </button>
                      <button
                        onClick={() => handleDeleteBook(selectedBook.id)}
                        className="px-4 py-2 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-bold transition-colors shadow-lg shadow-red-500/20"
                      >
                        {t('delete', lang)}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>}</ModalPortal>
    </div>
    </PageAppearanceEditor>
  );
};

export default Bookshelf;
