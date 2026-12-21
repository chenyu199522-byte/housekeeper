import {useCallback, useLayoutEffect, useRef, useState} from 'react';

export function useWindowFullscreen(userId: string | undefined, preferred: boolean) {
  const [isFullscreen, setFullscreen] = useState(() =>
    window.katanos?.setFullScreen ? preferred : Boolean(document.fullscreenElement));
  const generation = useRef(0);

  const requestFullscreen = useCallback(async (next: boolean) => {
    const request = ++generation.current;
    const native = window.katanos;
    setFullscreen(next);
    try {
      let actual: boolean;
      if (native?.setFullScreen) {
        actual = await native.setFullScreen(next);
      } else {
        if (next) await document.documentElement.requestFullscreen();
        else if (document.fullscreenElement) await document.exitFullscreen();
        actual = Boolean(document.fullscreenElement);
      }
      if (request === generation.current) setFullscreen(actual);
    } catch {
      let actual = Boolean(document.fullscreenElement);
      try { if (native?.isFullScreen) actual = await native.isFullScreen(); } catch { /* Window was closed. */ }
      if (request === generation.current) setFullscreen(actual);
    }
  }, []);

  useLayoutEffect(() => {
    const accept = (enabled: boolean) => {
      ++generation.current; // A native event supersedes an older pending reply.
      setFullscreen(enabled);
    };
    const domChange = () => accept(Boolean(document.fullscreenElement));
    const unsubscribe = window.katanos?.onFullScreenChanged?.(accept);
    if (!window.katanos?.setFullScreen) document.addEventListener('fullscreenchange', domChange);
    return () => {
      ++generation.current;
      unsubscribe?.();
      document.removeEventListener('fullscreenchange', domChange);
    };
  }, []);

  useLayoutEffect(() => {
    // Lay out the saved mode before the startup-ready signal reveals the window.
    if (userId && window.katanos?.setFullScreen) void requestFullscreen(preferred);
  }, [userId, preferred, requestFullscreen]);

  return {isFullscreen, requestFullscreen};
}
