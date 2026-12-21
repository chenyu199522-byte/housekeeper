import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { User } from '../types'
import type { AIRequest, AIResult } from './bank-rewards/ai'
import type { ParsedCalendarEvent } from './aiTasks'

export type RewardInput = Pick<AIRequest, 'kind' | 'query' | 'sourceNote' | 'date' | 'requirements'>
export type RewardResponse = { index: number; input: RewardInput; result?: AIResult; error?: string }
export interface AIPage {
  id: string
  key: string
  label: string
  // Optional summaries are copied into the editable preview only on explicit request.
  optional?: { label: string; read: () => string }
  // Local, on demand. Never serialize the underlying work records into page context.
  bestDay?: (question: string) => string
  text?: string | (() => string)
  revision?: string | number
  task?: 'ask' | 'journal' | 'finance' | 'agenda' | 'rewards'
  missing?: string
  onJournal?: (draft: { mood: string; reflection: string }) => Promise<void>
  onEvent?: (draft: ParsedCalendarEvent) => void
  rewards?: () => RewardInput[]
  onRewards?: (rows: RewardResponse[]) => void
}
type Slot = { read: () => AIPage }
interface Bridge {
  register(slot: Slot): () => void
  open(slot?: Slot, main?:boolean): void
}

export const AssistantContext = createContext<Bridge | null>(null)
export interface AISession {
  scope: AIPage
  main?:boolean
  // Undefined allows the page default. An empty string means the selection was rejected.
  selected?: string
  live: () => boolean
  close: () => void
  slot?: Slot
}
function selectedText(): string | undefined {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) return undefined
  if (selection.rangeCount !== 1) return ''
  const range = selection.getRangeAt(0)
  const root = document.getElementById('hk-main-content')
  const common = range.commonAncestorContainer
  const ancestor = common instanceof Element ? common : common.parentElement
  const excluded = 'input,textarea,script,style,[hidden],[inert],[aria-hidden=true]'
  if (!root?.contains(common) || ancestor?.closest(excluded) || range.cloneContents().querySelector(excluded)) return ''
  return selection.toString().trim().slice(0, 12000)
}

// A slot expires even if the user navigates away and then comes back to the same key.
export function useAssistantHost(user: User | null, page: string, label: string) {
  const [shown, setShown] = useState<AISession | null>(null)
  const host = useMemo(() => {
    const slots = new Set<Slot>()
    let active: AISession | null = null
    const close = () => {
      active = null
      setShown(null)
    }
    const bridge: Bridge = {
      register(slot) {
        slots.add(slot)
        return () => {
          slots.delete(slot)
          if (active?.slot === slot && !active.main) close()
        }
      },
      open(slot = [...slots].at(-1), main = false) {
        if (!user?.id || (slot && !slots.has(slot)) || active) return
        const scope = slot?.read() ?? { id: user.id, key: page, label }
        if (scope.id !== user.id) return
        const session: AISession = {
          scope, main,
          slot,
          selected: scope.task === 'rewards' || page === 'assistantActivity' ? undefined : selectedText(),
          live: () => active === session && (main || !slot || slots.has(slot)),
          close: () => {
            if (active === session) close()
          },
        }
        active = session
        setShown(session)
      },
    }
    return {
      bridge,
      close,
      owns: (session: AISession) => active === session,
      dispose: () => {
        if (active) close()
        slots.clear()
      },
    }
  }, [page, user?.id, user?.apiKey, user?.aiModel, label])
  useLayoutEffect(() => host.dispose, [host])
  return { ...host, session: shown && host.owns(shown) && shown.live() ? shown : null }
}

export function useAIContext(context: AIPage) {
  const host = useContext(AssistantContext)
  const latest = useRef(context)
  useLayoutEffect(() => {
    latest.current = context
  })
  const slot = useMemo(
    () => ({ read: () => latest.current }),
    [
      context.id,
      context.key,
      context.label,
      context.task,
      context.revision,
      context.bestDay,
      typeof context.text === 'string' ? context.text : undefined,
    ],
  )
  useLayoutEffect(() => host?.register(slot), [host, slot])
  return () => host?.open(slot)
}
