/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { zhTranslations } from './locales/zh';
import { itTranslations } from './locales/it';
import { enTranslations } from './locales/en';
import { frTranslations } from './locales/fr';
import { esTranslations } from './locales/es';
import { deTranslations } from './locales/de';

export type Language = 'zh' | 'it' | 'en' | 'fr' | 'es' | 'de';

type TranslationValue = string | string[];

const translations: Record<Language, Record<string, TranslationValue>> = {
  zh: zhTranslations,
  it: itTranslations,
  en: enTranslations,
  fr: frTranslations,
  es: esTranslations,
  de: deTranslations,
};

export const t = (key: string, lang: string = 'zh'): string => {
  const code = lang as Language;
  const dict = translations[code] || translations.zh;
  const value = dict[key];
  return typeof value === 'string' ? value : key;
};

export const getTranslationValue = <T = unknown>(key: string, lang: string = 'zh'): T | undefined => {
  const code = lang as Language;
  const dict = translations[code] || translations.zh;
  return dict[key] as T | undefined;
};
