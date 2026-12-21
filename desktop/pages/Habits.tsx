/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { getTranslationValue } from '../services/translations';
import { weekLabels } from '../services/langlib/navigation';
import {useAIContext} from '../services/aiContext';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import HabitCalendar from '../components/HabitCalendar';
import {LocalSearch, searchText} from './LocalSearch';
import './habit-filters.css';
import {useLocalToday} from '../services/useLocalToday';
import { automaticHabit, automaticHabitDate } from '../services/habits';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { User, Habit } from '../types';
import { db } from '../services/db';
import { focusSearchRecord, useRecordNavigation } from '../services/useRecordNavigation';
import { useTranslation } from '../services/useTranslation';
import { Plus, X, Flame, CalendarCheck, Trophy, Lock, ShieldCheck } from 'lucide-react';
import ChartWrapper from '../components/ChartWrapper';
import ModalPortal from '../components/ModalPortal';
import RequiredInput from '../components/RequiredInput';
import { HabitMedallion, habitRewards, playHabitChime } from '../components/HabitReward';

interface HabitsProps {
    user: User;
}

const COLORS = [
    '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'
];

const ACHIEVEMENTS = habitRewards.map(reward => ({
    id: reward[0], titleKey: reward[0] + '_title', descKey: reward[0] + '_desc', reward
}));

const formatLocalDate = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const parseLocalDate = (dateStr: string) => {
    const [year, month, day] = dateStr.split('-').map(Number);
    return new Date(year, month - 1, day);
};

const habitFilterLabels = {
    zh:['搜索习惯','今日待记录','今日已完成','自动记录'],
    en:['Search habits','Unlogged today','Done today','Automatic'],
    es:['Buscar hábitos','Sin registrar hoy','Completados hoy','Automáticos'],
    fr:['Rechercher une habitude','À noter aujourd’hui','Terminées aujourd’hui','Automatiques'],
    it:['Cerca abitudini','Da registrare oggi','Completate oggi','Automatiche'],
    de:['Gewohnheiten suchen','Heute offen','Heute erledigt','Automatisch'],
};
const Habits: React.FC<HabitsProps> = ({ user }) => {
    const { t } = useTranslation();
    const [habits, setHabits] = useState<Habit[]>([]);
    const [query,setQuery] = useState('');
    const [filter,setFilter] = useState<'all'|'pending'|'done'|'automatic'>('all');
    const resetFilters = () => {setQuery('');setFilter('all');};
    const [showModal, setShowModal] = useState(false);
    const [showAchievements, setShowAchievements] = useState(false);
    const [title, setTitle] = useState('');
    const [titleError, setTitleError] = useState(false);
    const [color, setColor] = useState(COLORS[3]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const prevUnlockedRef = useRef<Set<string>>(new Set());
    const hasSyncedInitialData = useRef(false);

    const todayKey = useLocalToday();
    const today = useMemo(() => parseLocalDate(todayKey), [todayKey]);

    const lang = user.language || 'zh';
    const weekdays = weekLabels(lang);
    const [searchLabel,pendingLabel,doneLabel,automaticLabel] = habitFilterLabels[lang] || habitFilterLabels.en;
    const needle = searchText(query);
    const filtering = filter !== 'all' || !!needle;
    const visibleHabits = useMemo(()=>habits.filter(habit=>{
        if (needle && !searchText(habit.title).includes(needle)) return false;
        if (filter==='pending') return !habit.logs.includes(todayKey) && !habit.skips?.includes(todayKey) && !habit.misses?.includes(todayKey);
        if (filter==='done') return habit.logs.includes(todayKey);
        if (filter==='automatic') return automaticHabit(habit);
        return true;
    }),[habits,needle,filter,todayKey]);
    useAIContext({id:user.id,key:JSON.stringify([filter,needle,todayKey]),label:'习惯 · 当前筛选',
        optional:{label:'附上今日完成进度',read:()=>{
            const own=visibleHabits.filter(h=>h.userId===user.id);
            return todayKey+' 当前筛选共 '+own.length+' 项习惯，已完成 '+own.filter(h=>h.logs.includes(todayKey)).length+' 项，跳过 '+own.filter(h=>h.skips?.includes(todayKey)).length+' 项';
        }}});
    const colorNames = getTranslationValue<string[]>('habitPaletteNames', lang) ?? [];

    useEffect(() => {
        void loadHabits();
        const refresh = () => { void loadHabits(); };
        window.addEventListener('katanos:habits-changed', refresh);
        return () => window.removeEventListener('katanos:habits-changed', refresh);
    }, [user.id, todayKey]);

    React.useLayoutEffect(() => {
        const handleEscape = (event: Event) => {
            let handled = false;
            if (showModal) {
                setShowModal(false);
                handled = true;
            } else if (showAchievements) {
                setShowAchievements(false);
                handled = true;
            }
            if (handled) {
                const custom = event as CustomEvent<{ handled?: boolean }>;
                if (custom.detail) {
                    custom.detail.handled = true;
                }
            }
        };
        window.addEventListener('katanos:escape', handleEscape);
        return () => window.removeEventListener('katanos:escape', handleEscape);
    }, [showModal, showAchievements]);

    useRecordNavigation('habits', target => {
        if (!target.recordId) return;
        if (!habits.some(row=>row.id===target.recordId)) throw new Error('该习惯已不存在，请重新搜索。');
        resetFilters();
        focusSearchRecord('data-habit-id',target.recordId);
    }, !loading);

    const loadHabits = async () => {
        try { setHabits(await db.habits.sync(user.id)); }
        catch { setSaveError('习惯记录读取或保存失败，请重试。'); }
        finally { setLoading(false); }
    };

    const handleAdd = async (e: React.FormEvent) => {
        e.preventDefault();
        const isTitleMissing = !title.trim();
        setTitleError(isTitleMissing);
        if (isTitleMissing) return;

        await saveAction(async () => {
            await db.habits.add({
                userId: user.id,
                title,
                color,
                logs: [],
                skips: [],
                createdAt: new Date().toISOString()
            });

            setTitle('');
            setTitleError(false);
            resetFilters();
            setShowModal(false);
        });
    };

    const saveAction = async (action: () => Promise<unknown>) => {
        if (saving) return;
        setSaving(true); setSaveError('');
        try { await action(); await loadHabits(); }
        catch { setSaveError('保存失败，原记录已保留，请重试。'); }
        finally { setSaving(false); }
    };

    const handleToggle = (habitId: string, dateStr: string) => saveAction(async () => {
        const habit = habits.find(h => h.id === habitId);
        if (!habit) return;

        const isLogged = habit.logs.includes(dateStr);
        const isSkipped = habit.skips?.includes(dateStr);

        if (automaticHabitDate(habit, dateStr)) {
            await db.habits.toggleAutomaticDay(habitId, dateStr);
        } else if (isLogged) {
            // Logged -> Skipped
            await db.habits.toggleSkip(habitId, dateStr);
        } else if (isSkipped) {
            // Skipped -> Empty
            await db.habits.toggleSkip(habitId, dateStr);
        } else {
            // Empty -> Logged
            await db.habits.toggleLog(habitId, dateStr);
            // Play sound
            playHabitChime();
        }
    });

    const deleteHabit = async (id: string) => {
        await saveAction(() => db.habits.delete(id));
    };

    // --- Date & Grid Helpers ---
    const weekDays = useMemo(() => {
        const current = new Date(today);
        const day = current.getDay();
        const diffToMonday = day === 0 ? -6 : 1 - day;

        const monday = new Date(current);
        monday.setDate(current.getDate() + diffToMonday);

        const days = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(monday);
            d.setDate(monday.getDate() + i);
            days.push(d);
        }
        return days;
    }, [today]);

    // --- Stats Logic ---
    const calculateStreak = (logs: string[], skips: string[] = [], misses: string[] = []) => {
        if (misses.includes(todayKey)) return 0;
        let streak = 0;
        const tStr = formatLocalDate(today);
        const yDate = new Date(today); yDate.setDate(yDate.getDate() - 1);
        const yStr = formatLocalDate(yDate);

        // Determine start date: Today if logged/skipped, else Yesterday
        let checkDateStr = (logs.includes(tStr) || skips.includes(tStr)) ? tStr : yStr;

        let daysChecked = 0;
        while (daysChecked < 3650) { // 10 years max safety
            if (logs.includes(checkDateStr)) {
                streak++;
            } else if (!skips.includes(checkDateStr)) {
                // Neither logged nor skipped -> Break
                break;
            }
            // If skipped, just continue to previous day without incrementing streak

            const d = parseLocalDate(checkDateStr);
            d.setDate(d.getDate() - 1);
            checkDateStr = formatLocalDate(d);
            daysChecked++;
        }
        return streak;
    };

    const calculateConsistency = (habit: Habit) => {
        const creationDate = new Date(habit.createdAt); creationDate.setHours(0, 0, 0, 0);
        const msDiff = Date.parse(todayKey) - Date.parse(formatLocalDate(creationDate));
        const daysLife = Math.floor(msDiff / (1000 * 60 * 60 * 24)) + 1;
        if (daysLife <= 0) return 0;

        const validLogs = habit.logs.filter(l => {
            const ld = parseLocalDate(l); ld.setHours(0, 0, 0, 0);
            return ld.getTime() >= creationDate.getTime() && ld.getTime() <= today.getTime();
        });

        return Math.round((validLogs.length / daysLife) * 100);
    };

    // --- Achievement Unlock Logic ---
    const unlockedAchievements = useMemo(() => {
        const unlockedIds = new Set<string>();

        if (habits.length > 0) unlockedIds.add('ach_1');
        if (habits.length >= 3) unlockedIds.add('ach_7');
        if (habits.length >= 5) unlockedIds.add('ach_8');

        habits.forEach(h => {
            const streak = calculateStreak(h.logs, h.skips, h.misses);
            const consistency = calculateConsistency(h);
            const creation = new Date(h.createdAt);
            const ageDays = Math.floor((today.getTime() - creation.getTime()) / (1000 * 60 * 60 * 24));

            if (streak >= 3) unlockedIds.add('ach_2');
            if (streak >= 7) unlockedIds.add('ach_3');
            if (streak >= 14) unlockedIds.add('ach_4');
            if (streak >= 30) unlockedIds.add('ach_5');
            if (streak >= 60) unlockedIds.add('ach_6');

            if (consistency >= 100 && ageDays >= 5) unlockedIds.add('ach_9');
            if (consistency >= 100 && ageDays >= 14) unlockedIds.add('ach_10');

            if (ageDays >= 30) unlockedIds.add('ach_11');
            if (ageDays >= 60) unlockedIds.add('ach_12');
        });

        return unlockedIds;
    }, [habits, today]);

    // Notify on new unlocks
    useEffect(() => {
        if (loading) return;

        const newUnlocked = unlockedAchievements;

        if (!hasSyncedInitialData.current) {
            prevUnlockedRef.current = newUnlocked;
            hasSyncedInitialData.current = true;
            return;
        }

        const prev = prevUnlockedRef.current;

        if (newUnlocked.size > prev.size) {
            newUnlocked.forEach(id => {
                if (!prev.has(id)) {
                    const ach = ACHIEVEMENTS.find(a => a.id === id);
                    if (ach) {
                        window.dispatchEvent(new CustomEvent('katanos:notify', {
                            detail: {
                                title: t('achievementUnlocked', lang),
                                message: t(ach.titleKey, lang),
                                type: 'success'
                            }
                        }));
                    }
                }
            });
        }
        prevUnlockedRef.current = newUnlocked;
    }, [unlockedAchievements, lang, loading]);

    const stats = useMemo(() => {
        if (habits.length === 0) return { perfectDays: 0, globalConsistency: 0, chartData: null };

        let perfectDays = 0;
        for (let i = 0; i < 30; i++) {
            const d = new Date(today); d.setDate(d.getDate() - i);
            const dStr = formatLocalDate(d);
            const activeHabits = habits.filter(h => {
                const c = new Date(h.createdAt); c.setHours(0, 0, 0, 0);
                return c.getTime() <= d.getTime();
            });

            if (activeHabits.length > 0) {
                const allDone = activeHabits.every(h => h.logs.includes(dStr) || h.skips?.includes(dStr));
                if (allDone) perfectDays++;
            }
        }

        const totalCons = habits.reduce((acc, h) => acc + calculateConsistency(h), 0);
        const globalCons = Math.round(totalCons / habits.length);

        const chartLabels = weekDays.map(d => d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : lang === 'it' ? 'it-IT' : 'en-US', { weekday: 'short' }));
        const chartValues = weekDays.map(d => {
            const dStr = formatLocalDate(d);
            return habits.filter(h => {
                const c = new Date(h.createdAt); c.setHours(0, 0, 0, 0);
                const exists = c.getTime() <= d.getTime();
                return exists && (h.logs.includes(dStr) || h.skips?.includes(dStr));
            }).length;
        });

        const chartData = {
            labels: chartLabels,
            datasets: [{
                data: chartValues,
                backgroundColor: '#6366f1',
                borderRadius: 4,
                barThickness: 20
            }]
        };

        return { perfectDays, globalConsistency: globalCons, chartData };
    }, [habits, weekDays, today, lang]);

    return (
        <PageAppearanceEditor user={user} page="habits">
        <div className="habit-page min-h-0 md:h-full md:overflow-hidden flex flex-col">
            <div className="habit-heading flex justify-between items-center">
                <div>
                    <h2 className="text-3xl font-display font-bold">{t('habitsTitle', lang)}</h2>
                    <p className="text-slate-300 text-sm mt-1">{t('habitsSubtitle', lang)}</p>
                </div>
                <div className="habit-filters">
                    <LocalSearch label={searchLabel} clearLabel={t('clearFilters',lang)}
                        count={visibleHabits.length} total={habits.length} value={query} onChange={setQuery}
                        onReset={filtering?resetFilters:undefined}/>
                    <div className="habit-filter-options" role="group" aria-label={t('filters',lang)}>
                        {([['all',t('all',lang)],['pending',pendingLabel],['done',doneLabel],['automatic',automaticLabel]] as const)
                            .map(([key,label])=><button type="button" key={key} aria-pressed={filter===key}
                                onClick={()=>setFilter(key)}>{label}</button>)}
                    </div>
                </div>
                <div className="habit-actions flex flex-wrap items-center gap-3">
                    <span className="studio-edit-slot" />
                    <button
                        onClick={() => setShowAchievements(true)}
                        aria-label={t('collection', lang)}
                        title={t('achievements', lang)}
                        className="bg-slate-800 hover:bg-slate-700 text-white px-4 py-2 rounded-xl flex items-center gap-2 border border-white/5 transition-all group"
                    >
                        <Trophy size={18} className="text-yellow-400 group-hover:scale-110 transition-transform" /> <span className="hidden md:inline">{t('collection', lang)}</span>
                    </button>
                    <button
                        onClick={() => { setShowModal(true); setTitleError(false); }}
                        className="bg-primary hover:bg-indigo-600 text-white px-4 py-2 rounded-xl flex items-center gap-2 shadow-lg shadow-primary/25 transition-all"
                    >
                        <Plus size={18} /> {t('newHabit', lang)}
                    </button>
                </div>
            </div>

            <div className="habit-summary">
                <div><ShieldCheck size={19} className="text-indigo-400" /><strong>{stats.perfectDays}</strong><span>{t('perfectDays', lang)}</span></div>
                <div><CalendarCheck size={19} className="text-emerald-400" /><strong>{habits.length}</strong><span>{t('totalHabits', lang)}</span></div>
                <div><Flame size={19} className="text-orange-400" /><strong>{stats.globalConsistency}%</strong><span>{t('completionRate', lang)}</span></div>
                <div className="habit-week-summary" aria-label="每周概览"><span>本周</span>{weekDays.map((day, i) => {
                    const count = stats.chartData?.datasets[0].data[i] || 0;
                    return <span key={i} title={formatLocalDate(day) + ' · ' + count + ' 项完成或跳过'}><i style={{ height: Math.max(2, count / Math.max(habits.length, 1) * 25) }} /><small>{weekdays[i]}</small></span>;
                })}</div>
            </div>

            {saveError && <p role="alert" className="text-red-300 text-sm">{saveError}</p>}
            <div className="habit-calendar-list custom-scrollbar">
                {visibleHabits.map(habit => <HabitCalendar key={habit.id} habit={habit} today={todayKey}
                    streak={calculateStreak(habit.logs, habit.skips, habit.misses)} consistency={calculateConsistency(habit)} busy={saving}
                    onToggle={date => handleToggle(habit.id, date)}
                    onAutomatic={() => saveAction(() => db.habits.setAutomatic(habit.id, !automaticHabit(habit)))}
                    onDelete={() => deleteHabit(habit.id)} />)}
                {!loading && !visibleHabits.length && filtering && <div className="hk-local-empty">
                    <p>{t('noResults',lang)}</p>
                    <button type="button" onClick={resetFilters}>{t('clearFilters',lang)}</button>
                </div>}
                {!loading && !saveError && !filtering && habits.length === 0 && (
                    <div className="col-span-full flex flex-col items-center justify-center h-64 text-slate-300 border-2 border-dashed border-white/5 rounded-3xl">
                        <p className="mb-4">{t('noHabits', lang)}</p>
                        <button onClick={() => { setShowModal(true); setTitleError(false); }} className="text-indigo-400 hover:text-white underline">{t('newHabit', lang)}</button>
                    </div>
                )}
            </div>

            {/* --- MODALS --- */}

            {/* 1. NEW HABIT MODAL */}
            <ModalPortal>{showModal && <>
                    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
                        <div role="dialog" data-hk-modal-focus tabIndex={-1} aria-modal="true" aria-label={t('newHabit', lang)} className="glass-panel fl-organize-dialog border border-white/10 rounded-3xl w-full max-w-md p-8 shadow-2xl relative max-h-[90vh] overflow-y-auto custom-scrollbar animate-scale-in">
                            <button aria-label={t('vaultInfoClose', lang)} onClick={() => setShowModal(false)} className="absolute top-4 right-4 text-slate-300 hover:text-white"><X size={20} /></button>
                            <h3 className="text-2xl font-bold mb-6 text-white">{t('newHabit', lang)}</h3>
                            <form onSubmit={handleAdd} className="space-y-6">
                                <RequiredInput
                                    value={title}
                                    onChange={setTitle}
                                    error={titleError}
                                    onErrorClear={() => setTitleError(false)}
                                    label={t('habitName', lang)}
                                    labelClassName="text-xs text-slate-300 mb-2 uppercase font-bold"
                                    inputClassName="w-full bg-slate-900 rounded-xl px-4 py-3 text-white outline-none"
                                    normalBorderClassName="border border-slate-700 focus:border-primary"
                                    placeholder={t('habitPlaceholder', lang)}
                                    autoFocus
                                />
                                <div>
                                    <label className="block text-xs text-slate-300 mb-2 uppercase font-bold">{t('colorTheme', lang)}</label>
                                    <div className="flex gap-3 flex-wrap">
                                        {COLORS.map((c, index) => (
                                            <button key={c} type="button" title={colorNames[index]} aria-label={colorNames[index] ?? c} aria-pressed={color === c} onClick={() => setColor(c)} className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-110 ${color === c ? 'border-white scale-110' : 'border-transparent'}`} style={{ backgroundColor: c }}>{color === c && <span className="hk-swatch-check" aria-hidden="true">✓</span>}</button>
                                        ))}
                                    </div>
                                </div>
                                {saveError && <p role="alert" className="text-red-300 text-sm">{saveError}</p>}
                                <button type="submit" disabled={saving} className="w-full bg-primary hover:bg-indigo-600 text-white font-bold py-3.5 rounded-xl transition-all shadow-lg shadow-primary/25 mt-4">{t('save', lang)}</button>
                            </form>
                        </div>
                    </div>
                </>}</ModalPortal>

            {/* 2. ACHIEVEMENTS MODAL */}
            <ModalPortal>{showAchievements && <>
                    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
                        <div role="dialog" data-hk-modal-focus tabIndex={-1} aria-modal="true" aria-label={t('achievements', lang)} className="glass-panel fl-organize-dialog border border-white/10 rounded-3xl w-full max-w-5xl p-5 sm:p-8 shadow-2xl relative overflow-hidden flex flex-col max-h-[90vh] min-h-0">
                            <button aria-label={t('vaultInfoClose', lang)} onClick={() => setShowAchievements(false)} className="absolute top-4 right-4 text-slate-300 hover:text-white z-20"><X size={20} /></button>

                            <div className="mb-6 relative z-10 shrink-0">
                                <h3 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-3">
                                    <Trophy className="text-yellow-400" size={32} />
                                    {t('achievements', lang)}
                                </h3>
                                <p className="text-slate-300 mt-2 text-sm">{unlockedAchievements.size} / {ACHIEVEMENTS.length} {t('unlocked', lang)}</p>
                            </div>

                            <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-4 sm:gap-6 overflow-y-auto custom-scrollbar relative z-10 pb-4 flex-1 min-h-0">
                                {ACHIEVEMENTS.map(ach => {
                                    const isUnlocked = unlockedAchievements.has(ach.id);

                                    return (
                                        <div key={ach.id} className={`relative p-3 sm:p-4 rounded-2xl border transition-all duration-300 group overflow-hidden flex items-center gap-4 ${isUnlocked ? 'bg-white/5 border-indigo-500/30' : 'bg-black/40 border-white/5'}`}>
                                            {/* Glow effect for unlocked */}
                                            {isUnlocked && <div className="absolute -top-10 -right-10 w-24 h-24 bg-indigo-500/20 rounded-full blur-xl group-hover:bg-indigo-500/40 transition-colors"></div>}

                                            {/* The adjacent heading names the achievement. */}
                                            <div className={`w-14 h-14 sm:w-16 sm:h-16 md:w-20 md:h-20 rounded-xl shrink-0 flex items-center justify-center overflow-hidden transition-all duration-500 ${isUnlocked ? 'filter-none opacity-100 scale-110 drop-shadow-[0_0_15px_rgba(255,255,255,0.2)]' : 'grayscale opacity-30 blur-[1px]'}`}>
                                                <HabitMedallion reward={ach.reward} />
                                            </div>

                                            <div className="relative z-10 w-full min-w-0">
                                                <div className="flex flex-col items-start gap-1 mb-1">
                                                    <div className="flex items-center gap-2 w-full flex-wrap">
                                                        <h4 className={`font-bold text-sm sm:text-base ${isUnlocked ? 'text-white' : 'text-slate-500'}`}>{t(ach.titleKey, lang)}</h4>
                                                        {isUnlocked && (
                                                            <span className="shrink-0 text-[10px] font-bold bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded border border-indigo-500/20 uppercase tracking-wider">
                                                                {t('unlocked', lang)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <p className="text-[11px] sm:text-xs text-slate-300 leading-snug line-clamp-2 min-h-[2.5em]">{t(ach.descKey, lang)}</p>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </>}</ModalPortal>
        </div>
        </PageAppearanceEditor>
    );
};

export default Habits;
