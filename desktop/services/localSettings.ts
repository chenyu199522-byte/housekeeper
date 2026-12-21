/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { Language } from './translations';

const LAST_LOGIN_LANGUAGE_KEY = 'katanos_last_login_lang';
const SUPPORTED_LANGUAGES: Language[] = ['zh','en'];

const isLanguage = (value: string | null): value is Language =>
  !!value && SUPPORTED_LANGUAGES.includes(value as Language);

export const getLastProfileLanguage = (): Language => {
  if (typeof window === 'undefined') return 'zh';
  try {
    const stored = localStorage.getItem(LAST_LOGIN_LANGUAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Ignore storage errors and fall back to default language.
  }
  return 'zh';
};

export const setLastProfileLanguage = (lang: string) => {
  if (!isLanguage(lang)) return;
  try {
    localStorage.setItem(LAST_LOGIN_LANGUAGE_KEY, lang);
  } catch {
    // Ignore storage errors.
  }
};

const LAST_LOGIN_THEME_KEY = 'katanos_last_login_theme';

export const getLastProfileTheme = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(LAST_LOGIN_THEME_KEY);
  } catch {
    return null;
  }
};

export const setLastProfileTheme = (themeId: string) => {
  if (!themeId) return;
  try {
    localStorage.setItem(LAST_LOGIN_THEME_KEY, themeId);
  } catch {
    // Ignore storage errors.
  }
};
