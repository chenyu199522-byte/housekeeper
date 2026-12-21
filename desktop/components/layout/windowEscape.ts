import {useLayoutEffect, useRef} from 'react';

// Portals can be siblings in document.body even when the dialogs are nested.
// Keep their opening order. An exiting surface gives up Escape immediately.
const layers: {current: (() => void) | undefined}[] = [];

export function useWindowEscapeLayer(open: boolean, dismiss?: () => void) {
  const item = useRef(dismiss);
  useLayoutEffect(() => { item.current = dismiss; });
  useLayoutEffect(() => {
    if (!open) return;
    layers.push(item);
    return () => {
      const index = layers.indexOf(item);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [open]);
}

export const activeWindowEscapeLayer = () => layers.at(-1);
