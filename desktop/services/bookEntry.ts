/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import type {Book} from '../types';
import {validDate} from './localDate';

const key = (text?: string) => (text || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function cleanBookAuthor(author = '') {
  return /^(unknown|unknown author|作者未知|未知作者|未知)$/.test(key(author)) ? '' : (author || '').trim();
}

// Compare across shelves and input modes, but never merge editions automatically.
export function duplicateBookKey(book: {title?: string; author?: string}) {
  return JSON.stringify([key(book.title), key(cleanBookAuthor(book.author))]);
}

export function matchingBooks(books: Book[], userId: string, draft: Pick<Book, 'title' | 'author'>) {
  if (!draft.title.trim()) return [];
  const needle = duplicateBookKey(draft);
  return books.filter(book => book.userId === userId && duplicateBookKey(book) === needle);
}

/** Only inspect the text explicitly supplied by the reader. Never follow links or import HTML. */
export function parseBookText(text: string) {
  const lines = text.split(/\r?\n|\t/).map(line => line.trim()).filter(Boolean);
  const titleLabel = /^(?:书名|标题|title)\s*[:：]\s*/i;
  const authorLabel = /^(?:(?:作者|authors?)\s*[:：]\s*|by\s+)/i;
  const pageLabel = /^(?:(?:页数|pages?)\s*[:：]\s*(\d+)|(\d+)\s*(?:页|pages?))$/i;
  const free = lines.filter(line => !titleLabel.test(line) && !authorLabel.test(line) &&
    !pageLabel.test(line) && !/^(?:https?:\/\/|isbn\b)/i.test(line));
  const title = lines.find(line => titleLabel.test(line))?.replace(titleLabel, '') ?? free.shift() ?? '';
  const author = lines.find(line => authorLabel.test(line))?.replace(authorLabel, '') ?? free[0] ?? '';
  const pages = lines.find(line => pageLabel.test(line))?.match(pageLabel);
  return {title: title.replace(/^《(.+)》$/, '$1').trim(), author: cleanBookAuthor(author),
    pages: pages?.[1] ?? pages?.[2] ?? ''};
}

export type FinishSelection = {mode: 'today' | 'custom' | 'unknown'; date: string};

export function finishSelection(finishedAt?: string): FinishSelection {
  return finishedAt ? {mode: 'custom', date: finishedAt.slice(0,10)} : {mode: 'today', date: ''};
}

export function finishDate(choice: FinishSelection, today: string, startedAt?: string) {
  const day = choice.mode === 'today' ? today : choice.date;
  if (choice.mode === 'unknown') return {day: undefined, error: undefined};
  if (!validDate(day)) return {day: undefined, error: 'missing' as const};
  if (day > today) return {day: undefined, error: 'future' as const};
  if (startedAt && day < startedAt.slice(0,10)) return {day: undefined, error: 'early' as const};
  return {day, error: undefined};
}

export function countsTowardGoal(book: Pick<Book, 'status' | 'finishedAt'>, today: string) {
  const date = book.finishedAt?.slice(0,10);
  return book.status === 'read' && validDate(date) && date <= today && date.slice(0,4) === today.slice(0,4);
}
