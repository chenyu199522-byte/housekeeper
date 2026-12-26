import React from 'react';
import { Maximize2, Minus, X } from 'lucide-react';
import './macWindowControls.css';

interface MacWindowControlsProps {
  close: () => void;
  minimize: () => void;
  fullscreen?: () => void;
  closeDisabled?: boolean;
}

export function MacWindowControls({close, minimize, fullscreen, closeDisabled}: MacWindowControlsProps) {
  return (
    <div className="hk-mac-controls window-no-drag">
      <button type="button" disabled={closeDisabled} title="关闭管家" aria-label="关闭管家" onClick={close}>
        <X aria-hidden />
      </button>
      <button type="button" title="最小化" aria-label="最小化" onClick={minimize}>
        <Minus aria-hidden />
      </button>
      {fullscreen && <button type="button" title="全屏" aria-label="全屏" onClick={fullscreen}>
        <Maximize2 aria-hidden />
      </button>}
    </div>
  );
}
