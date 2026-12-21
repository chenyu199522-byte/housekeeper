/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { getCurrentUserSettings } from './currentUser';
import { t as translate } from './translations';

export const useTranslation = (langOverride?: string) => {
  const lang = langOverride || getCurrentUserSettings()?.language || 'zh';
  return {
    t: (key: string, override?: string) => translate(key, override || lang),
    lang,
  };
};
