import { describe, expect, it } from 'vitest';
import { appBackgroundKind, resolveAppBackground } from './appBackground';

describe('wallpaper choices', () => {
  it('recognizes the star field saved by older packaged versions', () => {
    const old = 'file:///C:/Sample/app/resources/app.asar/dist/assets/login-bg-old123.webp';
    expect(appBackgroundKind(old)).toBe('stars');
    expect(resolveAppBackground(old)).toBe(resolveAppBackground(undefined, 'stars'));
    expect(appBackgroundKind('https://example.org/assets/login-bg-old123.webp')).toBe('custom');
  });
  it('maps old packaged wallpaper references but not custom uploads to the original-art background',()=>{
    const old = 'file:///C:/Sample/app/resources/app.asar/dist/assets/app-bg-x7j2.webp';
    expect(resolveAppBackground(old)).toBe(resolveAppBackground());
    expect(resolveAppBackground(old,'custom')).toBe(old);
    expect(appBackgroundKind('https://example.org/assets/app-bg-x7j2.webp')).toBe('custom');
  });
  it('reads existing uploads and switches modes without replacing the saved image', () => {
    const uploaded = 'data:image/png;base64,example';
    expect(resolveAppBackground(uploaded)).toBe(uploaded);
    expect(resolveAppBackground(uploaded, 'none')).toBeUndefined();
    expect(resolveAppBackground(uploaded, 'default')).toBe(resolveAppBackground());
    expect(resolveAppBackground(uploaded, 'custom')).toBe(uploaded);
  });
});
