import React, { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { setAccess, type Access, type Permissions } from '../services/aiAutomation'

const choices = [
  ['automatic', '自动执行可撤销的操作', '按你的指令记录收支、添加卡片或更新资料。高风险变更仍需确认。'],
  ['journal', '允许读写日记', '按需向模型发送日记内容。可随时关闭。'],
  ['web', '允许公开检索', '可用本次问题查公开资料、核对活动链接。'],
] as const
export function AssistantPermissions({
  owner,
  value,
  done,
  dismiss,
  lock,
}: {
  owner: string
  value?: Access
  done: (v?: Access) => void
  dismiss: () => void
  lock: (v: boolean) => void
}) {
  const [options, set] = useState<Permissions>(value ?? { automatic: true, journal: true, web: true })
  const [error, setError] = useState(''),
    [saving, busy] = useState(false)
  async function save(next?: Permissions) {
    if (saving) return
    busy(true)
    lock(true)
    try {
      done(await setAccess(owner, next))
    } catch {
      setError('权限未能确认，请检查本机存储后重试。')
    } finally {
      busy(false)
      lock(false)
    }
  }
  return (
    <section className="ha-permissions" aria-label="助手授权">
      <h3>
        <ShieldCheck size={20} />
        {value ? '助手权限' : '授权管家助手'}
      </h3>
      <p>
        仅用于当前资料。助手会把页名、指令、最近对话、附文和按需查询的资料（包括财务、工作、档案等）发送给你配置的
        API。后续按此设置执行。
      </p>
      <div>
        {choices.map(([k, label, helper]) => (
          <label key={k}>
            <span>
              {label}
              <small>{helper}</small>
            </span>
            <input
              type="checkbox"
              checked={options[k]}
              onChange={(e) => set({ ...options, [k]: e.target.checked })}
              disabled={saving}
            />
          </label>
        ))}
      </div>
      <p>可在「助手设置」调整或撤回。执行结果见「操作记录」。Dot 和每日简报沿用各自权限。</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        {value && (
          <button className="ha-revoke" disabled={saving} onClick={() => void save()}>
            撤回授权
          </button>
        )}
        <button autoFocus onClick={dismiss} disabled={saving}>
          {value ? '取消' : '暂不授权'}
        </button>
        <button className="hk-ai-primary" disabled={saving} onClick={() => void save(options)}>
          {value ? '保存权限' : '同意并继续'}
        </button>
      </footer>
    </section>
  )
}
