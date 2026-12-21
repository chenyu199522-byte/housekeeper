import type { BoxFrame } from '../../services/pageAppearance';
import type { Registry } from './registry';

/** Accordion lists save order only; their current content determines card height. */
export const isFlowZone = (registry: Registry | null, zone: string) =>
  registry?.zones.get(zone)?.dataset.layoutFlow === 'ordered';

export function flowOrder(saved: Record<string, BoxFrame>, ids: string[]) {
  return [
    ...ids.filter(id => saved[id]).sort((a, b) => saved[a].y - saved[b].y || saved[a].x - saved[b].x),
    ...ids.filter(id => !saved[id]),
  ];
}

/** Reuse the existing persisted frame format without carrying collapsed heights into CSS. */
export function restoreFlowItem(frames: Record<string, BoxFrame>, id: string, defaults: string[]) {
  const order = flowOrder(frames, defaults).filter(key => key !== id);
  order.splice(defaults.indexOf(id), 0, id);
  return Object.fromEntries(order.map((key, i) => [key, {...frames[key], y: i * 100}]));
}
