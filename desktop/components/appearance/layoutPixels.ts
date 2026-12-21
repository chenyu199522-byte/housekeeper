// Saved frames use layout pixels, even when the window and the preview are both scaled.
export function layoutScale(element: HTMLElement) {
  if (!element.offsetWidth) return 1;
  const scale = element.getBoundingClientRect().width / element.offsetWidth;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}
