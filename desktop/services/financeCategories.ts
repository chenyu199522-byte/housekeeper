/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { t } from './translations';
import type { User, FinanceCategoryDefinition, FinanceProject } from '../types';
import { storageGetRaw } from './storage';

export const PERSONAL_PROJECT = 'project:personal';
export const BANK_PROJECT = 'project:bank-rewards';
export const UBER_PROJECT = 'project:uber';
/** Matches a dedicated instant payout fee label in the user's category directory. */
export function isInstantPayoutFeeCategory(name: string): boolean {
  const label = name.normalize('NFKC').toLowerCase().trim().replace(/[\s_-]+/g,'');
  return /^(?:uber|lyft|平台)?(?:即时|即時|实时|實時|即時到賬|即时到账)(?:提现|提現|提款)(?:手续费|手續費|费|費)$/.test(label) ||
    /^(?:uber|lyft|platform)?(?:instantpay|instantpayout|instantcashout|instantwithdrawal)fees?$/.test(label);
}
export const OPERATING_CATEGORIES = [
  ['uber-income','跑单收入'], ['energy-electric','充电'], ['energy-gas','加油'], ['toll','路桥'], ['car-wash','洗车'],
  ['insurance','保险'], ['maintenance','维修保养'], ['tires','轮胎'], ['registration','车辆注册'], ['operating-other','其他运营费用'], ['healthcare-subsidy','医疗补贴'],
] as const;

export function normalizeFinanceCatalog(user: User, usedCategories: string[] = []): User {
  const definitions = [...(user.financeCategoryDefinitions || [])];
  const known = new Set(definitions.map(c => c.id));
  function add(id: string, name: string, system = true) {
    if (!id || known.has(id)) return;
    known.add(id);
    definitions.push({id, name, system, active: true, order: definitions.length});
  }
  for (const c of DEFAULT_FINANCE_CATEGORIES) add(c.id, t(c.labelKey, user.language || 'zh'));
  add('银行奖励', '银行奖励');
  for (const [id, name] of OPERATING_CATEGORIES) add(id, name);
  for (const id of user.financeCategories || []) add(id, id, false);
  for (const id of usedCategories) add(id, id, false);
  const projects = [...(user.financeProjects || [])];
  for (const [id,name,role] of [[PERSONAL_PROJECT,'个人','personal'],[BANK_PROJECT,'银行奖励','bank_rewards'],[UBER_PROJECT,'UBER','uber']] as const) if (!projects.some(p=>p.role===role)) projects.push({id,name,role,active:true,order:projects.length});
  for (const [role,name] of [['interest','利息'],['cashback','返现'],['investment','投资']] as const) {
    if (projects.some(p=>p.role===role)) continue;
    const existing = projects.findIndex(p=>!p.role && (p.id===`project:${role}` || p.name===name));
    if (existing>=0) projects[existing]={...projects[existing],role};
    else projects.push({id:`project:${role}`,name,role,active:true,order:projects.length});
  }
  return {...user,financeCategoryDefinitions:definitions,financeProjects:projects,uberProjectId:projects.find(p=>p.role==='uber')!.id};
}
export function categoryDefinitions(user: User): FinanceCategoryDefinition[] { return normalizeFinanceCatalog(user).financeCategoryDefinitions!.sort((a,b)=>a.order-b.order); }
export function projectDefinitions(user: User): FinanceProject[] { return normalizeFinanceCatalog(user).financeProjects!.sort((a,b)=>a.order-b.order); }
export function projectLabel(user: User, id?: string) { return projectDefinitions(user).find(p=>p.id===(id||PERSONAL_PROJECT))?.name || id || '个人'; }

export const DEFAULT_FINANCE_CATEGORIES = [
  { id: 'food', labelKey: 'f_cat_food' },
  { id: 'transport', labelKey: 'f_cat_transport' },
  { id: 'utilities', labelKey: 'f_cat_utilities' },
  { id: 'entertainment', labelKey: 'f_cat_entertainment' },
  { id: 'salary', labelKey: 'f_cat_salary' },
  { id: 'investment', labelKey: 'f_cat_investment' },
  { id: 'other', labelKey: 'f_cat_other' },
];

export const getDefaultFinanceCategories = (lang: string) =>
  DEFAULT_FINANCE_CATEGORIES.map((cat) => ({
    id: cat.id,
    label: t(cat.labelKey, lang),
  }));

export const getFinanceCategoryLabel = (value: string, lang: string, user?: User) => {
  if (!user) { try { user = JSON.parse(storageGetRaw('chronos_current_user') || 'null'); } catch {} }
  const renamed = user?.financeCategoryDefinitions?.find(c=>c.id===value);
  // Translate known imported identifiers only. Never replace a user-supplied label.
  if (lang === 'zh' && (!renamed || !renamed.system && renamed.name === value)) {
    if(value === 'medical') return '医疗';
    if(value === 'shopping') return '购物';
  }
  if (renamed) return renamed.name;
  const match = DEFAULT_FINANCE_CATEGORIES.find((cat) => cat.id === value);
  if (match) return t(match.labelKey, lang);
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
};
