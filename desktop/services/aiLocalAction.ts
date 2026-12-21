import type { User } from '../types'
import { actionIntent } from './aiIntent'
import { getCurrentUserValue } from './currentUser'
import { modulesService } from './modules'
import { localDateKey } from './localDate'

export type LocalPlan = { metadata?: import('./assistantActivity').PlanMetadata; summary: string; commit: () => Promise<string> }

export async function previewLocalAction(user: User, text: string, today: string): Promise<LocalPlan> {
  text = text
    .trim()
    .replace(/^(?:可以|能不能|能否)(?=帮我|给我|替我)/, '')
    .replace(/(?:可以|[，,]\s*[行好])?吗[?？。]?$/, '')
  const intent = actionIntent(text)
  if (!text || text.length > 500 || /[\r\n]|不要|取消|删除|撤销|如果|假如|比如|例如|是否|能否|[?？]|怎么/.test(text))
    throw Error('请直接写一条要保存的记录，先核对再确认。')
  const dest = intent === 'card' ? 'finance' : 'ubLedger'
  const guard = () => {
    const owner = getCurrentUserValue()
    if (!owner?.id || owner.id !== user.id) throw Error('个人资料已经切换，请重新打开助手。')
    if (!modulesService.isModuleEnabled(owner, dest)) throw Error('请先启用对应的业务模块。')
    if (today !== localDateKey()) throw Error('日期已变化，请重新预览。')
    return owner
  }
  let plan: LocalPlan
  if (intent === 'card') plan = await (await import('./aiCardAction')).previewCardAction(guard(), text, today, guard)
  else if (intent === 'time') plan = await (await import('./aiTimeAction')).previewTimeAction(guard(), text, today, guard)
  else if (intent === 'work' || /收入|小费|工时|工资|税前|班次|跑了/.test(text))
    plan = await (await import('./aiWorkAction')).previewWorkAction(guard(), text, today)
  else throw Error('请写明工作收入、要改的出门时间，或要加到卡夹的卡名和卡种。')
  return {
    summary: plan.summary,
    commit: async () => {
      guard()
      return plan.commit()
    },
  }
}
