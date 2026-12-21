import React, { useEffect, useRef, useState } from 'react';
import { Check, Upload } from 'lucide-react';
import { appBackgroundKind, resolveAppBackground, type WallpaperMode } from '../services/appBackground';
import { DEFAULT_THEME_ID, THEME_OPTIONS } from '../services/themes';
import { useTranslation } from '../services/useTranslation';
import './appearance-picker.css';

interface Props {
  theme?: string;
  background?: string;
  mode?: WallpaperMode;
  lang: string;
  onTheme: (theme: string) => void;
  onBackground: (mode: WallpaperMode, uploaded?: string) => void;
}

export default function AppearancePicker({theme, background, mode, lang, onTheme, onBackground}: Props) {
  const {t} = useTranslation(lang);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<FileReader | null>(null);
  const [uploadError, setUploadError] = useState(false);
  const storedKind = appBackgroundKind(background);
  const selectedKind = mode || storedKind;
  const customImage = storedKind === 'custom' ? background : undefined;
  const wallpapers = [
    {kind: 'none', label: 'bgNone'}, {kind: 'default', label: 'bgDefaultApp'},
    {kind: 'stars', label: 'bgStars'}, {kind: 'custom', label: 'bgCustom'},
  ] as const;
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);

  const choose = (kind: WallpaperMode) => {
    pending.current?.abort();
    pending.current = null;
    setUploadError(false);
    if (kind === 'custom' && !customImage) input.current?.click();
    else onBackground(kind);
  };

  const upload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    pending.current?.abort();
    setUploadError(false);
    const reader = new FileReader();
    pending.current = reader;
    reader.onerror = () => setUploadError(true);
    reader.onload = async () => {
      const url = reader.result;
      if (typeof url !== 'string') return;
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
        if (pending.current === reader) onBackground('custom', url);
      } catch {
        if (pending.current === reader) setUploadError(true);
      }
    };
    reader.readAsDataURL(file);
  };

  return <div className="appearance-picker">
    <section aria-labelledby="wallpaper-title">
      <h3 id="wallpaper-title">{t('appBackground')}</h3>
      <div className="wallpaper-options">
        {wallpapers.map(({kind, label}) => {
          const image = resolveAppBackground(customImage, kind);
          return <button type="button" key={kind} data-wallpaper-option={kind}
            aria-pressed={selectedKind === kind} onClick={() => choose(kind)}>
            <span aria-hidden="true" className="wallpaper-swatch" style={image ? {backgroundImage: 'url(' + JSON.stringify(image) + ')'} : undefined}>
              {kind === 'custom' && !customImage && <Upload size={17}/>}
            </span>
            <span>{t(label)}</span>
            {selectedKind === kind && <Check className="picker-check" size={14} aria-hidden="true"/>}
          </button>;
        })}
      </div>
      <input type="file" ref={input} aria-label={t('bgCustom')} hidden accept="image/*" onChange={upload}/>
      {customImage && <button type="button" className="replace-wallpaper" onClick={() => input.current?.click()}>{t('bgReplace')}</button>}
      {uploadError && <p role="alert">{t('bgReadError')}</p>}
    </section>
    <section aria-labelledby="theme-title">
      <h3 id="theme-title">{t('themeTitle')}</h3>
      <div className="theme-options">
        {THEME_OPTIONS.map(option => {
          const active = option.id === (theme || DEFAULT_THEME_ID);
          return <button type="button" key={option.id} data-theme-option={option.id}
            aria-pressed={active} onClick={() => onTheme(option.id)}>
            <span aria-hidden="true" className={'palette-swatch ' + (option.material || 'dark')} style={{background: option.preview}}>
              <i style={{borderColor: option.primary}}/>
            </span>
            <span>{t(option.labelKey)}</span>
            {active && <Check className="picker-check" size={14} aria-hidden="true"/>}
          </button>;
        })}
      </div>
    </section>
  </div>;
}
