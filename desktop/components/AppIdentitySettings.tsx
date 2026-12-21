import React, { useId, useRef, useState } from 'react';
import { Check, ImagePlus, RotateCcw, Stamp } from 'lucide-react';
import {
  defaultIdentity, makeAppIcon, nameLimit, saveAppIdentity, useAppIdentity, validAppName,
  type AppIdentity,
} from '../services/appIdentity';
import './app-identity-settings.css';

type Props = { defaultIcon: string; lang?: string };

export default function AppIdentitySettings({ defaultIcon, lang = 'zh' }: Props) {
  const en = lang === 'en';
  const demo = window.katanos?.demoMode === true;
  const saved = useAppIdentity();
  const [draft, setDraft] = useState<Partial<AppIdentity>>({});
  const [status, setStatus] = useState<'' | 'image' | 'storage' | 'saved'>('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const { name, icon } = { ...saved, ...draft };
  const preview = name.trim() || defaultIdentity.name;
  const invalid = !validAppName(name);
  const changed = name !== saved.name || icon !== saved.icon;
  const error = invalid
    ? (en ? 'Use a shorter name without hidden characters.' : '名称过长或含有隐藏字符，请修改。')
    : status === 'image'
      ? (en ? 'Choose a readable PNG, JPEG or WebP up to 4 MB. Try a smaller image.' : '请选用不超过 4 MB 的 PNG、JPEG 或 WebP 图片，尺寸过大请先缩小。')
      : status === 'storage'
        ? (en ? 'Could not save locally. Check available storage and try again.' : '本机保存失败，请检查存储空间后重试。')
        : '';

  async function choose(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const next = await makeAppIcon(file);
      setDraft(previous => ({ ...previous, icon: next }));
    } catch { setStatus('image'); }
    finally { setBusy(false); }
  }

  function apply(value: AppIdentity) {
    try {
      saveAppIdentity(value);
      setDraft({});
      setStatus('saved');
    } catch { setStatus('storage'); }
  }

  return <section className="hk-identity" aria-labelledby={id + '-heading'} aria-busy={busy}>
    <header>
      <h3 id={id + '-heading'}><Stamp size={17} aria-hidden />{en ? 'App name and icon' : '应用名称与图标'}</h3>
      <button type="button" disabled={busy || (!changed && saved.name === defaultIdentity.name && !saved.icon)}
        onClick={() => apply(defaultIdentity)}>
        <RotateCcw size={14} aria-hidden />{en ? 'Reset name and icon' : '重置名称与图标'}
      </button>
    </header>
    <div className="hk-identity-edit">
      <div className="hk-identity-preview">
        <img src={icon || defaultIcon} alt="" />
        <div>
          <small>{en ? 'Preview' : '预览'}</small>
          <strong translate="no" dir="auto">{invalid ? saved.name : preview}</strong>
        </div>
      </div>
      <div className="hk-identity-fields">
        <label htmlFor={id}>{en ? 'Display name' : '显示名称'}<small>{name.length} / {nameLimit}</small></label>
        <input id={id} type="text" autoComplete="off" value={name} placeholder={defaultIdentity.name}
          aria-invalid={invalid} aria-describedby={id + '-message'}
          onChange={event => { setDraft({ ...draft, name: event.target.value }); setStatus(''); }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!invalid && !busy && changed) apply({ name, icon });
          }} />
        <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void choose(file);
          }} />
        <div className="hk-identity-actions">
          <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
            <ImagePlus size={15} aria-hidden />
            {busy ? (en ? 'Preparing…' : '处理中…') : (en ? 'Choose icon' : '选择图标')}
          </button>
          {icon && <button type="button" disabled={busy} onClick={() => { setDraft({ ...draft, icon: '' }); setStatus(''); }}>
            {en ? 'Use theme icon' : '使用主题图标'}
          </button>}
          <button type="button" className="hk-identity-apply" disabled={busy || invalid || !changed}
            onClick={() => apply({ name, icon })}>
            <Check size={15} aria-hidden />{en ? 'Apply' : '应用更改'}
          </button>
        </div>
      </div>
    </div>
    <p id={id + '-message'} role="status" aria-live="polite" data-error={!!error}>
      {error || (status === 'saved' && (en ? 'Applied. ' : '已应用。'))}
      {!error && (demo
        ? (en ? 'Demo changes last only for this session.' : '体验模式下仅本次生效。')
        : (en ? 'Only on this device. Clear the name to restore Housekeeper.' : '仅保存在本机，名称留空可恢复 Housekeeper。'))}
      {!error && ' PNG / JPEG / WebP · ≤ 4 MB'}
    </p>
  </section>;
}
