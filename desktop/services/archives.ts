import type { ArchiveCatalog, InformationArchive } from '../types';
import { storageGetRaw, storageSetBatch } from './storage';
import { financeWrite } from './financeWriteQueue';
import {checkMatches, entryMatches, type EntryMatch} from './entryDuplicates';
import { v4 as uuid } from 'uuid';

export const ARCHIVES_KEY = 'chronos_archives';
export const ARCHIVE_CATALOGS_KEY = 'chronos_archive_catalogs';
export type ArchiveInput = Pick<InformationArchive, 'name' | 'phone' | 'email' | 'description' | 'category' | 'groupId' | 'affiliation' | 'cover'>;
export type ArchiveCatalogKind = 'categories' | 'groups';
export const defaultArchiveCatalog = (userId: string): ArchiveCatalog => ({userId, categories:[{id:'medical',name:'医疗'},{id:'friend',name:'朋友'},{id:'other',name:'其他'}], groups:[]});
export function validateArchiveCatalogs(catalogs: ArchiveCatalog[]) {
  const owners = new Set<string>();
  for (const catalog of catalogs) {
    if (!catalog || typeof catalog.userId !== 'string' || !catalog.userId || owners.has(catalog.userId)) throw new Error('档案类别与分组归属无效。');
    owners.add(catalog.userId);
    for (const kind of ['categories','groups'] as const) {
      if (!Array.isArray(catalog[kind])) throw new Error('档案类别或分组格式无效。');
      const ids = new Set<string>(), names = new Set<string>();
      for (const item of catalog[kind]) {
        if (!item || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60 || ids.has(item.id) || names.has(item.name.trim().toLocaleLowerCase())) throw new Error('档案类别或分组名称无效或重复。');
        ids.add(item.id); names.add(item.name.trim().toLocaleLowerCase());
      }
    }
  }
}
const readCatalogs = (): ArchiveCatalog[] => {
  const rows = JSON.parse(storageGetRaw(ARCHIVE_CATALOGS_KEY) || '[]');
  if (!Array.isArray(rows)) throw new Error('档案类别与分组无法读取。');
  validateArchiveCatalogs(rows); return rows;
};
export const resolveArchiveCatalog = (catalogs: ArchiveCatalog[], userId: string) => catalogs.find(row => row.userId === userId) || defaultArchiveCatalog(userId);
export function validateArchiveReferences(rows: InformationArchive[], catalogs: ArchiveCatalog[]) {
  for (const row of rows) {
    const catalog = resolveArchiveCatalog(catalogs,row.userId);
    if ((row.category && !catalog.categories.some(item => item.id === row.category)) || (row.groupId && !catalog.groups.some(item => item.id === row.groupId))) throw new Error('档案引用的类别或分组不存在。');
  }
}
export const maxArchiveCoverBytes = 2 * 1024 * 1024;
export function validArchiveCover(value: unknown): boolean {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > 32 + 4 * Math.ceil(maxArchiveCoverBytes / 3)) return false;
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) return false;
  const bytes = match[2].length * 3 / 4 - (match[2].match(/=*$/)?.[0].length || 0);
  if (bytes > maxArchiveCoverBytes) return false;
  const header = atob(match[2].slice(0, 16));
  return match[1] === 'png' ? header.startsWith('\x89PNG\r\n\x1a\n') :
    match[1] === 'jpeg' ? header.startsWith('\xff\xd8\xff') : header.startsWith('RIFF') && header.slice(8) === 'WEBP';
}
function normalize(input: ArchiveInput): ArchiveInput {
  if (input.groupId !== undefined && typeof input.groupId !== 'string') throw new Error('请选择有效的分组。');
  if (input.affiliation !== undefined && (typeof input.affiliation !== 'string' || input.affiliation.length > 120)) throw new Error('机构或身份最多 120 字。');
  if (input.cover !== undefined && !validArchiveCover(input.cover)) throw new Error('封面请选择 2 MB 以内的 PNG、JPEG 或 WebP 图片。');
  const data = { ...(input.affiliation?.trim() ? {affiliation:input.affiliation.trim()} : {}), ...(input.cover ? {cover:input.cover} : {}), name: input.name?.trim(), phone: input.phone?.trim() || '', email: input.email?.trim() || '', description: input.description?.trim() || '', category: input.category, ...(input.groupId ? {groupId:input.groupId} : {}) };
  if (!data.name) throw new Error('请填写姓名。');
  if (typeof data.category !== 'string' || (data.groupId !== undefined && typeof data.groupId !== 'string')) throw new Error('请选择有效的类别与分组。');
  if (data.name.length > 120 || data.phone.length > 120 || data.email.length > 254 || data.description.length > 20000) throw new Error('档案内容过长，请缩短后保存。');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new Error('请填写有效的邮箱地址。');
  return data;
}
export function validateArchives(records: InformationArchive[]) {
  const ids = new Set<string>();
  for (const record of records) {
    if (!record || typeof record !== 'object' || !record.id || typeof record.id !== 'string' || !record.userId || typeof record.userId !== 'string' || ids.has(record.id)) throw new Error('档案标识或归属无效。');
    for (const field of ['name','phone','email','description','createdAt','updatedAt'] as const) if (typeof record[field] !== 'string') throw new Error('档案字段格式无效。');
    normalize(record);
    if (!Number.isFinite(Date.parse(record.createdAt)) || !Number.isFinite(Date.parse(record.updatedAt))) throw new Error('档案日期无效。');
    ids.add(record.id);
  }
}
const read = (): InformationArchive[] => {
  const rows = JSON.parse(storageGetRaw(ARCHIVES_KEY) || '[]');
  if (!Array.isArray(rows)) throw new Error('档案数据无法读取。');
  validateArchives(rows);
  return rows;
};
/** Both the editor and assistant use the same catalog validation and reference cleanup. */
export function changeArchiveCatalog(userId:string, kind:ArchiveCatalogKind, action:'create'|'update'|'archive',
  id:string, name:string, catalogs:ArchiveCatalog[], archives:InformationArchive[]) {
  if (!userId || !['categories','groups'].includes(kind) || !id) throw new Error('个人资料或目录类型无效。');
  const catalog=resolveArchiveCatalog(catalogs,userId);
  const before=catalog[kind].find(row=>row.id===id);
  if(action==='create' && before) throw new Error('目录项 ID 已存在。');
  if(action!=='create' && !before) throw new Error('类别或分组不存在。');
  const after=action==='archive'?undefined:{id,name:name.trim()};
  const items=after ? before ? catalog[kind].map(item=>item.id===id?after:item) : [...catalog[kind],after]
    : catalog[kind].filter(item=>item.id!==id);
  const next=[...catalogs.filter(row=>row.userId!==userId),{...catalog,[kind]:items}];
  validateArchiveCatalogs(next);
  const changedIds:string[]=[];
  const rows=after ? archives : archives.map(row=>{
    if(row.userId!==userId || (kind==='categories'?row.category:row.groupId)!==id) return row;
    changedIds.push(row.id);
    if(kind==='categories') return {...row,category:''};
    const copy={...row};delete copy.groupId;return copy;
  });
  if(action==='archive') validateArchives(rows);
  return {catalogs:next,rows,before,after,changedIds};
}
export function createArchiveRepository(onSaved: () => void) {
  const commit = async (rows: InformationArchive[]) => {
    validateArchives(rows);
    await storageSetBatch([[ARCHIVES_KEY, JSON.stringify(rows)]]);
    onSaved();
  };
  return {
    list: async (userId: string) => read().filter(row => row.userId === userId),
    catalog: async (userId: string) => resolveArchiveCatalog(readCatalogs(),userId),
    saveCatalogItem: (userId: string, kind: ArchiveCatalogKind, name: string, id?: string) => financeWrite(async () => {
      const result=changeArchiveCatalog(userId,kind,id?'update':'create',id||uuid(),name,readCatalogs(),[]);
      await storageSetBatch([[ARCHIVE_CATALOGS_KEY,JSON.stringify(result.catalogs)]]); onSaved(); return result.after!;
    }),
    deleteCatalogItem: (userId: string, kind: ArchiveCatalogKind, id: string) => financeWrite(async () => {
      const result=changeArchiveCatalog(userId,kind,'archive',id,'',readCatalogs(),read());
      await storageSetBatch([[ARCHIVE_CATALOGS_KEY,JSON.stringify(result.catalogs)],[ARCHIVES_KEY,JSON.stringify(result.rows)]]); onSaved();
    }),
    save: (userId: string, input: ArchiveInput, id?: string, reviewed?:EntryMatch[]) => financeWrite(async () => {
      if (!userId) throw new Error('找不到当前个人资料。');
      const data = normalize(input), rows = read();
      const previous = id ? rows.find(row => row.id === id && row.userId === userId) : undefined;
      if (id && !previous) throw new Error('档案不存在或不属于当前用户。');
      checkMatches(entryMatches('archives',data,rows.filter(row=>row.userId===userId),previous),reviewed);
      const now = new Date().toISOString();
      const row: InformationArchive = { ...data, id: previous?.id || uuid(), userId, createdAt: previous?.createdAt || now, updatedAt: now };
      validateArchiveReferences([row],readCatalogs());
      await commit(previous ? rows.map(item => item.id === previous.id ? row : item) : [...rows, row]);
      return row;
    }),
    delete: (userId: string, id: string) => financeWrite(async () => {
      const rows = read();
      if (!rows.some(row => row.id === id && row.userId === userId)) throw new Error('档案不存在或不属于当前用户。');
      await commit(rows.filter(row => !(row.id === id && row.userId === userId)));
    }),
  };
}
