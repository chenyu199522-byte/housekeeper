import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Sparkles, X, MapPin, ArrowUp, Check, Square, Settings } from 'lucide-react'
import type { User } from '../types'
import { bankRewardsName } from '../services/financeButtonAppearance'
import { aiErrorText, AIRequestError } from '../services/ai'
import type { AISession, RewardInput } from '../services/aiContext'
import { askPage, findPlaces, parseCalendarEvent, analyzeJournalEntry, reviewRewards } from '../services/aiTasks'
import { getCurrentUserSettings } from '../services/currentUser'
import { localDateKey, localDateTime } from '../services/localDate'
import { actionIntent, bestDayQuestion } from '../services/aiIntent'
import MapsAssistant, { type ApproximateLocation } from './MapsAssistant'
import './ai-workspace.css'
import { AssistantPermissions } from './AssistantPermissions'
import './assistant-home.css'
import { accessFor, logOutcome } from '../services/aiAutomation'
import { startActivity, finishActivity } from '../services/assistantActivity'

const AIExchangeActions = React.lazy(() => import('./AIExchangeActions'))

const purposes = {
  ask: '本页提问',
  action: '帮我记录',
  journal: '日记感想',
  agenda: '日程草稿',
  finance: '财务分析',
  rewards: '开户活动核对',
  places: '地点搜索',
}
type Reply = {
  text: string
  sources?: { title: string; uri: string }[]
  apply?: () => Promise<void> | void
  button?: string
  commit?: () => Promise<string>
  receipt?: boolean
}
const sensitive =
  /(?:\bsk-[a-z0-9_-]{12,}|\benc\$\S+|\bbearer\s+\S{8,}|(?:api[\s_-]*key|token|secret|password|密码|密钥)\s*[:=：]\s*\S+)/i
function initialText(session: AISession) {
  if (session.selected !== undefined) return session.selected
  const value = session.scope.text
  return (typeof value === 'function' ? value() : value) || ''
}
const maxTermLength = 2000
const maxQueryLength = 2000
const maxSourceLength = 1000
const overlongTerms = (input: RewardInput) => input.kind === 'dd' && (input.requirements?.length ?? 0) > maxTermLength
const overlongSource = (input: RewardInput) => input.kind === 'dd' && (input.sourceNote?.length ?? 0) > maxSourceLength
export default function AIWorkspace({
  session,
  user,
  openSettings,
  audit = false,
}: {
  audit?: boolean
  session: AISession
  user: User
  openSettings: () => void
}) {
  const [permission, showPermission] = useState<{ online: boolean }>()
  const { scope } = session
  const primary = scope.task || 'ask'
  const [task, setTask] = useState<keyof typeof purposes>(primary)
  const purposeLabel = (mode: keyof typeof purposes) => mode === 'rewards' ? bankRewardsName(user) + '核对' : purposes[mode]
  const [context, setContext] = useState(() => initialText(session))
  const [question, setQuestion] = useState(primary === 'finance' ? '根据本期汇总，哪些地方值得留意？' : '')
  const [command, setCommand] = useState('')
  const [clock, setClock] = useState(() => localDateTime(new Date()))
  const [places, setPlaces] = useState('')
  const [location, setLocation] = useState<ApproximateLocation>()
  const [rows, setRows] = useState(() =>
    (scope.rewards?.() || []).map((input, index) => ({
      input: { ...input, query: input.query.replace(/[\r\n]+/g, ' ') },
      index,
      enabled: true,
    })),
  )
  const [reply, setReply] = useState<Reply>()
  const [busy, setBusy] = useState('')
  const [localFiles, setLocalFiles] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const running = useRef<AbortController | null>(null)
  const applying = useRef(false)
  const mounted = useRef(false)
  const [saving, setSaving] = useState(false)
  useLayoutEffect(() => {
    const el = dialog.current!
    mounted.current = true
    if (!el.open) el.showModal()
    return () => {
      mounted.current = false
      running.current?.abort()
      el.close()
    }
  }, [])
  const current = () =>
    mounted.current && session.live() && scope.id === user.id && getCurrentUserSettings()?.id === user.id
  const cancel = () => {
    const controller = running.current
    running.current = null
    controller?.abort()
    setBusy('')
  }
  const close = () => {
    if (!applying.current) {
      cancel()
      session.close()
    }
  }
  const choose = (mode: keyof typeof purposes) => {
    if (task === mode || busy || saving) return
    setError('')
    setReply(undefined)
    setLocation(undefined)
    setTask(mode)
  }
  const checked = rows.filter((row) => row.enabled)
  const linked = task === 'rewards'
  const map = task === 'places'
  const instruction = task === 'action' ? command : question
  const lookup = (task === 'action' || task === 'ask' || task === 'finance') && bestDayQuestion(instruction)
  const action = lookup || task === 'action' || ((task === 'ask' || task === 'finance') && !!actionIntent(question))
  const restricted = task === 'journal' || task === 'finance'
  const keyPresent = !!user.apiKey?.trim()
  const actionNote = keyPresent
    ? lookup
      ? 'AI 只接收这句话。管家按当前筛选在本机查询，不发送日报。'
      : 'AI 只接收这句话。本机预览无需联网，确认后才保存。'
    : lookup
      ? '仅在本机查询当前筛选下的日报。'
      : '只在本机核对，确认后才保存。'
  const noData = restricted && !context.trim()
  const disabled =
    localFiles ||
    !!busy ||
    saving ||
    (action
      ? !instruction.trim()
      : !keyPresent ||
        noData ||
        (linked
          ? !checked.length ||
            checked.some(
              ({ input: i }) =>
                !i.query.trim() ||
                i.query.length > maxQueryLength ||
                (i.kind === 'dd' && !i.sourceNote?.trim()) ||
                overlongSource(i) ||
                overlongTerms(i),
            )
          : map
            ? !places.trim()
            : task === 'ask' || task === 'agenda'
              ? !question.trim()
              : false))
  const changeRow = (index: number, patch: Partial<RewardInput>) => {
    setRows((old) => old.map((r) => (index === r.index ? { ...r, input: { ...r.input, ...patch } } : r)))
  }
  async function send(online = false) {
    if (running.current || disabled || !session.live()) return
    if (!current()) {
      setError('当前个人资料已切换，请重新打开助手。')
      return
    }
    const payload = action
      ? [instruction]
      : linked
        ? checked.map((r) => r.input)
        : map
          ? [places]
          : task === 'agenda'
            ? [question, clock]
            : task === 'journal'
              ? [context]
              : [scope.label, question, context]
    const visibleText = JSON.stringify(payload).normalize('NFKC')
    if (sensitive.test(visibleText) || /(?:\d[ -]?){13,19}/.test(visibleText)) {
      if (audit)
        await logOutcome(
          user.id,
          { source: 'api', action: '检查', module: purposes[task], summary: '已阻止敏感内容发送', risk: true },
          'blocked',
        ).catch(() => {})
      setError('内容中可能包含卡号、密钥或登录凭据，请先移除。')
      return
    }
    if (audit && (!action || online) && !accessFor(user.id)) {
      showPermission({ online })
      return
    }
    const controller = new AbortController()
    running.current = controller
    const signal = controller.signal
    const valid = () => current() && running.current === controller && !signal.aborted
    const key = user.apiKey!,
      model = user.aiModel,
      lang = user.language || 'zh'
    setError('')
    setReply(undefined)
    const day = localDateKey()
    setBusy(action ? (online ? 'AI 正在理解这句话…' : '正在核对本机记录…') : '正在等待回复…')
    let event = '',
      result: 'ok' | 'blocked' | 'failed' = 'failed'
    try {
      if (audit) {
        const network = !action || online
        event = await startActivity(user.id, {
          source: network ? 'api' : 'user',
          module: purposes[task],
          action: network ? '发送' : '本机查询',
          summary: network ? purposes[task] + ' · ' + scope.label : '本机核对录入内容',
          details: network
            ? linked
              ? '核对活动 ' + checked.length + ' 项'
              : map
                ? '地点查询' + (location ? ' · 含大概位置' : '')
                : action
                  ? '仅指令'
                  : task === 'journal'
                    ? '日记正文'
                    : task === 'agenda'
                      ? '日程要求与时间'
                      : '问题和所选附文'
            : '仅检查与预览',
        })
        const auth = accessFor(user.id)
        if (
          network &&
          (!auth ||
            (!auth.web && (linked || map)) ||
            (!auth.journal && (task === 'journal' || scope.task === 'journal' || scope.key === 'journal')))
        ) {
          result = 'blocked'
          throw Error('此项访问已关闭，请先调整助手权限。')
        }
        if (!valid()) return
      }
      let next: Reply
      if (action) {
        let text = instruction.trim()
        if (online) {
          const { interpretInstruction } = await import('../services/aiUnderstanding')
          if (!valid()) return
          const parsed = await interpretInstruction(key, model, lang, text, signal)
          if (!valid()) return
          if ((parsed.intent === 'bestDay') !== lookup) throw new Error('查询与修改意图不一致，请说明要做什么。')
          text = parsed.text
          setBusy('正在核对本机记录…')
        }
        if (day !== localDateKey()) throw new Error('日期已变化，请重新核对。')
        if (lookup) {
          const latest = session.slot?.read() ?? scope
          if (latest.id !== scope.id || latest.key !== scope.key) throw new Error('当前筛选已变化，请重新查询。')
          next = { text: latest.bestDay?.(text) || '请打开工作收入的「历史记录」，选好期间和平台后再问。' }
        } else {
          const { previewLocalAction } = await import('../services/aiLocalAction')
          if (!valid()) return
          const plan = await previewLocalAction(user, text, day)
          next = { text: plan.summary, commit: plan.commit, button: '确认保存' }
        }
      } else if (linked) {
        setBusy('正在核对 1 / ' + checked.length)
        const results = await reviewRewards(key, model, checked, signal, valid, (n) => {
          if (valid()) setBusy('已核对 ' + n + ' / ' + checked.length)
        })
        if (!valid()) return
        if (!results.length) throw new AIRequestError('没有可供核对的活动。')
        if (results.every((r) => r.error)) throw new AIRequestError(results[0].error!)
        scope.onRewards?.(results)
        result = results.some((r) => r.error) ? 'failed' : 'ok'
        session.close()
        return
      } else if (map) {
        const value = await findPlaces(places, key, lang, location?.lat, location?.lon, model, signal)
        next = { text: value.answer, sources: value.places }
      } else if (task === 'journal') {
        const draft = await analyzeJournalEntry(key, lang, context, model, signal)
        const moods: Record<string, string> = {
          happy: '开心',
          neutral: '平静',
          sad: '难过',
          stressed: '有压力',
          energetic: '有活力',
        }
        next = {
          text: draft.reflection + '\n\n建议心情 · ' + moods[draft.mood],
          button: '保存感想和心情',
          apply: () => scope.onJournal?.(draft),
        }
      } else if (task === 'agenda') {
        const draft = await parseCalendarEvent(key, lang, question, model, signal, clock)
        next = {
          text: [
            draft.title,
            draft.start.replace('T', ' ') + ' 至 ' + draft.end.replace('T', ' '),
            draft.location,
            draft.description,
          ]
            .filter(Boolean)
            .join('\n'),
          button: '填入日程表单',
          apply: () => scope.onEvent?.(draft),
        }
      } else {
        next = await askPage(key, lang, question, context, task === 'finance', model, signal, scope.label)
      }
      if (valid()) {
        setReply(next)
        result = 'ok'
      }
    } catch (e) {
      if (valid()) setError((action || result === 'blocked') && e instanceof Error ? e.message : aiErrorText(e))
    } finally {
      if (event)
        await finishActivity(user.id, event, {
          status: signal.aborted && result !== 'ok' ? 'cancelled' : result,
          risk: result === 'blocked',
        }).catch(() => setError('记录不完整，请核对本机存储。'))
      if (running.current === controller && mounted.current) {
        running.current = null
        setBusy('')
      }
    }
  }
  async function apply() {
    if ((!reply?.apply && !reply?.commit) || applying.current || !current()) return
    applying.current = true
    setSaving(true)
    setError('')
    let event = '',
      applied = false
    try {
      if (audit)
        event = await startActivity(user.id, {
          source: 'user',
          module: purposes[task],
          action: '确认操作',
          summary: reply.button || '应用助手结果',
          details: reply.commit
            ? '本机录入 · 已由本人确认'
            : task === 'agenda'
              ? '仅填入表单，尚未保存'
              : '应用助手草稿',
        })
      if (!current()) return
      if (reply.commit) {
        const text = await reply.commit()
        if (current()) setReply({ text, receipt: true })
      } else {
        await reply.apply!()
        session.close()
      }
      applied = true
    } catch (e) {
      if (mounted.current)
        setError(reply.commit && e instanceof Error ? e.message : '尚未保存。请检查原页面的保存状态，草稿仍保留。')
    } finally {
      if (event)
        await finishActivity(user.id, event, { status: applied ? 'ok' : 'uncertain' }).catch(() =>
          setError('操作结果待核实，请检查原模块。'),
        )
      applying.current = false
      if (mounted.current) setSaving(false)
    }
  }
  const modes = linked ? [primary] : Array.from(new Set([primary, 'ask', 'action', 'places'] as const))
  return createPortal(
    <dialog
      className="hk-ai"
      ref={dialog}
      aria-labelledby="hk-ai-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClose={() => {
        if (!dialog.current?.open) close()
      }}
    >
      <header>
        <div>
          <span>
            <Sparkles size={19} />
            <h2 id="hk-ai-title">AI 助手</h2>
          </span>
          <p>
            {localFiles ? user.username : scope.label}
            {!localFiles && session.selected && context === session.selected && !action && !map && task !== 'agenda'
              ? ' · 选中文字'
              : ''}
          </p>
        </div>
        <button type="button" aria-label="关闭 AI 助手" disabled={saving} onClick={close}>
          <X size={19} />
        </button>
      </header>
      {permission ? (
        <div className="hk-ai-scroll hk-agent">
          <AssistantPermissions
            owner={user.id}
            dismiss={() => showPermission(undefined)}
            lock={setSaving}
            done={(grant) => {
              const online = permission.online
              showPermission(undefined)
              if (grant && session.live()) queueMicrotask(() => void send(online))
            }}
          />
        </div>
      ) : (
        <>
          {!localFiles && modes.length > 1 && (
            <div className="hk-ai-tabs" role="group" aria-label="选择用途">
              {modes.map((mode) => (
                <button
                  type="button"
                  key={mode}
                  aria-pressed={task === mode}
                  disabled={!!busy || saving}
                  onClick={() => choose(mode)}
                >
                  {mode === 'places' && <MapPin size={15} />}
                  {purposeLabel(mode)}
                </button>
              ))}
            </div>
          )}
          <div className="hk-ai-scroll custom-scrollbar">
            <div hidden={localFiles}>
              {!keyPresent && !action && (
                <div className="hk-ai-warning" role="alert">
                  请在设置的「系统」中填写并保存 GPT API 密钥。
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      openSettings()
                    }}
                  >
                    <Settings size={15} />
                    前往设置
                  </button>
                </div>
              )}
              {reply ? (
                <section className="hk-ai-answer" aria-live="polite">
                  <strong>
                    {reply.receipt ? '保存结果' : reply.commit ? '确认以下更改' : reply.apply ? '待核对草稿' : '回复'}
                  </strong>
                  <p>{reply.text}</p>
                  {reply.sources?.map((s, i) => (
                    <a key={i} href={s.uri} target="_blank" rel="noopener noreferrer">
                      {s.title || s.uri} ↗
                    </a>
                  ))}
                </section>
              ) : (
                <fieldset disabled={!!busy} onChange={() => setError('')}>
                  {task === 'action' ? (
                    <>
                      <label>
                        要记录什么？
                        <textarea
                          rows={3}
                          maxLength={500}
                          value={command}
                          onChange={(e) => setCommand(e.target.value)}
                          placeholder="例如，帮我在卡夹添加一张商业蓝宝石"
                        />
                      </label>
                      <div className="hk-ai-examples">
                        {[
                          '记录今天 Uber 收入 200 美元，15 单，30 积分',
                          '把今天的出门时间改成 08:30',
                          '帮我在卡夹添加一张商业蓝宝石',
                        ].map((sample) => (
                          <button type="button" key={sample} onClick={() => setCommand(sample)}>
                            {sample}
                          </button>
                        ))}
                      </div>
                      <p className="hk-ai-note">{actionNote}</p>
                    </>
                  ) : linked ? (
                    <>
                      <p className="hk-ai-note">
                        {rows[0]?.input.kind === 'offer'
                          ? '将读取活动链接并发送网页正文，返回带出处的草稿。请移除私人邀请参数和登录信息。'
                          : '仅发送勾选的字段，逐笔联网检索公开资料。每笔可能多次调用 API。可删去日期、条件或备注中的私人信息。'}
                      </p>
                      {rows.map(({ input, index, enabled }) => (
                        <section className="hk-ai-row" key={index}>
                          {rows.length > 1 && (
                            <label>
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={() =>
                                  setRows((old) =>
                                    old.map((r) => (index === r.index ? { ...r, enabled: !enabled } : r)),
                                  )
                                }
                              />{' '}
                              第 {index + 1} 笔
                            </label>
                          )}
                          <label>
                            {input.kind === 'dd' ? '银行与活动' : '活动网址'}
                            <input
                              type="text"
                              disabled={!enabled}
                              aria-invalid={enabled && input.query.length > maxQueryLength}
                              aria-describedby={
                                enabled && input.query.length > maxQueryLength ? 'hk-ai-query-' + index : undefined
                              }
                              value={input.query}
                              onChange={(e) => changeRow(index, { query: e.target.value })}
                            />
                          </label>
                          {enabled && input.query.length > maxQueryLength && (
                            <p className="hk-ai-warning" role="alert" id={'hk-ai-query-' + index}>
                              {input.kind === 'dd' ? '银行与活动' : '活动网址'}最多 {maxQueryLength}{' '}
                              字，请精简后再发送。
                            </p>
                          )}
                          {input.kind === 'dd' && (
                            <>
                              <label>
                                来源说明
                                <textarea
                                  disabled={!enabled}
                                  rows={2}
                                  aria-invalid={enabled && overlongSource(input)}
                                  aria-describedby={
                                    enabled && overlongSource(input) ? 'hk-ai-source-' + index : undefined
                                  }
                                  value={input.sourceNote || ''}
                                  onChange={(e) => changeRow(index, { sourceNote: e.target.value })}
                                />
                              </label>
                              {enabled && overlongSource(input) && (
                                <p className="hk-ai-warning" role="alert" id={'hk-ai-source-' + index}>
                                  来源说明最多 {maxSourceLength} 字，请精简后再发送。
                                </p>
                              )}
                              {input.date != null && (
                                <label>
                                  入账日期
                                  <input
                                    type="text"
                                    disabled={!enabled}
                                    value={input.date}
                                    maxLength={10}
                                    onChange={(e) => changeRow(index, { date: e.target.value })}
                                  />
                                </label>
                              )}
                              {input.requirements != null && (
                                <label>
                                  活动条件
                                  <textarea
                                    disabled={!enabled}
                                    rows={2}
                                    aria-invalid={enabled && overlongTerms(input)}
                                    aria-describedby={
                                      enabled && overlongTerms(input) ? 'hk-ai-terms-' + index : undefined
                                    }
                                    value={input.requirements}
                                    onChange={(e) => changeRow(index, { requirements: e.target.value })}
                                  />
                                </label>
                              )}
                              {enabled && overlongTerms(input) && (
                                <p className="hk-ai-warning" role="alert" id={'hk-ai-terms-' + index}>
                                  活动条件共 {input.requirements?.length} 字，最多 {maxTermLength}{' '}
                                  字。请精简后再发送，原活动不变。
                                </p>
                              )}
                            </>
                          )}
                        </section>
                      ))}
                    </>
                  ) : map ? (
                    <>
                      <label>
                        地点或问题
                        <textarea
                          rows={3}
                          maxLength={2000}
                          placeholder="想找哪座城市的什么地方？"
                          value={places}
                          onChange={(e) => setPlaces(e.target.value)}
                        />
                      </label>
                      <MapsAssistant disabled={!!busy} value={location} onChange={setLocation} />
                      <p className="hk-ai-note">将使用联网搜索，仅发送地点问题及你选中的位置。</p>
                    </>
                  ) : (
                    <>
                      {task !== 'journal' && (
                        <label>
                          {task === 'agenda' ? '日程描述' : '你的问题'}
                          <textarea
                            rows={2}
                            maxLength={4000}
                            value={question}
                            onChange={(e) => setQuestion(e.target.value)}
                            placeholder={task === 'agenda' ? '例如，明天下午两点开会一小时' : '想了解什么？'}
                          />
                        </label>
                      )}
                      {action ? null : task === 'agenda' ? (
                        <label>
                          参考时间（本机）
                          <input type="text" value={clock} maxLength={24} onChange={(e) => setClock(e.target.value)} />
                        </label>
                      ) : (
                        <>
                          <label>
                            <span>本次附带内容{context.length ? ' · ' + context.length + ' 字' : ''}</span>
                            <textarea
                              rows={context.length ? 7 : 3}
                              value={context}
                              onChange={(e) => setContext(e.target.value)}
                              placeholder={scope.missing || '当前页没有附带资料。可以只发问题，或粘贴所需内容。'}
                            />
                          </label>
                          {!context && scope.optional && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!current()) return
                                const latest = session.slot?.read() ?? scope
                                if (
                                  latest.id === scope.id &&
                                  latest.key === scope.key &&
                                  latest.optional?.label === scope.optional?.label &&
                                  latest.optional
                                )
                                  setContext(latest.optional.read().slice(0, 12000))
                              }}
                            >
                              {scope.optional.label}
                            </button>
                          )}
                          {context && (
                            <button type="button" onClick={() => setContext('')}>
                              移除附带内容
                            </button>
                          )}
                          {session.selected === '' && !context ? (
                            <p role="status" className="hk-ai-note">
                              未附上选区。请重新选取本页可见文字，或在上方粘贴要分享的内容。
                            </p>
                          ) : (
                            noData && (
                              <p role="status" className="hk-ai-note">
                                {scope.missing || '请先选择有内容的记录，或填入需要分析的内容。'}
                              </p>
                            )
                          )}
                        </>
                      )}
                      <p className="hk-ai-note">
                        {action
                          ? actionNote
                          : task === 'journal'
                            ? '只发送上方文字。你可以删改选段，原日记保持不变。'
                            : task === 'agenda'
                              ? '只发送描述和参考时间。核对草稿后，由你保存日程。'
                              : '发送上方页名、问题和附带内容。可以删改，不会自动修改记录。'}
                      </p>
                    </>
                  )}
                </fieldset>
              )}
              {error && (
                <p className="hk-ai-warning" role="alert">
                  {error}
                </p>
              )}
            </div>
            {!reply && !busy && (
              <details className="hk-ai-local" onToggle={(e) => setLocalFiles(e.currentTarget.open)}>
                <summary>本机文件交换</summary>
                {localFiles && (
                  <>
                    <p className="hk-ai-note">独立操作，无需 API 密钥。导出前确认资料范围，录入前预览更改。</p>
                    <div>
                      <React.Suspense fallback={<span role="status">正在准备文件工具…</span>}>
                        <AIExchangeActions key={user.id} user={user} onNavigate={close} />
                      </React.Suspense>
                    </div>
                  </>
                )}
              </details>
            )}
          </div>
          {!localFiles && (
            <footer>
              <span aria-live="polite">
                {busy ||
                  (action
                    ? reply
                      ? reply.receipt
                        ? '已在本机保存'
                        : lookup
                          ? '本机查询结果'
                          : '本机核对完成'
                      : keyPresent
                        ? 'AI 仅接收这句话'
                        : '仅本机处理'
                    : 'OpenAI · ' + purposeLabel(task))}
              </span>
              {busy ? (
                <button type="button" onClick={cancel}>
                  <Square size={13} />
                  {action ? '取消预览' : '取消请求'}
                </button>
              ) : reply ? (
                <>
                  {!reply.receipt && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setReply(undefined)
                        setError('')
                      }}
                    >
                      返回修改
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    className="hk-ai-primary"
                    onClick={reply.apply || reply.commit ? apply : close}
                  >
                    <Check size={15} />
                    {saving ? '保存中…' : reply.button || '完成'}
                  </button>
                </>
              ) : action && keyPresent ? (
                <>
                  <button type="button" disabled={disabled} onClick={() => send(false)}>
                    {lookup ? '本机查询' : '本机预览'}
                  </button>
                  <button type="button" disabled={disabled} className="hk-ai-primary" onClick={() => send(true)}>
                    <Sparkles size={16} />
                    {lookup ? 'AI 理解并查询' : 'AI 理解并预览'}
                  </button>
                </>
              ) : (
                <button type="button" disabled={disabled} className="hk-ai-primary" onClick={() => send(false)}>
                  <ArrowUp size={16} />
                  {lookup
                    ? '本机查询'
                    : action
                      ? '预览更改'
                      : linked && rows.length > 1
                        ? '发送 ' + checked.length + ' 笔'
                        : '发送给 AI'}
                </button>
              )}
            </footer>
          )}
        </>
      )}
    </dialog>,
    document.body,
  )
}
