import { getCurrentUserSettings } from './currentUser'
import { storageGetRaw, storageSetBatch } from './storage'

export type Activity = {
  id: string
  at: string
  source: 'api' | 'external' | 'user' | 'system'
  action: string
  module: string
  summary: string
  details?: string
  status: 'started' | 'ok' | 'blocked' | 'failed' | 'cancelled' | 'undone' | 'uncertain'
  risk?: boolean
  canUndo?: boolean
  requestId?: string
  targetId?: string
}
export type UndoInfo =
  | { kind: 'batch'; batchId: string }
  | { kind: 'card' | 'offer' | 'work' | 'departure'; id: string; digest: string; prior?: string }
export type PlanMetadata = {
  module: string
  action: string
  summary: string
  details?: string
  auto: boolean
  risk?: boolean
  undo?: UndoInfo
}
type Fields = Omit<Activity, 'id' | 'at' | 'status' | 'canUndo'>
type Patch = Partial<Pick<Activity, 'summary' | 'details' | 'risk' | 'targetId'>> & {
  status: Exclude<Activity['status'], 'started'>
  undo?: UndoInfo
}
type Entry = Activity & { undo?: UndoInfo }
const observers = new Map<string, Set<() => void>>()
const current = new Set<string>()
const locked = new Set<string>()
let tail: Promise<unknown> = Promise.resolve()
function serial<T>(job: () => Promise<T>) {
  const next = tail.then(job, job)
  tail = next.catch(() => {})
  return next
}
export function verifyOwner(owner: string) {
  if (!owner || getCurrentUserSettings()?.id !== owner) throw Error('当前资料已切换，请重新打开。')
}
const base = (owner: string) => 'hk:activity:v1:' + encodeURIComponent(owner) + ':'
const corrupt = () => Error('操作记录不完整，请检查本机存储。')
function last(owner: string) {
  const value = Number(storageGetRaw(base(owner) + 'last') ?? 0)
  if (!Number.isSafeInteger(value) || value < 0) throw corrupt()
  return value
}
function page(owner: string, n: number): Entry[] {
  const raw = storageGetRaw(base(owner) + n)
  if (n === 0) return []
  if (!raw) throw corrupt()
  try {
    const entries = JSON.parse(raw)
    if (
      Array.isArray(entries) &&
      entries.length &&
      entries.every((e) => typeof e?.id === 'string' && e.id.startsWith(n + '-'))
    )
      return entries
  } catch {}
  throw corrupt()
}
function find(owner: string, id: string) {
  const n = Number(id.split('-')[0])
  if (!Number.isSafeInteger(n) || n <= 0) throw corrupt()
  const rows = page(owner, n),
    item = rows.find((r) => r.id === id)
  if (!item) throw Error('没有找到原操作。')
  return { n, rows, item }
}
function clean(text: string) {
  return text
    .normalize('NFKC')
    .replace(
      /(?:sk-[\w-]{10,}|enc\$\S+|bearer\s+\S+|https?:\/\/\S+|(?:api[\s_-]*key|password|密码|口令|token|验证码|卡号|安全码|cvv|cvc|密钥)\s*[:=：为是]?\s*\S+|(?:\d[ -]?){13,}|[^\s@]+@[a-z0-9.-]+\.[a-z]{2,})/gi,
      '[已隐藏]',
    )
    .replace(/[\u0000-\u0008\u202a-\u202e\u2066-\u2069]/g, '')
}
function notify(owner: string) {
  observers.get(owner)?.forEach((f) => {
    try {
      f()
    } catch {}
  })
}
export function subscribeActivity(owner: string, f: () => void) {
  const set = observers.get(owner) || new Set<() => void>()
  set.add(f)
  observers.set(owner, set)
  return () => {
    set.delete(f)
    if (!set.size) observers.delete(owner)
  }
}
// Only a short page of the local log changes. It never enters a profile, prompt or business undo snapshot.
export async function startActivity(owner: string, fields: Fields): Promise<string> {
  return serial(async () => {
    verifyOwner(owner)
    let n = last(owner),
      rows = page(owner, n)
    if (!n || rows.length >= 96) {
      n++
      rows = []
    }
    const id = n + '-' + crypto.randomUUID()
    rows.push({
      id,
      at: new Date().toISOString(),
      status: 'started',
      source: fields.source,
      module: clean(fields.module),
      action: clean(fields.action),
      summary: clean(fields.summary),
      details: fields.details && clean(fields.details),
      risk: fields.risk,
      requestId: fields.requestId && clean(fields.requestId),
      targetId: fields.targetId && clean(fields.targetId),
    })
    await storageSetBatch([
      [base(owner) + n, JSON.stringify(rows)],
      [base(owner) + 'last', String(n)],
    ])
    current.add(id)
    notify(owner)
    return id
  })
}
export async function finishActivity(owner: string, id: string, patch: Patch): Promise<void> {
  return serial(async () => {
    try {
      const { rows, n, item } = find(owner, id)
      if (item.status !== 'started' && !(item.status === 'ok' && patch.status === 'undone'))
        throw Error('该操作已结束。')
      item.status = patch.status
      for (const k of ['summary', 'details', 'targetId'] as const)
        if (patch[k] !== undefined) item[k] = clean(patch[k]!)
      if (patch.risk) item.risk = true
      item.undo = patch.status === 'ok' ? patch.undo : undefined
      await storageSetBatch([[base(owner) + n, JSON.stringify(rows)]])
    } finally {
      current.delete(id)
      notify(owner)
    }
  })
}
export async function listActivity(owner: string): Promise<Activity[]> {
  verifyOwner(owner)
  const result: Activity[] = []
  for (let n = last(owner); n > 0; n--)
    for (const { undo, ...e } of page(owner, n).reverse()) {
      if (e.status === 'started' && !current.has(e.id)) {
        e.status = 'uncertain'
        e.risk = true
        e.details = [e.details, '上次未取得完成回执，请到来源模块核实。'].filter(Boolean).join('\n')
      }
      result.push({ ...e, canUndo: e.status === 'ok' && !!undo && !locked.has(e.id) })
    }
  return result
}
export async function undoActivity(owner: string, eventId: string): Promise<string> {
  verifyOwner(owner)
  const { item } = find(owner, eventId)
  if (!item.undo || item.status !== 'ok' || locked.has(eventId)) throw Error('此项已撤销或无法再次撤销。')
  locked.add(eventId)
  try {
    const logId = await startActivity(owner, {
      source: 'user',
      module: item.module,
      action: '撤销',
      summary: '撤销 · ' + item.summary,
      targetId: eventId,
    })
    let applied = false
    try {
      const { reverseOperation } = await import('./aiUndo')
      verifyOwner(owner)
      const result = await reverseOperation(owner, item.undo)
      applied = true
      await finishActivity(owner, eventId, { status: 'undone' })
      await finishActivity(owner, logId, { status: 'ok' })
      return result
    } catch (error) {
      if (applied) throw Error('已执行撤销，但回执不完整，请检查原模块。')
      await finishActivity(owner, logId, {
        status: 'blocked',
        risk: true,
        details: '没有覆盖后续更改。请检查原始记录、关联或当前资料。',
      })
      throw error
    }
  } finally {
    locked.delete(eventId)
    notify(owner)
  }
}
