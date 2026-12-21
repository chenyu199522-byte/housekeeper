/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { bindContract } from './recordModules';
import type { ComponentType } from 'react';
import type { User, ModuleId, WidgetId, DashboardLayout, WidgetConfig, ExtensionId, ModuleRecord } from '../types';
import { t, Language } from './translations';
import {
  Calendar,
  CheckSquare,
  BookOpen,
  Activity,
  Wallet,
  BriefcaseBusiness,
  Library,
  ContactRound,
  History,
  LucideIcon,
} from 'lucide-react';

export type ModuleLoader = () => Promise<{default:ComponentType<{user:User}>}>;
export interface ExtensionContract {
  version: number;
  fields: Record<string, {
    type: 'text' | 'integer' | 'boolean';
    description: string;
    required?: boolean;
    maxLength?: number;
    min?: number;
    max?: number;
  }>;
  migrate?: (record:ModuleRecord, fromVersion:number) => ModuleRecord;
  validate?: (record:Readonly<ModuleRecord>) => void;
}
export interface ModuleDefinition {
  load: ModuleLoader;
  contract?: ExtensionContract;
  id: ModuleId;
  labelKey: string;
  descriptionKey: string;
  icon: LucideIcon;
  routes: string[];
  widgets: WidgetId[];
  dependencies: ModuleId[];
  defaultEnabled: boolean;
  canDisable: boolean;
}

export interface ModuleState extends ModuleDefinition {
  enabled: boolean;
}

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

export const MODULE_REGISTRY: Record<ModuleId, ModuleDefinition> = {
  archives: {
    load: () => import('../pages/Archives'),
    id: 'archives', labelKey: 'archives', descriptionKey: 'moduleDescArchives',
    icon: ContactRound, routes: ['archives'], widgets: [], dependencies: [], defaultEnabled: true, canDisable: true,
  },
  calendar: {
    load: () => import('../pages/Agenda'),
    id: 'calendar',
    labelKey: 'agenda',
    descriptionKey: 'moduleDescCalendar',
    icon: Calendar,
    routes: ['agenda'],
    widgets: ['nextEvent', 'todayEvents', 'weather'],
    dependencies: [],
    defaultEnabled: true,
    canDisable: false, // Core module
  },
  todo: {
    load: () => import('../pages/Todo'),
    id: 'todo',
    labelKey: 'todo',
    descriptionKey: 'moduleDescTodo',
    icon: CheckSquare,
    routes: ['todo'],
    widgets: [],
    dependencies: [],
    defaultEnabled: true,
    canDisable: false,
  },
  journal: {
    load: () => import('../pages/Journal'),
    id: 'journal',
    labelKey: 'journal',
    descriptionKey: 'moduleDescJournal',
    icon: BookOpen,
    routes: ['journal'],
    widgets: [],
    dependencies: [],
    defaultEnabled: true,
    canDisable: true,
  },
  habits: {
    load: () => import('../pages/Habits'),
    id: 'habits',
    labelKey: 'habits',
    descriptionKey: 'moduleDescHabits',
    icon: Activity,
    routes: ['habits'],
    widgets: [],
    dependencies: [],
    defaultEnabled: true,
    canDisable: true,
  },
  finance: {
    load: () => import('../pages/Finance'),
    id: 'finance',
    labelKey: 'finance',
    descriptionKey: 'moduleDescFinance',
    icon: Wallet,
    routes: ['finance'],
    widgets: ['financeOverview'],
    dependencies: [],
    defaultEnabled: true,
    canDisable: true,
  },
  bookshelf: {
    load: () => import('../pages/Bookshelf'),
    id: 'bookshelf',
    labelKey: 'bookshelf',
    descriptionKey: 'moduleDescBookshelf',
    icon: Library,
    routes: ['bookshelf'],
    widgets: [],
    dependencies: [],
    defaultEnabled: true,
    canDisable: true,
  },
  ubLedger: {
    load: () => import('../pages/WorkIncome'),
    id: 'ubLedger', labelKey: 'ubLedger', descriptionKey: 'moduleDescUbLedger',
    icon: BriefcaseBusiness, routes: ['ubLedger'], widgets: [], dependencies: [], defaultEnabled: true, canDisable: true,
  },
};

// Order for navigation sidebar
export const MODULE_NAV_ORDER: ModuleId[] = [
  'todo',
  'calendar',
  'journal',
  'habits',
  'finance',
  'ubLedger',
  'bookshelf',
  'archives',
];

const byRoute = new Map<string, ModuleDefinition>();
function addRoutes(definition:ModuleDefinition) {
  for (const route of definition.routes) {
    if (!route || byRoute.has(route)) throw new Error('模块路径不能为空或重复。');
    byRoute.set(route,definition);
  }
}
for (const id of MODULE_NAV_ORDER) addRoutes(MODULE_REGISTRY[id]);

// Activity is a local system page. It must remain reachable without changing
// the user's saved module order or granting assistants another data source.
const loadDemo: ModuleLoader = () => import('../pages/DemoGuide');
const loadActivity: ModuleLoader = () => import('../pages/AssistantActivity');
export function loaderForRoute(route:string) {
  if(route==='demoGuide' && typeof window!=='undefined' && window.katanos?.demoMode) return loadDemo;
  return route === 'assistantActivity' ? loadActivity : byRoute.get(route)?.load;
}

/** Static, bundled modules only. Unregistering never deletes a saved record. */
export function registerRecordModule(definition: Omit<ModuleDefinition, 'id'|'routes'|'canDisable'|'widgets'|'contract'> &
    {id:ExtensionId; contract:ExtensionContract}) {
  const {id,contract,dependencies} = definition;
  if (!/^ext-[a-z][a-z0-9-]{0,47}$/.test(id) || Object.hasOwn(MODULE_REGISTRY,id) ||
      !Number.isSafeInteger(contract.version) || contract.version < 1 || !Object.keys(contract.fields).length ||
      dependencies.some(dep => !Object.hasOwn(MODULE_REGISTRY,dep))) throw new Error('模块标识、版本或依赖无效。');
  for (const [name,field] of Object.entries(contract.fields)) {
    if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(name) || ['id','userId','prototype','constructor'].includes(name) ||
        !field.description?.trim() || !['text','integer','boolean'].includes(field.type)) throw new Error('模块字段无效。');
  }
  const module:ModuleDefinition = {...definition, dependencies:[...dependencies], routes:[id], widgets:[], canDisable:true};
  addRoutes(module);
  const unbind = bindContract(id,contract,user => modulesService.isModuleEnabled(user,id));
  MODULE_REGISTRY[id] = module;
  MODULE_NAV_ORDER.push(id);
  return () => {
    if (MODULE_REGISTRY[id] !== module) return;
    if (MODULE_NAV_ORDER.some(key=>MODULE_REGISTRY[key].dependencies.includes(id))) throw new Error('模块仍被依赖。');
    unbind();
    byRoute.delete(id);
    delete MODULE_REGISTRY[id];
    MODULE_NAV_ORDER.splice(MODULE_NAV_ORDER.indexOf(id),1);
  };
}

export function normalizeModuleOrder(order: unknown): ModuleId[] {
  const valid = new Set<string>(MODULE_NAV_ORDER);
  const saved = Array.isArray(order) ? order.filter((id): id is ModuleId => typeof id === 'string' && valid.has(id)) : [];
  return [...new Set<ModuleId>(['todo', ...saved, ...MODULE_NAV_ORDER])];
}
export function reorderModules(order: unknown, from: ModuleId, to: ModuleId): ModuleId[] {
  const next = normalizeModuleOrder(order), start = next.indexOf(from), end = next.indexOf(to);
  if (from === 'todo' || to === 'todo') return next;
  if (start < 0 || end < 0) return next;
  next.splice(end, 0, ...next.splice(start, 1));
  return next;
}

// Core widgets that are always available (not tied to any module)
const CORE_WIDGETS: WidgetId[] = ['clock', 'quote', 'pomodoro'];

export const WIDGET_LABELS: Record<WidgetId, string> = {
  clock: 'widgetClock',
  weather: 'widgetWeather',
  quote: 'widgetQuote',
  nextEvent: 'widgetNextEvent',
  todayEvents: 'widgetTodayEvents',
  financeOverview: 'widgetFinance',
  pomodoro: 'widgetPomodoro',
};

export const modulesService = {
  /**
   * Get all modules with their current state for a user
   */
  getModulesForUser(user: User): ModuleState[] {
    return normalizeModuleOrder(user.moduleOrder).map((moduleId) => {
      const mod = MODULE_REGISTRY[moduleId];
      return {
        ...mod,
        enabled: this.isModuleEnabled(user, mod.id),
      };
    });
  },

  /**
   * Check if a specific module is enabled
   */
  isModuleEnabled(user: User | null, moduleId: ModuleId): boolean {
    if (!user) return false;
    // The home module remains available even when an older profile disabled it.
    if (moduleId === 'todo') return true;
    const config = user.modulesConfig || {};
    const mod = MODULE_REGISTRY[moduleId];
    if (!mod) return false;
    const enabled = Object.hasOwn(config,moduleId) ? config[moduleId] : mod.defaultEnabled;
    if (enabled !== true) return false;
    return mod.dependencies.every(id => this.isModuleEnabled(user,id));
  },

  /**
   * Get navigation items filtered by enabled modules
   * Reminders is the home page; preserve the relative order of other modules.
   */
  getNavItems(user: User, lang: Language): NavItem[] {
    const moduleItems = normalizeModuleOrder(user.moduleOrder).filter((moduleId) => this.isModuleEnabled(user, moduleId)).map((moduleId) => {
      const mod = MODULE_REGISTRY[moduleId];
      return {
        id: mod.routes[0],
        label: t(mod.labelKey, lang),
        icon: mod.icon,
      };
    });
    
    const archivesAt = moduleItems.findIndex(item => item.id === 'archives');
    moduleItems.splice(archivesAt < 0 ? moduleItems.length : archivesAt + 1, 0,
      {id:'assistantActivity',label:'操作记录',icon:History});
    return moduleItems;
  },

  /**
   * Check if a route is accessible based on enabled modules
   */
  isRouteAccessible(user: User | null, route: string): boolean {
    if (!user) return false;
    if (route === 'demoGuide') return typeof window!=='undefined' && window.katanos?.demoMode===true;
    if (route === 'assistantActivity') return true;
    const definition = byRoute.get(route);
    return !!definition && this.isModuleEnabled(user,definition.id);
  },

  /** Removed, unknown, or disabled routes resolve to the available home page. */
  resolveRoute(user: User | null, route: string): string {
    return this.isRouteAccessible(user, route) ? route : 'todo';
  },

  /**
   * Get available widgets based on enabled modules
   */
  getAvailableWidgets(user: User): WidgetId[] {
    const widgets: WidgetId[] = [...CORE_WIDGETS];

    MODULE_NAV_ORDER.forEach((moduleId) => {
      if (this.isModuleEnabled(user, moduleId)) {
        const mod = MODULE_REGISTRY[moduleId];
        widgets.push(...mod.widgets);
      }
    });

    return widgets;
  },

  /**
   * Get default dashboard layout
   */
  getDefaultLayout(): DashboardLayout {
    return {
      version: '1.0',
      widgets: [
        { id: 'clock', enabled: true, order: 0 },
        { id: 'weather', enabled: true, order: 1 },
        { id: 'quote', enabled: true, order: 2 },
        { id: 'nextEvent', enabled: true, order: 3 },
        { id: 'todayEvents', enabled: true, order: 4 },
        { id: 'financeOverview', enabled: true, order: 6 },
        { id: 'pomodoro', enabled: true, order: 7 },
      ],
    };
  },

  /**
   * Validate and clean up dashboard layout when modules change
   */
  sanitizeDashboardLayout(user: User): DashboardLayout {
    const available = new Set(this.getAvailableWidgets(user));
    const layout = user.dashboardLayout || this.getDefaultLayout();
    const defaultLayout = this.getDefaultLayout();

    // Filter out widgets that are no longer available
    const existingWidgets = layout.widgets.filter((w) => available.has(w.id));
    const existingIds = new Set(existingWidgets.map((w) => w.id));

    // Add any new available widgets that aren't in the layout
    const newWidgets: WidgetConfig[] = [];
    available.forEach((widgetId) => {
      if (!existingIds.has(widgetId)) {
        const defaultWidget = defaultLayout.widgets.find((w) => w.id === widgetId);
        newWidgets.push({
          id: widgetId as WidgetId,
          enabled: defaultWidget?.enabled ?? true,
          order: defaultWidget?.order ?? existingWidgets.length + newWidgets.length,
        });
      }
    });

    return {
      ...layout,
      widgets: [...existingWidgets, ...newWidgets].sort((a, b) => a.order - b.order),
    };
  },

  /**
   * Update widget order in layout
   */
  reorderWidgets(layout: DashboardLayout, widgetId: WidgetId, newOrder: number): DashboardLayout {
    const widgets = [...layout.widgets];
    const widgetIndex = widgets.findIndex((w) => w.id === widgetId);
    if (widgetIndex === -1) return layout;

    const [widget] = widgets.splice(widgetIndex, 1);
    widgets.splice(newOrder, 0, widget);

    // Reassign order values
    return {
      ...layout,
      widgets: widgets.map((w, i) => ({ ...w, order: i })),
    };
  },

  /**
   * Toggle widget visibility
   */
  toggleWidget(layout: DashboardLayout, widgetId: WidgetId): DashboardLayout {
    return {
      ...layout,
      widgets: layout.widgets.map((w) => (w.id === widgetId ? { ...w, enabled: !w.enabled } : w)),
    };
  },
};

export default modulesService;
