import { modulesService } from './modules'
import type { ModuleId, User } from '../types'

// Only registered business surfaces. No vault, account credentials, settings,
// external bank controls, export, shell or browser command is represented here.
const groups: Record<string, string> = {
  todo: 'todos checklists countdowns countdownCategories',
  calendar: 'events calendarCategories',
  journal: 'journal journalMoods',
  habits: 'habits',
  bookshelf: 'books',
  archives: 'archives archiveCategories archiveGroups',
  ubLedger:
    'vehicles workIncome workExpenses weeklyCardIncome settlements archivedSettlements maintenance tires insurance registrations healthcareSubsidies timeUsage timeUsageStatus workJobs workEntries',
  finance:
    'rewardOffers rewardRules rewardAccounts rewardDd rewardEntries rewardTasks transactions bankSpending subscriptions accounts projects categories reminders budgets goals debts transfers walletCards walletOfferUsage flowNodes archivedFlowNodes flowRecords archivedFlowGroups flowActivity cardFlow pointAccounts pointRedemptions cardEligibility cardHistory cardPlans cardInquiries taxAnnual',
}
export const agentModules = Object.fromEntries(
  Object.entries(groups).flatMap(([owner, modules]) => modules.split(' ').map((module) => [module, owner as ModuleId])),
)
export function enabledForAgent(user: User, module: string): boolean {
  if (!user?.id) return false
  if (module === 'dailyClose' || module === 'appearance') return true
  if (module.startsWith('ext-')) return modulesService.isModuleEnabled(user, module as ModuleId)
  return Object.hasOwn(agentModules, module) && modulesService.isModuleEnabled(user, agentModules[module])
}
export const agentNames: Record<string, string> = {
  appearance:'显示与布局',
  todos: '便签',
  checklists: '清单',
  countdowns: '倒计时',
  countdownCategories: '倒计时分类',
  events: '日程',
  calendarCategories: '日程分类',
  journal: '日记',
  journalMoods: '心情',
  habits: '习惯',
  books: '书架',
  archives: '档案',
  archiveCategories: '档案分类',
  archiveGroups: '档案分组',
  vehicles: '车辆',
  workIncome: '平台日报',
  workExpenses: '运营支出',
  weeklyCardIncome: '工作入卡',
  settlements: '工作结算',
  archivedSettlements: '结算归档',
  maintenance: '保养',
  tires: '轮胎',
  insurance: '保险',
  registrations: '车牌',
  healthcareSubsidies: '医疗补贴',
  timeUsage: '作息',
  timeUsageStatus: '当前计时',
  workJobs: '工作模板',
  workEntries: '其他工作收入',
  transactions: '已记收支',
  bankSpending: '银行支出',
  subscriptions: '订阅',
  accounts: '财务账户',
  projects: '项目',
  categories: '分类',
  reminders: '财务提醒',
  budgets: '预算',
  goals: '储蓄目标',
  debts: '欠款',
  transfers: '转账',
  walletCards: '卡夹福利',
  pointAccounts: '积分与里程',
  pointRedemptions: '积分兑换',
  cardEligibility: '申请与开卡奖励冷却期、5/24 试算',
  cardHistory: '信用卡开关卡与变更历史',
  cardPlans: '信用卡申请规划',
  cardInquiries: '信用卡与银行查询记录',
  taxAnnual: '年度税表管理',
  walletOfferUsage: '专属优惠使用情况',
  flowNodes: '卡片',
  archivedFlowNodes: '归档卡片',
  flowRecords: '资产流向',
  archivedFlowGroups: '历史流向',
  flowActivity: '资产活动',
  cardFlow: '资产流向',
  dailyClose: '每日简报',
  rewardOffers: '开户活动',
  rewardAccounts: '活动账户',
  rewardRules: '开户资格规则',
  rewardDd: '直存与消费进度',
  rewardEntries: '奖励明细',
  rewardTasks: '兼职项目',
}
