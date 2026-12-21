import React, { useEffect, useState } from 'react'
import { Keyboard, PanelsTopLeft } from 'lucide-react'

type Entry = 'shortcut' | 'floating'
type Launcher = Record<Entry, boolean> & { available: boolean; busy: boolean; error: string }
type DesktopBridge = {
  assistantLauncherStatus?: () => Promise<Launcher>
  onAssistantLauncherChanged?: (callback: () => void) => () => void
  setAssistantLauncher?: (key: Entry, enabled: boolean) => Promise<Launcher>
}
const desktop = () => window.katanos as DesktopBridge | undefined

export function AssistantLauncherSettings() {
  const api = desktop()
  const [state, setState] = useState<Launcher>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!api?.assistantLauncherStatus) return
    let current = 0
    const refresh = async () => {
      const run = ++current
      try {
        const data = await api.assistantLauncherStatus!()
        if (run === current) setState(data)
      } catch {
        if (run === current) setError('暂时无法读取桌面入口，可从托盘打开助手。')
      }
    }
    const off = api.onAssistantLauncherChanged?.(refresh)
    void refresh()
    return () => { current++; off?.() }
  }, [api])
  if (!api?.setAssistantLauncher) return null
  const toggle = async (key: Entry) => {
    if (saving || !state?.available || state.busy) return
    setError('')
    setSaving(true)
    try {
      setState(await api.setAssistantLauncher!(key, !state[key]))
    } catch {
      setError('此设置未生效，请回到当前窗口重试。')
    } finally { setSaving(false) }
  }
  return (
    <details className="hk-ai-local">
      <summary className="cursor-pointer">桌面唤起</summary>
      <p className="hk-ai-note mt-2">管家运行时，右键托盘图标即可打开助手。以下入口仅对这台电脑的当前资料生效。</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {(['shortcut', 'floating'] as const).map(key => {
          const Icon = key === 'shortcut' ? Keyboard : PanelsTopLeft
          return (
            <button key={key} type="button" role="switch" aria-checked={!!state?.[key]}
              disabled={!state?.available || state.busy || saving} onClick={() => toggle(key)}>
              <Icon size={16} aria-hidden />
              {key === 'shortcut' ? 'Ctrl + Shift + 空格' : '桌面悬浮按钮'}
              <span aria-hidden>{state?.[key] ? '已开' : '已关'}</span>
            </button>
          )
        })}
      </div>
      {state?.floating && <p className="hk-ai-note mt-2">拖动左侧圆点移动按钮，右键可隐藏。</p>}
      {(state?.error || error) && <p className="hk-ai-warning" role="alert">{error || state?.error}</p>}
    </details>
  )
}
