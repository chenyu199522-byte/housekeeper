import {configureDisplayLanguage} from './services/langlib/display';
/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import {useProtection, useTimersAllowed} from './components/Protection';
import { financeCatalog } from './services/financeCatalog';
import React, { Suspense, lazy, useCallback, useState, useEffect, useRef } from 'react';
import { HashRouter as Router } from 'react-router-dom';
import Layout from './components/Layout';
import ModuleDeck from './components/layout/ModuleDeck';
import { User } from './types';
import { db } from './services/db';
import { NotificationSystem } from './components/NotificationSystem';
import { useTranslation } from './services/useTranslation';
import {ClockFormat} from './components/date/ClockFormat';
import { PomodoroProvider } from './services/PomodoroContext';
import { DEFAULT_THEME_ID, applyTheme } from './services/themes';
import { getLastProfileTheme, setLastProfileTheme } from './services/localSettings';
import {modulesService, loaderForRoute, type ModuleLoader} from './services/modules';
import {installAssistantEntryBridge} from './services/assistantListener';
import {startArrivalScheduler} from './services/ub-ledger/arrivalScheduler';
import {startDriveBackupWorker} from './services/driveBackup';
import {startDailyClose} from './services/dailyClose';
import {useLocalToday} from './services/useLocalToday';
import {usePageNavigation} from './services/usePageNavigation';
import {takeNavigation} from './services/navigation';
import {WorkNavigation, type FinanceOrigin} from './components/WorkNavigation';
import {warmCommonPages, warmIdlePages} from './services/warmCommonPages';
import {resolveAppBackground} from './services/appBackground';

let homeRequest: ReturnType<ModuleLoader> | undefined;
const loadHome = () => homeRequest ??= loaderForRoute('todo')!();
const Todo = lazy(loadHome);
const loadedPages = new WeakMap<ModuleLoader, React.ComponentType<{user:User}>>();

const preparing = new WeakMap<ModuleLoader, Promise<void>>();
// Keep the previous page visible until the new module and its styles have loaded.
function preparePage(destination:string) {
  const load = loaderForRoute(destination);
  if (load && !loadedPages.has(load)) {
    const pending = preparing.get(load);
    if (pending) return pending;
    const request = destination === 'todo' ? loadHome() : load();
    const ready = request.then(module => {
      if (loaderForRoute(destination) !== load) {
        throw new Error('模块已更新或移除，请重新选择。');
      }
      loadedPages.set(load, module.default);
    }).finally(() => preparing.delete(load));
    preparing.set(load, ready);
    return ready;
  }
}

// This effect runs only when the resolved page (or its error message) has
// actually committed, never when Suspense is still showing its fallback.
function StartupReady({ sent, wallpaper }: { sent: React.RefObject<boolean>; wallpaper?: string }) {
  useEffect(() => {
    if (sent.current || !window.katanos?.signalReady) return;
    let finished = false;
    function cleanUp() {
      finished = true;
      window.clearTimeout(deadline);
    }
    function reveal() {
      if (finished) return;
      cleanUp();
      sent.current = true;
      void window.katanos?.signalReady?.();
    }
    // The native window waits for composition. Frame callbacks here can be
    // throttled until it is shown, even with a fully decoded wallpaper.
    const deadline = window.setTimeout(reveal, 600);
    if (wallpaper) {
      const image = new Image();
      image.src = wallpaper;
      void image.decode().then(reveal, reveal);
    } else reveal();
    return cleanUp;
  }, [sent, wallpaper]);
  return null;
}

type PageErrorProps = React.PropsWithChildren<{ready: React.ReactNode}>;
class PageErrorBoundary extends React.Component<PageErrorProps, {error: Error | null}> {
  declare readonly props: PageErrorProps;
  state = {error: null as Error | null};
  static getDerivedStateFromError(error: Error) { return {error}; }
  render() {
    if (this.state.error) return <div className="p-8 text-slate-200" role="alert" data-page-error>
      页面加载失败，请重新打开个人管家。{String(this.state.error)}
      {this.props.ready}
    </div>;
    return this.props.children;
  }
}

const demo = window.katanos?.demoMode===true;
import {previewArea} from './services/demoPreview';
const initialPage = demo?(previewArea()?'finance':'demoGuide'):'todo';
let sample:Promise<void>|undefined;
function App() {
  const { t } = useTranslation();
  const readySent = useRef(false);
  const timersAllowed=useTimersAllowed();
  const protection=useProtection();
  const preventWarming=!!(protection?.locked||protection?.migrating||protection?.damaged);
  const timerRef=useRef(timersAllowed);
  timerRef.current=timersAllowed;
  const [startupError, setStartupError] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const habitToday = useLocalToday();
  useEffect(() => {
    if (!user?.id) return;
    void db.habits.sync(user.id).catch(() => window.dispatchEvent(new CustomEvent('katanos:notify', {
      detail: { title: '自动记录未保存', message: '习惯记录保存失败，请稍后重试。', type: 'warning' }
    })));
  }, [user?.id, habitToday]);
  const [requestedPage, navigate, origin] = usePageNavigation<FinanceOrigin>(initialPage, preparePage);
  useEffect(() => {
    if (!user || preventWarming) return;
    const enabled = (route: string) => modulesService.isRouteAccessible(user, route);
    const stopIntent = warmCommonPages(enabled, preparePage);
    const stopIdle = warmIdlePages(route => {
      const loader = loaderForRoute(route);
      return !!loader && !loadedPages.has(loader) && enabled(route);
    }, preparePage, () => readySent.current || !window.katanos?.signalReady);
    return () => { stopIntent(); stopIdle(); };
  }, [user, preventWarming]);
  const setActivePage = useCallback((destination: string) =>
    navigate(modulesService.resolveRoute(user, destination)), [navigate, user]);
  const workNavigation = React.useMemo(() => ({
    origin: user && origin?.userId === user.id ? origin : undefined,
    visit: (destination: 'finance' | 'ubLedger', from: FinanceOrigin) => {
      if (from.userId === user?.id && modulesService.isRouteAccessible(user, destination)) {
        // Supersede an older record jump that may still be waiting for a cold import.
        takeNavigation(destination);
        void navigate(destination, from);
      }
    },
  }), [user, origin, navigate]);
  const route = modulesService.resolveRoute(user, requestedPage);
  const loader = loaderForRoute(route);
  const prepared = loader && loadedPages.get(loader);
  // A replacement can also happen while the previous page is saving.
  // The sidebar must never identify a different module from the one on screen.
  const activePage = prepared ? route : 'todo';
  const Page = prepared ?? Todo;
  const [isExitBusy, setIsExitBusy] = useState(false);
  const [exitError,setExitError] = useState('');
  const closingRef = useRef(false);
  const [devModeUntil, setDevModeUntil] = useState<number | null>(null);
  const [glitchActive, setGlitchActive] = useState(false);
  const [katanaActive, setKatanaActive] = useState(false);
  const userRef = useRef<User | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const devModeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const konamiIndexRef = useRef(0);
  const konamiLockRef = useRef(false);
  useEffect(() => {
    if (!user?.id || !window.katanos?.onBankImportRequest) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void import('./services/bankImport').then(({startBankImportWorker}) => {
      if (!disposed) stop = startBankImportWorker(user.id,()=>timerRef.current);
    }).catch(() => {
      if (!disposed) window.dispatchEvent(new CustomEvent('katanos:notify',{
        detail:{type:'warning',title:'银行导入没有启动',message:'请重新启动个人管家后核对导入状态。'}
      }));
    });
    return () => { disposed = true; stop?.(); };
  },[user?.id]);
  useEffect(()=>!demo&&user?.id&&timersAllowed?startArrivalScheduler(user.id,()=>!closingRef.current):undefined,[user?.id,timersAllowed]);
  useEffect(()=>!demo&&user?.id?installAssistantEntryBridge(user.id):undefined,[user?.id]);
  useEffect(()=>!demo&&user?.id&&timersAllowed?startDriveBackupWorker():undefined,[user?.id,timersAllowed]);
  useEffect(()=>!demo&&user?.id&&timersAllowed?startDailyClose(user.id,()=>!closingRef.current):undefined,[user?.id,timersAllowed]);
  useEffect(()=>{
    if(requestedPage!=='finance'||!user?.financeAccounts?.length)return;
    let stopped=false;
    void import('./components/FinanceWalletPicture').then(m=>{
      if(!stopped)m.prepareWalletPictures(user.financeAccounts);
    }).catch(()=>{ /* Face components retry on demand. */ });
    return ()=>{stopped=true};
  },[requestedPage,user?.financeAccounts]);

  useEffect(() => {
    let isMounted = true;
    async function loadProfile() {
      await db.init();
      if (!isMounted) return;
      if(demo&&!db.profile.getCurrentUser()) await (sample ??= import('./services/demoData').then(m=>m.seedDemo()));
      const currentUser = await db.profile.ensureCurrent();
      if (currentUser) return financeCatalog.initialize(currentUser.id);
    }
    // Mount the shell and its first real page together. Windows can present
    // a previously painted Suspense placeholder when it reveals a hidden HWND.
    void Promise.all([loadProfile(), preparePage(initialPage)]).then(([profile]) => {
      if (isMounted && profile) setUser(profile);
    }).catch(error => { if (isMounted) setStartupError(String(error)); });

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const changed=()=>setUser(db.profile.getCurrentUser());
    const navigate=(event:Event)=>setActivePage((event as CustomEvent).detail.page);
    window.addEventListener('katanos:profile-changed',changed);window.addEventListener('katanos:navigate',navigate);
    return()=>{window.removeEventListener('katanos:profile-changed',changed);window.removeEventListener('katanos:navigate',navigate);};
  },[setActivePage]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (!user) applyTheme(getLastProfileTheme() || DEFAULT_THEME_ID);
  }, [user]);

  const effectAudio = useCallback(() => {
    const Audio = window.AudioContext || (window as any).webkitAudioContext;
    if (!Audio || userRef.current?.soundEnabled === false) return null;
    const ctx: AudioContext = audioContextRef.current ??= new Audio();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return ctx;
  }, []);
  useEffect(() => () => {
    void audioContextRef.current?.close();
    audioContextRef.current = null;
  }, []);

  useEffect(() => {
    if (!devModeUntil) return;
    if (devModeTimeoutRef.current) {
      clearTimeout(devModeTimeoutRef.current);
    }
    const remainingMs = Math.max(0, devModeUntil - Date.now());
    devModeTimeoutRef.current = setTimeout(() => {
      setDevModeUntil(null);
      const lang = userRef.current?.language || 'zh';
      window.dispatchEvent(new CustomEvent('katanos:notify', {
        detail: {
          title: t('devModeExpiredTitle', lang),
          message: t('devModeExpiredMessage', lang),
          type: 'info',
          duration: 6000,
        },
      }));
    }, remainingMs);
    return () => {
      if (devModeTimeoutRef.current) {
        clearTimeout(devModeTimeoutRef.current);
      }
    };
  }, [devModeUntil]);

  useEffect(() => {
    const handleKatana = () => {
      setKatanaActive(true);
      window.setTimeout(() => setKatanaActive(false), 700);
      const ctx = effectAudio();
      if (!ctx) return;
      const duration = 0.08;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) {
        const fade = 1 - i / data.length;
        data[i] = (Math.random() * 2 - 1) * fade;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(700, ctx.currentTime);
      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0.001, ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
      source.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(ctx.destination);
      source.start(ctx.currentTime);
      source.stop(ctx.currentTime + duration);
    };
    window.addEventListener('katanos:katana', handleKatana);
    return () => window.removeEventListener('katanos:katana', handleKatana);
  }, [effectAudio]);

  useEffect(() => {
    const KONAMI_SEQUENCE = [
      'arrowup',
      'arrowup',
      'arrowdown',
      'arrowdown',
      'arrowleft',
      'arrowright',
      'arrowleft',
      'arrowright',
      'b',
      'a',
    ];

    const playKonamiSound = () => {
      const ctx = effectAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();
      oscillator.type = 'square';
      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);
      oscillator.frequency.setValueAtTime(880, now);
      oscillator.frequency.setValueAtTime(660, now + 0.08);
      oscillator.frequency.setValueAtTime(990, now + 0.16);
      gainNode.gain.setValueAtTime(0.001, now);
      gainNode.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      oscillator.start(now);
      oscillator.stop(now + 0.3);
    };

    const triggerKonami = () => {
      if (konamiLockRef.current) return;
      konamiLockRef.current = true;
      window.setTimeout(() => {
        konamiLockRef.current = false;
      }, 1500);
      setGlitchActive(true);
      window.setTimeout(() => setGlitchActive(false), 1200);
      playKonamiSound();
      const durationMs = 3 * 60 * 1000;
      setDevModeUntil(Date.now() + durationMs);
      const lang = userRef.current?.language || 'zh';
      window.dispatchEvent(new CustomEvent('katanos:notify', {
        detail: {
          title: t('devModeEnabledTitle', lang),
          message: t('devModeEnabledMessage', lang).replace('{minutes}', '3'),
          type: 'success',
          duration: 6000,
        },
      }));
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const expected = KONAMI_SEQUENCE[konamiIndexRef.current];
      if (key === expected) {
        konamiIndexRef.current += 1;
        if (konamiIndexRef.current >= KONAMI_SEQUENCE.length) {
          konamiIndexRef.current = 0;
          triggerKonami();
        }
        return;
      }
      konamiIndexRef.current = key === KONAMI_SEQUENCE[0] ? 1 : 0;
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [effectAudio]);

  useEffect(() => {
    const close = async (forceQuit = false) => {
      if (closingRef.current) return;
      closingRef.current = true;
      setIsExitBusy(true);
      setExitError('');
      try {
        const profile = userRef.current;
        if (profile) await db.saveBeforeClose(profile.id);
        if (window.katanos?.confirmClose) {
          await window.katanos.confirmClose(!forceQuit && profile?.closeBehavior === 'tray' ? 'tray' : 'quit');
        } else window.close();
      } catch (error) {
        setExitError(`保存未完成，窗口已保留：${String(error)}`);
        window.dispatchEvent(new CustomEvent('katanos:notify', { detail: {
          title: '保存未完成，窗口已保留', message: String(error), type: 'error',
        } }));
      } finally {
        closingRef.current = false;
        setIsExitBusy(false);
      }
    };
    const requested = () => { void close(); };
    const unsubscribe = window.katanos?.onRequestClose(force => { void close(force); });
    window.addEventListener('katanos:openExitPrompt', requested);
    return () => { unsubscribe?.(); window.removeEventListener('katanos:openExitPrompt', requested); };
  }, []);

  const handleUserUpdate = (updatedUser: User) => {
    setUser(updatedUser);
    if (updatedUser.theme) {
      setLastProfileTheme(updatedUser.theme);
    }
  };

  const isDevModeActive = devModeUntil !== null;

  const appLang = user?.language || window.katanos?.initialLanguage || 'zh';
  configureDisplayLanguage(appLang,user);
  React.useLayoutEffect(()=>{
    document.documentElement.lang=appLang==='zh'?'zh-CN':appLang;
    if (user) void window.katanos?.setDisplayLanguage?.(appLang).catch(()=>{});
  },[appLang,user?.id]);
  const startupReady = <StartupReady sent={readySent} wallpaper={user
    ? resolveAppBackground(user.appBackground, user.wallpaperMode) : undefined} />;

  if(!user) return <Router>
    <div className="p-8 text-slate-200" role={startupError ? 'alert' : 'status'}>{startupError||'正在载入个人资料…'}</div>
    {startupError && startupReady}
    {isExitBusy&&<div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 text-white" role="status">正在保存…</div>}
    {exitError&&<div className="fixed bottom-6 left-6 right-6 z-[301] rounded-xl bg-slate-900 p-4 text-red-300" role="alert">{exitError}</div>}
  </Router>;

  return (
    <PomodoroProvider>
      <Router>
        {!demo&&<NotificationSystem user={user} />}
        <ClockFormat.Provider value={user.clockUse12h === true}>
        <Layout
          user={user}
          activePage={activePage}
          onNavigate={setActivePage}
          onUserUpdate={handleUserUpdate}
          devModeActive={isDevModeActive}
          devModeEndsAt={devModeUntil}
        >
          <ModuleDeck key={user.id} route={activePage} page={Page} user={user} day={habitToday} fromWork={!!workNavigation.origin}>
            <PageErrorBoundary ready={startupReady}>
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full text-slate-300 text-sm">
                    {t('loading', appLang)}
                  </div>
                }
              >
                <WorkNavigation.Provider value={workNavigation}>
                  <Page user={user} />
                </WorkNavigation.Provider>
                {startupReady}
              </Suspense>
            </PageErrorBoundary>
          </ModuleDeck>
        </Layout>
        </ClockFormat.Provider>
        {isDevModeActive && (
          <div className="konami-terminal-persistent">
            <div className="konami-terminal-label">DEV MODE</div>
          </div>
        )}
        {glitchActive && <div className="konami-terminal-flash" />}
        {katanaActive && (
          <div className="katana-overlay">
            <div className="katana-cut" />
          </div>
        )}

        {isExitBusy && <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40 text-white" role="status">正在保存…</div>}
      </Router>
    </PomodoroProvider>
  );
}

export default App;
