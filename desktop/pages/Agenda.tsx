/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import {useLocalToday} from '../services/useLocalToday';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import {localDateKey, calendarDate, followToday, localDateTime} from '../services/localDate';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRecordNavigation } from '../services/useRecordNavigation';
import { User, CalendarEvent } from '../types';
import { db } from '../services/db';
import { RecurrenceType, recurrenceCounts, resolveRecurrence } from '../services/calendarRecurrence';
import { getWeather, getWeatherCodeDescription } from '../services/weather';
import {useAIContext} from '../services/aiContext';
import { useTranslation } from '../services/useTranslation';
import { DEFAULT_CALENDAR_CATEGORY_ID, getCalendarCategoriesForUser, resolveCalendarCategory } from '../services/calendarCategories';
import EmojiGlyph from '../components/EmojiGlyph';
import ModalPortal from '../components/ModalPortal';
import DateTimePicker from '../components/DateTimePicker';
import RequiredInput from '../components/RequiredInput';
import Select from '../components/Select';
import {LocalSearch, searchText} from './LocalSearch';
import './agenda.css';
import {
  Plus, X, ChevronLeft, ChevronRight, MapPin, Clock, AlignLeft, Trash2,
  CloudSun, Filter, CheckCircle2, LayoutGrid, List, Columns, Maximize2,
  Sparkles, Repeat, GripVertical, Edit
} from 'lucide-react';

const publicEdition = true;

interface AgendaProps {
  user: User;
  initialEventId?: string | null;
  onInitialEventHandled?: () => void;
}

type ViewType = 'month' | 'week' | 'day' | 'list';

const eventCardStyle = (categoryColor: string): React.CSSProperties => ({
  backgroundColor: `color-mix(in srgb, ${categoryColor} 8%, var(--hk-panel))`,
  borderLeftColor: categoryColor,
  color: 'var(--hk-text)',
});



// --- Date Helpers ---
const getWeekStart = (date: Date) => {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is sunday
  return new Date(d.setDate(diff));
};

const addDays = (date: Date, days: number) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

const isSameDay = (d1: Date, d2: Date) => {
  return d1.getDate() === d2.getDate() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getFullYear() === d2.getFullYear();
};

const formatTime = (dateStr: string) => {
  return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const Agenda: React.FC<AgendaProps> = ({ user, initialEventId, onInitialEventHandled }) => {
  const { t } = useTranslation();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [view, setView] = useState<ViewType>('month');
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const today = useLocalToday();
  const previousToday = useRef(today);
  useEffect(() => {
    const previous = previousToday.current;
    setCurrentDate(date => calendarDate(followToday(localDateKey(date), previous, today)));
    setSelectedDate(date => calendarDate(followToday(localDateKey(date), previous, today)));
    previousToday.current = today;
  }, [today]);
  const [weatherData, setWeatherData] = useState<Record<string, number>>({});

  // Modal & Selection
  const [showModal, setShowModal] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [query,setQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<Set<string>>(() => {
    const initialLang = user.language || 'zh';
    const initial = getCalendarCategoriesForUser(user, initialLang).map((cat) => cat.id);
    return new Set(initial);
  });

  // AI & Form State

  const [formData, setFormData] = useState({
    title: '',
    location: '',
    start: '',
    end: '',
    description: '',
    type: DEFAULT_CALENDAR_CATEGORY_ID,
    recurrence: 'none' as RecurrenceType,
    count: 1
  });
  const [editScope, setEditScope] = useState<'one' | 'following'>('one');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [legacyUnknown, setLegacyUnknown] = useState(false);
  const [legacyRule, setLegacyRule] = useState(false);
  const [remainingCount, setRemainingCount] = useState(1);
  const [titleError, setTitleError] = useState(false);
  const [startError, setStartError] = useState(false);
  const [endError, setEndError] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const lang = user.language || 'zh';
  // External sites always start at their home page. Never include location text,
  // event titles, or saved coordinates in a request.
  const mapLink = (
    <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer"
      className="text-xs text-[color:var(--hk-accent-ink)] hover:underline">
      {lang==='zh'?'在地图网站手动搜索 ↗':'Search manually on OpenStreetMap ↗'}
    </a>
  );
  const locale = ['zh','en','it','fr','es','de'].includes(lang) ? lang : 'en';
  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    // 1 January 2024 is a Monday, the first column of both calendars.
    return Array.from({length: 7}, (_, i) => format.format(new Date(2024, 0, i + 1)));
  }, [locale]);
  const calendarCategories = useMemo(() => getCalendarCategoriesForUser(user, lang), [user, lang]);
  const calendarCategoryIds = useMemo(() => calendarCategories.map((cat) => cat.id), [calendarCategories]);
  const resetFilters=()=>{setQuery('');setActiveFilters(new Set(calendarCategoryIds));};
  const defaultCategoryId = useMemo(() => {
    return calendarCategories.find((cat) => cat.id !== DEFAULT_CALENDAR_CATEGORY_ID)?.id || DEFAULT_CALENDAR_CATEGORY_ID;
  }, [calendarCategories]);
  const calendarCategoryIdsRef = useRef<string[]>([]);

  useEffect(() => {
    setActiveFilters((prev) => {
      if (!calendarCategoryIds.length) return prev;
      if (prev.size === 0) {
        calendarCategoryIdsRef.current = calendarCategoryIds;
        return new Set(calendarCategoryIds);
      }
      const prevIds = calendarCategoryIdsRef.current;
      const prevHadAll = prevIds.length > 0 && prevIds.every((id) => prev.has(id));
      const next = new Set([...prev].filter((id) => calendarCategoryIds.includes(id)));
      if (prevHadAll) {
        calendarCategoryIds.forEach((id) => next.add(id));
      }
      calendarCategoryIdsRef.current = calendarCategoryIds;
      return next;
    });
  }, [calendarCategoryIds]);

  useEffect(() => {
    if (!calendarCategoryIds.length) return;
    if (!calendarCategoryIds.includes(formData.type)) {
      setFormData((prev) => ({ ...prev, type: defaultCategoryId }));
    }
  }, [calendarCategoryIds, defaultCategoryId, formData.type]);

  useEffect(() => {
    loadEvents();
    if (!publicEdition) void loadWeather();
  }, [user, today]);

  useEffect(() => {
    if (initialEventId && events.length > 0) {
      const event = events.find(e => e.id === initialEventId);
      if (event) {
        resetFilters();
        setSelectedEvent(event);
        setCurrentDate(new Date(event.start));
        setSelectedDate(new Date(event.start));
        onInitialEventHandled?.();
      }
    }
  }, [initialEventId, events, onInitialEventHandled]);

  useRecordNavigation('agenda', async target => {
    if (!target.recordId) return;
    const event = (await db.events.list(user.id)).find(row=>row.id===target.recordId);
    if (!event) throw new Error('该日程已不存在，请重新搜索。');
    resetFilters();
    setSelectedEvent(event); setCurrentDate(new Date(event.start)); setSelectedDate(new Date(event.start));
  });

  const loadWeather = async () => {
    try {
      let lat = 41.9028;
      let lon = 12.4964;
      let cityName = undefined;

      const savedLoc = localStorage.getItem(`katanos_weather_loc_${user.id}`);
      if (savedLoc) {
        const loc = JSON.parse(savedLoc);
        lat = loc.lat;
        lon = loc.lon;
        cityName = loc.label || loc.name;
      }

      const data = await getWeather(lat, lon, cityName, lang);
      const map: Record<string, number> = {};
      data.daily.forEach(d => {
        const dateKey = calendarDate(d.date).toDateString();
        map[dateKey] = d.weatherCode;
      });
      setWeatherData(map);
    } catch (e) {
      console.error("Weather load failed", e);
    }
  };
  const loadEvents = async () => {
    const data = await db.events.list(user.id);
    setEvents(data);
  };

  const handleNavigate = (direction: 'prev' | 'next' | 'today', unit: ViewType = view) => {
    const newDate = new Date(currentDate);
    if (direction === 'today') {
      const now = new Date();
      setCurrentDate(now);
      setSelectedDate(now);
      return;
    }

    const offset = direction === 'next' ? 1 : -1;

    switch (unit) {
      case 'month':
        newDate.setDate(1);
        newDate.setMonth(newDate.getMonth() + offset);
        break;
      case 'week':
        newDate.setDate(newDate.getDate() + (offset * 7));
        break;
      case 'day':
        newDate.setDate(newDate.getDate() + offset);
        break;
      case 'list':
        newDate.setDate(1);
        newDate.setMonth(newDate.getMonth() + offset);
        break;
    }
    setCurrentDate(newDate);
    setSelectedDate(newDate);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    setSaveError('');
    const isTitleMissing = !formData.title.trim();
    const isStartMissing = !formData.start;
    const isEndMissing = !formData.end;
    setTitleError(isTitleMissing);
    setStartError(isStartMissing);
    setEndError(isEndMissing);
    if (isTitleMissing || isStartMissing || isEndMissing) return;

    const category = resolveCalendarCategory(calendarCategories, formData.type);
    const baseEvent = {
      userId: user.id,
      title: formData.title,
      description: formData.description,
      location: formData.location,
      type: category?.id || DEFAULT_CALENDAR_CATEGORY_ID,
      color: category?.color || '#fff'
    };

    if (!Number.isFinite(Date.parse(formData.start)) || !Number.isFinite(Date.parse(formData.end)) || new Date(formData.end) <= new Date(formData.start)) {
      setEndError(true);
      setSaveError(lang === 'zh' ? '结束时间必须晚于开始时间。下午2点请填写14:00；跨日活动请选择次日。' : 'End must be after start. Use 14:00 for 2pm, or choose the next date for overnight events.');
      return;
    }
    if (!Number.isInteger(formData.count) || formData.count < 1 || formData.count > 366) {
      setSaveError(lang === 'zh' ? '重复次数请输入1至366的整数，包含本次。' : 'Enter 1–366 occurrences, including this one.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await db.events.saveSchedule({ event: { ...baseEvent, start: formData.start, end: formData.end }, frequency: formData.recurrence, count: formData.count, editingId, scope: editScope });
      setShowModal(false);
      setEditingId(null);
      await loadEvents();
    } catch {
      setSaveError(lang === 'zh' ? '保存失败，记录未更改。请重试。' : 'Save failed. No changes were saved. Please retry.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleAiCreate=useAIContext({
    id:user.id,task:'agenda',key:['agenda',view,selectedDate.getTime(),currentDate.getTime(),selectedEvent?.id,showModal].join(':'),
    label:'日程 · '+selectedDate.toLocaleDateString(lang),
    onEvent:result=>{
      if(showModal||savingRef.current)throw Error('正在编辑日程');
      setEditingId(null); setEditScope('one'); setSaveError(''); setLegacyRule(false); setLegacyUnknown(false);
      setFormData({
        title: result.title || '',
        location: result.location || '',
        description: result.description || '',
        type: result.type && calendarCategories.some(c => c.id === result.type) ? result.type : defaultCategoryId,
        start: result.start && Number.isFinite(Date.parse(result.start)) ? localDateTime(new Date(result.start)) : '',
        end: result.end && Number.isFinite(Date.parse(result.end)) ? localDateTime(new Date(result.end)) : '',
        recurrence: 'none',
      count: 1
      });
      setTitleError(false);
      setStartError(false);
      setEndError(false);
      setShowModal(true);
    }
  });

  const handleDrop = async (e: React.DragEvent, targetDate: Date, targetHour?: number) => {
    e.preventDefault();
    const eventId = e.dataTransfer.getData("text/plain");
    const event = events.find(ev => ev.id === eventId);
    if (!event) return;

    const oldStart = new Date(event.start);
    const oldEnd = new Date(event.end);
    const duration = oldEnd.getTime() - oldStart.getTime();

    const newStart = new Date(targetDate);
    if (targetHour !== undefined) {
      newStart.setHours(targetHour);
      newStart.setMinutes(oldStart.getMinutes()); // Keep original minutes
    } else {
      // Month view drop - keep original time
      newStart.setHours(oldStart.getHours());
      newStart.setMinutes(oldStart.getMinutes());
    }

    const newEnd = new Date(newStart.getTime() + duration);

    // Adjust for timezone
    const toLocalISO = (d: Date) => {
      const offset = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offset).toISOString().slice(0, 16);
    };

    await db.events.update(eventId, {
      start: toLocalISO(newStart),
      end: toLocalISO(newEnd)
    });
    loadEvents();
  };

  const handleEdit = (event: CalendarEvent) => {
    setEditingId(event.id);
    const rule = resolveRecurrence(event, events);
    setEditScope('one'); setSaveError(''); setLegacyRule(rule.inferred); setLegacyUnknown(!event.recurrence && rule.frequency === 'none');
    setRemainingCount(rule.members.length - rule.members.findIndex(e => e.id === event.id));

    // Adjust for timezone for date-time input
    const toLocalISO = (d: Date) => {
      const offset = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offset).toISOString().slice(0, 16);
    };

    setFormData({
      title: event.title,
      location: event.location || '',
      description: event.description || '',
      type: calendarCategories.some((cat) => cat.id === event.type) ? event.type : DEFAULT_CALENDAR_CATEGORY_ID,
      start: toLocalISO(new Date(event.start)),
      end: toLocalISO(new Date(event.end)),
      recurrence: rule.frequency,
      count: rule.count
    });
    setTitleError(false);
    setStartError(false);
    setEndError(false);

    setSelectedEvent(null);
    setShowModal(true);
  };

  const handleDelete = (id: string) => {
    setDeleteId(id);
  };

  const confirmDelete = async () => {
    if (deleteId) {
      await db.events.delete(deleteId);
      setSelectedEvent(null);
      setDeleteId(null);
      loadEvents();
    }
  };

  const openNewEventModal = (startDate?: Date) => {
    setEditingId(null);
    setEditScope('one'); setSaveError(''); setLegacyRule(false); setLegacyUnknown(false);
    const start = startDate ? new Date(startDate) : new Date();
    if(!startDate) start.setFullYear(selectedDate.getFullYear(),selectedDate.getMonth(),selectedDate.getDate());
    start.setSeconds(0, 0);
    // Round to nearest 30 min
    const minutes = start.getMinutes();
    const remainder = minutes % 30;
    const rounded = minutes - remainder + (remainder >= 15 ? 30 : 0);
    start.setMinutes(start.getHours()===23 && rounded===60 ? 30 : rounded);

    const end = new Date(start);
    end.setHours(end.getHours() + 1);

    // Adjust for timezone for date-time input
    const toLocalISO = (d: Date) => {
      const offset = d.getTimezoneOffset() * 60000;
      return new Date(d.getTime() - offset).toISOString().slice(0, 16);
    };

    setFormData({
      title: '',
      location: '',
      description: '',
      type: activeFilters.size===1 ? [...activeFilters][0] : defaultCategoryId,
      start: toLocalISO(start),
      end: toLocalISO(end),
      recurrence: 'none',
      count: 1
    });
    setTitleError(false);
    setStartError(false);
    setEndError(false);
    setShowModal(true);
  };

  const getEventCategory = (event: CalendarEvent) => {
    return resolveCalendarCategory(calendarCategories, event.type);
  };


  const getEventCategoryColor = (event: CalendarEvent) => {
    return getEventCategory(event)?.color || event.color || '#475569';
  };

  const getEventCategoryLabel = (event: CalendarEvent) => {
    return getEventCategory(event)?.name || event.type;
  };

  const getEventCategoryEmoji = (event: CalendarEvent) => {
    return getEventCategory(event)?.emoji;
  };

  // --- Renderers ---

  const miniMonthOffset = (new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay() + 6) % 7;
  const miniMonthDays = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  // Keep the compact five-week layout, adding the sixth row only when required.
  const miniMonthSlots = Math.max(35, Math.ceil((miniMonthOffset + miniMonthDays) / 7) * 7);
  const filtering = !!query.trim() || activeFilters.size!==calendarCategories.length;
  const orderedEvents=useMemo(()=>events.map(event=>{
    const category=resolveCalendarCategory(calendarCategories,event.type);
    const start=new Date(event.start),end=new Date(event.end);
    return {event,start,end,categoryId:category?.id||DEFAULT_CALENDAR_CATEGORY_ID,
      searchFields:[event.title,event.description,event.location,category?.name].map(searchText)};
  }).sort((a,b)=>a.start.getTime()-b.start.getTime()),[events,calendarCategories]);
  // Group only the visible calendar weeks. Long-running events never allocate one entry
  // per day of their full history. Date arithmetic stays local through DST transitions.
  const {visibleEvents,byDay,categoryCounts,scopeCount,matchingCount}=useMemo(()=>{
    const monthStart=new Date(currentDate.getFullYear(),currentDate.getMonth(),1);
    const first=addDays(monthStart,-miniMonthOffset);
    const last=addDays(first,miniMonthSlots-1);
    const from=view==='day'?currentDate:view==='week'?getWeekStart(currentDate):monthStart;
    const to=view==='day'?currentDate:view==='week'?addDays(from,6):addDays(monthStart,miniMonthDays-1);
    const startKey=localDateKey(from),endKey=localDateKey(to);
    const needle=searchText(query);
    const categoryCounts=new Map<string,number>();
    const byDay=new Map<string,CalendarEvent[]>();
    const visibleEvents:CalendarEvent[]=[];
    let scopeCount=0,matchingCount=0;
    for(const {event,start,end,categoryId:id,searchFields} of orderedEvents){
      if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime()))continue;
      const inView=view==='list'||(localDateKey(start)<=endKey && localDateKey(end)>=startKey);
      if(inView)scopeCount++;
      if(needle && !searchFields.some(value=>value.includes(needle)))continue;
      if(inView)categoryCounts.set(id,(categoryCounts.get(id)||0)+1);
      if(!activeFilters.has(id))continue;
      visibleEvents.push(event);
      if(inView)matchingCount++;
      const day=new Date(start.getFullYear(),start.getMonth(),start.getDate());
      if(day<first)day.setTime(first.getTime());
      for(;day<=last&&day<=end;day.setDate(day.getDate()+1)){
        const key=localDateKey(day);
        if(!byDay.has(key))byDay.set(key,[]);
        byDay.get(key)!.push(event);
      }
    }
    return {visibleEvents,byDay,categoryCounts,scopeCount,matchingCount};
  },[orderedEvents,currentDate,view,activeFilters,query,miniMonthDays,miniMonthOffset,miniMonthSlots]);

  const renderSidebar = () => (
    <div className="agenda-sidebar contents lg:flex lg:w-72 shrink-0 flex-col gap-6 min-h-0 custom-scrollbar">
      {/* Create Button */}
      <div className="agenda-create flex flex-col gap-3">
        <button
          onClick={() => openNewEventModal()}
          className="w-full bg-primary hover:bg-indigo-500 text-white font-bold py-4 rounded-2xl flex items-center justify-center gap-3 shadow-lg shadow-primary/20 transition-all active:scale-95 group"
        >
          <div className="bg-white/20 p-1 rounded-lg group-hover:rotate-90 transition-transform">
            <Plus size={20} />
          </div>
          <span>{t('newEvent', lang)}</span>
        </button>

        {/* AI Create Button */}
        <button type="button" onClick={handleAiCreate} className="w-full bg-white/5 text-white font-semibold py-3 rounded-2xl flex items-center justify-center gap-2 hover:bg-white/10">
          <Sparkles size={17}/> AI 创建日程
        </button>
      </div>

      {/* Mini Calendar */}
      <div className="agenda-mini order-2 lg:order-none hk-page-panel glass-panel p-6 rounded-3xl">
        <div className="flex items-center justify-between mb-4">
          <span className="font-bold text-white capitalize">
            {currentDate.toLocaleString(locale, { month: 'long', year: 'numeric' })}
          </span>
          <div className="flex gap-1">
            <button aria-label={t('previousMonth', lang)} onClick={() => handleNavigate('prev', 'month')} className="p-1 hover:bg-white/10 rounded"><ChevronLeft size={16} /></button>
            <button aria-label={t('nextMonth', lang)} onClick={() => handleNavigate('next', 'month')} className="p-1 hover:bg-white/10 rounded"><ChevronRight size={16} /></button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-xs mb-2 text-slate-300 font-bold">
          {weekdays.map(label => <div key={label}>{label}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-sm">
          {Array.from({ length: miniMonthSlots }).map((_, i) => {
            const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
            const startDay = d.getDay() === 0 ? 6 : d.getDay() - 1;
            const dayNum = i - startDay + 1;
            const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), dayNum);
            const isCurrentMonth = date.getMonth() === currentDate.getMonth();
            const isSelected = isSameDay(date, selectedDate);
            const isToday = localDateKey(date)===today;
            const hasEvents = byDay.has(localDateKey(date));

            return (
              <button
                key={i}
                aria-label={localDateKey(date)}
                aria-pressed={isSelected}
                aria-current={isToday?'date':undefined}
                title={localDateKey(date)}
                onClick={() => { setSelectedDate(date); setCurrentDate(date); }}
                className={`
                  h-8 w-8 rounded-full flex items-center justify-center relative transition-all
                  ${!isCurrentMonth ? 'text-slate-500' : 'text-slate-300'}
                  ${isSelected ? 'bg-primary text-white font-bold shadow-lg shadow-primary/30' : 'hover:bg-white/10'}
                  ${isToday && !isSelected ? 'border border-primary text-primary' : ''}
                `}
              >
                {date.getDate()}
                {hasEvents && !isSelected && <div className="absolute bottom-1 w-1 h-1 bg-indigo-400 rounded-full"></div>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="agenda-filter order-3 lg:order-none hk-page-panel glass-panel p-5 rounded-3xl flex-1 min-h-0 flex flex-col">
        <LocalSearch label={lang==='zh'?'搜索日程':t('search',lang)}
          placeholder={lang==='zh'?'标题、地点或类别':t('search',lang)}
          clearLabel={t('clearFilters',lang)} value={query} onChange={setQuery}
          count={matchingCount} total={scopeCount} onReset={filtering?resetFilters:undefined}/>
        <div className="agenda-filter-title flex-wrap">
          {publicEdition ? <a href="https://worldweather.wmo.int/" target="_blank" rel="noopener noreferrer"
            title={lang==='zh'?'在浏览器中手动选择城市，日程不会发送位置。':'Select a city in your browser. Your location stays private.'}
            className="inline-flex items-center gap-1 text-[color:var(--hk-accent-ink)] hover:underline">
            <CloudSun size={15} aria-hidden="true" />{lang==='zh'?'天气 ↗':'Weather ↗'}
          </a> : <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer"
            className="text-xs hover:underline" title={lang==='zh'?'天气数据来自 Open-Meteo':'Weather by Open-Meteo'}>Open-Meteo ↗</a>}
          <h3><Filter size={14} />{t('filters', lang)}</h3>
          <button type="button" disabled={!filtering} onClick={resetFilters}>{t('all',lang)}</button>
        </div>
        <div className="agenda-category-list flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {calendarCategories.map(cat => {
            const isActive = activeFilters.has(cat.id);
            return (
              <button
                key={cat.id}
                type="button" aria-pressed={isActive} aria-label={cat.name} title={cat.name}
                onClick={() => {
                  const next = new Set(activeFilters);
                  if (next.has(cat.id)) next.delete(cat.id);
                  else next.add(cat.id);
                  setActiveFilters(next);
                }}
                className={`w-full flex items-center justify-between p-3 rounded-xl transition-all border ${isActive ? 'bg-white/5 border-white/10' : 'border-transparent opacity-50 hover:opacity-100'}`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-2 h-8 rounded-full" style={{ backgroundColor: cat.color }}></div>
                  <span className="flex items-center gap-2 text-sm font-medium text-white">
                    {cat.emoji && <EmojiGlyph emoji={cat.emoji} size={18} />}
                    {cat.name}
                  </span>
                </div>
                <span className="agenda-category-count">{categoryCounts.get(cat.id)||0}
                  {isActive && <CheckCircle2 size={16} aria-hidden="true"/>}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  );

  const renderMonthView = () => {
    const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
    const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
    const startDay = firstDayOfMonth === 0 ? 6 : firstDayOfMonth - 1;

    const days = [];
    for (let i = 0; i < startDay; i++) days.push(null);
    for (let i = 1; i <= daysInMonth; i++) days.push(i);

    return (
      <div className="agenda-month h-full overflow-auto custom-scrollbar flex flex-col">
        <div className="grid grid-cols-7 text-center text-xs font-semibold text-[var(--hk-muted)] py-2 border-b border-[var(--hk-line)]">
          {weekdays.map(label => <span key={label}>{label}</span>)}
        </div>
        <div className="agenda-month-grid grid flex-1 grid-cols-7"
          style={{gridTemplateRows:'repeat('+Math.ceil(days.length/7)+', minmax(var(--agenda-day-height), var(--agenda-row-stretch, 1fr)))'}}>
          {days.map((day, idx) => {
            if (!day) return <div key={idx} className="bg-black/10 border-r border-b border-white/5"></div>;

            const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
            const dayEvents=byDay.get(localDateKey(date))||[];

            const isToday = localDateKey(date)===today;
            const isSelected = isSameDay(date, selectedDate);
            const weatherCode = weatherData[date.toDateString()];
            const weatherInfo = weatherCode !== undefined ? getWeatherCodeDescription(weatherCode, lang) : null;

            return (
              <div
                key={idx}
                aria-label={localDateKey(date)}
                aria-current={isToday ? "date" : undefined}
                data-selected={isSelected}
                onClick={() => {setSelectedDate(date);setCurrentDate(date);}}
                onDoubleClick={() => openNewEventModal(date)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, date)}
                className={`
                  relative border-r border-b border-white/5 p-2 transition-all cursor-pointer group flex flex-col gap-1 min-h-[100px]
                  ${isSelected ? 'bg-white/5' : 'hover:bg-white/[0.02]'}
                `}
              >
                <div className="flex justify-between items-start mb-1">
                  <button type="button" className={`
                    text-sm font-bold w-7 h-7 flex items-center justify-center rounded-full transition-colors
                    ${isToday ? 'bg-primary text-white shadow-lg shadow-primary/25' : 'text-slate-300 group-hover:text-white'}
                  `} aria-label={(lang==='zh'?'选择日期 ':t('day',lang)+' ')+localDateKey(date)} aria-pressed={isSelected}>
                    {day}
                  </button>
                  <button type="button" className="agenda-add" title={t('newEvent',lang)}
                    aria-label={t('newEvent',lang)+' '+localDateKey(date)}
                    onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setCurrentDate(date);setSelectedDate(date);openNewEventModal(date);}}>
                    <Plus size={15}/>
                  </button>
                  {weatherInfo && (
                    <span className="text-lg opacity-70" title={weatherInfo.label}>{weatherInfo.icon}</span>
                  )}
                </div>
                <div className="agenda-day-items flex-1 flex flex-col gap-1 overflow-y-auto custom-scrollbar">
                  {dayEvents.slice(0, 4).map(ev => {
                    const categoryColor = getEventCategoryColor(ev);
                    return (
                      <button type="button"
                        key={ev.id}
                        title={formatTime(ev.start)+' · '+ev.title}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", ev.id)}
                        onClick={(e) => { e.stopPropagation(); setSelectedEvent(ev); }}
                        className="w-full text-left text-xs px-2 py-1 rounded-md truncate font-medium text-white shadow-sm border-l-2 hover:brightness-110 transition-all cursor-pointer active:cursor-grabbing"
                        style={eventCardStyle(categoryColor)}
                      >
                        {ev.title}
                      </button>
                    )
                  })}
                  {dayEvents.length > 4 && (
                    <button type="button" className="agenda-day-more"
                      onClick={e=>{e.stopPropagation();setCurrentDate(date);setSelectedDate(date);setView('day');}}>
                      + {dayEvents.length - 4} {lang==='zh'?'更多':t('day',lang)}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderWeekView = () => {
    const weekStart = getWeekStart(currentDate);
    const weekDays = Array.from({ length: 7 }).map((_, i) => addDays(weekStart, i));
    const hours = Array.from({ length: 24 }).map((_, i) => i);

    return (
      <div className="flex-1 flex flex-col h-full overflow-hidden">
        <div className="flex-1 overflow-y-auto custom-scrollbar relative">
          {/* Header */}
          <div className="grid grid-cols-8 border-b border-white/5 bg-[var(--app-overlay)] backdrop-blur shrink-0 sticky top-0 z-30">
            <div className="p-4 border-r border-white/5"></div>
            {weekDays.map((d, i) => {
              const isToday = localDateKey(d)===today;
              return (
                <button key={i} type="button" className="agenda-week-date p-3 text-center border-r border-white/5"
                  aria-current={isToday?'date':undefined} aria-pressed={isSameDay(d,selectedDate)}
                  onClick={()=>{setCurrentDate(d);setSelectedDate(d);setView('day');}}>
                  <div className={`text-xs font-bold uppercase mb-1 ${isToday ? 'text-primary' : 'text-slate-300'}`}>
                    {d.toLocaleDateString(locale, { weekday: 'short' })}
                  </div>
                  <div className={`text-xl font-display font-bold ${isToday ? 'text-white' : 'text-slate-300'}`}>
                    {d.getDate()}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Grid */}
          <div className="grid grid-cols-8 relative min-h-[1440px]"> {/* 60px per hour */}
            {/* Time Column */}
            <div className="border-r border-white/5 bg-black/10">
              {hours.map(h => (
                <div key={h} className="h-[60px] border-b border-white/5 text-xs text-slate-300 p-2 text-right font-mono">
                  {h}:00
                </div>
              ))}
            </div>

            {/* Days Columns */}
            {weekDays.map((day, dayIdx) => {
              const dayEvents = byDay.get(localDateKey(day)) || [];
              const weatherCode = weatherData[day.toDateString()];
              const weatherInfo = weatherCode !== undefined ? getWeatherCodeDescription(weatherCode, lang) : null;

              return (
                <div key={dayIdx} className="relative border-r border-white/5 bg-black/5 group hover:bg-white/[0.02] transition-colors">
                  {/* Weather Header in Week View */}
                  <div className="absolute top-0 left-0 right-0 h-8 flex justify-center items-center pointer-events-none opacity-50">
                    {weatherInfo && <span title={weatherInfo.label}>{weatherInfo.icon}</span>}
                  </div>

                  {/* Hour Lines */}
                  {hours.map(h => (
                    <div
                      key={h}
                      className="h-[60px] border-b border-white/5"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleDrop(e, day, h)}
                      onDoubleClick={() => {
                        const newDate = new Date(day);
                        newDate.setHours(h);
                        openNewEventModal(newDate);
                      }}
                    ></div>
                  ))}

                  {/* Events */}
                  {dayEvents.map(ev => {
                    const evStart = new Date(ev.start);
                    const evEnd = new Date(ev.end);
                    const categoryColor = getEventCategoryColor(ev);

                    // Calculate start/end for this specific day column
                    const dayStart = new Date(day); dayStart.setHours(0, 0, 0, 0);
                    const dayEnd = new Date(day); dayEnd.setHours(23, 59, 59, 999);

                    const effectiveStart = evStart < dayStart ? dayStart : evStart;
                    const effectiveEnd = evEnd > dayEnd ? dayEnd : evEnd;

                    const startMinutes = effectiveStart.getHours() * 60 + effectiveStart.getMinutes();
                    const duration = (effectiveEnd.getTime() - effectiveStart.getTime()) / (1000 * 60);

                    return (
                      <button type="button"
                        key={ev.id}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", ev.id)}
                        onClick={(e) => { e.stopPropagation(); setSelectedEvent(ev); }}
                        title={formatTime(ev.start)+' – '+formatTime(ev.end)+' · '+ev.title}
                        data-agenda-block={duration < 48 ? 'title' : 'time'}
                        className="text-left absolute left-1 right-1 rounded-lg p-2 text-xs border-l-4 shadow-lg cursor-pointer hover:brightness-110 hover:z-10 transition-all overflow-hidden active:cursor-grabbing"
                        style={{
                          top: `${startMinutes}px`,
                          height: `${Math.max(duration, 30)}px`, // Min height 30px
                          ...eventCardStyle(categoryColor)
                        }}
                      >
                        <div className="font-bold truncate flex items-center gap-1">
                          {ev.title}
                        </div>
                        <div className="text-xs text-[color:var(--hk-muted)] truncate">
                          {evStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - {evEnd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </button>
                    );
                  })}

                  {/* Current Time Indicator */}
                  {isSameDay(day, new Date()) && (
                    <div
                      className="absolute left-0 right-0 border-t-2 border-red-500 z-20 pointer-events-none flex items-center"
                      style={{ top: `${new Date().getHours() * 60 + new Date().getMinutes()}px` }}
                    >
                      <div className="w-2 h-2 bg-red-500 rounded-full -ml-1"></div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderDayView = () => {
    const hours = Array.from({ length: 24 }).map((_, i) => i);
    const day = currentDate;
    const weatherCode = weatherData[day.toDateString()];
    const weatherInfo = weatherCode !== undefined ? getWeatherCodeDescription(weatherCode, lang) : null;

    return (
      <div className="flex-1 flex flex-col h-full overflow-hidden">
        <div className="flex-1 overflow-y-auto custom-scrollbar relative">
          {/* Header */}
          <div className="grid grid-cols-[60px_1fr] border-b border-white/5 bg-[var(--app-overlay)] backdrop-blur shrink-0 sticky top-0 z-30">
            <div className="p-4 border-r border-white/5"></div>
            <div className="p-3 text-center border-r border-white/5 bg-white/5 flex items-center justify-center gap-4">
              <div>
                <div className="text-xs font-bold uppercase mb-1 text-primary">
                  {day.toLocaleDateString(locale, { weekday: 'long' })}
                </div>
                <div className="text-xl font-display font-bold text-white">
                  {day.getDate()} {day.toLocaleDateString(locale, { month: 'long' })}
                </div>
              </div>
            </div>
          </div>

          {/* Grid */}
          <div className="grid grid-cols-[60px_1fr] relative min-h-[1440px]">
            {/* Time Column */}
            <div className="border-r border-white/5 bg-black/10">
              {hours.map(h => (
                <div key={h} className="h-[60px] border-b border-white/5 text-xs text-slate-300 p-2 text-right font-mono">
                  {h}:00
                </div>
              ))}
            </div>

            {/* Day Column */}
            <div className="relative border-r border-white/5 bg-black/5 group hover:bg-white/[0.02] transition-colors">
              {/* Hour Lines */}
              {hours.map(h => (
                <div
                  key={h}
                  className="h-[60px] border-b border-white/5"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDrop(e, day, h)}
                  onDoubleClick={() => {
                    const newDate = new Date(day);
                    newDate.setHours(h);
                    openNewEventModal(newDate);
                  }}
                ></div>
              ))}

              {/* Events */}
              {(byDay.get(localDateKey(day))||[]).map(ev => {
                const evStart = new Date(ev.start);
                const evEnd = new Date(ev.end);
                const categoryColor = getEventCategoryColor(ev);

                const dayStart = new Date(day); dayStart.setHours(0, 0, 0, 0);
                const dayEnd = new Date(day); dayEnd.setHours(23, 59, 59, 999);

                const effectiveStart = evStart < dayStart ? dayStart : evStart;
                const effectiveEnd = evEnd > dayEnd ? dayEnd : evEnd;

                const startMinutes = effectiveStart.getHours() * 60 + effectiveStart.getMinutes();
                const duration = (effectiveEnd.getTime() - effectiveStart.getTime()) / (1000 * 60);

                return (
                  <button type="button"
                    key={ev.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", ev.id)}
                    onClick={(e) => { e.stopPropagation(); setSelectedEvent(ev); }}
                    title={formatTime(ev.start)+' – '+formatTime(ev.end)+' · '+ev.title}
                    data-agenda-block={duration < 50 ? 'title' : duration < 74 ? 'time' : duration < 98 ? 'description' : 'full'}
                    className="text-left absolute left-2 right-2 rounded-lg p-3 text-sm border-l-4 shadow-lg cursor-pointer hover:brightness-110 hover:z-10 transition-all overflow-hidden active:cursor-grabbing"
                    style={{
                      top: `${startMinutes}px`,
                      height: `${Math.max(duration, 30)}px`,
                      ...eventCardStyle(categoryColor)
                    }}
                  >
                    <div className="font-bold truncate flex items-center gap-2">
                      <GripVertical size={14} className="opacity-50" />
                      {ev.title}
                    </div>
                    <div className="text-xs text-[color:var(--hk-muted)] truncate pl-5">
                      {evStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - {evEnd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    {ev.description && <div className="text-xs text-[color:var(--hk-muted)] mt-1 line-clamp-1 pl-5">{ev.description}</div>}
                    {ev.location && <div className="text-xs text-[color:var(--hk-muted)] mt-1 flex items-center gap-1 pl-5"><MapPin size={10} /> {ev.location}</div>}
                  </button>
                );
              })}

              {/* Current Time Indicator */}
              {isSameDay(day, new Date()) && (
                <div
                  className="absolute left-0 right-0 border-t-2 border-red-500 z-20 pointer-events-none flex items-center"
                  style={{ top: `${new Date().getHours() * 60 + new Date().getMinutes()}px` }}
                >
                  <div className="w-2 h-2 bg-red-500 rounded-full -ml-1"></div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderListView = () => {
    const sortedEvents = visibleEvents;

    // Group by month
    const grouped: Record<string, CalendarEvent[]> = {};
    sortedEvents.forEach(ev => {
      const key = new Date(ev.start).toLocaleString(locale, { month: 'long', year: 'numeric' });
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(ev);
    });

    return (
      <div className="agenda-list h-full overflow-y-auto custom-scrollbar p-8 space-y-8">
        {Object.entries(grouped).map(([month, monthEvents]) => (
          <div key={month}>
            <h3 className="text-xl font-display font-bold text-slate-300 mb-4 sticky top-0 bg-[var(--app-overlay)] backdrop-blur py-2 z-10 capitalize">{month}</h3>
            <div className="space-y-3">
              {monthEvents.map(ev => {
                const categoryColor = getEventCategoryColor(ev);
                const categoryLabel = getEventCategoryLabel(ev);
                const categoryEmoji = getEventCategoryEmoji(ev);
                return (
                  <button type="button"
                    key={ev.id}
                    onClick={() => setSelectedEvent(ev)}
                    className="agenda-list-row w-full text-left flex items-center gap-4 p-4 bg-white/5 hover:bg-white/10 rounded-2xl border border-white/5 cursor-pointer transition-all group"
                  >
                    <div className="flex flex-col items-center justify-center w-16 h-16 bg-slate-900 rounded-xl border border-white/10 shrink-0">
                      <span className="text-xs font-bold text-slate-300 uppercase">{new Date(ev.start).toLocaleString(locale, { weekday: 'short' })}</span>
                      <span className="text-xl font-bold text-white">{new Date(ev.start).getDate()}</span>
                    </div>

                    <div className="w-1 h-12 rounded-full" style={{ backgroundColor: categoryColor }}></div>

                    <div className="flex-1 min-w-0">
                      <h4 className="font-bold text-lg text-white truncate group-hover:text-primary transition-colors">{ev.title}</h4>
                      <div className="flex items-center gap-3 text-sm text-slate-300">
                        <span className="flex items-center gap-1"><Clock size={14} /> {formatTime(ev.start)} - {formatTime(ev.end)}</span>
                        {ev.location && <span className="flex items-center gap-1 truncate"><MapPin size={14} /> {ev.location}</span>}
                      </div>
                    </div>

                    <div className="px-3 py-1 rounded-lg bg-white/5 text-xs font-medium text-slate-300 border border-white/5">
                      <span className="flex items-center gap-2">
                        {categoryEmoji && <EmojiGlyph emoji={categoryEmoji} size={16} />}
                        {categoryLabel}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        {sortedEvents.length === 0 && (
          <div className="hk-local-empty">
            <List size={48} />
            <p>{t(filtering?'noResults':'noEvents', lang)}</p>
            {filtering && <button type="button" onClick={resetFilters}>{t('clearFilters',lang)}</button>}
          </div>
        )}
      </div>
    );
  };

  const selectedCategory = resolveCalendarCategory(calendarCategories, formData.type);
  const selectedCategoryEmoji = selectedCategory?.emoji;

  return (
    <PageAppearanceEditor user={user} page="agenda">
    <div className="agenda-page min-h-0 lg:h-full lg:overflow-hidden flex flex-col lg:flex-row gap-6">
      {/* Sidebar */}
      {renderSidebar()}

      {/* Main Content */}
      <div className="agenda-calendar-workspace order-1 lg:order-none hk-page-panel min-w-0 lg:flex-1 glass-panel rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="agenda-period p-6 border-b border-white/5 flex flex-col sm:flex-row sm:flex-wrap items-center justify-between gap-4 bg-black/10">
          <div className="flex flex-wrap items-center gap-4 min-w-0">
            <h2 lang={lang} className="text-3xl font-display font-bold capitalize text-[var(--hk-text)]">
              {view === 'week'
                ? `${t('week', lang) || 'Week'} ${getWeekStart(currentDate).getDate()} - ${addDays(getWeekStart(currentDate), 6).getDate()}`
                : view === 'day'
                  ? currentDate.toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric' })
                  : currentDate.toLocaleString(locale, { month: 'long', year: 'numeric' })
              }
            </h2>
            <div className="agenda-period-navigation flex shrink-0 bg-black/20 rounded-xl p-1 border border-white/5">
              <button aria-label={t('previousPeriod', lang)} onClick={() => handleNavigate('prev')} className="p-2 hover:bg-white/10 rounded-lg text-slate-300 hover:text-white transition-colors"><ChevronLeft size={20} /></button>
              <button onClick={() => handleNavigate('today')} className="px-3 py-1 whitespace-nowrap hover:bg-white/10 rounded-lg text-xs font-bold text-indigo-300 uppercase tracking-wider transition-colors">{t('today', lang)}</button>
              <button aria-label={t('nextPeriod', lang)} onClick={() => handleNavigate('next')} className="p-2 hover:bg-white/10 rounded-lg text-slate-300 hover:text-white transition-colors"><ChevronRight size={20} /></button>
            </div>
            <span className="studio-edit-slot" />
          </div>

          <div className="agenda-switch-views flex shrink-0 bg-black/20 rounded-xl p-1 border border-white/5">
            {[
              { id: 'month', icon: LayoutGrid, label: t('month_view', lang) },
              { id: 'week', icon: Columns, label: t('week', lang) },
              { id: 'day', icon: Maximize2, label: t('day', lang) },
              { id: 'list', icon: List, label: t('list', lang) },
            ].map(v => (
              <button
                key={v.id}
                aria-label={v.label} aria-pressed={view === v.id}
                onClick={() => setView(v.id as ViewType)}
                className={`
                  flex items-center gap-2 px-4 py-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all
                  ${view === v.id ? 'bg-primary text-white shadow-lg' : 'text-slate-300 hover:text-white hover:bg-white/5'}
                `}
              >
                <v.icon size={16} />
                <span className="hidden sm:inline">{v.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* View Content */}
        {view!=='list' && filtering && !matchingCount && <div role="status" className="agenda-no-results">
          {t('noResults',lang)}<button type="button" onClick={resetFilters}>{t('clearFilters',lang)}</button>
        </div>}
        <div className="agenda-view flex-1 overflow-hidden relative bg-black/10">
          {view === 'month' && renderMonthView()}
          {view === 'week' && renderWeekView()}
          {view === 'day' && renderDayView()}
          {view === 'list' && renderListView()}
        </div>
      </div>

      {/* --- CREATE MODAL --- */}
      <ModalPortal onEscape={() => { if (!saving) setShowModal(false); }}>{showModal && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
            <div role="dialog" aria-modal="true" aria-labelledby="agenda-editor-title" data-hk-modal-focus tabIndex={-1} className="glass-panel fl-organize-dialog p-8 rounded-3xl w-full max-w-lg shadow-2xl animate-scale-in max-h-[90vh] overflow-y-auto custom-scrollbar relative">
              <button aria-label="关闭活动编辑" disabled={saving} onClick={() => setShowModal(false)} className="absolute top-6 right-6 text-slate-300 hover:text-white"><X size={24} /></button>

              <h3 id="agenda-editor-title" className="text-2xl font-display font-bold mb-6">{editingId ? (lang === 'zh' ? '编辑活动' : 'Edit event') : t('newEvent', lang)}</h3>

              <form onSubmit={handleSave} className="space-y-5">
                <RequiredInput
                  value={formData.title}
                  onChange={(value) => setFormData({ ...formData, title: value })}
                  error={titleError}
                  onErrorClear={() => setTitleError(false)}
                  label={t('title', lang)}
                  labelClassName="text-xs font-bold text-slate-300 uppercase tracking-wider mb-2"
                  inputClassName="w-full bg-black/20 hover:bg-black/30 focus:bg-black/40 rounded-xl px-4 py-3 text-slate-100 placeholder:text-slate-400 outline-none focus:border-primary transition-all"
                  placeholder="会议…"
                  autoFocus
                />

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                      {t('startDate', lang)} <span className="text-red-400">*</span>
                    </label>
                    <DateTimePicker
                      value={formData.start}
                      onChange={(value) => {
                        setFormData({ ...formData, start: value });
                        if (startError && value) setStartError(false);
                      }}
                      lang={lang}
                      placeholder={t('startDate', lang)}
                      allowClear={false}
                      inputClassName={`w-full bg-black/20 hover:bg-black/30 focus:bg-black/40 ${startError ? 'border-2 border-red-500' : 'border border-white/10'} rounded-xl px-3 py-3 text-slate-100 placeholder:text-slate-400 outline-none focus:border-primary transition-all text-sm`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                      {t('endDate', lang)} <span className="text-red-400">*</span>
                    </label>
                    <DateTimePicker
                      value={formData.end}
                      onChange={(value) => {
                        setFormData({ ...formData, end: value });
                        if (endError && value) setEndError(false);
                      }}
                      lang={lang}
                      placeholder={t('endDate', lang)}
                      allowClear={false}
                      inputClassName={`w-full bg-black/20 hover:bg-black/30 focus:bg-black/40 ${endError ? 'border-2 border-red-500' : 'border border-white/10'} rounded-xl px-3 py-3 text-slate-100 placeholder:text-slate-400 outline-none focus:border-primary transition-all text-sm`}
                    />
                  </div>
                </div>

                <div className="relative">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                    <label htmlFor="agenda-location" className="text-xs font-bold text-slate-300 uppercase tracking-wider">{t('location', lang)}</label>
                    {mapLink}
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={formData.location}
                      id="agenda-location" autoComplete="off"
                      onChange={e => setFormData({ ...formData, location: e.target.value })}
                      className="w-full bg-black/20 hover:bg-black/30 focus:bg-black/40 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-slate-100 placeholder:text-slate-400 outline-none focus:border-primary transition-all"
                      placeholder="城市或地址"
                    />
                    <MapPin className="absolute left-3 top-3.5 text-slate-300" size={18} />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">{t('category', lang)}</label>
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row gap-3">
                      <Select
                        value={formData.type}
                        onChange={(val) => setFormData({ ...formData, type: val })}
                        options={calendarCategories.map((cat) => ({ value: cat.id, label: cat.name }))}
                      />
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/5 border border-white/10">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: selectedCategory?.color || '#475569' }}
                        ></span>
                        {selectedCategoryEmoji && <EmojiGlyph emoji={selectedCategoryEmoji} size={16} />}
                        <span className="text-xs text-slate-300">{selectedCategory?.name || formData.type}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">{t('recurrence', lang)}</label>
                  {editingId && <div className="flex gap-4 mb-3 text-xs text-slate-300">
                    <label><input type="radio" name="edit-scope" checked={editScope === 'one'} disabled={saving} onChange={() => { setEditScope('one'); const original = events.find(e => e.id === editingId); if (original) { const rule = resolveRecurrence(original, events); setFormData({ ...formData, recurrence: rule.frequency, count: rule.count }); } }} /> {lang === 'zh' ? '仅本次' : 'Only this event'}</label>
                    <label><input type="radio" name="edit-scope" checked={editScope === 'following'} disabled={saving} onChange={() => { setEditScope('following'); setFormData({ ...formData, count: remainingCount }); }} /> {lang === 'zh' ? '本次及之后' : 'This and following'}</label>
                  </div>}
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'none', label: t('rec_none', lang) },
                      { id: 'daily', label: t('rec_daily', lang) },
                      { id: 'weekly', label: t('rec_weekly', lang) },
                      { id: 'monthly', label: t('rec_monthly', lang) },
                      { id: 'yearly', label: t('rec_yearly', lang) },
                    ].map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={formData.recurrence === opt.id && !(legacyUnknown && editScope === 'one')}
                        disabled={saving || (!!editingId && editScope === 'one')}
                        onClick={() => setFormData({ ...formData, recurrence: opt.id as RecurrenceType, count: recurrenceCounts[opt.id as RecurrenceType] })}
                        className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 ${formData.recurrence === opt.id && !(legacyUnknown && editScope === 'one') ? 'bg-white/10 border-white/20 text-white' : 'border-white/5 text-slate-300 hover:bg-white/5'}`}
                      >
                        <Repeat size={14} className={formData.recurrence === opt.id ? 'text-primary' : ''} />
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {formData.recurrence !== 'none' && <div className="text-xs text-slate-300 space-y-2">
                  <label className="flex items-center gap-3">{lang === 'zh' ? '重复次数（含首次）' : 'Occurrences (including first)'}
                    <input aria-label="重复次数" type="number" min="1" max="366" step="1" value={formData.count} disabled={saving || (!!editingId && editScope === 'one')} onChange={e => setFormData({ ...formData, count: Number(e.target.value) })} className="w-20 bg-black/20 border border-white/10 rounded-lg px-2 py-1" />
                  </label>
                  <p>{lang === 'zh' ? (formData.recurrence === 'daily' ? '每天一次' : formData.recurrence === 'weekly' ? '每周一次' : formData.recurrence === 'monthly' ? '每月一次' : '每年一次') + '，共' + formData.count + '次。' : 'One event per interval; ' + formData.count + ' occurrences in total.'}</p>
                </div>}
                {editingId && <p className="text-xs text-slate-400">{lang === 'zh' ? (legacyRule ? '旧记录：根据已有日期识别重复规则，未改动记录。' : legacyUnknown ? '旧版未保存重复规则，现有记录无法确定原选择。' : '') + (editScope === 'one' ? '仅修改本次；更改重复规则请选择“本次及之后”。' : '将重新安排本次及之后的活动；次数包含本次。') : (editScope === 'one' ? 'Only this occurrence changes. Choose “This and following” to change repetition.' : 'Reschedule this and following events; count includes this event.')}</p>}
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">{t('description', lang)}</label>
                  <textarea
                    value={formData.description}
                    onChange={e => setFormData({ ...formData, description: e.target.value })}
                    className="w-full bg-black/20 hover:bg-black/30 focus:bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-slate-100 placeholder:text-slate-400 outline-none focus:border-primary h-24 resize-none transition-all"
                    placeholder="..."
                  />
                </div>

                <p role="alert" className="text-sm text-red-400">{saveError}</p>
                <button disabled={saving} type="submit" className="w-full bg-primary hover:bg-indigo-500 text-white font-bold py-4 rounded-2xl shadow-lg shadow-primary/20 transition-all active:scale-95 mt-4">
                  {saving ? (lang === 'zh' ? '正在保存…' : 'Saving…') : t('saveEvent', lang)}
                </button>
              </form>
            </div>
          </div>
        </>}</ModalPortal>

      {/* --- DETAIL MODAL --- */}
      <ModalPortal onEscape={() => setSelectedEvent(null)}>{selectedEvent && <>
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-fade-in">
            <div role="dialog" aria-modal="true" aria-label={selectedEvent.title} data-hk-modal-focus tabIndex={-1} className="glass-panel fl-organize-dialog rounded-3xl w-full max-w-2xl shadow-2xl relative overflow-hidden flex flex-col md:flex-row max-h-[90vh] animate-scale-in">
              <button aria-label={t('vaultInfoClose', lang)} onClick={() => setSelectedEvent(null)} className="absolute top-4 right-4 z-20 bg-black/20 p-2 rounded-full text-white hover:bg-white/20 backdrop-blur-sm transition-colors"><X size={20} /></button>

              <div className="p-8 flex-1 overflow-y-auto custom-scrollbar">
                <div className="flex items-center gap-3 mb-6">
                  <div
                    className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider text-white shadow-sm"
                    style={{ backgroundColor: getEventCategoryColor(selectedEvent) }}
                  >
                    <span className="flex items-center gap-2">
                      {getEventCategoryEmoji(selectedEvent) && (
                        <EmojiGlyph emoji={getEventCategoryEmoji(selectedEvent)} size={16} />
                      )}
                      {getEventCategoryLabel(selectedEvent)}
                    </span>
                  </div>
                </div>

                <h2 className="text-4xl font-display font-bold mb-8 leading-tight">{selectedEvent.title}</h2>

                <div className="space-y-6">
                  <div className="flex items-start gap-4 group">
                    <div className="bg-white/5 p-3 rounded-xl text-indigo-400 group-hover:bg-indigo-500/20 transition-colors"><Clock size={20} /></div>
                    <div>
                      <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">{t('time', lang)}</p>
                      {isSameDay(new Date(selectedEvent.start), new Date(selectedEvent.end)) ? (
                        <>
                          <p className="text-white font-medium text-lg">{new Date(selectedEvent.start).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                          <p className="text-slate-300">{formatTime(selectedEvent.start)} - {formatTime(selectedEvent.end)}</p>
                        </>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <p className="text-white font-medium text-lg">
                            {new Date(selectedEvent.start).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          </p>
                          <p className="text-slate-300 text-xs font-bold uppercase">{t('until', lang)}</p>
                          <p className="text-white font-medium text-lg">
                            {new Date(selectedEvent.end).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {selectedEvent.location && (
                    <div className="flex items-start gap-4 group">
                      <div className="bg-white/5 p-3 rounded-xl text-emerald-400 group-hover:bg-emerald-500/20 transition-colors"><MapPin size={20} /></div>
                      <div>
                        <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">{t('location', lang)}</p>
                        <p className="text-white font-medium break-words">{selectedEvent.location}</p>
                        {mapLink}
                      </div>
                    </div>
                  )}

                  {selectedEvent.description && (
                    <div className="flex items-start gap-4 group">
                      <div className="bg-white/5 p-3 rounded-xl text-pink-400 group-hover:bg-pink-500/20 transition-colors"><AlignLeft size={20} /></div>
                      <div>
                        <p className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">{t('description', lang)}</p>
                        <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">{selectedEvent.description}</p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-10 pt-6 border-t border-white/10 flex justify-end gap-3">
                  <button
                    onClick={() => handleEdit(selectedEvent)}
                    className="flex items-center gap-2 text-indigo-400 hover:text-indigo-300 px-4 py-2 rounded-xl hover:bg-indigo-500/10 transition-colors text-sm font-bold"
                  >
                    <Edit size={18} /> {t('edit', lang) || 'Edit'}
                  </button>
                  <button
                    onClick={() => handleDelete(selectedEvent.id)}
                    className="flex items-center gap-2 text-red-400 hover:text-red-300 px-4 py-2 rounded-xl hover:bg-red-500/10 transition-colors text-sm font-bold"
                  >
                    <Trash2 size={18} /> {t('deleteEvent', lang)}
                  </button>
                </div>
              </div>

            </div>
          </div>
        </>}</ModalPortal>

      {/* Delete Confirmation Modal */}
      <ModalPortal onEscape={() => setDeleteId(null)}>{deleteId && <>
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-md animate-fade-in">
            <div role="dialog" aria-modal="true" aria-label={t('confirmDelete', lang)} data-hk-modal-focus tabIndex={-1} className="glass-panel fl-organize-dialog p-6 rounded-2xl shadow-2xl max-w-sm w-full mx-4 animate-scale-in">
              <h3 className="text-lg font-bold text-white mb-2">{t('confirmDelete', lang)}</h3>
              <p className="text-slate-300 text-sm mb-6">{t('deleteItemWarning', lang)}</p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteId(null)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-bold text-sm hover:bg-slate-700 transition-colors"
                >
                  {t('cancel', lang)}
                </button>
                <button
                  onClick={confirmDelete}
                  className="flex-1 py-2.5 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 font-bold text-sm hover:bg-red-500/20 transition-colors"
                >
                  {t('delete', lang)}
                </button>
              </div>
            </div>
          </div>
        </>}</ModalPortal>
    </div>
    </PageAppearanceEditor>
  );
};

export default Agenda;
