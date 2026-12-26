// Renderer only. Electron's sandbox does not expose Node process.platform here.
// macOS Chromium reports a Mac platform on both Intel and Apple silicon.
export function isMacDesktop(): boolean {
  return /^Mac/i.test(globalThis.navigator?.platform ?? '');
}
