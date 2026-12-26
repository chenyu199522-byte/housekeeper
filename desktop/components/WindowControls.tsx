/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React from 'react';
import { Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { useTranslation } from '../services/useTranslation';
import { isMacDesktop } from './layout/desktopPlatform';
import { MacWindowControls } from './layout/MacWindowControls';

interface WindowControlsProps {
  lang: string;
  isFullscreen: boolean;
  onToggle: () => void;
  className?: string;
}

const WindowControls: React.FC<WindowControlsProps> = ({ lang, className, isFullscreen, onToggle }) => {
  const { t } = useTranslation(lang);

  const handleMinimize = () => {
    if (window.katanos?.minimize) {
      void window.katanos.minimize();
    }
  };

  const handleClose = () => {
    window.dispatchEvent(new CustomEvent('katanos:openExitPrompt'));
  };

  if (!isFullscreen && isMacDesktop()) {
    return <MacWindowControls close={handleClose} minimize={handleMinimize} fullscreen={onToggle} />;
  }

  return (
    <div className={`window-no-drag flex items-center gap-2 ${className || ''}`.trim()}>
      <button
        onClick={handleMinimize}
        className="hk-window-control p-2 rounded-lg transition-colors"
        title={t('minimizeWindow', lang)}
        aria-label={t('minimizeWindow', lang)}
      >
        <Minus size={14} />
      </button>
      <button
        onClick={onToggle}
        className="hk-window-control p-2 rounded-lg transition-colors"
        title={isFullscreen ? t('exitFullscreen', lang) : t('enterFullscreen', lang)}
        aria-label={isFullscreen ? t('exitFullscreen', lang) : t('enterFullscreen', lang)}
      >
        {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
      <button
        onClick={handleClose}
        className="hk-window-control hk-window-close p-2 rounded-lg transition-colors"
        title={t('exitPromptTitle', lang)}
        aria-label={t('exitPromptTitle', lang)}
      >
        <X size={14} />
      </button>
    </div>
  );
};

export default WindowControls;
