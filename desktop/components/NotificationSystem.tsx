/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { X, Bell, AlertTriangle, CheckCircle } from 'lucide-react';
import {dueCountdown, dateLabel} from '../services/boardCountdown';
import { calendarReminderCheck } from '../services/calendarReminder';
import { db } from '../services/db';
import { getCurrentUserSettings } from '../services/currentUser';
import { useTranslation } from '../services/useTranslation';
import { User, Notification } from '../types';
import { useSurfacePresence } from './motion';

interface NotificationSystemProps {
  user: User | null;
}

// Extended Notification type for internal use
interface ExtendedNotification extends Notification {
  autoClose?: boolean;
  duration?: number;
}

const NotificationItem: React.FC<{ 
  notif: ExtendedNotification; 
  onClose: (id: string) => void 
}> = ({ notif, onClose }) => {
  const [progress, setProgress] = useState(1);
  const [open, setOpen] = useState(true);
  const surface = useRef<HTMLDivElement>(null);
  const present = useSurfacePresence(open, surface, 'toast');

  useEffect(() => {
    if (!open && !present) onClose(notif.id);
  }, [open, present, notif.id, onClose]);

  useEffect(() => {
    if (notif.autoClose) {
      // Start animation slightly after mount to ensure transition triggers
      const animTimer = setTimeout(() => setProgress(0), 50);
      
      // Auto close timer
      const closeTimer = setTimeout(() => {
        setOpen(false);
      }, notif.duration || 10000);

      return () => {
        clearTimeout(animTimer);
        clearTimeout(closeTimer);
      };
    }
  }, [notif.autoClose, notif.duration, notif.id, onClose]);

  return present ? (
    <div 
      ref={surface}
      role={notif.type === 'alert' ? 'alert' : 'status'}
      inert={!open}
      aria-hidden={!open || undefined}
      data-notification
      data-exiting={!open}
      className="hk-notification pointer-events-auto w-80 max-w-[calc(100vw-2rem)] glass-panel bg-[#1e293b]/95 rounded-2xl p-4 shadow-2xl border border-white/15 relative overflow-hidden"
    >
      <div className="flex gap-3 items-start mb-1">
         <div className={`mt-1 p-2 rounded-xl shrink-0 ${
             notif.type === 'alert' ? 'bg-red-500/20 text-red-400' : 
             notif.type === 'success' ? 'bg-emerald-500/20 text-emerald-400' : 
             'bg-indigo-500/20 text-indigo-400'
         }`}>
            {notif.type === 'alert' ? <AlertTriangle size={20} /> : 
             notif.type === 'success' ? <CheckCircle size={20} /> : 
             <Bell size={20} />}
         </div>
         <div className="flex-1 min-w-0">
            <h4 className="font-semibold text-sm text-white break-words pr-4">{notif.title}</h4>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed break-words">{notif.message}</p>
         </div>
         <button 
            onClick={() => setOpen(false)}
            className="text-slate-300 hover:text-white hover:bg-white/10 rounded-full p-1 transition-colors absolute top-2 right-2"
            title="关闭通知"
         >
            <X size={16} />
         </button>
      </div>
      
      {/* Progress Bar */}
      {notif.autoClose && (
        <div className="absolute bottom-0 left-0 w-full h-1 bg-white/10">
          <div 
            className="h-full w-full origin-left bg-white/40 transition-transform ease-linear"
            style={{ 
              transform: `scaleX(${progress})`,
              transitionDuration: `${notif.duration || 10000}ms` 
            }}
          />
        </div>
      )}
    </div>
  ) : null;
};

export const NotificationSystem: React.FC<NotificationSystemProps> = ({ user }) =>
  <ProfileNotifications key={user?.id} user={user} />;

const ProfileNotifications: React.FC<NotificationSystemProps> = ({ user }) => {
  const [notifications, setNotifications] = useState<ExtendedNotification[]>([]);
  const { t } = useTranslation();
  
  const reminderCheck = React.useMemo(
    () => user?.id ? calendarReminderCheck(user.id) : undefined, [user?.id]
  );

  // Use Web Audio API for reliable offline sound generation
  const audioContextRef = useRef<AudioContext | null>(null);
  const userRef = useRef<User | null>(user);
  
  const lang = user?.language || 'zh';

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    // Initialize Audio Context
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioContextRef.current = new AudioContextClass();
      }
    } catch (e) {
      console.warn("Web Audio API not supported");
    }

    // Function to unlock audio context on user interaction
    const unlockAudio = () => {
      const ctx = audioContextRef.current;
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().then(() => {
           // Remove listener once unlocked
           document.removeEventListener('click', unlockAudio);
           document.removeEventListener('keydown', unlockAudio);
        }).catch(e => console.error(e));
      }
    };

    document.addEventListener('click', unlockAudio);
    document.addEventListener('keydown', unlockAudio);

    return () => {
      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
      audioContextRef.current?.close();
    };
  }, []);

  const playSound = useCallback(() => {
      if (userRef.current?.soundEnabled === false) return;
      const ctx = audioContextRef.current;
      if (!ctx) return;

      // Create a pleasant "Glass Ping" sound using oscillator
      try {
          const oscillator = ctx.createOscillator();
          const gainNode = ctx.createGain();

          oscillator.connect(gainNode);
          gainNode.connect(ctx.destination);

          // Sine wave for clean tone
          oscillator.type = 'sine';
          
          // Frequency sweep: 880Hz (A5) -> 440Hz (A4) quickly
          const now = ctx.currentTime;
          oscillator.frequency.setValueAtTime(880, now);
          oscillator.frequency.exponentialRampToValueAtTime(500, now + 0.3);

          // Volume envelope: Attack -> Decay
          gainNode.gain.setValueAtTime(0, now);
          gainNode.gain.linearRampToValueAtTime(0.15, now + 0.05); // Attack
          gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.5); // Decay

          oscillator.start(now);
          oscillator.stop(now + 0.5);
      } catch (e) {
          console.warn("Failed to play notification sound", e);
      }
  }, []);

  // Function to add a visual notification
  const addNotification = useCallback((title: string, message: string, type: 'info' | 'alert' | 'success' = 'info', autoClose = true, duration = 10000, silent = false) => {
    const id = Math.random().toString(36).substr(2, 9);
    setNotifications(prev => [...prev, { id, title, message, type, autoClose, duration }]);
    if (!silent) playSound();
  }, [playSound]);

  useEffect(() => {
    const handleCustomNotification = (event: Event) => {
      const detail = (event as CustomEvent)?.detail as
        | { title?: string; message?: string; type?: 'info' | 'alert' | 'error' | 'success'; duration?: number; silent?: boolean }
        | undefined;
      if (!detail?.title || !detail?.message) return;
      addNotification(detail.title, detail.message, detail.type === 'error' ? 'alert' : detail.type || 'info', true, detail.duration, detail.silent);
    };

    window.addEventListener('katanos:notify', handleCustomNotification);
    return () => window.removeEventListener('katanos:notify', handleCustomNotification);
  }, [addNotification]);

  useEffect(() => {
    if (!user?.id) return;
    const key = 'katanos_countdown_notified_' + user.id;
    let delivered: Record<string,string> = {};
    try { delivered = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { /* Empty history. */ }
    const check = () => {
      const profile = getCurrentUserSettings();
      if (profile?.id !== user.id) return;
      const now = new Date();
      for (const entry of profile.reminderBoard?.countdowns ?? []) {
        const due = dueCountdown(entry, now);
        if (!due || delivered[entry.id] === due.key) continue;
        delivered[entry.id] = due.key;
        try { localStorage.setItem(key, JSON.stringify(delivered)); } catch { /* Also deduplicated in memory. */ }
        const message = dateLabel(due.date,entry.calendar === 'lunar') + (entry.time ? ' · '+entry.time : '');
        addNotification(entry.title,message,'info',true,14000,entry.alert?.sound !== 'glass');
        if (entry.alert?.sound === 'birthday' && profile.soundEnabled !== false) {
          const ctx = audioContextRef.current;
          if (ctx && ctx.state !== 'closed') {
            [523.25,523.25,587.33,523.25,698.46,659.25].forEach((pitch,i) => {
              const tone=ctx.createOscillator(),gain=ctx.createGain(),start=ctx.currentTime+i*.19;
              tone.frequency.value=pitch;gain.gain.setValueAtTime(.0001,start);
              gain.gain.exponentialRampToValueAtTime(.09,start+.02);gain.gain.exponentialRampToValueAtTime(.0001,start+.22);
              tone.connect(gain);gain.connect(ctx.destination);tone.start(start);tone.stop(start+.23);
            });
          }
        }
        if (document.hidden && 'Notification' in window && window.Notification.permission === 'granted') {
          new window.Notification(entry.title,{body:message,silent:true,tag:due.key});
        }
      }
    };
    check();
    const timer=window.setInterval(check,15000);window.addEventListener('focus',check);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',check);};
  }, [user?.id,addNotification]);

  useEffect(() => {
    if (!user || !reminderCheck) return;
    let active = true;

    const checkEvents = async () => {
      const events = await db.events.list(user.id);
      if (!active) return;
      for (const {event,minutesUntil} of reminderCheck(events,Date.now(),user.notificationAdvance ?? 30)) {
        const message = minutesUntil <= 1 ? t('startingNow', lang) :
          `${t('startsIn', lang)} ${minutesUntil} ${t('minutes', lang)}`;
        addNotification(
          `${t('reminder', lang)}: ${event.title}`,
          message,
          minutesUntil < 10 ? 'alert' : 'info',
          false
        );
      }
    };

    // Initial check
    checkEvents();

    // Check every 30 seconds for better precision
    const interval = setInterval(checkEvents, 30000);

    return () => { active = false; clearInterval(interval); };
  }, [user, reminderCheck, addNotification, lang]);

  const handleClose = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  // Render Logic - Bottom Right
  return (
    <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-[100] flex flex-col gap-3 pointer-events-none items-end">
      {notifications.map(notif => (
        <NotificationItem 
          key={notif.id} 
          notif={notif} 
          onClose={handleClose} 
        />
      ))}
    </div>
  );
};
