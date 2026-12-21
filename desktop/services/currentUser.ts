import type { FinanceAssetAccount, User } from '../types';
import { storageGetRaw, storageKeyGeneration } from './storage';

export const CURRENT_USER = 'chronos_current_user';

export const getCurrentUserValue = (): User | null => {
  const raw = storageGetRaw(CURRENT_USER);
  if (raw === null) return null;
  try {
    const profile = JSON.parse(raw);
    if (profile === null || (typeof profile?.id === 'string' && profile.id.trim())) return profile;
  } catch {
    // Do not expose profile content through parse error logging.
  }
  throw new Error('当前资料标识损坏，已停止载入以保留原资料。');
};

type Settings = Readonly<Pick<User, 'id' | 'language' | 'soundEnabled' | 'reminderBoard'> & { hasPlacesKey: boolean }>;
export type SearchProfile = Pick<User,'id'|'language'|'moduleOrder'|'modulesConfig'|'currency'|'reminderBoard'> & {
  financeAccounts?: ReadonlyArray<Pick<FinanceAssetAccount,'id'|'name'|'active'|'deleted'|'accountType'|'openingDate'>>;
};
type Projection = { settings: Settings | null; search: SearchProfile | null };
let cached: { generation: number; projection: Projection } | undefined;

// Only display fields are shared. They came from fresh JSON, so freezing them
// does not affect the independent drafts returned by db.profile.getCurrentUser().
function freezeProjection<T>(projection: T): T {
  const pending: object[] = projection && typeof projection === 'object' ? [projection] : [];
  while (pending.length) {
    const item = Object.freeze(pending.pop()!);
    for (const value of Object.values(item)) {
      if (value && typeof value === 'object') pending.push(value);
    }
  }
  return projection;
}

function currentProjection(): Projection {
  const generation = storageKeyGeneration(CURRENT_USER);
  if (generation !== undefined && cached?.generation === generation) return cached.projection;
  cached = undefined;
  const user = getCurrentUserValue();
  const settings = user && Object.freeze({
    id: user.id,
    language: typeof user.language === 'string' ? user.language : undefined,
    soundEnabled: typeof user.soundEnabled === 'boolean' ? user.soundEnabled : undefined,
    hasPlacesKey: !!user.apiKey,
    reminderBoard: user.reminderBoard,
  });
  // Extract only search labels and route flags during the same parse. Never retain
  // credentials, account balances, the import history or a mutable User instance.
  const search: SearchProfile | null = user && {
    id: user.id, currency: user.currency, language: settings?.language,
    modulesConfig: user.modulesConfig, moduleOrder: user.moduleOrder, reminderBoard: user.reminderBoard,
    financeAccounts: Array.isArray(user.financeAccounts) ? user.financeAccounts.filter(Boolean).map(
      ({id, name, active, deleted, accountType, openingDate}) => ({id, name, active, deleted, accountType, openingDate})
    ) : undefined,
  };
  const projection = { settings, search: freezeProjection(search) };
  if (generation !== undefined) cached = { generation, projection };
  return projection;
}

export function getCurrentUserSettings(): Settings | null {
  return currentProjection().settings;
}

export function getCurrentSearchProfile(): Readonly<SearchProfile> | null {
  return currentProjection().search;
}
