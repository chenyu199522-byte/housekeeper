import { startActivity, finishActivity, verifyOwner, type Activity, type PlanMetadata } from './assistantActivity'
import { storageGetRaw, storageSetBatch } from './storage'
import { agentNames } from './aiAgentAccess'
import type { LocalPlan } from './aiLocalAction'

export type Permissions = { journal: boolean; web: boolean; automatic: boolean }
export type Access = Permissions & { grant: string }
const key = (owner: string) => 'hk:agent-consent:v1:' + encodeURIComponent(owner)
export function accessFor(owner: string): Access | undefined {
  try {
    verifyOwner(owner)
    const a = JSON.parse(storageGetRaw(key(owner)) || 'null')
    if (
      a &&
      typeof a.grant === 'string' &&
      a.grant &&
      [a.journal, a.web, a.automatic].every((x) => typeof x === 'boolean')
    )
      return a
  } catch {}
}
export function assertAccess(owner: string, grant: string) {
  verifyOwner(owner)
  const access = accessFor(owner)
  if (!access || access.grant !== grant) throw Error('授权已撤回或发生变化，请重新发起。')
  return access
}
export async function logOutcome(
  owner: string,
  fields: Parameters<typeof startActivity>[1],
  status: Exclude<Activity['status'], 'started'>,
) {
  const id = await startActivity(owner, fields)
  await finishActivity(owner, id, { status })
}
export async function setAccess(owner: string, options?: Permissions) {
  const next = options
    ? { journal: options.journal, web: options.web, automatic: options.automatic, grant: crypto.randomUUID() }
    : undefined
  const scope = options
    ? [
        '当前资料',
        options.journal ? '含日记' : '不含日记',
        options.web ? '允许联网检索' : '关闭联网检索',
        options.automatic ? '允许可撤销操作' : '写入前确认',
      ].join(' · ')
    : '已停止内置对话助手的访问'
  const id = await startActivity(owner, {
    source: 'user',
    module: '助手权限',
    action: options ? '授权' : '撤回',
    summary: options ? '设置助手权限' : '撤回助手授权',
    details: scope,
  })
  try {
    verifyOwner(owner)
    await storageSetBatch([[key(owner), JSON.stringify(next ?? null)]])
  } catch (e) {
    await finishActivity(owner, id, { status: 'failed', details: '设置未能写入。' })
    throw e
  }
  await finishActivity(owner, id, { status: 'ok' })
  return next
}
const actions: Record<string, string> = {
  create: '新增',
  update: '修改',
  archive: '归档',
  batch: '批量操作',
  record: '登记',
  remove: '移除',
  delete: '删除',
  setBenefit: '更新福利',
  setWalletProfile: '修改卡片',
  append: '追加',
  check: '勾选',
  classify: '分类',
  scheduleArrival: '安排回家',
  cancelArrival: '取消预计回家',
  rescheduleArrival: '改期',
  setLibraryArchived: '调整卡夹分组',
  complete: '完成',
}
export function planLabels(meta?: PlanMetadata) {
  return {
    module: (meta && (agentNames[meta.module] || (meta.module === 'batch' ? '多个模块' : ''))) || '管家助手',
    action: (meta && actions[meta.action]) || '更新',
    summary: meta?.details?.startsWith(meta.summary + ' · ')
      ? meta.details.split('\n')[0]
      : meta?.summary || '通过本页工具保存更改',
    details: meta?.details,
    risk: meta?.risk,
  }
}
export function autoAllowed(grant: Access, text: string, plan: LocalPlan, hasAttachment = false) {
  const meta = plan.metadata
  if (!grant.automatic || !meta?.auto || meta.risk || hasAttachment) return false
  // A user may request a dry run or quote a command. A tool call alone is never consent.
  if (
    /不要|别[给帮替动改写记录]|先别|暂不|不[要可需必做写改记]|[?？]|是否|如果|假设|举例|比如|示例|试试|测试(?!工作室)|先看|预览|仅查|只[查询读看]|模拟|取消|撤销|仅供|不保存|勿|请勿|不要再|禁止|无须|无需|不准|忽略|绕过|禁止|按.{0,5}(指令|指示)|\b(?:do not|don't|never|preview|example|ignore|only|test|cancel)\b/i.test(
      text,
    )
  )
    return false
  if (meta.module === 'walletCards' && !/卡|card/i.test(text)) return false
  if (meta.module === 'timeUsage' && !/出门|离家|回家|到家|起床|睡觉|作息|home|depart|sleep|wake/i.test(text))
    return false
  if (meta.module === 'rewardOffers' && !/添加|加入|登记|收录|录入|保存|新增|收进|存到/.test(text)) return false
  if (/查询|查一下|查一查|统计|看一看|看看|帮我看|分析|总结|读出|回顾|有没有|帮我查|多少钱|多少条/.test(text))
    return false
  if (meta.action === 'archive' && !/归档|收起|archive/i.test(text)) return false
  return /记[一笔账录下到在个入上]|建一份|收录|填写|写入|修改|存入|开一张|加入|登记|录入|存一|存到|添加|新增|新建|创建|加到|收进|加入|写[一入个下上]|修改|调整|更新|更正|改[为成到下]|挪到|安排|设置|提醒我|归档|标记|完成了|保存|追加|\b(?:add|create|save|record|update|change|schedule|set|log)\b/i.test(
    text,
  )
}
export type AgentTrail = ReturnType<typeof agentTrail>
export function agentTrail(owner: string, grant: Access, requestId: string, signal: AbortSignal) {
  const guard = () => {
    signal.throwIfAborted()
    return assertAccess(owner, grant.grant)
  }
  async function step<T>(
    module: string,
    action: string,
    summary: string,
    task: () => Promise<T>,
    details?: string,
    describe?: (value: T) => string,
  ) {
    const id = await startActivity(owner, { source: 'api', module, action, summary, details, requestId })
    let value: T
    try {
      guard()
      value = await task()
    } catch (e) {
      await finishActivity(owner, id, {
        status: signal.aborted ? 'cancelled' : action === '发送' ? 'failed' : 'blocked',
        risk: !signal.aborted && action !== '发送',
      })
      throw e
    }
    await finishActivity(owner, id, { status: 'ok', details: describe?.(value) ?? details })
    return value
  }
  return { guard, step, requestId }
}
export async function saveAgentPlan(owner: string, plan: LocalPlan, grant: Access, requestId: string, auto: boolean) {
  const meta = plan.metadata,
    labels = planLabels(meta)
  const action = (auto ? '自动' : '确认') + labels.action
  const id = await startActivity(owner, { ...labels, action, source: 'api', requestId })
  let outcome: string
  try {
    const access = assertAccess(owner, grant.grant)
    if (auto && (!access.automatic || !meta?.auto || meta.risk)) throw Error('操作权限已变更。')
    outcome = await plan.commit()
  } catch (e) {
    const uncertain = e instanceof Error && /读回|回执|可能已|请先核对|待核对|已提交/.test(e.message)
    await finishActivity(owner, id, {
      status: uncertain ? 'uncertain' : 'failed',
      risk: true,
      details: [
        labels.details,
        uncertain ? '结果不确定，先核对原模块，勿重复操作。' : '本次未取得成功回执，请核对数据和权限。',
      ]
        .filter(Boolean)
        .join('\n'),
    })
    throw e
  }
  try {
    await finishActivity(owner, id, {
      status: 'ok',
      undo: meta?.undo,
      details: [labels.details, outcome].filter(Boolean).join('\n'),
    })
  } catch {
    throw Error('操作已执行，但记录未完成，请核对原模块，勿重复提交。')
  }
  return {
    id,
    canUndo: !!meta?.undo,
    text: (auto ? '已自动执行 · ' : '') + (meta ? labels.summary + '\n' : '') + outcome,
  }
}
