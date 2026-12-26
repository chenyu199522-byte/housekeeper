import React, { useEffect, useRef, useState } from 'react'
import { Mic, Square, X } from 'lucide-react'
import { isMacDesktop } from './layout/desktopPlatform'
import type { SpeechResult, VoiceCapabilities } from '../electron/speech/provider'

type VoiceBridge = {
  assistantVoiceStatus?: () => Promise<VoiceCapabilities>
  listenAssistantVoice?: (language:string, onReady:() => void) => Promise<SpeechResult>
  stopAssistantVoice?: () => Promise<void>
  cancelAssistantVoice?: () => Promise<void>
}
type VoiceProps = {
  inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  onInsert: (updatedText:string) => void
  disabled?: boolean
}
const fallback = '本机听写不可用，可直接打字。'
const languageName = (tag:string) => tag === 'zh-CN' ? '中文' : tag === 'en-US' ? '英语' : tag

export function AssistantVoice({ inputRef, onInsert, disabled = false }: VoiceProps) {
  const api = window.katanos as VoiceBridge | undefined
  const [capabilities, setCapabilities] = useState<VoiceCapabilities>()
  const [language, setLanguage] = useState('')
  const [phase, setPhase] = useState<'idle'|'starting'|'listening'|'stopping'>('idle')
  const [hint, setHint] = useState('')
  const active = useRef(false)
  const sequence = useRef(0)
  const cancel = () => {
    sequence.current++
    if (!active.current) return
    active.current = false
    void api?.cancelAssistantVoice?.().catch(() => {})
  }
  useEffect(() => {
    let current = true
    api?.assistantVoiceStatus?.().then(status => {
      if (!current) return
      setCapabilities(status)
      if (status.offline && status.available && status.language) setLanguage(status.language)
      else setHint(fallback)
    }).catch(() => { if (current) setHint(fallback) })
    return () => { current = false }
  }, [api])
  useEffect(() => {
    if (disabled) {
      cancel()
      setPhase('idle')
      setHint('')
    }
    return cancel
  }, [disabled])
  if (isMacDesktop()) return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" disabled={disabled} onClick={() => {
        inputRef.current?.focus()
        setHint('请按 Mac 的听写快捷键。可在「系统设置」的「键盘」中查看或启用听写。')
      }}>
        <Mic size={16} aria-hidden />系统听写
      </button>
      {hint && <span className="hk-ai-note" role="status">{hint}</span>}
    </div>
  )
  if (!api?.listenAssistantVoice || !api.assistantVoiceStatus) return null

  const discard = () => {
    cancel()
    setPhase('idle')
    setHint('已取消，原文保留。')
    inputRef.current?.focus()
  }
  const listen = async () => {
    const input = inputRef.current
    if (active.current) {
      if (phase === 'stopping') return
      setPhase('stopping')
      setHint('正在结束听写…')
      const token = sequence.current
      try { await api.stopAssistantVoice!() }
      catch { if (token === sequence.current && active.current) discard() }
      return
    }
    if (!language || !input || input.disabled || input.readOnly || disabled) return
    const run = ++sequence.current
    const draft = input.value
    const start = input.selectionStart ?? draft.length
    const end = input.selectionEnd ?? start
    active.current = true
    setPhase('starting')
    setHint('正在启动本机听写…')
    try {
      const result = await api.listenAssistantVoice!(language, () => {
        if (run === sequence.current && active.current) {
          setPhase('listening')
          setHint('请说一句，最长 15 秒。')
        }
      })
      if (run !== sequence.current || input !== inputRef.current) return
      if (result.status === 'cancelled') {
        setHint('已取消，原文保留。')
        return
      }
      if (input.value !== draft || input.disabled || input.readOnly) {
        setHint('输入内容已更改，未插入语音。')
        return
      }
      input.focus()
      if (result.status !== 'recognized' || !result.text) {
        setHint(result.status === 'empty' ? '没有听清，请重试或直接打字。' : fallback)
        return
      }
      const next = draft.slice(0, start) + result.text + draft.slice(end)
      if (input.maxLength >= 0 && next.length > input.maxLength) {
        setHint('识别结果超出输入长度，原文已保留。')
        return
      }
      const caret = start + result.text.length
      onInsert(next)
      setHint('已填入，核对后再发送。')
      requestAnimationFrame(() => {
        if (run === sequence.current && input.value === next && document.activeElement === input)
          input.setSelectionRange(caret, caret)
      })
    } catch {
      if (run === sequence.current) setHint(fallback)
    } finally {
      if (run === sequence.current) {
        active.current = false
        setPhase('idle')
      }
    }
  }
  const idle = phase === 'idle'
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" disabled={disabled || !language || phase === 'stopping'} onClick={listen}
        aria-pressed={!idle} title={capabilities?.name ? capabilities.name + ' · 离线听写，仅填入文字' : '本机离线听写'}>
        {idle ? <Mic size={16} aria-hidden /> : <Square size={15} aria-hidden />}
        {idle ? '语音输入' : '结束听写'}
      </button>
      {!idle ? (
        <button type="button" aria-label="取消听写" title="取消听写，保留原文" onClick={discard}><X size={16} aria-hidden /></button>
      ) : language && capabilities?.languages.length > 1 ? (
        <select aria-label="本机听写语言" disabled={disabled} value={language} onChange={e => setLanguage(e.target.value)}
          className="rounded-md bg-transparent px-1 py-1 text-xs text-slate-300" style={{ colorScheme:'dark' }}>
          {capabilities.languages.map(tag => <option key={tag} value={tag}>{languageName(tag)}</option>)}
        </select>
      ) : null}
      <span className="hk-ai-note" role="status">{hint}</span>
    </div>
  )
}
