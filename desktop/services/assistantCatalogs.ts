import type {ArchiveCatalog, CalendarCategory, CalendarEvent, InformationArchive, User} from '../types';
import {changeArchiveCatalog} from './archives';
import {DEFAULT_CALENDAR_CATEGORY_ID, detachCalendarCategories, getCalendarCategoriesForUser, getDefaultCalendarCategories} from './calendarCategories';
import {normalizeCategoryName} from './calendarCategories';

export const catalogModules=['archiveCategories','archiveGroups','calendarCategories','countdownCategories'] as const;
export type CatalogModule=typeof catalogModules[number];
export const catalogLabels:Record<CatalogModule,string>={
  archiveCategories:'档案分类',archiveGroups:'档案分组',calendarCategories:'日历分类',countdownCategories:'倒计时分类',
};
export function isCatalogModule(module:string):module is CatalogModule { return Object.hasOwn(catalogLabels,module); }
export function countdownCategoryNames(user:User) {
  return [...new Set(['未分类','生活','工作','倒计时','纪念日',...(user.reminderBoard?.countdownCategories||[]),
    ...(user.reminderBoard?.countdowns||[]).map(row=>row.category).filter((s):s is string=>!!s)])];
}
type Row=Record<string,any>;
type Patch={module:CatalogModule;action:'create'|'update'|'archive';id:string;data:Row};
export function applyCatalogPatch(s:{user:User;collections:Record<string,Row[]>},op:Patch) {
  const {user,collections}=s;
  const {module,action,id,data}=op;
  const name=typeof data.name==='string'?(module==='calendarCategories'?normalizeCategoryName(data.name):data.name.trim()):undefined;
  const changes:{id:string;before?:Row;after?:Row;linkedIds:string[]}={id,linkedIds:[]};
  if(module==='countdownCategories') {
    if(action!=='create' || !name || countdownCategoryNames(user).includes(name)) throw new Error('倒计时分类名称为空或已存在。');
    const board=user.reminderBoard??={};
    board.countdownCategories=[...(board.countdownCategories||[]),name];
    return {...changes,id:name,after:{id:name,name}};
  }
  if(module==='calendarCategories') {
    const lang=user.language||'zh';
    if(getDefaultCalendarCategories(lang).some(c=>c.id===id)) throw new Error('内置日历分类保留，请选择自定义分类。');
    const rows=user.calendarCategories||[];
    const before=rows.find(row=>row.id===id);
    if(action==='create' && before) throw new Error('自定义日历分类 ID 已存在。');
    if(action!=='create' && !before) throw new Error('自定义日历分类不存在。');
    changes.before=before;
    if(action==='archive') {
      const events=collections.events as CalendarEvent[];
      const linked=events.filter(r=>r.userId===user.id && r.type===id);
      collections.events=detachCalendarCategories(events,user.id,new Set([id]),lang);
      user.calendarCategories=rows.filter(r=>r.id!==id);
      return {...changes,after:{fallbackCategoryId:DEFAULT_CALENDAR_CATEGORY_ID,reason:data.reason},linkedIds:linked.map(r=>r.id)};
    }
    if(name && getCalendarCategoriesForUser(user,lang).some(c=>c.id!==id && c.name.trim().toLocaleLowerCase()===name.toLocaleLowerCase())) throw new Error('日历分类名称重复。');
    const after:CalendarCategory={...before,id,name:name??before!.name,color:data.color??before?.color??'#6366f1'};
    if(data.emoji!==undefined) after.emoji=data.emoji;
    user.calendarCategories=before?rows.map(r=>r.id===id?after:r):[...rows,after];
    return {...changes,after};
  }
  const kind=module==='archiveCategories'?'categories':'groups';
  const result=changeArchiveCatalog(user.id,kind,action,id,name||'',collections.archiveCatalogs as ArchiveCatalog[],collections.archives as InformationArchive[]);
  collections.archiveCatalogs=result.catalogs;collections.archives=result.rows;
  return {...changes,before:result.before,after:result.after??{reason:data.reason},linkedIds:result.changedIds};
}
