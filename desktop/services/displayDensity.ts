/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { createContext } from 'react';

export const displayDensities = ['auto', 'comfortable', 'compact', 'custom'] as const;
export type DisplayDensity = typeof displayDensities[number];
export function isDisplayDensity(value: unknown): value is DisplayDensity {
  return typeof value === 'string' && displayDensities.some(key => key === value);
}
export const normalizeDensity = (value: unknown): DisplayDensity => isDisplayDensity(value) ? value : 'auto';
export const DisplayDensityContext = createContext<DisplayDensity>('auto');
