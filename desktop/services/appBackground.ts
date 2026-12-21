import defaultImage from '../assets/yu/horizon.webp';
import starsImage from '../assets/yu/stars.webp';
import type { User } from '../types';

export type WallpaperMode = NonNullable<User['wallpaperMode']>;

export function appBackgroundKind(value?: string) {
  if (!value || value === defaultImage ||
      /^(?:file:.*\/|(?:\.\/|\/)?)(?:dist\/)?assets\/(?:app-bg|horizon)-[\w-]+\.webp$/i.test(value)) return 'default';
  // Older builds saved the bundler's URL for the built-in star field.
  if (value === starsImage ||
      /^(?:file:.*\/|(?:\.\/|\/)?)(?:dist\/)?assets\/(?:login-bg|stars)-[\w-]+\.webp$/i.test(value)) return 'stars';
  return 'custom';
}

export function resolveAppBackground(value?: string, mode?: WallpaperMode): string | undefined {
  switch (mode || appBackgroundKind(value)) {
    case 'none': return undefined;
    case 'default': return defaultImage;
    case 'stars': return starsImage;
    case 'custom': return value;
  }
}
