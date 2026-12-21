import './layout/bilingual.css';
import AIExportButton from './AIExportButton';
import {DemoBar} from './DemoBar';
import { navigateTo } from '../services/navigation';
/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import WorkspaceHeading from './layout/WorkspaceHeading';
import { workspaceScale } from './layout/workspaceScale';
import DisplayDensityPicker from './DisplayDensityPicker';
import AppIdentitySettings from './AppIdentitySettings';
import { useAppIdentity } from '../services/appIdentity';
import { trackSponsorTime } from '../services/sponsorTiming';
import SponsorDialog from './SponsorDialog';
import { DisplayDensityContext, normalizeDensity } from '../services/displayDensity';
import SettingsSelect from "./SettingsSelect";
import { bankRewardsName, defaultBankRewardsName, financeButtons, buttonPalette, financeButtonStyle } from '../services/financeButtonAppearance';
import {ProtectionSettings,useProtection,useTimersAllowed,readProtectedBackup} from './Protection';
import { Heart, Info, ShieldCheck, PlayCircle as DemoIcon } from 'lucide-react';
import React, { Suspense, lazy, startTransition, useState, useRef, useEffect, useMemo } from 'react';
import { Calendar, CheckSquare, Wallet, Users, Settings, X, Coins, Languages, Camera, Upload, Save, Bell, Menu, Search, RefreshCw, Database, Sparkles, ChevronRight, Timer, Plus, Trash2, Tag, Palette, Puzzle, HardDrive, FolderOpen, Clock, Play, BookOpen, ChevronDown } from 'lucide-react';
import defaultLogo from '../assets/yu/home.svg';
import { useArtwork, useArtworkStartup } from '../services/artwork';
const ArtworkSettings = lazy(() => import('./ArtworkSettings'));
import {version as appVersion} from '../package.json';
import { ModuleNavigation } from './layout/ModuleNavigation';
import { resolveAppBackground } from '../services/appBackground';
import { CalendarCategory, JournalMood, User } from '../types';
import { db } from '../services/db';
import { buildAvatarDataUri } from '../services/avatar';
import { useTranslation } from '../services/useTranslation';
import { getCalendarCategoriesForUser, getDefaultCalendarCategories } from '../services/calendarCategories';
import { setLastProfileLanguage } from '../services/localSettings';
import { applyTheme } from '../services/themes';
import { modulesService } from '../services/modules';
import { backupService, backupScheduler } from '../services/backup';
import { getStorageStatus } from '../services/storage';
import CommandPalette from './CommandPalette';
import SeasonalEffects from './SeasonalEffects';
import FloatingPomodoro from './layout/FloatingPomodoro';
import TimeUsageCard from './layout/TimeUsageCard';
import Select from './Select';
import WindowControls from './WindowControls';
import {useWindowFullscreen} from './layout/useWindowFullscreen';
import {activeWindowEscapeLayer} from './layout/windowEscape';
import ModalPortal from './ModalPortal';
import ColorPicker from './ColorPicker';
import { normalizeCategoryName } from './layout/index';
import './layout/shell.css';
import {AssistantContext, useAssistantHost} from '../services/aiContext';
const AboutHousekeeper = lazy(() => import('./AboutHousekeeper'));
const AIWorkspace = lazy(() => import('./AIWorkspace'));
const AssistantHome = lazy(() => import('./AssistantHome'));
const AppearancePicker = lazy(() => import('./AppearancePicker'));
const StorageUsagePanel = lazy(() => import('./StorageUsagePanel'));
const DriveBackupPanel = lazy(() => import('./DriveBackupPanel'));
const EmojiGlyph = lazy(() => import('./EmojiGlyph'));
const EmojiPicker = lazy(() => import('./EmojiPicker'));
const FinanceCatalogManager = lazy(() => import('./FinanceCatalogManager'));
const DailySettings = lazy(() => import('./DailySettings'));
const GPTSettings = lazy(() => import('./GPTSettings'));
const ModuleSettings = lazy(() => import('./ModuleSettings'));
const UBSettings = lazy(() => import('./ub/UBSettings'));

const settingsSections = [
    ['profile', 'tabProfile', Users], ['personalization', 'tabPersonalization', Palette],
    ['preferences', 'tabPreferences', Settings], ['categories', 'tabCategories', Tag],
    ['modules', 'tabModules', Puzzle], ['backup', 'tabBackup', HardDrive],
    ['ubLedger', 'ubLedger', Wallet], ['system', 'tabSystem', Database],
    ['security','tabSystem',ShieldCheck], ['about','tabSystem',Info],
] as const;

interface LayoutProps {
    children: React.ReactNode;
    user: User | null;
    activePage: string;
    onNavigate: (page: string) => void;
    onUserUpdate: (user: User) => void;
    devModeActive?: boolean;
    devModeEndsAt?: number | null;
}

// Ignore key order and keep unrelated profile updates when saving a settings draft.
function changedSettings(original: User, draft: User): Partial<User> {
    return Object.fromEntries(Object.entries(draft).filter(([key, value]) => {
        const previous = original[key as keyof User];
        // Older profiles implicitly use auto. Returning to it must not dirty the draft.
        if (key === 'showFinancePlanning') return (previous === true) !== (value === true);
        if (key === 'displayDensity') return normalizeDensity(previous) !== normalizeDensity(value);
        if (key === 'bankRewardsName') return bankRewardsName(original) !== bankRewardsName(draft);
        return previous !== value && JSON.stringify(previous) !== JSON.stringify(value);
    }));
}

const Layout: React.FC<LayoutProps> = ({
    children,
    user,
    activePage,
    onNavigate,
    onUserUpdate,
    devModeActive = false,
    devModeEndsAt = null,
}) => {
    const { t } = useTranslation();


    useArtworkStartup();
    const originalAppLogo = useArtwork('app.logo') || defaultLogo;
    const identity = useAppIdentity();
    const appLogo = identity.icon || originalAppLogo;
    const [sponsor, setSponsor] = useState<'automatic'|'manual'|null>(null);
    const closeSponsor = React.useCallback(() => setSponsor(null), []);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);
    const demo = window.katanos?.demoMode===true;
    useEffect(() => {
        if (demo) return;
        document.title = identity.name;
        void window.katanos?.setAppIdentity?.(identity).catch(() => {});
    }, [demo, identity]);
    // Reset only the shared scrollport on ordinary sidebar navigation.
    // Deep links and the finance return route restore their own anchors.
    const sidebarTarget=useRef<string>();
    React.useLayoutEffect(()=>{
        if(demo||sidebarTarget.current===activePage){
            const main=document.getElementById('hk-main-content');
            if(main) main.scrollTop=0;
        }
        sidebarTarget.current=undefined;
    },[demo,activePage]);
    const [launching,setLaunching]=useState(false);
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const [isSidebarWide, setIsSidebarWide] = useState(() => window.innerWidth >= 1280);
    const [isCommandOpen, setIsCommandOpen] = useState(false);

    const {isFullscreen, requestFullscreen} = useWindowFullscreen(user?.id, user?.borderlessFullscreen === true);
    const uiScale = workspaceScale();
    const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(null);

    const [settingsTab, setSettingsTab] = useState<(typeof settingsSections)[number][0]>('profile');
    const settingsBody = useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        if (settingsBody.current) settingsBody.current.scrollTop = 0;
    }, [settingsTab, isSettingsOpen]);
    // Keep the current panel interactive while the selected tab's code is read from disk.
    const selectSettingsTab = (tab: typeof settingsTab) => startTransition(() => setSettingsTab(tab));
    useEffect(()=>{const open=()=>{if(!demo){setIsSettingsOpen(true);setSettingsTab('ubLedger');}};window.addEventListener('katanos:settings-ub',open);return()=>window.removeEventListener('katanos:settings-ub',open);},[]);
    const [newCalendarCategoryName, setNewCalendarCategoryName] = useState('');
    const [newCalendarCategoryColor, setNewCalendarCategoryColor] = useState('#6366f1');
    const [newCalendarCategoryEmoji, setNewCalendarCategoryEmoji] = useState('');
    const [newJournalMoodName, setNewJournalMoodName] = useState('');
    const [newJournalMoodEmoji, setNewJournalMoodEmoji] = useState('');
    const [emojiPickerTarget, setEmojiPickerTarget] = useState<'new' | string | null>(null);
    const [journalEmojiPickerTarget, setJournalEmojiPickerTarget] = useState<'new' | string | null>(null);
    const [backupFolderPath, setBackupFolderPath] = useState<string | null>(null);
    const [backupHistory, setBackupHistory] = useState<{ name: string; mtime: number; size: number }[]>([]);
    const [backupStatus, setBackupStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle');
    const [lastBackupTime, setLastBackupTime] = useState<Date | null>(null);
    const [storageStatus, setStorageStatus] = useState({ ready: false, idbAvailable: false, migrated: false });
    const [isBackupIntervalOpen, setIsBackupIntervalOpen] = useState(false);
    const [restoreBusy, setRestoreBusy] = useState(false);
    const showWindowBar = !isFullscreen;

    const [draftUser, setDraftUser] = useState<User | null>(user);
    const [settingsBase, setSettingsBase] = useState(user);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const savingSettings = useRef(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const restoreFileInputRef = useRef<HTMLInputElement>(null);
    const backupIntervalRef = useRef<HTMLDivElement>(null);
    const originalOpenRef = useRef<typeof window.open | null>(null);

    useEffect(() => {
        // Use the same CSS pixel breakpoint as the sidebar, including desktop zoom.
        if (!window.matchMedia) {
            const handleResize = () => setIsSidebarWide(window.innerWidth >= 1280);
            window.addEventListener('resize',handleResize);
            return () => window.removeEventListener('resize',handleResize);
        }
        const desktop = window.matchMedia('(min-width: 1280px)');
        const update = () => {
            setIsSidebarWide(desktop.matches);
            if (desktop.matches) setIsMobileMenuOpen(false);
        };
        update();
        desktop.addEventListener('change',update);
        return () => desktop.removeEventListener('change',update);
    }, []);

    const displayTheme = isSettingsOpen ? draftUser?.theme : user?.theme;
    React.useLayoutEffect(() => {
        applyTheme(displayTheme);
    }, [displayTheme, isSettingsOpen]);

    useEffect(() => {
        if (!isSettingsOpen) {
            setSettingsBase(user);
            setDraftUser(user);
            setSaveStatus('idle');
        }
    }, [user, isSettingsOpen]);

    useEffect(() => {
        if (!isSettingsOpen) {
            setEmojiPickerTarget(null);
            setJournalEmojiPickerTarget(null);
        }
    }, [isSettingsOpen]);

    useEffect(() => {
        if (!isSettingsOpen || settingsTab !== 'backup') return;
        setStorageStatus(getStorageStatus());
    }, [isSettingsOpen, settingsTab]);





    const timersAllowed=useTimersAllowed();
    // Backup scheduler initialization
    useEffect(() => {
        if (!timersAllowed || !user || !user.backupSettings?.enabled || !user.backupSettings?.folderPath) return;

        // Initialize backup state from user settings
        if (user.backupSettings?.folderPath) {
            setBackupFolderPath(user.backupSettings.folderPath);
        }
        if (user.backupSettings?.lastBackupAt) {
            setLastBackupTime(new Date(user.backupSettings.lastBackupAt));
        }

        // Start backup scheduler
        backupScheduler.start(user.id, user.backupSettings);

        return () => {
            backupScheduler.stop();
        };
    }, [timersAllowed, user?.id, user?.backupSettings?.enabled, user?.backupSettings?.interval, user?.backupSettings?.folderPath, user?.backupSettings?.runOnStartup, user?.backupSettings?.retentionMode, user?.backupSettings?.retentionValue]);

    // Load backup history when backup tab is opened
    useEffect(() => {
        if (!isSettingsOpen || settingsTab !== 'backup') return;
        const currentUser = db.profile.getCurrentUser();
        if (currentUser?.backupSettings?.lastBackupAt) {
            setLastBackupTime(new Date(currentUser.backupSettings.lastBackupAt));
        }
        if (!user?.backupSettings?.folderPath) return;

        let current = true;
        const loadBackupHistory = async () => {
            const history = await backupService.getBackupHistory(user.backupSettings?.folderPath || '');
            if (current) setBackupHistory(history);
        };

        loadBackupHistory();
        return () => { current = false; };
    }, [isSettingsOpen, settingsTab, user?.backupSettings?.folderPath]);

    const profileAvatar = (() => {
        if (!draftUser) return '';
        const avatar = (draftUser.avatar || '').trim();
        if (avatar && !avatar.startsWith('http') && !avatar.includes('ui-avatars.com')) {
            return avatar;
        }
        return buildAvatarDataUri(draftUser.username);
    })();
    const lang = user?.language || 'zh';
    const [switchingLanguage,setSwitchingLanguage]=useState(false);
    const [languageError,setLanguageError]=useState('');
    const toggleLanguage=async()=>{
        if(!user||switchingLanguage||savingSettings.current)return;
        setSwitchingLanguage(true); setLanguageError('');
        try{
            const updated=await db.profile.updateSettings(user.id,{language:lang==='en'?'zh':'en'});
            setLastProfileLanguage(updated.language||'zh');
            acceptPanelSave(updated,['language']);
        }catch{
            setLanguageError(lang==='en'?'Language could not be saved.':'语言切换未保存，请重试。');
        }finally{setSwitchingLanguage(false);}
    };
    const calendarCategories = useMemo(() => {
        if (!draftUser) return [];
        return getCalendarCategoriesForUser(draftUser, lang).filter((cat) => !cat.isDefault);
    }, [draftUser, lang]);
    const journalMoods = useMemo(() => (draftUser?.journalMoods || []), [draftUser]);
    const defaultJournalMoodIds = useMemo(() => new Set(['happy', 'neutral', 'sad', 'stressed', 'energetic']), []);
    const emojiCategoryLabels = useMemo(() => ({
        'Smileys & Emotion': t('emojiCategorySmileys', lang),
        'People & Body': t('emojiCategoryPeople', lang),
        'Animals & Nature': t('emojiCategoryNature', lang),
        'Food & Drink': t('emojiCategoryFood', lang),
        'Travel & Places': t('emojiCategoryTravel', lang),
        'Activities': t('emojiCategoryActivities', lang),
        'Objects': t('emojiCategoryObjects', lang),
        'Symbols': t('emojiCategorySymbols', lang),
        'Flags': t('emojiCategoryFlags', lang),
    }), [lang]);
    const resolvedBackupSettings = useMemo(() => {
        const base = backupService.getDefaultSettings();
        const fromUser = (draftUser?.backupSettings || {}) as typeof base & { maxBackups?: number };
        const legacyMax = typeof fromUser.maxBackups === 'number' ? fromUser.maxBackups : null;
        const retentionValue = Number.isFinite(fromUser.retentionValue)
            ? fromUser.retentionValue
            : (legacyMax ?? base.retentionValue);
        return {
            ...base,
            ...fromUser,
            retentionValue,
        };
    }, [draftUser?.backupSettings]);
    const storageStatusLabel = useMemo(() => {
        if (!storageStatus.ready) return t('storageMigrationPending', lang);
        if (!storageStatus.idbAvailable) return t('storageMigrationUnavailable', lang);
        if (storageStatus.migrated) return t('storageMigrationDone', lang);
        return t('storageMigrationReady', lang);
    }, [storageStatus, lang]);
    const storageStatusDetail = useMemo(() => {
        if (!storageStatus.ready) return t('storageMigrationPendingDesc', lang);
        if (!storageStatus.idbAvailable) return t('storageMigrationUnavailableDesc', lang);
        if (storageStatus.migrated) return t('storageMigrationDoneDesc', lang);
        return t('storageMigrationReadyDesc', lang);
    }, [storageStatus, lang]);
    const backupIntervalOptions = useMemo(() => (['30m', '1h', '6h', '12h', '24h', 'weekly', 'monthly'] as const), []);
    const backupIntervalValue = useMemo(() => {
        const interval = resolvedBackupSettings.interval || '24h';
        return (interval === 'daily' ? '24h' : interval) as typeof backupIntervalOptions[number];
    }, [resolvedBackupSettings.interval, backupIntervalOptions]);

    useEffect(() => {
        if (!isBackupIntervalOpen) return;
        const handleClick = (event: MouseEvent) => {
            if (!backupIntervalRef.current) return;
            if (!backupIntervalRef.current.contains(event.target as Node)) {
                setIsBackupIntervalOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClick);
        return () => document.removeEventListener('mousedown', handleClick);
    }, [isBackupIntervalOpen]);

    useEffect(() => {
        if (!resolvedBackupSettings.enabled && isBackupIntervalOpen) {
            setIsBackupIntervalOpen(false);
        }
    }, [resolvedBackupSettings.enabled, isBackupIntervalOpen]);

    // Get nav items filtered by enabled modules (must be before conditional return)
    const navItems = useMemo(() => {
        if (!user) return [];
        return modulesService.getNavItems(user, lang);
    }, [user, user?.modulesConfig, lang]);

    const assistant = useAssistantHost(user,activePage,navItems.find(x=>x.id===activePage)?.label||'当前页面');
    const assistantSession = useMemo(()=>{
        const session = assistant.session;
        if (!session || activePage !== 'assistantActivity') return session;
        // No audit fields, selected log text or page readers go into the conversation.
        return {...session, selected:undefined, slot:undefined,
            scope:{id:session.scope.id,key:activePage,label:'操作记录'}};
    },[activePage,assistant.session]);

    const draftChanges = useMemo(() => settingsBase && draftUser
        ? changedSettings(settingsBase, draftUser) : {}, [settingsBase, draftUser]);
    const hasSettingsChanges = Object.keys(draftChanges).length > 0;

    const handleCloseSettings = () => {
        if (savingSettings.current) return;
        if (hasSettingsChanges) {
            setShowUnsavedConfirm(true);
        } else {
            setIsSettingsOpen(false);
        }
    };

    // Global Command Shortcut
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.shiftKey) return;
            if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
            e.preventDefault();
            // A top-layer native dialog would make this body portal inaccessible.
            if (!e.repeat && !document.querySelector('dialog[open], .hk-sponsor-dialog')) setIsCommandOpen(true);
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, []);

    React.useLayoutEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
            if (e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
            // A native modal owns its cancel event, including confirmation dialogs.
            if (e.target instanceof Element && e.target.closest('dialog[open]')) return;
            if (pendingExternalUrl) {
                e.preventDefault();
                e.stopPropagation();
                setPendingExternalUrl(null);
                return;
            }
            const layer = activeWindowEscapeLayer();
            if (layer?.current) {
                e.preventDefault();
                e.stopPropagation();
                layer.current();
                return;
            }
            if (showUnsavedConfirm) {
                setShowUnsavedConfirm(false);
                return;
            }
            if (emojiPickerTarget || journalEmojiPickerTarget) {
                setEmojiPickerTarget(null);
                setJournalEmojiPickerTarget(null);
                return;
            }
            if (isSettingsOpen) {
                handleCloseSettings();
                return;
            }

            if (isCommandOpen) {
                setIsCommandOpen(false);
                return;
            }
            if (isMobileMenuOpen) {
                setIsMobileMenuOpen(false);
                menuTrigger.current?.focus({preventScroll: true});
                return;
            }
            const escapeEvent = new CustomEvent('katanos:escape', { detail: { handled: false } });
            window.dispatchEvent(escapeEvent);
            if (!escapeEvent.detail.handled && !layer && isFullscreen) void requestFullscreen(false);
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [pendingExternalUrl, isSettingsOpen, isCommandOpen, isMobileMenuOpen, hasSettingsChanges, showUnsavedConfirm, emojiPickerTarget, journalEmojiPickerTarget, isFullscreen, requestFullscreen]);

    useEffect(() => {
        const handleClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            const anchor = target?.closest('a');
            if (!anchor) return;
            const href = anchor.getAttribute('href');
            if (!href || !/^https?:/i.test(href)) return;
            event.preventDefault();
            event.stopPropagation();
            requestExternalOpen(href);
        };

        const originalOpen = window.open;
        originalOpenRef.current = originalOpen;
        const patchedOpen: typeof window.open = (url?: string | URL, target?: string, features?: string) => {
            const resolved = typeof url === 'string' ? url : url?.toString();
            if (resolved && /^https?:/i.test(resolved)) {
                requestExternalOpen(resolved);
                return null;
            }
            return originalOpen.call(window, url as string, target, features);
        };

        window.open = patchedOpen;
        document.addEventListener('click', handleClick, true);
        return () => {
            window.open = originalOpen;
            originalOpenRef.current = null;
            document.removeEventListener('click', handleClick, true);
        };
    }, []);

    // Close mobile menu when navigating
    const handleNavigate = (page: string) => {
        setIsMobileMenuOpen(false);
        assistant.close();
        sidebarTarget.current=page!==activePage?page:undefined;
        if(page==='finance' && activePage===page) return navigateTo({page});
        return onNavigate(page);
    };

    const openDemo = async () => {
        if(demo){handleNavigate('demoGuide');return}
        if(launching||!window.katanos?.openDemo)return;
        setLaunching(true);
        try{await window.katanos.openDemo()}
        catch{window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{type:'warning',title:'体验窗口未打开',message:'请重试，当前资料未改动。'}}))}
        finally{setLaunching(false)}
    }
    const openAssistant = () => {
        if(demo){handleNavigate('demoGuide');return}
        assistant.bridge.open(undefined,true);
        setIsMobileMenuOpen(false);
    };

    const launchRef=useRef(openAssistant);
    launchRef.current=openAssistant;
    useEffect(()=>window.katanos?.onOpenAssistant?.(user.id,()=>{
        launchRef.current();
        document.getElementById('hk-agent-input')?.focus();
    }),[user.id]);
    const handleDraftChange = (key: keyof User, value: any) => {
        setDraftUser(previous => previous ? { ...previous, [key]: value } : previous);
    };

    // These panels commit their own fields. Keep other, still unsubmitted edits.
    const acceptPanelSave = (updated: User, keys: (keyof User)[]) => {
        const committed = Object.fromEntries(keys.map(key => [key, updated[key]]));
        const merge = (previous: User | null) => previous ? {...previous, ...committed} : updated;
        setSettingsBase(merge);
        setDraftUser(merge);
        onUserUpdate(updated);
    };

    const confirmCloseSettings = () => {
        setShowUnsavedConfirm(false);
        setDraftUser(user); // Reset draft to original
        setIsSettingsOpen(false);
    };


    const handleCalendarCategoryChange = (id: string, updates: Partial<CalendarCategory>) => {
        if (!draftUser) return;
        const current = draftUser.calendarCategories || [];
        const next = current.map((cat) => (cat.id === id ? { ...cat, ...updates } : cat));
        handleDraftChange('calendarCategories', next);
    };

    const handleAddCalendarCategory = () => {
        if (!draftUser) return;
        const normalized = normalizeCategoryName(newCalendarCategoryName);
        if (!normalized) return;
        const current = draftUser.calendarCategories || [];
        if (current.some((cat) => cat.name.toLowerCase() === normalized.toLowerCase())) {
            setNewCalendarCategoryName('');
            return;
        }
        const defaultIds = new Set(getDefaultCalendarCategories(lang).map((cat) => cat.id));
        let slug = normalized.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        if (!slug) slug = 'category';
        let id = `custom_${slug}_${Date.now().toString(36)}`;
        while (defaultIds.has(id) || current.some((cat) => cat.id === id)) {
            id = `custom_${slug}_${Date.now().toString(36)}_${Math.floor(Math.random() * 100)}`;
        }
        const newCategory: CalendarCategory = {
            id,
            name: normalized,
            color: newCalendarCategoryColor,
            emoji: newCalendarCategoryEmoji || undefined,
        };
        handleDraftChange('calendarCategories', [...current, newCategory]);
        setNewCalendarCategoryName('');
        setNewCalendarCategoryEmoji('');
    };

    const handleRemoveCalendarCategory = (id: string) => {
        if (!draftUser) return;
        const current = draftUser.calendarCategories || [];
        const next = current.filter((cat) => cat.id !== id);
        handleDraftChange('calendarCategories', next);
    };

    const handleJournalMoodChange = (id: string, updates: Partial<JournalMood>) => {
        if (!draftUser) return;
        const current = draftUser.journalMoods || [];
        const next = current.map((mood) => (mood.id === id ? { ...mood, ...updates } : mood));
        handleDraftChange('journalMoods', next);
    };

    const handleAddJournalMood = () => {
        if (!draftUser) return;
        const normalized = normalizeCategoryName(newJournalMoodName);
        if (!normalized) return;
        if (journalMoods.some((mood) => mood.label.toLowerCase() === normalized.toLowerCase())) {
            setNewJournalMoodName('');
            return;
        }
        let slug = normalized.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        if (!slug) slug = 'mood';
        let id = `custom_${slug}_${Date.now().toString(36)}`;
        while (defaultJournalMoodIds.has(id) || journalMoods.some((mood) => mood.id === id)) {
            id = `custom_${slug}_${Date.now().toString(36)}_${Math.floor(Math.random() * 100)}`;
        }
        if (!newJournalMoodEmoji) return;
        const newMood: JournalMood = {
            id,
            label: normalized,
            emoji: newJournalMoodEmoji,
        };
        handleDraftChange('journalMoods', [...journalMoods, newMood]);
        setNewJournalMoodName('');
        setNewJournalMoodEmoji('');
    };

    const handleRemoveJournalMood = (id: string) => {
        if (!draftUser) return;
        const next = journalMoods.filter((mood) => mood.id !== id);
        handleDraftChange('journalMoods', next);
    };

    // Module toggle handler
    const handleModuleToggle = (moduleId: string, enabled: boolean) => {
        if (!draftUser) return;
        const currentConfig = draftUser.modulesConfig || {};
        handleDraftChange('modulesConfig', {
            ...currentConfig,
            [moduleId]: enabled
        });
    };

    // Backup folder selection handler
    const handleSelectBackupFolder = async () => {
        const folderPath = await backupService.selectBackupFolder();
        if (folderPath) {
            setBackupFolderPath(folderPath);
            handleDraftChange('backupSettings', {
                ...resolvedBackupSettings,
                folderPath
            });
        }
    };

    // Backup now handler
    const handleBackupNow = async () => {
        if (!user || !resolvedBackupSettings.folderPath) return;
        setBackupStatus('running');
        try {
            const result = await backupService.triggerBackupNow(user.id, resolvedBackupSettings);
            if (!result.success) {
                setBackupStatus('error');
                setTimeout(() => setBackupStatus('idle'), 3000);
                return;
            }
            setBackupStatus('success');
            setLastBackupTime(new Date(result.timestamp));

            // Refresh history
            const history = await backupService.getBackupHistory(resolvedBackupSettings.folderPath || '');
            setBackupHistory(history);
            setTimeout(() => setBackupStatus('idle'), 3000);
        } catch (error) {
            setBackupStatus('error');
            window.dispatchEvent(new CustomEvent('katanos:notify', {
                detail: {
                    title: t('error', lang),
                    message: String(error),
                    type: 'error',
                }
            }));
            setTimeout(() => setBackupStatus('idle'), 3000);
        }
    };

    const handleManualRestore = async () => {
        if (restoreBusy) return;
        restoreFileInputRef.current?.click();
    };

    const handleRestoreFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setRestoreBusy(true);
        const reader = new FileReader();
        reader.onload = async (readerEvent) => {
            try {
                const json = await readProtectedBackup(JSON.parse(readerEvent.target?.result as string));
                if (json===undefined) {setRestoreBusy(false);return;}
                if (!json.data || !json.timestamp) {
                    throw new Error('Invalid Backup Format');
                }
                await db.restore(json);
                window.dispatchEvent(new CustomEvent('katanos:notify', {
                    detail: {
                        title: t('success', lang),
                        message: t('restoreSuccess', lang),
                        type: 'success',
                    }
                }));
                setTimeout(() => window.location.reload(), 1500);
            } catch {
                window.dispatchEvent(new CustomEvent('katanos:notify', {
                    detail: {
                        title: t('error', lang),
                        message: t('invalidBackup', lang),
                        type: 'error',
                    }
                }));
                setRestoreBusy(false);
            }
        };
        reader.onerror = () => {
            setRestoreBusy(false);
            window.dispatchEvent(new CustomEvent('katanos:notify', {
                detail: { title: t('error', lang), message: t('invalidBackup', lang), type: 'error' }
            }));
        };
        reader.readAsText(file);
        event.target.value = '';
    };

    const handleEmojiSelect = (emoji: string) => {
        if (emojiPickerTarget === 'new') {
            setNewCalendarCategoryEmoji(emoji);
            setEmojiPickerTarget(null);
            return;
        }
        if (emojiPickerTarget) {
            handleCalendarCategoryChange(emojiPickerTarget, { emoji });
            setEmojiPickerTarget(null);
            return;
        }
        if (journalEmojiPickerTarget === 'new') {
            setNewJournalMoodEmoji(emoji);
            setJournalEmojiPickerTarget(null);
            return;
        }
        if (journalEmojiPickerTarget) {
            handleJournalMoodChange(journalEmojiPickerTarget, { emoji });
        }
        setJournalEmojiPickerTarget(null);
    };


    const saveSettings = async () => {
        if (!draftUser || !user || !hasSettingsChanges || savingSettings.current) return;
        savingSettings.current = true;
        setSaveStatus('saving');
        try {
            const settingsToSave = { ...draftChanges };
            if ('bankRewardsName' in settingsToSave) {
                const name = bankRewardsName(draftUser);
                settingsToSave.bankRewardsName = name === defaultBankRewardsName ? undefined : name;
            }
            if (settingsToSave.backupSettings) {
                const merged = { ...resolvedBackupSettings, ...settingsToSave.backupSettings } as typeof resolvedBackupSettings & { maxBackups?: number };
                delete merged.maxBackups;
                settingsToSave.backupSettings = merged;
            }
            const updatedUser = await db.profile.updateSettings(user.id, settingsToSave);
            onUserUpdate(updatedUser);
            setSettingsBase(updatedUser);
            setDraftUser(latest => latest && latest !== draftUser
                ? {...updatedUser, ...changedSettings(draftUser, latest)} : updatedUser);
            setSaveStatus('saved');
        } catch (error) {
            console.error('Failed to save', error);
            setSaveStatus('error');
        } finally {
            savingSettings.current = false;
        }
    };

    const failedSave = saveStatus === 'error' && hasSettingsChanges;
    const settingsNavigation = (compact: boolean) => (
        <nav aria-label={t('settings', lang)} className={compact ? 'hk-settings-compact-nav md:hidden' : 'flex flex-col gap-2'}>
            {settingsSections.map(([id, key, Icon]) => (
                <button key={id} type="button" onClick={() => selectSettingsTab(id)}
                    aria-current={settingsTab === id ? 'page' : undefined}
                    className={compact ? 'hk-settings-section-button' : `flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors ${settingsTab === id ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'text-slate-300 hover:text-white hover:bg-white/5'}`}>
                    <Icon size={compact ? 16 : 18} aria-hidden="true"/><span>{id==='about'?'关于与赞助':id==='security'?'安全与接入':t(key, lang)}</span>
                </button>
            ))}
        </nav>
    );
    const settingsSaveControls = <>
        <button type="button" onClick={saveSettings} disabled={!hasSettingsChanges || saveStatus === 'saving'}
            className="hk-settings-save w-full bg-primary hover:bg-indigo-600 md:bg-white/10 md:hover:bg-white/20 text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-colors border border-white/10 disabled:opacity-50 disabled:cursor-default">
            <Save size={18} aria-hidden="true" />
            {t(saveStatus === 'saving' ? 'settingsSaving' : failedSave ? 'settingsRetry' : 'saveChanges', lang)}
        </button>
        <p role="status" aria-live="polite" className="hk-settings-save-feedback">{saveStatus === 'saved' && !hasSettingsChanges ? t('settingsSaved', lang) : ''}</p>
        {failedSave && <p role="alert" className="hk-settings-save-feedback">{t('settingsSaveFailed', lang)}</p>}
    </>;

    const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onloadend = () => {
                handleDraftChange('avatar', reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };




    const requestExternalOpen = (url: string) => {
        if (!url) return;
        setPendingExternalUrl(url);
    };

    const handleExternalConfirm = async () => {
        if (!pendingExternalUrl) return;
        const targetUrl = pendingExternalUrl;
        setPendingExternalUrl(null);
        if (window.katanos?.openExternal) {
            await window.katanos.openExternal(targetUrl);
            return;
        }
        const opener = originalOpenRef.current || window.open;
        opener.call(window, targetUrl, '_blank', 'noopener,noreferrer');
    };

    const handleExternalCancel = () => {
        setPendingExternalUrl(null);
    };
    const externalConfirmModal = pendingExternalUrl ? (
        <ModalPortal onEscape={handleExternalCancel}>
        <div className="fixed inset-0 z-[80] flex items-end justify-end p-6 bg-black/40">
            <div role="dialog" aria-modal="true" aria-label={t('openExternalTitle',lang)} data-hk-modal-focus tabIndex={-1} className="w-full max-w-sm glass-panel rounded-2xl p-4 shadow-2xl">
                <h4 className="text-sm font-bold text-white">{t('openExternalTitle', lang)}</h4>
                <p className="text-xs text-slate-300 mt-1">{t('openExternalDesc', lang)}</p>
                <p className="text-xs text-slate-500 mt-2 break-all">{pendingExternalUrl}</p>
                <div className="flex justify-end gap-2 mt-4">
                    <button
                        onClick={handleExternalCancel}
                        className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-slate-300 hover:bg-white/10 transition-colors"
                    >
                        {t('openExternalCancel', lang)}
                    </button>
                    <button
                        onClick={handleExternalConfirm}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-500 transition-colors"
                    >
                        {t('openExternalConfirm', lang)}
                    </button>
                </div>
            </div>
        </div>
        </ModalPortal>
    ) : null;








    if (!user) return <>{children}{externalConfirmModal}</>;
    const scrollablePages = new Set(['agenda', 'todo', 'habits', 'journal', 'finance', 'bookshelf', 'archives', 'ubLedger', 'assistantActivity','demoGuide']);

    const currencies = [
        { code: 'EUR', label: 'Euro (€)' },
        { code: 'USD', label: 'USD ($)' },
        { code: 'GBP', label: 'GBP (£)' },
        { code: 'JPY', label: 'JPY (¥)' },
        { code: 'CHF', label: 'CHF' }
    ];

    const languages = [
        { code: 'zh', label: '简体中文' },
        { code: 'en', label: 'English' }
    ];



    const compactActions = (
        <div className="hk-compact-actions window-no-drag xl:hidden flex items-center gap-2">
            <button ref={menuTrigger} onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} aria-label={isMobileMenuOpen ? '关闭导航' : '打开导航'} aria-expanded={isMobileMenuOpen} aria-controls="app-sidebar" className="hk-press p-2 rounded-lg">
                {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
            <button
                onClick={() => setIsCommandOpen(true)}
                aria-label={t('search', lang)}
                aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog"
                className="hk-shell-control flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[10px] font-bold"
            >
                <Search size={16} />
                <kbd className="hk-shell-key hidden sm:inline px-1.5 py-0.5 rounded text-[10px]">Ctrl K</kbd>
            </button>
        </div>
    );

    const protection = useProtection();
    const trackUsage = !demo && timersAllowed && !protection?.locked;
    const deferSponsor = useRef(false);
    deferSponsor.current = !!(sponsor || isSettingsOpen || isMobileMenuOpen || isCommandOpen || pendingExternalUrl || assistant.session || launching);
    useEffect(() => {
        if (trackUsage) return trackSponsorTime(user.id, () => !deferSponsor.current, () => setSponsor('automatic'));
    }, [trackUsage, user.id]);
    const heading = (brand:React.ReactNode, show=true) => !show ? brand : <WorkspaceHeading page={activePage}
        label={navItems.find(item=>item.id===activePage)?.label||(activePage==='demoGuide'?'体验指南':identity.name)}
        english={lang==='en'}>{brand}</WorkspaceHeading>;
    const appearance = isSettingsOpen && draftUser ? draftUser : user;
    const wallpaper = resolveAppBackground(appearance?.appBackground, appearance?.wallpaperMode);
    return (
        <div
            className="hk-app flex flex-col h-full w-full font-sans overflow-hidden relative"
            data-density={normalizeDensity(appearance?.displayDensity)}
            data-wallpaper={wallpaper ? 'image' : 'none'}
            onDrop={(e) => e.preventDefault()}
        >
            <div
                aria-hidden="true"
                className="hk-wallpaper absolute inset-0 bg-cover bg-center pointer-events-none"
                style={{ backgroundImage: wallpaper ? `url(${JSON.stringify(wallpaper)})` : undefined }}
            />
            <button type="button" className="hk-skip-content" onClick={() => document.getElementById('hk-main-content')?.focus({preventScroll:true})}>
                {t('skipContent', lang)}
            </button>
            <SeasonalEffects effect={user.seasonalEffect || 'none'} />
            <div aria-hidden="true" className="hk-theme-wash absolute inset-0 pointer-events-none" />

            {sponsor && <SponsorDialog automatic={sponsor==='automatic'} onClose={closeSponsor} />}
            {/* Command Palette Modal */}
            {isCommandOpen && <CommandPalette key={user.id} user={user} onNavigate={onNavigate} onClose={() => setIsCommandOpen(false)} />}

            {showWindowBar && (
                <div className="hk-window-bar hk-window-titlebar relative z-[60] flex items-center justify-between window-drag border-b">
                    {compactActions}
                    {heading(<div className="hk-brand-row flex items-center gap-2">
                        <img src={appLogo} alt="" width={18} height={18} />
                        <span translate="no" title={identity.name} className="truncate text-xs font-semibold tracking-wide">{identity.name}</span>
                    </div>)}
                    <WindowControls lang={lang} isFullscreen={isFullscreen} onToggle={() => void requestFullscreen(!isFullscreen)} />
                </div>
            )}

            <div className="hk-shell-workspace relative flex flex-1 overflow-hidden" data-fullscreen={isFullscreen}>
                {/* In windowed mode navigation shares the native title row. */}
                {isFullscreen && <div className="hk-window-bar xl:hidden absolute top-0 left-0 right-0 z-40 p-4 flex justify-between items-center border-b">
                    {compactActions}
                    {!isSidebarWide && heading(<div className="hk-brand-row hk-compact-brand flex items-center gap-2">
                        <img src={appLogo} alt="" width={32} height={32} />
                        <h1 translate="no" title={identity.name} className="hk-wordmark truncate font-display font-bold text-lg">{identity.name}</h1>
                    </div>)}
                </div>}

                {isFullscreen && (
                    <div className="hk-fullscreen-controls window-no-drag">
                        <WindowControls lang={lang} isFullscreen={isFullscreen} onToggle={() => void requestFullscreen(!isFullscreen)} className="[&>button]:p-1 [&>button]:rounded-md gap-1 [&_svg]:w-3 [&_svg]:h-3" />
                    </div>
                )}

                {/* Sidebar (Drawer on Mobile, Static on Desktop) */}
                <div id="app-sidebar" data-open={isMobileMenuOpen} inert={!isSidebarWide && !isMobileMenuOpen} aria-hidden={!isSidebarWide && !isMobileMenuOpen || undefined}
                    className="hk-sidebar fixed inset-y-0 z-50 w-64 glass-panel m-0 xl:m-4 xl:rounded-3xl flex flex-col shadow-2xl border-r border-white/10 xl:relative overflow-hidden">
                    <div className="hk-sidebar-brand p-8 flex items-center justify-between window-drag">
                        {heading(<div className="hk-brand-row flex items-center gap-3">
                            <img src={appLogo} alt="" width={40} height={40} />
                            <div className="hk-sidebar-brand-copy">
                                <h1 id="hk-sidebar-brand" translate="no" title={identity.name} className="hk-wordmark truncate font-display font-bold text-2xl tracking-tight">{identity.name}</h1>
                                <span className="hk-sidebar-version">v{appVersion.split('.').slice(0,2).join('.')} {lang==='en'?'Stable':'正式版'}</span>
                            </div>
                        </div>, isFullscreen && isSidebarWide)}
                    </div>

                    <div className="px-4 mb-2">
                        <button
                            onClick={() => setIsCommandOpen(true)}
                            aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog"
                            className="hk-shell-control hk-press w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-xs"
                        >
                            <Search size={14} />
                            <span className="flex-1 text-left">{t('search', lang)}</span>
                            <kbd className="hk-shell-key px-1.5 py-0.5 rounded text-[10px]">Ctrl K</kbd>
                        </button>
                    </div>

                    <nav aria-label={lang==='en'?'Main navigation':'主导航'} className="flex-1 px-4 overflow-y-auto custom-scrollbar flex flex-col gap-1">
                        <ModuleNavigation items={navItems} activePage={activePage} navigate={handleNavigate}
                            afterActivity={!demo && (
                                <button type="button" onClick={openAssistant}
                                    aria-expanded={!!assistant.session} aria-haspopup="dialog"
                                    className="hk-nav-item hk-assistant-launch hk-press w-full flex items-center rounded-2xl"
                                    title="管家助手与权限设置">
                                    <span className="hk-assistant-icon" aria-hidden="true"><Sparkles size={17}/></span>
                                    <span>{lang==='en'?'AI assistant':'AI 助手'}</span>
                                    <ChevronRight size={16} aria-hidden="true" className="ml-auto"/>
                                </button>
                            )} />
                    </nav>
                    <div className="hk-support-actions px-4 flex flex-col shrink-0">
                        {!demo && <button type="button" onClick={()=>setSponsor('manual')} aria-haspopup="dialog"
                            className="hk-sponsor-launch hk-nav-item hk-press w-full flex items-center gap-4 px-4 rounded-2xl">
                            <Heart size={18} aria-hidden="true" className="shrink-0"/>
                            <span className="font-medium text-sm">{lang==='en'?'Support development':'赞助开发'}</span>
                        </button>}
                        {(demo||window.katanos?.openDemo)&&<button type="button" onClick={()=>void openDemo()} disabled={launching}
                            className="hk-nav-item hk-press w-full flex items-center gap-4 px-4 rounded-2xl"
                            title="预览模式 · 在独立窗口体验示例资料">
                            <DemoIcon size={18} className="shrink-0"/>
                            <span className="font-medium tracking-wide text-sm">{demo?'体验指南':launching?'正在开启…':'预览模式'}</span>
                        </button>}
                    </div>

                    <div className="hk-sidebar-footer p-4 space-y-2 border-t">
                        <button type="button" data-hk-language-switch="" translate="no" className="hk-language-toggle hk-press"
                          aria-label={lang==='en'?'切换到中文':'Switch to English'} disabled={switchingLanguage} onClick={toggleLanguage}>
                          <Languages size={16}/><span lang="zh" translate="no" data-current={lang==='zh'}>中文</span>
                          <span lang="en" data-current={lang==='en'}>English</span>
                        </button>
                        {languageError&&<p role="alert">{languageError}</p>}
                        <TimeUsageCard key={user.id} userId={user.id} />
                        <button
                            onClick={() => { if(demo){handleNavigate('demoGuide');return} setIsSettingsOpen(true); setIsMobileMenuOpen(false); }}
                            className="hk-shell-control hk-press flex w-full items-center gap-3 p-3 rounded-2xl mb-3 text-left"
                        >
                            <img src={lang==='en' && user.username==='我的资料' && user.avatar===buildAvatarDataUri(user.username) ? buildAvatarDataUri('My profile') : user.avatar} alt="" className="w-10 h-10 rounded-full border border-white/10 object-cover" />
                            <div className="flex-1 min-w-0">
                                <p className="hk-wordmark text-sm font-semibold truncate">{demo && lang==='en' && user.username==='林小满 · 演示' ? 'Lin · Demo' : user.username}</p>
                                <div className="flex items-center gap-1 text-xs">
                                    <Settings size={12} /> <span>{demo?'仅供体验':t('settings', lang)}</span>
                                </div>
                            </div>
                        </button>
                    </div>
                </div>

                {/* Main Content Area */}
                <div className="flex-1 min-w-0 p-0 xl:p-4 xl:pl-0 relative z-10 w-full">
                    {/* Overlay for mobile menu */}
                    {isMobileMenuOpen && (
                        <div
                            className="fixed inset-0 bg-black/50 z-40 xl:hidden"
                            onClick={() => setIsMobileMenuOpen(false)}
                        ></div>
                    )}

                    <div className={`hk-content-shell h-full glass-panel xl:rounded-3xl p-4 pt-20 relative w-full flex flex-col ${isFullscreen ? 'xl:pl-8 xl:pr-8 xl:pb-8 xl:pt-10' : 'xl:p-8'
                        }`}>
                        {demo&&<DemoBar guide={activePage==='demoGuide'} back={()=>handleNavigate('demoGuide')}/>}
                        <main id="hk-main-content" data-page={activePage} tabIndex={-1} data-testid="module-scroll" className={`flex-1 min-h-0 ${scrollablePages.has(activePage) ? `overflow-y-auto custom-scrollbar ${activePage === 'finance' ? 'finance-page-scroll' : ''}` : 'overflow-hidden'}`}>
                            <DisplayDensityContext.Provider value={normalizeDensity(appearance?.displayDensity)}>
                                <AssistantContext.Provider value={demo||activePage === 'assistantActivity' ? null : assistant.bridge}>{children}</AssistantContext.Provider>
                            </DisplayDensityContext.Provider>
                        </main>
                    </div>
                </div>
            </div>

            {!demo&&assistantSession&&<Suspense fallback={null}>{assistantSession.main
              ? <AssistantHome session={assistantSession} user={user} openSettings={()=>{setSettingsTab('system');setIsSettingsOpen(true);}} />
              : <AIWorkspace audit session={assistantSession} user={user} openSettings={()=>{setSettingsTab('system');setIsSettingsOpen(true);}}/>}</Suspense>}

            {/* Cloud Sync / Backup Modal */}
            {/* How To Use Modal */}


            {/* External Link Confirm */}
            {externalConfirmModal}

            {/* Settings Modal */}
            <ModalPortal>{!demo && isSettingsOpen && draftUser && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
                    <div role="dialog" aria-modal="true" aria-label={t('settings', lang)} data-hk-modal-focus tabIndex={-1} className="hk-settings-window w-full max-w-5xl h-[80vh] glass-panel rounded-3xl flex overflow-hidden shadow-2xl relative">
                        {/* Close Button */}
                        <button
                            aria-label="关闭设置" onClick={handleCloseSettings} disabled={saveStatus === 'saving'}
                            className="absolute top-4 right-4 z-10 p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-full transition-colors"
                        >
                            <X size={20} />
                        </button>

                        {/* Sidebar */}
                        <div className="hk-settings-rail w-64 bg-slate-900/50 border-r border-white/10 p-6 flex-col gap-2 hidden md:flex">
                            <h3 className="text-xl font-bold text-white mb-6 px-2">{t('settings', lang)}</h3>

                            {settingsNavigation(false)}


                            <div className="mt-auto shrink-0">
                                {settingsSaveControls}
                            </div>
                        </div>

                        {/* Keep mobile navigation and close outside the scrolling form. */}
                        {settingsNavigation(true)}
                        <div ref={settingsBody} className="hk-settings-body flex-1 min-w-0 overflow-y-auto custom-scrollbar bg-transparent relative flex flex-col">


                            <div className="p-6 md:p-8 max-w-3xl mx-auto w-full">
                                <Suspense fallback={<p role="status" className="text-sm text-slate-300">{t('loading', lang)}</p>}>

                                {settingsTab === 'about' && <AboutHousekeeper/>}
                                {settingsTab === 'security' && <ProtectionSettings/>}
                                {settingsTab === 'profile' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('profileSettings', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('profileSettingsDesc', lang)}</p>
                                        </div>

                                        <div className="flex flex-col sm:flex-row items-center gap-6 p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="relative group">
                                                <img src={profileAvatar} alt="Avatar" className="w-24 h-24 rounded-full object-cover border-4 border-slate-800 shadow-xl" />
                                                <button
                                                    aria-label={t('changeAvatarDesc', lang)} onClick={() => fileInputRef.current?.click()}
                                                    className="absolute bottom-0 right-0 p-2 bg-primary text-white rounded-full shadow-lg hover:bg-indigo-500 transition-colors"
                                                >
                                                    <Camera size={16} />
                                                </button>
                                            </div>
                                            <div className="text-center sm:text-left">
                                                <h3 className="text-lg font-bold text-white">{draftUser.username}</h3>
                                                <p className="text-slate-300 text-sm mb-3">{t('changeAvatarDesc', lang)}</p>
                                                <div className="flex justify-center sm:justify-start">
                                                    <button
                                                        onClick={() => fileInputRef.current?.click()}
                                                        className="px-4 py-2 bg-white/10 hover:bg-white/20 rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
                                                    >
                                                        <Upload size={14} /> {t('uploadPhoto', lang)}
                                                    </button>
                                                </div>
                                                <input
                                                    type="file"
                                                    ref={fileInputRef}
                                                    className="hidden"
                                                    accept="image/*"
                                                    onChange={handleAvatarUpload}
                                                />
                                            </div>
                                        </div>

                                    </div>
                                )}

                                {settingsTab === 'personalization' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('tabPersonalization', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('personalizationDesc', lang)}</p>
                                        </div>

                                        <AppIdentitySettings defaultIcon={originalAppLogo} lang={lang}/>
                                        <DisplayDensityPicker value={normalizeDensity(draftUser.displayDensity)}
                                            onChange={value => handleDraftChange('displayDensity', value)} />
                                        <section className="p-5 bg-white/5 rounded-2xl border border-white/10 space-y-3">
                                            <label htmlFor="bankRewardsName" className="block text-sm font-bold text-white">奖励活动显示名称</label>
                                            <div className="flex flex-wrap items-center gap-3">
                                                <input id="bankRewardsName" type="text" maxLength={16} autoComplete="off"
                                                    className="min-w-0 flex-1 bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2 text-sm text-white"
                                                    value={draftUser.bankRewardsName ?? defaultBankRewardsName}
                                                    placeholder={defaultBankRewardsName} aria-describedby="bankRewardsNameHelp"
                                                    onChange={e => handleDraftChange('bankRewardsName', e.target.value)} />
                                                <button type="button" className="shrink-0 rounded-xl py-2 px-3 bg-white/10 text-sm text-white hover:bg-white/20 disabled:opacity-50"
                                                    disabled={(draftUser.bankRewardsName ?? defaultBankRewardsName) === defaultBankRewardsName}
                                                    onClick={() => handleDraftChange('bankRewardsName', defaultBankRewardsName)}>恢复默认</button>
                                            </div>
                                            <p id="bankRewardsNameHelp" className="text-xs text-slate-300">保存后用于财务导航和活动页标题。最多 16 个字符，留空恢复默认。</p>
                                            <label className="flex items-center gap-3 border-t border-white/10 pt-3 cursor-pointer">
                                                <input type="checkbox" className="w-4 h-4 accent-teal-400" aria-label="显示规划"
                                                    checked={draftUser.showFinancePlanning===true}
                                                    onChange={e=>handleDraftChange('showFinancePlanning',e.target.checked)} />
                                                <span className="grid gap-1">
                                                    <strong className="text-sm text-white">显示规划</strong>
                                                    <span className="text-xs text-slate-300">在财务中显示预算、目标和债务。隐藏后保留记录，长期订阅可在「支出明细」中管理。</span>
                                                </span>
                                            </label>
                                        </section>
                                        {window.katanos?.artwork && <ArtworkSettings/>}
                                        <AppearancePicker theme={draftUser.theme} background={draftUser.appBackground} mode={draftUser.wallpaperMode} lang={lang}
                                            onTheme={value => handleDraftChange('theme', value)}
                                            onBackground={(wallpaperMode, uploaded) => setDraftUser(previous => previous && ({
                                                ...previous, wallpaperMode, ...(uploaded ? {appBackground: uploaded} : {}),
                                            }))}
                                        />

                                        <section className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <h3 className="text-sm font-bold text-white mb-2">财务按钮颜色</h3>
                                            <p className="text-xs text-slate-300 mb-4">分别设置按钮颜色，保存更改后应用到财务所有页面。原样保留现有配色。</p>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                {financeButtons.filter(([id])=>id!=='planning'||draftUser.showFinancePlanning===true).map(([id,defaultLabel]) => {
                                                    const label = id === 'bankRewards' ? bankRewardsName(draftUser) : defaultLabel;
                                                    return <label key={id} className="flex items-center justify-between gap-3 text-sm">
                                                    <span className="min-w-0 break-words px-3 py-2 rounded-lg border border-white/10" style={financeButtonStyle(draftUser.financeButtonColors,id)}>{label}</span>
                                                    <SettingsSelect aria-label={label+'按钮颜色'} className="bg-slate-900 border border-white/10 rounded-lg p-2" value={draftUser.financeButtonColors?.[id] || ''} onChange={e=>handleDraftChange('financeButtonColors',{...draftUser.financeButtonColors,[id]:e.target.value})}>
                                                        <option value="">原样</option>
                                                        {Object.entries(buttonPalette).map(([key,color])=><option key={key} value={key}>{color.label}</option>)}
                                                    </SettingsSelect>
                                                </label>})}
                                            </div>
                                        </section>
                                        {/* Seasonal Effects */}
                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <label className="text-sm font-medium text-slate-300 mb-4 block flex items-center gap-2">
                                                <Sparkles size={16} className="text-emerald-400" /> {t('seasonalEffects', lang)}
                                            </label>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                                {['none', 'snow', 'leaves', 'blossom', 'fireflies'].map((effect) => (
                                                    <button
                                                        key={effect}
                                                        onClick={() => handleDraftChange('seasonalEffect', effect)}
                                                        className={`px-4 py-3 rounded-xl border text-sm font-medium transition-all ${draftUser.seasonalEffect === effect || (!draftUser.seasonalEffect && effect === 'none') ? 'bg-primary border-primary text-white' : 'bg-slate-900 border-white/10 text-slate-300 hover:border-white/30'}`}
                                                    >
                                                        {t(`seasonal_${effect}`, lang)}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {settingsTab === 'preferences' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('appPreferences', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('appPreferencesDesc', lang)}</p>
                                        </div>

                                        <div className="grid gap-6">
                                            <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                                <label className="flex items-center gap-3 cursor-pointer select-none">
                                                    <div className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-all ${draftUser.soundEnabled === false ? 'bg-primary border-primary' : 'border-slate-600 bg-slate-900/50 hover:border-slate-500'}`}>
                                                        {draftUser.soundEnabled === false && <CheckSquare size={14} className="text-white" />}
                                                    </div>
                                                    <input
                                                        type="checkbox"
                                                        className="hidden"
                                                        checked={draftUser.soundEnabled === false}
                                                        onChange={(e) => handleDraftChange('soundEnabled', !e.target.checked)}
                                                    />
                                                    <span className="text-sm font-medium text-slate-200">{t('disableSounds', lang)}</span>
                                                </label>
                                            </div>

                                            <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                                <label className="text-sm font-medium text-slate-300 mb-4 block flex items-center gap-2">
                                                    <Languages size={16} className="text-indigo-400" /> {t('language', lang)}
                                                </label>
                                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                                    {languages.map(l => (
                                                        <button
                                                            key={l.code}
                                                            translate="no" lang={l.code} aria-pressed={draftUser.language===l.code}
                                                            onClick={() => {
                                                                handleDraftChange('language', l.code);
                                                            }}
                                                            className={`px-4 py-3 rounded-xl border text-sm font-medium transition-all ${draftUser.language === l.code ? 'bg-primary border-primary text-white' : 'bg-slate-900 border-white/10 text-slate-300 hover:border-white/30'}`}
                                                        >
                                                            {l.label}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>

                                            <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                                <label className="flex items-start gap-3 cursor-pointer select-none">
                                                    <div className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center transition-all ${draftUser.clockUse12h ? 'bg-primary border-primary' : 'border-slate-600 bg-slate-900/50 hover:border-slate-500'}`}>
                                                        {draftUser.clockUse12h && <CheckSquare size={14} className="text-white" />}
                                                    </div>
                                                    <input
                                                        type="checkbox"
                                                        className="hidden"
                                                        checked={draftUser.clockUse12h === true}
                                                        onChange={(e) => handleDraftChange('clockUse12h', e.target.checked)}
                                                    />
                                                    <div>
                                                        <span className="text-sm font-medium text-slate-200 flex items-center gap-2">
                                                            <Timer size={16} className="text-cyan-400" /> {t('clockFormatLabel', lang)}
                                                        </span>
                                                        <p className="text-xs text-slate-300 mt-1">{t('clockFormatDesc', lang)}</p>
                                                    </div>
                                                </label>
                                            </div>

                                            <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                                <label className="text-sm font-medium text-slate-300 mb-4 block flex items-center gap-2">
                                                    <Coins size={16} className="text-yellow-400" /> {t('currency', lang)}
                                                </label>
                                                <Select
                                                    value={draftUser.currency || 'EUR'}
                                                    onChange={(val) => handleDraftChange('currency', val)}
                                                    options={currencies.map(c => ({ value: c.code, label: c.label }))}
                                                />
                                            </div>


                                            <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                                <div className="flex justify-between items-center mb-4">
                                                    <label className="text-sm font-medium text-slate-300 flex items-center gap-2">
                                                        <Bell size={16} className="text-rose-400" /> {t('notifTime', lang)}
                                                    </label>
                                                    <span className="bg-white/10 px-2 py-1 rounded text-xs font-bold text-white">{draftUser.notificationAdvance || 30} {t('minutes', lang)}</span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min="5"
                                                    max="60"
                                                    step="5"
                                                    value={draftUser.notificationAdvance || 30}
                                                    onChange={(e) => handleDraftChange('notificationAdvance', parseInt(e.target.value))}
                                                    className="w-full accent-primary h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                                                />
                                                <div className="flex justify-between text-xs text-slate-500 mt-2">
                                                    <span>5 分钟 </span>
                                                    <span>60 分钟 </span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {settingsTab === 'categories' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('customCategoriesTitle', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('customCategoriesDesc', lang)}</p>
                                        </div>

                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="flex items-start justify-between gap-4 mb-4">
                                                <div>
                                                    <label className="text-sm font-medium text-slate-300 flex items-center gap-2">
                                                        <Calendar size={16} className="text-indigo-400" /> {t('calendarCategoryTitle', lang)}
                                                    </label>
                                                    <p className="text-xs text-slate-300 mt-1">{t('calendarCategoryDesc', lang)}</p>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-[1fr_120px_140px_auto] gap-3">
                                                <div>
                                                    <label htmlFor="newCalendarCategoryName" className="text-xs text-slate-300 font-semibold">{t('calendarCategoryName', lang)}</label>
                                                    <input
                                                        id="newCalendarCategoryName" value={newCalendarCategoryName}
                                                        onChange={(e) => setNewCalendarCategoryName(e.target.value)}
                                                        placeholder={t('calendarCategoryPlaceholder', lang)}
                                                        className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2.5 text-white outline-none text-sm focus:border-primary"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-slate-300 uppercase font-bold">{t('calendarCategoryColor', lang)}</label>
                                                    <ColorPicker
                                                        value={newCalendarCategoryColor}
                                                        onChange={setNewCalendarCategoryColor}
                                                        showInput
                                                        buttonClassName="w-full h-[42px] bg-slate-900/50 border border-white/10 rounded-xl p-1"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-slate-300 uppercase font-bold">{t('calendarCategoryEmoji', lang)}</label>
                                                    <button
                                                        onClick={() => {
                                                            setEmojiPickerTarget('new');
                                                            setJournalEmojiPickerTarget(null);
                                                        }}
                                                        className="w-full h-[42px] bg-slate-900/50 border border-white/10 rounded-xl flex items-center justify-center text-lg hover:border-primary transition-colors"
                                                    >
                                                        {newCalendarCategoryEmoji ? (
                                                            <EmojiGlyph emoji={newCalendarCategoryEmoji} size={18} />
                                                        ) : (
                                                            <span className="text-xs text-slate-300">{t('calendarCategoryPickEmoji', lang)}</span>
                                                        )}
                                                    </button>
                                                </div>
                                                <div className="flex items-end">
                                                    <button
                                                        onClick={handleAddCalendarCategory}
                                                        disabled={!newCalendarCategoryName.trim()}
                                                        className="w-full bg-white/10 hover:bg-white/20 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                                    >
                                                        <Plus size={14} /> {t('calendarCategoryAdd', lang)}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="mt-4 space-y-3">
                                                {calendarCategories.length === 0 ? (
                                                    <p className="text-xs text-slate-500">{t('calendarCategoryEmpty', lang)}</p>
                                                ) : (
                                                    calendarCategories.map((cat) => (
                                                        <div key={cat.id} className="grid grid-cols-1 md:grid-cols-[1fr_120px_140px_auto] gap-3 items-center p-3 rounded-xl bg-slate-900/40 border border-white/10">
                                                            <div className="flex items-center gap-3 min-w-0">
                                                                <div className="w-2 h-8 rounded-full" style={{ backgroundColor: cat.color }}></div>
                                                                <input
                                                                    value={cat.name}
                                                                    onChange={(e) => handleCalendarCategoryChange(cat.id, { name: e.target.value })}
                                                                    className="w-full bg-transparent border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white outline-none focus:border-primary"
                                                                />
                                                            </div>
                                                            <ColorPicker
                                                                value={cat.color}
                                                                onChange={(color) => handleCalendarCategoryChange(cat.id, { color })}
                                                                showInput
                                                                buttonClassName="w-full h-[36px] bg-slate-900/50 border border-white/10 rounded-xl p-1"
                                                            />
                                                            <button
                                                                onClick={() => {
                                                                    setEmojiPickerTarget(cat.id);
                                                                    setJournalEmojiPickerTarget(null);
                                                                }}
                                                                className="w-full h-[36px] bg-slate-900/50 border border-white/10 rounded-xl flex items-center justify-center text-base hover:border-primary transition-colors"
                                                            >
                                                                {cat.emoji ? (
                                                                    <EmojiGlyph emoji={cat.emoji} size={16} />
                                                                ) : (
                                                                    <span className="text-xs text-slate-300">{t('calendarCategoryPickEmoji', lang)}</span>
                                                                )}
                                                            </button>
                                                            <button
                                                                onClick={() => handleRemoveCalendarCategory(cat.id)}
                                                                className="px-3 py-2 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20 transition-colors flex items-center justify-center"
                                                                title={t('delete', lang)}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                        </div>

                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="flex items-start justify-between gap-4 mb-4">
                                                <div>
                                                    <label className="text-sm font-medium text-slate-300 flex items-center gap-2">
                                                        <BookOpen size={16} className="text-sky-400" /> {t('journalMoodTitle', lang)}
                                                    </label>
                                                    <p className="text-xs text-slate-300 mt-1">{t('journalMoodDesc', lang)}</p>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-[1fr_140px_auto] gap-3">
                                                <div>
                                                    <label htmlFor="newJournalMoodName" className="text-xs text-slate-300 font-semibold">{t('journalMoodName', lang)}</label>
                                                    <input
                                                        id="newJournalMoodName" value={newJournalMoodName}
                                                        onChange={(e) => setNewJournalMoodName(e.target.value)}
                                                        placeholder={t('journalMoodPlaceholder', lang)}
                                                        className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2.5 text-white outline-none text-sm focus:border-primary"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-slate-300 uppercase font-bold">{t('journalMoodEmoji', lang)}</label>
                                                    <button
                                                        onClick={() => {
                                                            setJournalEmojiPickerTarget('new');
                                                            setEmojiPickerTarget(null);
                                                        }}
                                                        className="w-full h-[42px] bg-slate-900/50 border border-white/10 rounded-xl flex items-center justify-center text-lg hover:border-primary transition-colors"
                                                    >
                                                        {newJournalMoodEmoji ? (
                                                            <EmojiGlyph emoji={newJournalMoodEmoji} size={18} />
                                                        ) : (
                                                            <span className="text-xs text-slate-300">{t('journalMoodPickEmoji', lang)}</span>
                                                        )}
                                                    </button>
                                                </div>
                                                <div className="flex items-end">
                                                    <button
                                                        onClick={handleAddJournalMood}
                                                        disabled={!newJournalMoodName.trim() || !newJournalMoodEmoji}
                                                        className="w-full bg-white/10 hover:bg-white/20 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                                    >
                                                        <Plus size={14} /> {t('journalMoodAdd', lang)}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="mt-4 space-y-3">
                                                {journalMoods.length === 0 ? (
                                                    <p className="text-xs text-slate-500">{t('journalMoodEmpty', lang)}</p>
                                                ) : (
                                                    journalMoods.map((mood) => (
                                                        <div key={mood.id} className="grid grid-cols-1 md:grid-cols-[1fr_140px_auto] gap-3 items-center p-3 rounded-xl bg-slate-900/40 border border-white/10">
                                                            <input
                                                                value={mood.label}
                                                                onChange={(e) => handleJournalMoodChange(mood.id, { label: e.target.value })}
                                                                className="w-full bg-transparent border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white outline-none focus:border-primary"
                                                            />
                                                            <button
                                                                onClick={() => {
                                                                    setJournalEmojiPickerTarget(mood.id);
                                                                    setEmojiPickerTarget(null);
                                                                }}
                                                                className="w-full h-[36px] bg-slate-900/50 border border-white/10 rounded-xl flex items-center justify-center text-base hover:border-primary transition-colors"
                                                            >
                                                                {mood.emoji ? (
                                                                    <EmojiGlyph emoji={mood.emoji} size={16} />
                                                                ) : (
                                                                    <span className="text-xs text-slate-300">{t('journalMoodPickEmoji', lang)}</span>
                                                                )}
                                                            </button>
                                                            <button
                                                                onClick={() => handleRemoveJournalMood(mood.id)}
                                                                className="px-3 py-2 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20 transition-colors flex items-center justify-center"
                                                                title={t('delete', lang)}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                        </div>

                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10"><FinanceCatalogManager user={user} onChange={updated => acceptPanelSave(updated, ['financeCategories', 'financeCategoryDefinitions', 'financeProjects', 'uberProjectId'])}/></div>
                                    </div>
                                )}
                                {settingsTab==='ubLedger'&&<UBSettings user={user} onChange={updated => acceptPanelSave(updated, ['uberExchangeRate'])}/>}

                                {settingsTab === 'modules' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('modulesTitle', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('modulesDesc', lang)}</p>
                                        </div>

                                        <ModuleSettings user={user} draft={draftUser} onToggle={handleModuleToggle}
                                          onOrderSaved={updated => acceptPanelSave(updated, ['moduleOrder'])} />

                                        <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-xl">
                                            <p className="text-xs text-amber-200">
                                                <strong>{t('modulesNote', lang)}:</strong> {t('modulesNoteDesc', lang)}
                                            </p>
                                        </div>
                                    </div>
                                )}

                                {settingsTab === 'backup' && (
                                    <div className="space-y-8">
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('autoBackupTitle', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('autoBackupDesc', lang)}</p>
                                        </div>

                                        <StorageUsagePanel />
                                        <DriveBackupPanel />
                                        {/* Enable Auto Backup */}
                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="flex items-start justify-between gap-4 mb-4">
                                                <div>
                                                    <label className="text-sm font-medium text-slate-300 flex items-center gap-2">
                                                        <HardDrive size={16} className="text-cyan-400" /> {t('autoBackupEnable', lang)}
                                                    </label>
                                                    <p className="text-xs text-slate-300 mt-1">{t('autoBackupEnableDesc', lang)}</p>
                                                </div>
                                                <label className="flex items-center gap-3 cursor-pointer select-none">
                                                    <div className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-all ${draftUser?.backupSettings?.enabled ? 'bg-primary border-primary' : 'border-slate-600 bg-slate-900/50 hover:border-slate-500'}`}>
                                                        {draftUser?.backupSettings?.enabled && <CheckSquare size={14} className="text-white" />}
                                                    </div>
                                                    <input
                                                        type="checkbox"
                                                        className="hidden"
                                                        checked={resolvedBackupSettings.enabled === true}
                                                        onChange={(e) => handleDraftChange('backupSettings', {
                                                            ...resolvedBackupSettings,
                                                            enabled: e.target.checked
                                                        })}
                                                    />
                                                </label>
                                            </div>

                                            {resolvedBackupSettings.enabled && (
                                                <div className="space-y-4 animate-fade-in">
                                                    {/* Folder Selection */}
                                                    <div>
                                                        <label className="text-xs text-slate-300 mb-2 block">{t('backupFolder', lang)}</label>
                                                        <div className="flex gap-2">
                                                            <div className="flex-1 bg-slate-900/50 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-300 truncate">
                                                                {backupFolderPath || resolvedBackupSettings.folderPath || t('backupFolderNotSet', lang)}
                                                            </div>
                                                            <button
                                                                onClick={handleSelectBackupFolder}
                                                                className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-sm font-bold transition-colors flex items-center gap-2"
                                                            >
                                                                <FolderOpen size={16} /> {t('browse', lang)}
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Backup Interval */}
                                                    <div>
                                                        <label className="text-xs text-slate-300 mb-2 block">{t('backupInterval', lang)}</label>
                                                        <div ref={backupIntervalRef} className="relative">
                                                            <button
                                                                type="button"
                                                                onClick={() => setIsBackupIntervalOpen((prev) => !prev)}
                                                                className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-4 py-3 text-white outline-none focus:border-primary flex items-center justify-between gap-3"
                                                                aria-expanded={isBackupIntervalOpen}
                                                            >
                                                                <span>{backupService.getIntervalLabel(backupIntervalValue, lang)}</span>
                                                                <ChevronDown size={16} className={`text-slate-400 transition-transform ${isBackupIntervalOpen ? 'rotate-180' : ''}`} />
                                                            </button>
                                                            {isBackupIntervalOpen && (
                                                                <div className="absolute z-20 mt-2 w-full rounded-xl bg-slate-950/95 border border-white/10 shadow-xl overflow-hidden">
                                                                    {backupIntervalOptions.map((option) => (
                                                                        <button
                                                                            key={option}
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setIsBackupIntervalOpen(false);
                                                                                handleDraftChange('backupSettings', {
                                                                                    ...resolvedBackupSettings,
                                                                                    interval: option
                                                                                });
                                                                            }}
                                                                            className={`w-full text-left px-4 py-2 text-sm transition-colors ${option === backupIntervalValue
                                                                                ? 'bg-primary/20 text-white'
                                                                                : 'text-slate-200 hover:bg-white/5'
                                                                                }`}
                                                                        >
                                                                            {backupService.getIntervalLabel(option, lang)}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Retention */}
                                                    <div>
                                                        <div className="flex justify-between items-center mb-2">
                                                            <label className="text-xs text-slate-300">{t('backupRetention', lang)}</label>
                                                            <span className="text-xs text-slate-300 font-bold">
                                                                {resolvedBackupSettings.retentionValue || 10} {t('backupFiles', lang)}
                                                            </span>
                                                        </div>
                                                        <input
                                                            type="range"
                                                            min="3"
                                                            max="30"
                                                            step="1"
                                                            value={resolvedBackupSettings.retentionValue || 10}
                                                            onChange={(e) => handleDraftChange('backupSettings', {
                                                                ...resolvedBackupSettings,
                                                                retentionMode: 'count',
                                                                retentionValue: parseInt(e.target.value, 10)
                                                            })}
                                                            className="w-full accent-primary h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                                                        />
                                                        <div className="flex justify-between text-xs text-slate-500 mt-2">
                                                            <span>3</span>
                                                            <span>30</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Backup Status & Actions */}
                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="flex items-center justify-between mb-4">
                                                <div>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                                        <Clock size={16} className="text-emerald-400" /> {t('backupStatus', lang)}
                                                    </h4>
                                                    {lastBackupTime ? (
                                                        <p className="text-xs text-slate-300 mt-1">
                                                            {t('lastBackup', lang)}: {lastBackupTime.toLocaleString(lang)}
                                                        </p>
                                                    ) : (
                                                        <p className="text-xs text-slate-400 mt-1">{t('noBackupYet', lang)}</p>
                                                    )}
                                                </div>
                                                <button
                                                    onClick={handleBackupNow}
                                                    disabled={backupStatus === 'running' || !resolvedBackupSettings.folderPath}
                                                    className={`px-4 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 ${backupStatus === 'running'
                                                        ? 'bg-yellow-500/20 text-yellow-300 cursor-wait'
                                                        : backupStatus === 'success'
                                                            ? 'bg-emerald-500/20 text-emerald-300'
                                                            : 'bg-primary hover:bg-indigo-600 text-white disabled:opacity-50 disabled:cursor-not-allowed'
                                                        }`}
                                                >
                                                    {backupStatus === 'running' ? (
                                                        <><RefreshCw size={16} className="animate-spin" /> {t('backupRunning', lang)}</>
                                                    ) : backupStatus === 'success' ? (
                                                        <><CheckSquare size={16} /> {t('backupDone', lang)}</>
                                                    ) : (
                                                        <><Play size={16} /> {t('backupExportNow', lang)}</>
                                                    )}
                                                </button>
                                            </div>

                                            {/* Backup History */}
                                            {backupHistory.length > 0 && (
                                                <div className="mt-4 pt-4 border-t border-white/10">
                                                    <h5 className="text-xs text-slate-400 uppercase tracking-wider mb-3">{t('backupHistory', lang)}</h5>
                                                    <div className="space-y-2 max-h-40 overflow-y-auto custom-scrollbar">
                                                        {backupHistory.slice(0, 5).map((backup, idx) => (
                                                            <div key={idx} className="flex items-center justify-between text-xs bg-slate-900/50 rounded-lg px-3 py-2">
                                                                <span className="text-slate-300 truncate">{backup.name}</span>
                                                                <span className="text-slate-500">{new Date(backup.mtime).toLocaleDateString(lang)}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <section aria-label="AI 阅读资料" className="p-5 bg-white/5 rounded-2xl border border-white/10 space-y-3">
                                            <h4 className="text-base font-bold text-white">导出给 AI 分析</h4>
                                            <p className="text-sm text-slate-300">生成当前用户的本机阅读资料，确认范围后再导出。恢复软件请使用完整备份。</p>
                                            {user && <AIExportButton user={user} className="ub-button ub-primary"/>}
                                        </section>
                                        {/* Manual Backup Link */}
                                        <div className="p-4 bg-white/5 rounded-2xl border border-white/10 flex items-center justify-between">
                                            <div>
                                                <h4 className="text-sm font-bold text-white">{t('manualBackup', lang)}</h4>
                                                <p className="text-xs text-slate-300 mt-1">{t('manualBackupDesc', lang)}</p>
                                            </div>
                                            <button
                                                onClick={handleManualRestore}
                                                disabled={restoreBusy}
                                                className="bg-white/10 hover:bg-white/20 disabled:opacity-60 disabled:cursor-not-allowed text-white px-4 py-2 rounded-xl text-sm font-bold transition-colors"
                                            >
                                                {restoreBusy ? t('loading', lang) : t('openBackupRestore', lang)}
                                            </button>
                                        </div>

                                        <div className="p-6 bg-white/5 rounded-2xl border border-white/10">
                                            <div className="flex items-start justify-between gap-4">
                                                <div>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-2"><Database size={16} className="text-emerald-400" /> {t('storageMigrationTitle', lang)}</h4>
                                                    <p className="text-xs text-slate-300 mt-1">{t('storageMigrationDesc', lang)}</p>
                                                </div>
                                                <span className="text-[10px] uppercase tracking-widest text-emerald-300 bg-emerald-500/10 px-2 py-1 rounded-full">{storageStatusLabel}</span>
                                            </div>
                                            <p className="text-xs text-slate-400 mt-3">{storageStatusDetail}</p>
                                        </div>
                                    </div>
                                )}

                                {settingsTab === 'system' && (
                                    <div className="space-y-8">
                                        {window.katanos && <section className="p-6 bg-slate-900/50 rounded-2xl border border-white/10 space-y-4">
                                            <h3 className="text-lg font-bold text-white">窗口与关闭</h3>
                                            <label className="flex items-center justify-between gap-4 text-sm text-slate-200">
                                                <span>全屏无边框</span>
                                                <input type="checkbox" aria-label="全屏无边框" checked={draftUser.borderlessFullscreen === true} onChange={e => handleDraftChange('borderlessFullscreen', e.target.checked)} />
                                            </label>
                                            <label className="flex items-center justify-between gap-4 text-sm text-slate-200">
                                                <span>点击关闭按钮时</span>
                                                <SettingsSelect aria-label="点击关闭按钮时" className="bg-slate-900 border border-white/10 rounded-lg px-3 py-2" value={draftUser.closeBehavior || 'quit'} onChange={e => handleDraftChange('closeBehavior', e.target.value)}>
                                                    <option value="quit">自动保存并退出</option>
                                                    <option value="tray">自动保存并最小化到托盘</option>
                                                </SettingsSelect>
                                            </label>
                                            <p className="text-xs text-slate-400">保存更改后生效，下次启动继续使用。托盘图标可打开窗口，右键可退出；Esc 可离开全屏。</p>
                                        </section>}
                                        <div>
                                            <h2 className="text-2xl font-bold text-white mb-1">{t('systemSettings', lang)}</h2>
                                            <p className="text-slate-300 text-sm">{t('systemSettingsDesc', lang)}</p>
                                        </div>

                                        <DailySettings key={user.id} user={user}/>
                                        <GPTSettings user={draftUser} onChange={handleDraftChange}/>

                                    </div>
                                )}



                                </Suspense>
                            </div>
                        </div>
                        {(hasSettingsChanges || saveStatus === 'saved') && <div className="hk-settings-save-compact md:hidden">{settingsSaveControls}</div>}
                    </div>
                </div>
            )}</ModalPortal>

            {isSettingsOpen && (emojiPickerTarget || journalEmojiPickerTarget) && (
                <Suspense fallback={null}>
                    <EmojiPicker
                        title={journalEmojiPickerTarget ? t('journalMoodEmojiPickerTitle', lang) : t('calendarCategoryEmojiPickerTitle', lang)}
                        searchPlaceholder={t('emojiSearchPlaceholder', lang)}
                        emptyLabel={t('emojiSearchEmpty', lang)}
                        recentEmptyLabel={t('emojiPickerRecentEmpty', lang)}
                        tabAllLabel={t('emojiPickerTabAll', lang)}
                        tabRecentLabel={t('emojiPickerTabRecent', lang)}
                        categoryLabels={emojiCategoryLabels}
                        onSelect={handleEmojiSelect}
                        onClose={() => {
                            setEmojiPickerTarget(null);
                            setJournalEmojiPickerTarget(null);
                        }}
                    />
                </Suspense>
            )}

            <input
                type="file"
                ref={restoreFileInputRef}
                className="hidden"
                accept=".json"
                onChange={handleRestoreFileChange}
            />

            <FloatingPomodoro activePage={activePage} onNavigate={onNavigate} lang={lang} uiScale={uiScale} />

            {/* Unsaved Settings Confirmation Modal */}
            <ModalPortal>{showUnsavedConfirm && <>
                    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-md animate-fade-in">
                        <div className="glass-panel p-6 rounded-2xl shadow-2xl max-w-sm w-full mx-4 animate-scale-in">
                            <h3 className="text-lg font-bold text-white mb-2">{t('unsavedChangesTitle', lang)}</h3>
                            <p className="text-slate-300 text-sm mb-6">{t('unsavedChangesDesc', lang)}</p>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setShowUnsavedConfirm(false)}
                                    className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-bold text-sm hover:bg-slate-700 transition-colors"
                                >
                                    {t('cancel', lang)}
                                </button>
                                <button
                                    onClick={confirmCloseSettings}
                                    className="flex-1 py-2.5 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 font-bold text-sm hover:bg-red-500/20 transition-colors"
                                >
                                    {t('discardChanges', lang)}
                                </button>
                            </div>
                        </div>
                    </div>
                </>}</ModalPortal>
        </div>
    );
};

export default Layout;
