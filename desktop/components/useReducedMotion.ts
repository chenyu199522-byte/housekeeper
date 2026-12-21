import {useSyncExternalStore} from 'react';

const query = '(prefers-reduced-motion: reduce)';
const snapshot = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia(query).matches : false;
const subscribe = (notify: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(query);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
};

/** Follow system changes without altering the user's saved visual preference. */
export const useReducedMotion = () => useSyncExternalStore(subscribe, snapshot, () => false);
