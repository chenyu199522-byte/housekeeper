import {normalizePhone,searchText as normalized} from './searchText';

type Entry = {id?:string;name?:string;phone?:string;email?:string;text?:string;date?:string;completedAt?:string;affiliation?:string};
export type DuplicateModule = 'archives' | 'reminders';
export type EntryMatch = {id:string;label:string;detail:string;reason:string;inBatch?:boolean};
const phone = (v?:string) => {
  const raw = normalized(v);
  return /^[\d+.\s()\-]+$/.test(raw) ? normalizePhone(raw) || raw : raw;
};

// A shared name alone must never collapse people with distinct contact details.
export function duplicateReason(module:DuplicateModule, a:Entry, b:Entry):string {
  if (module === 'reminders') {
    return a.date && a.date === b.date && normalized(a.text) && normalized(a.text) === normalized(b.text)
      ? '日期和内容相同' : '';
  }
  if (!normalized(a.name) || normalized(a.name) !== normalized(b.name)) return '';
  const ap=phone(a.phone), bp=phone(b.phone);
  if (ap && bp) return ap === bp ? '姓名和电话相同' : '';
  const ae=normalized(a.email), be=normalized(b.email);
  if (ae && be) return ae === be ? '姓名和邮箱相同' : '';
  return !ap && !bp && !ae && !be ? '同名，均未填联系方式' : '';
}

// The caller supplies only records owned by the current profile. An edit to an
// unrelated field (e.g. notes or completedAt) must not reopen an old decision.
export function entryMatches(module:DuplicateModule, draft:Entry, records:readonly Entry[], previous?:Entry):EntryMatch[] {
  if (previous && (module==='archives'
    ? normalized(previous.name)===normalized(draft.name) && phone(previous.phone)===phone(draft.phone) &&
      normalized(previous.email)===normalized(draft.email)
    : normalized(previous.text)===normalized(draft.text) && previous.date===draft.date)) return [];
  const matches:EntryMatch[]=[];
  for (const record of records) {
    if (!record.id || record.id === previous?.id) continue;
    const reason=duplicateReason(module,draft,record);
    if (!reason) continue;
    const label=module==='reminders'?record.text:record.name;
    const detail=module==='reminders'?[record.date,record.completedAt?'已完成':'待处理']:[record.affiliation,record.phone,record.email];
    matches.push({id:record.id,label:label||'',reason,detail:detail.filter(Boolean).join(' · ')});
  }
  return matches;
}

export class EntryConflict extends Error {
  constructor() {super('发现可能重复的记录，请核对后再保存。');}
}

// Recheck inside the write queue, including changes made after the form opened.
export function checkMatches(actual:EntryMatch[], reviewed?:EntryMatch[]) {
  if (actual.length && JSON.stringify(actual)!==JSON.stringify(reviewed)) throw new EntryConflict();
}
