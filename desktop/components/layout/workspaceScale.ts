// Electron already exposes CSS pixels at the Windows scale. Do not shrink
// controls and text a second time. Only the explicit studio overview may zoom.
export function workspaceScale(_width?: number, _height?: number, _dpr?: number) {
  return 1;
}
export const previewWindows = {
  narrow: {width: 1056, height: 742},
  wide: {width: 1440, height: 900},
} as const;
