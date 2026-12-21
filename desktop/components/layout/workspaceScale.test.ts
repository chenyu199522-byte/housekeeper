import { expect, it } from 'vitest';
import { workspaceScale } from './workspaceScale';

it.each([[720,480,1.5],[1056,742,1.25],[1366,700,1],[2560,1400,1],[960,520,2]])(
  'respects the OS when rendering at %i × %i with scale %f',
  (width,height,dpr) => expect(workspaceScale(width,height,dpr)).toBe(1)
);

