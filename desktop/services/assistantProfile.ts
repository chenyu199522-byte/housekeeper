import type { User } from '../types';
import type { AssistantEntryReceipt } from './assistantEntry';
import { db, COLLECTION_KEYS } from './db';
import { storageGetRaw } from './storage';

// Receipt lookup only needs the selected profile, not the ledger or the editing engine.
export function activeProfile(userId:string): User {
  if (!userId || db.profile.getCurrentUser()?.id !== userId) throw new Error('当前个人资料已变化，请重新打开助手录入。');
  const users:User[] = JSON.parse(storageGetRaw(COLLECTION_KEYS.users) ?? '[]');
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('个人资料不存在。');
  return user;
}

export function getLastAssistantEntry(userId:string): AssistantEntryReceipt | null {
  return activeProfile(userId).assistantEntries?.at(-1) ?? null;
}
