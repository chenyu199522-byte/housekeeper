import React, { useRef, useState, useLayoutEffect, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUp,
  CheckCheck,
  ChevronRight,
  CreditCard,
  FileText,
  Globe2,
  Layers,
  MessageCirclePlus,
  PanelTop,
  Settings2,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import type { User } from '../types'
import type { AISession } from '../services/aiContext'
import { assistantReview } from '../services/langlib/assistantReview'
import { runAgent, safeQuestion, type AgentAnswer, type ChatLine } from '../services/aiAgent'
import { AssistantPermissions } from './AssistantPermissions'
import {
  accessFor,
  agentTrail,
  assertAccess,
  autoAllowed,
  logOutcome,
  planLabels,
  saveAgentPlan,
  type Access,
} from '../services/aiAutomation'
import { undoActivity } from '../services/assistantActivity'
import { openAssistantActivity } from '../services/navigation'
import { AssistantVoice } from './AssistantVoice'
import { AssistantLauncherSettings } from './AssistantLauncherSettings'
import './ai-workspace.css'
import './assistant-home.css'
const AIWorkspace = lazy(() => import('./AIWorkspace'))
type Props = { session: AISession; user: User; openSettings: () => void }
type Pending = AgentAnswer & { grant: Access; requestId: string }
const englishSamples = [
  { Icon: Wallet, title: 'Log an expense', sample: 'I spent $18 on lunch today. Record it as dining.' },
  { Icon: Globe2, title: 'Review a bank bonus', sample: 'Check this bank offer and record it as an account opening bonus. ' },
  { Icon: FileText, title: 'Write a journal entry', sample: 'Turn the following notes into a journal entry for today.' },
  { Icon: CreditCard, title: 'Check card benefits', sample: 'Which benefits on the cards in my wallet are still unused this month?' },
]
const samples = [
  { Icon: Wallet, title: '记一笔账', sample: '今天午饭花了 18 美元，记到餐饮。' },
  { Icon: Globe2, title: '看开户活动', sample: '帮我核对这条银行开户优惠，登记为开户活动。 ' },
  { Icon: FileText, title: '整理日记', sample: '帮我把今天这段话整理成一篇日记。' },
  { Icon: CreditCard, title: '查卡片福利', sample: '查一下我的卡夹，哪些本月福利还没用？' },
]
export default function AssistantHome(props: Props) {
  const [classic, setClassic] = useState(false)
  if (classic)
    return (
      <Suspense fallback={null}>
        <AIWorkspace {...props} audit />
      </Suspense>
    )
  return <Home {...props} classic={() => setClassic(true)} />
}
function Home({ session, user, openSettings, classic }: Props & { classic: () => void }) {
  const el = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null)
  const running = useRef<AbortController | null>(null),
    saving = useRef(false)
  const [busy, setBusy] = useState('')
  const [permission, showPermission] = useState<'send' | 'edit' | 'classic'>()
  const [grant, setGrant] = useState(() => accessFor(user.id))
  const reviewing = useRef<Pending | undefined>(undefined)
  const discard = () => {
    const old = reviewing.current
    reviewing.current = undefined
    if (old)
      void logOutcome(
        user.id,
        { source: 'user', requestId: old.requestId, ...planLabels(old.plan?.metadata), action: '取消保存' },
        'cancelled',
      ).catch(() => setError('取消操作未能记录。'))
  }
  const launchClassic = () => {
    if (!user.apiKey || accessFor(user.id)) classic()
    else {
      setTools(false)
      showPermission('classic')
    }
  }
  const [text, setText] = useState(''),
    [attachment, setAttachment] = useState<string>()
  const [lines, setLines] = useState<ChatLine[]>([]),
    [pending, setPending] = useState<Pending>(),
    [error, setError] = useState('')
  const [tools, setTools] = useState(false),
    [writing, setWriting] = useState(false)
  const page = session.scope.label
  const end = () => {
    running.current?.abort()
    running.current = null
    discard()
  }
  useLayoutEffect(() => {
    const dialog = el.current!
    dialog.showModal()
    input.current?.focus()
    return () => {
      end()
      dialog.close()
    }
  }, [])
  useLayoutEffect(() => {
    const view = scroll.current
    if (!view) return
    if (permission || pending || tools || (!lines.length && !busy && !error)) view.scrollTop = 0
    else view.scrollTop = view.scrollHeight
  }, [lines, busy, pending, permission, error, tools])
  const busyNow = !!busy || !!pending || writing || !!permission
  const close = () => {
    if (!saving.current) {
      end()
      session.close()
    }
  }
  const reset = () => {
    end()
    showPermission(undefined)
    setPending(undefined)
    setText('')
    setBusy('')
    setError('')
    setLines([])
    setAttachment(undefined)
    input.current?.focus()
  }
  function cancel() {
    if (saving.current) return
    end()
    showPermission(undefined)
    setPending(undefined)
    setBusy('')
    setError('')
    setLines((l) => [...l, { who: 'receipt', text: '已取消，未保存。' }])
    setTimeout(() => input.current?.focus(), 0)
  }
  async function commit(p: Pending, automatic: boolean) {
    if (saving.current || !p.plan || !session.live()) return
    saving.current = true
    reviewing.current = undefined
    setWriting(true)
    setError('')
    try {
      const result = await saveAgentPlan(user.id, p.plan, p.grant, p.requestId, automatic)
      if (session.live())
        setLines((l) => [...l, { who: 'receipt', text: result.text, undoId: result.canUndo ? result.id : undefined }])
    } catch (e) {
      if (session.live()) setError(e instanceof Error ? e.message : '保存结果待核对，请检查原模块。')
    } finally {
      saving.current = false
      setWriting(false)
      setPending(undefined)
      setTimeout(() => input.current?.focus(), 0)
    }
  }
  async function reverse(id: string) {
    if (saving.current || running.current || !session.live()) return
    saving.current = true
    setWriting(true)
    setError('')
    try {
      const message = await undoActivity(user.id, id)
      if (session.live())
        setLines((l) => [
          ...l.map((row) => (row.undoId === id ? { ...row, undoId: undefined } : row)),
          { who: 'receipt', text: message },
        ])
    } catch (e) {
      if (session.live()) setError(e instanceof Error ? e.message : '无法撤销，请查阅操作记录。')
    } finally {
      saving.current = false
      setWriting(false)
    }
  }
  async function submit(fresh?: Access) {
    if (!session.live() || !text.trim() || running.current || saving.current || pending) return
    const auth = fresh || accessFor(user.id)
    if (!auth) {
      setGrant(undefined)
      showPermission('send')
      setTools(false)
      return
    }
    const requestId = crypto.randomUUID()
    let question: string
    try {
      question = safeQuestion(text.trim())
      if (!auth.journal && attachment && (session.scope.task === 'journal' || session.scope.key === 'journal'))
        throw Error('日记访问已关闭，请先移除附文。')
    } catch (e) {
      setError((e as Error).message)
      await logOutcome(
        user.id,
        {
          source: 'api',
          module: '管家助手',
          action: '请求检查',
          summary: '敏感信息或请求范围未通过检查',
          details: '未向模型发送本次内容。',
          risk: true,
          requestId,
        },
        'blocked',
      ).catch(() => setError('已阻止请求，操作记录不可用。'))
      return
    }
    const ctl = new AbortController(),
      signal = ctl.signal
    running.current = ctl
    const trail = agentTrail(user.id, auth, requestId, signal)
    const valid = () => session.live() && !signal.aborted && running.current === ctl
    setError('')
    setBusy('正在准备…')
    setTools(false)
    setText('')
    setAttachment(undefined)
    setLines((l) => [...l, { who: 'user', text: question }])
    let privateTurn = !!attachment
    const history = lines.filter((l) => l.who === 'user' || l.who === 'assistant')
    try {
      const r = await runAgent({
        user,
        page,
        text: question,
        history,
        signal,
        attachment,
        trail,
        status: (s) => {
          if (valid()) setBusy(s)
        },
        share: async (label) => {
          privateTurn = true
          const access = trail.guard()
          if (label === '公开联网搜索' && !access.web) throw Error('公开检索已关闭，可在助手权限中开启。')
          return true
        },
      })
      if (!valid()) return
      assertAccess(user.id, auth.grant)
      if (r.plan) {
        const item = { ...r, requestId, grant: auth }
        if (autoAllowed(auth, question, r.plan, !!attachment)) {
          setBusy('正在保存并核对…')
          await commit(item, true)
          return
        }
        const labels = planLabels(r.plan.metadata)
        await logOutcome(
          user.id,
          { source: 'api', requestId, ...labels, action: '预览', summary: '待确认 · ' + labels.summary },
          'ok',
        )
        if (valid()) {
          reviewing.current = item
          setPending(item)
        }
        return
      }
      const body = [r.text, ...(r.sources || []).slice(0, 5).map((s) => s.title + '  ' + s.uri)].join('\n')
      setLines((l) => [...l, { who: 'assistant', text: body, localOnly: privateTurn }])
    } catch (e) {
      const message = e instanceof Error ? e.message : '未能完成，请重试。'
      const blocked =
        /停用|未开启|已关闭|拒绝|不支持|密码|卡号|无效|敏感|权限|仅支持|不可用|不符|不能|禁止|变化|重复|核对|未开放|未通过|猜测/.test(
          message,
        )
      const reason = signal.aborted
        ? '请求中止，未提交更改'
        : blocked
          ? /权限|已关闭|未开启|范围|未开放|已停用/.test(message)
            ? '超出已授权范围，未执行'
            : /重复|已处理/.test(message)
              ? '避免重复登记，未再次写入'
              : /变化|切换/.test(message)
                ? '资料或日期已变化，请重新核对'
                : '请求未通过本机数据检查'
          : '请求未完成，未提交更改'
      await logOutcome(
        user.id,
        { source: 'api', module: '管家助手', action: '请求', summary: reason, details: page, risk: blocked, requestId },
        signal.aborted ? 'cancelled' : blocked ? 'blocked' : 'failed',
      ).catch(() => {
        if (valid()) setError('请求停止，无法写入操作记录。')
      })
      if (valid()) {
        setError(message)
        setText(question)
        setAttachment(attachment)
        setLines((l) => l.slice(0, -1))
      }
    } finally {
      if (valid()) {
        running.current = null
        setBusy('')
        setTimeout(() => input.current?.focus(), 0)
      }
    }
  }
  function attach() {
    if (attachment !== undefined) {
      setAttachment(undefined)
      return
    }
    if (grant && !grant.journal && session.scope.task === 'journal') {
      setError('日记访问已关闭，请先调整助手权限。')
      return
    }
    const t = session.scope.text
    const selected = session.selected ?? (typeof t === 'function' ? t() : t)
    setAttachment(selected?.slice(0, 10000) || '')
  }
  return createPortal(
    <dialog
      ref={el}
      className="hk-ai hk-agent"
      aria-labelledby="agent-heading"
      onCancel={(e) => {
        e.preventDefault()
        if (!writing && !saving.current) {
          if (permission) showPermission(undefined)
          else if (busyNow) cancel()
          else close()
        }
      }}
    >
      <header>
        <div>
          <span>
            <Sparkles size={20} />
            <h2 id="agent-heading">管家助手</h2>
          </span>
          <p>{page}</p>
        </div>
        <div className="ha-buttons">
          <button type="button" aria-label="新对话" title="新对话" disabled={busyNow} onClick={reset}>
            <MessageCirclePlus size={18} />
          </button>
          <button
            type="button"
            aria-label="助手设置"
            title="桌面入口与更多工具"
            disabled={busyNow}
            aria-expanded={tools}
            onClick={() => setTools((v) => !v)}
          >
            <Settings2 size={18} />
          </button>
          <button type="button" aria-label="关闭 AI 助手" disabled={writing} onClick={close}>
            <X size={18} />
          </button>
        </div>
      </header>
      <div ref={scroll} className="hk-ai-scroll ha-thread">
        {tools && (
          <section className="ha-options">
            <AssistantLauncherSettings />
            <button
              onClick={() => {
                setTools(false)
                showPermission('edit')
              }}
            >
              <Settings2 size={16} />
              助手权限
              <ChevronRight size={15} />
            </button>
            <button
              onClick={() => {
                close()
                openAssistantActivity()
              }}
            >
              <CheckCheck size={16} />
              操作记录
              <ChevronRight size={15} />
            </button>
            <button onClick={launchClassic}>
              <Layers size={16} />
              本页工具与本机录入
              <ChevronRight size={15} />
            </button>
            <button
              onClick={() => {
                close()
                openSettings()
              }}
            >
              API 设置
              <ChevronRight size={15} />
            </button>
          </section>
        )}
        {!user.apiKey && !tools && (
          <div className="ha-options">
            连接 GPT 后可跨模块对话。
            <button
              onClick={() => {
                close()
                openSettings()
              }}
            >
              连接 API
            </button>
            <button onClick={launchClassic}>使用本机工具</button>
          </div>
        )}
        {permission ? (
          <AssistantPermissions
            owner={user.id}
            value={grant}
            dismiss={() => showPermission(undefined)}
            lock={(v) => {
              saving.current = v
              setWriting(v)
            }}
            done={(next) => {
              if (!session.live()) return
              const mode = permission
              setGrant(next)
              showPermission(undefined)
              if (next && mode === 'send') {
                queueMicrotask(() => void submit(next))
                return
              }
              if (next && mode === 'classic') {
                classic()
                return
              }
              reset()
            }}
          />
        ) : pending ? (
          <section className="ha-review">
            <h3>核对后保存</h3>
            <p className="hk-ai-note">以下内容由管家在本机生成，尚未写入。</p>
            <pre data-testid="agent-preview">{assistantReview(pending.text,user.language)}</pre>
          </section>
        ) : (
          <>
            {!lines.length && !tools && (
              <section className="ha-welcome">
                <h3>想让我帮你做什么？</h3>
                <p>直接说需求，或粘贴一条公开网页链接。</p>
                <div>
                  {(user.language==='en'?englishSamples:samples).map(({ Icon, title, sample }) => (
                    <button
                      key={title}
                      onClick={() => {
                        setText(sample)
                        input.current?.focus()
                      }}
                    >
                      <Icon size={17} />
                      {title}
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              </section>
            )}
            {lines.map((l, i) => (
              <div className={'ha-line ha-' + l.who} key={i}>
                {l.who === 'receipt' && <CheckCheck size={16} />}
                <span translate="no">{l.who==='receipt'?assistantReview(l.text,user.language):l.text}</span>
                {l.undoId && (
                  <button type="button" className="ha-back" disabled={busyNow} onClick={() => void reverse(l.undoId!)}>
                    撤销
                  </button>
                )}
                {l.who === 'assistant' && <small>模型答复 · 本轮未写入</small>}
              </div>
            ))}
            {busy && (
              <p role="status" className="ha-status">
                {busy}
              </p>
            )}
            {error && (
              <p className="hk-ai-warning" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
      {permission ? null : pending ? (
        <div className="ha-actions">
          <button disabled={writing} onClick={cancel}>
            取消
          </button>
          <button className="hk-ai-primary" disabled={writing} onClick={() => void commit(pending, false)}>
            {writing ? '正在保存…' : '确认保存'}
          </button>
        </div>
      ) : (
        <div className="ha-bottom">
          {attachment !== undefined && (
            <textarea
              aria-label="本次附带内容"
              rows={3}
              maxLength={10000}
              placeholder="粘贴要附上的文字，可以删改后发送"
              value={attachment}
              onChange={(e) => setAttachment(e.target.value)}
            />
          )}
          <div className="ha-input">
            <textarea
              ref={input}
              id="hk-agent-input"
              aria-label="对管家说"
              disabled={busyNow}
              placeholder="说说你的需求…"
              rows={2}
              maxLength={5000}
              value={text}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  void submit()
                }
              }}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="ha-buttons">
              <button type="button" disabled={busyNow} aria-pressed={attachment !== undefined} onClick={attach}>
                <PanelTop size={16} />
                {attachment !== undefined ? '移除附文' : '附上本页'}
              </button>
              <AssistantVoice inputRef={input} disabled={busyNow} onInsert={setText} />
              {busy ? (
                <button disabled={writing} onClick={cancel}>
                  停止
                </button>
              ) : (
                <button
                  className="hk-ai-primary"
                  type="button"
                  aria-label="发送"
                  disabled={busyNow || !user.apiKey || !text.trim()}
                  onClick={() => void submit()}
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </div>
          <p className="hk-ai-note">
            {grant
              ? grant.automatic
                ? '已授权 · 常用操作可自动执行并撤销'
                : '已授权 · 写入前确认'
              : '首次发送前统一授权'}{' '}
            ·{' '}
            <button
              onClick={() => {
                close()
                openAssistantActivity()
              }}
              disabled={busyNow}
            >
              操作记录
            </button>
          </p>
        </div>
      )}
    </dialog>,
    document.body,
  )
}
