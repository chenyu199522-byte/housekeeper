import React, {useState} from 'react'
import {ArrowLeft, ArrowRight, Check, CreditCard, GripVertical} from 'lucide-react'
import {preferenceKey,standalone,type BoardCard} from './BoardCard'
import {nextRepaymentDate} from '../../services/financeReminders'
import './card-order.css'

const labels = {
  default: '默认顺序',
  date: '还款日期',
  amount: '欠款从高到低',
  name: '账户名称',
  custom: '自定义顺序',
}
type Mode = keyof typeof labels
type Preference = {mode: Mode; manual: string[]}

function creditPreferences(key: string): Preference {
  try {
    const pref = JSON.parse(localStorage.getItem(key) || 'null')
    if (pref && Object.hasOwn(labels, pref.mode) && Array.isArray(pref.manual)
      && pref.manual.every(id => typeof id === 'string')) return pref
  } catch {}
  return {mode: 'default', manual: []}
}

// Reorder only the visible slots. A search, a status filter or a pinned group
// must never silently move the cards that are outside the current selection.
export function moveVisible(saved: string[], visible: string[], from: string, to: string) {
  const start = visible.indexOf(from), end = visible.indexOf(to)
  if (start < 0 || end < 0 || start === end) return saved
  const order = [...new Set([...saved, ...visible])]
  const slots = new Set(visible)
  const next = visible.slice()
  next.splice(start, 1)
  next.splice(end, 0, from)
  let index = 0
  return order.map(id => slots.has(id) ? next[index++] : id)
}

type Props = {
  key?: string
  storageKey: string
  today: string
  accounts: BoardCard[]
  visible: BoardCard[]
  name: (card: BoardCard) => string
  columns: string
  columnPicker: React.ReactNode
  tile: (card: BoardCard) => React.ReactNode
}

export function CreditArea({storageKey, today, accounts, visible, name, columns, columnPicker, tile}: Props) {
  const [pref, setPref] = useState(() => creditPreferences(storageKey))
  const [editing, edit] = useState(false)
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  const [announcement, announce] = useState('')
  const save = (value: Preference) => {
    setPref(value)
    try { localStorage.setItem(storageKey, JSON.stringify(value)) } catch {}
  }
  const manual = [...new Set([...pref.manual, ...accounts.map(preferenceKey)])]
  const rank = new Map(manual.map((id, index) => [id, index]))
  const date = (a: BoardCard) => {
    const day = standalone(a) ? a.dueDay : a.account.repaymentDay
    return (!standalone(a) && a.date) || (day ? nextRepaymentDate(today,day) : '9999-12-31')
  }
  const sort = (cards: BoardCard[]) => cards.slice().sort((a, b) => {
    switch (pref.mode) {
      case 'date': return date(a).localeCompare(date(b))
      case 'amount': {
        const x = standalone(a) ? null : a.amounts.debtCents, y = standalone(b) ? null : b.amounts.debtCents
        return x == null ? (y == null ? 0 : 1) : y == null ? -1 : y - x
      }
      case 'name': return name(a).localeCompare(name(b), 'zh', {numeric: true})
      case 'custom': return rank.get(preferenceKey(a))! - rank.get(preferenceKey(b))!
      default: return 0
    }
  })
  const items = sort(visible)
  const resetDrag = () => { setSource(''); setTarget('') }
  function change(mode: Mode) {
    const firstCustom = mode === 'custom' && !pref.manual.length
    save({mode, manual: firstCustom ? sort(accounts).map(preferenceKey) : pref.manual})
    edit(mode === 'custom')
    resetDrag()
  }
  function move(id: string, dest?: BoardCard) {
    if (!editing || !dest || !id || id === dest.id) return
    const from = items.find(a => a.id === id)
    if (!from) return
    save({mode: 'custom', manual: moveVisible(manual, items.map(preferenceKey), preferenceKey(from), preferenceKey(dest))})
    announce(name(from) + ' 已移至第 ' + (items.indexOf(dest) + 1) + ' 位')
  }
  return <section className="cc-order">
    <header className="ah-heading"><CreditCard/><h3>信用卡</h3><small>{items.length} 张</small><i/>
      {pref.mode === 'custom' && <button type="button" className="pv-edit" onClick={() => { edit(!editing); resetDrag() }}>
        {editing ? <Check/> : <GripVertical/>}{editing ? '完成排序' : '调整顺序'}
      </button>}
      <select aria-label="信用卡排序" value={pref.mode} onChange={e => change(e.target.value as Mode)}>
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {columnPicker}
    </header>
    <div className={'ah-grid ' + columns}>
      {items.map((a, i) => !editing ? tile(a) :
        <div key={a.id} className="cc-sort-cell" data-over={target === a.id} draggable tabIndex={0}
          role="group" aria-label={name(a) + '，第 ' + (i + 1) + ' 位，左右键调整顺序'} aria-keyshortcuts="ArrowLeft ArrowRight"
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            e.stopPropagation()
            move(a.id, items[i + (e.key === 'ArrowLeft' ? -1 : 1)])
          }}
          onDragStart={e => {e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.id); setSource(a.id)}}
          onDragOver={e => {if (source) {e.preventDefault(); setTarget(a.id)}}}
          onDrop={e => {e.preventDefault(); move(source, a); resetDrag()}}
          onDragEnd={resetDrag}>
          <div inert>{tile(a)}</div>
          <div className="pv-move"><GripVertical/><span>拖动排序</span>
            <button type="button" aria-label={name(a) + '前移'} disabled={!i} onClick={() => move(a.id, items[i-1])}><ArrowLeft/></button>
            <button type="button" aria-label={name(a) + '后移'} disabled={i === items.length-1} onClick={() => move(a.id, items[i+1])}><ArrowRight/></button>
          </div>
        </div>)}
    </div>
    {editing && <span className="sr-only" role="status">{announcement}</span>}
  </section>
}
