import React, { useRef, useState } from 'react';
import { GripVertical, ArrowUp, ArrowDown, ToggleLeft, ToggleRight } from 'lucide-react';
import type { User, ModuleId } from '../types';
import { modulesService, reorderModules } from '../services/modules';
import { db } from '../services/db';
import { t } from '../services/translations';

export default function ModuleSettings({ user, draft, onToggle, onOrderSaved }: {
  user: User; draft: User; onToggle: (id: ModuleId, enabled: boolean) => void; onOrderSaved: (user: User) => void;
}) {
  const source = useRef<ModuleId | null>(null);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<ModuleId | null>(null);
  const modules = modulesService.getModulesForUser(draft);
  const move = async (from: ModuleId, to: ModuleId) => {
    if (saving.current || from === to || from === 'todo' || to === 'todo') return;
    saving.current = true; setError('');
    try { onOrderSaved(await db.profile.updateSettings(user.id, { moduleOrder: reorderModules(draft.moduleOrder, from, to) })); }
    catch (e) { setError(`排序保存失败：${(e as Error).message}`); }
    finally { saving.current = false; setTarget(null); source.current = null; }
  };
  return <div className="space-y-3" aria-label="主模块排序">
    <p className="text-sm text-slate-300">提醒事项是主页，固定第一。其他模块可拖动手柄或使用上移、下移按钮调整顺序，自动保存。</p>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {modules.map((mod, index) => {
      const Icon = mod.icon, label = t(mod.labelKey, user.language || 'zh');
      return <div key={mod.id} data-module-id={mod.id}
        onDragOver={e => { e.preventDefault(); setTarget(mod.id); }}
        onDrop={e => { e.preventDefault(); if (source.current) void move(source.current, mod.id); }}
        className={`p-4 rounded-2xl border transition-colors ${target === mod.id ? 'border-primary bg-primary/10' : 'border-white/10 bg-white/5'}`}>
        <div className="flex items-center gap-3">
          <button draggable={mod.id !== 'todo'} disabled={mod.id === 'todo'} aria-label={`拖动${label}`} className="cursor-grab text-slate-400 hover:text-white disabled:opacity-20 disabled:cursor-default"
            onDragStart={e => { source.current = mod.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', mod.id); }}
            onDragEnd={() => { source.current = null; setTarget(null); }}><GripVertical size={20}/></button>
          <Icon size={22} className="text-primary"/>
          <div className="flex-1"><h4 className="text-sm font-bold text-white">{label}</h4><p className="text-xs text-slate-400">{t(mod.descriptionKey, user.language || 'zh')}</p></div>
          <button aria-label={`上移${label}`} disabled={index <= 1} className="p-2 disabled:opacity-20" onClick={() => void move(mod.id, modules[index - 1].id)}><ArrowUp size={16}/></button>
          <button aria-label={`下移${label}`} disabled={mod.id === 'todo' || index === modules.length - 1} className="p-2 disabled:opacity-20" onClick={() => void move(mod.id, modules[index + 1].id)}><ArrowDown size={16}/></button>
          <button disabled={mod.id === 'todo'} title={mod.id === 'todo' ? '提醒事项是主页，始终启用' : undefined} aria-label={`${mod.enabled ? '关闭' : '开启'}${label}`} onClick={() => onToggle(mod.id, !mod.enabled)} className={`p-2 rounded-lg disabled:opacity-50 ${mod.enabled ? 'bg-primary text-white' : 'bg-slate-800 text-slate-400'}`}>{mod.enabled ? <ToggleRight size={24}/> : <ToggleLeft size={24}/>}</button>
        </div>
      </div>;
    })}
  </div>;
}
