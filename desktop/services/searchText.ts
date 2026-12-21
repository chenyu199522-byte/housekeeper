import type { InformationArchive } from '../types';
import { money, type WorkRow } from './workIncome';

export const searchText = (value?: string) =>
  (value || '').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

export function normalizePhone(value?: string) {
  return searchText(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
}

const compact = (value: string) => value.replace(/[.\s]/g, '');
export function archiveSearchText(item: InformationArchive): string {
  const text = searchText([item.name, item.affiliation, item.phone, item.email, item.description].join(' '));
  const phone = searchText(item.phone).replace(/\D/g, '');
  return [text, compact(text), phone, normalizePhone(phone)].join(' ');
}

export function searchQuery(query: string) {
  const term = searchText(query);
  const words = term.split(' ').filter(Boolean);
  const phone = /^[+\d\s().-]+$/.test(term) ? normalizePhone(term) : '';
  const plain = compact(term);
  return {
    term,
    words,
    matchesArchive: (text: string) =>
      (!!phone && text.includes(phone)) || (!!plain && text.includes(plain)) || words.every(word => text.includes(word)),
  };
}

export function archiveMatches(query: string) {
  const {term, matchesArchive} = searchQuery(query);
  return (row: InformationArchive) => !term || matchesArchive(archiveSearchText(row));
}

// Share the visible record fields. Never include formulas, linked bank IDs or draft inputs.
export function workSearchText(row: WorkRow, jobName?: string) {
  const {client, store, product, start, end, deadline} = row.values;
  const formatted = money(Math.round(row.net * 100));
  return searchText([row.date, row.title, jobName, client, store, product, start, end, deadline, row.status,
    '$'+formatted, formatted.replace(/,/g, ''), ...row.details.flat()].join(' '));
}
