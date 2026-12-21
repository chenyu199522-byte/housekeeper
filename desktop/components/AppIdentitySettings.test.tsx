import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AppIdentitySettings from './AppIdentitySettings';
import {
  defaultIdentity, makeAppIcon, saveAppIdentity, useAppIdentity, validAppName,
} from '../services/appIdentity';

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function readName() {
  return (screen.getByLabelText('显示名称', { exact: false }) as HTMLInputElement).value;
}
function Title() {
  const identity = useAppIdentity();
  return <output data-testid="title">{identity.name}</output>;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (window.katanos?.demoMode) saveAppIdentity(defaultIdentity);
  vi.unstubAllGlobals();
  saveAppIdentity(defaultIdentity);
});

it('previews before applying, restores across a remount, and resets to the current artwork', () => {
  const view = render(<><Title /><AppIdentitySettings defaultIcon="theme.svg" /></>);
  const title = screen.getByTestId('title');
  expect(title.textContent).toBe('Housekeeper');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '我的家 🐳' } });
  expect(screen.getByText('我的家 🐳').getAttribute('translate')).toBe('no');
  expect(title.textContent).toBe('Housekeeper');
  fireEvent.click(screen.getByRole('button', { name: '应用更改' }));
  expect(title.textContent).toBe('我的家 🐳');
  act(() => saveAppIdentity({ name: '我的家 🐳', icon: pixel }));
  view.unmount();
  const fresh = render(<AppIdentitySettings defaultIcon="other.svg" />);
  expect(readName()).toBe('我的家 🐳');
  expect(fresh.container.querySelector('img')?.src).toBe(pixel);
  fireEvent.click(screen.getByRole('button', { name: '重置名称与图标' }));
  expect(readName()).toBe(defaultIdentity.name);
  expect(fresh.container.querySelector('img')?.getAttribute('src')).toBe('other.svg');
  expect(localStorage.getItem('housekeeper.appIdentity.v1')).toBeNull();
});

it('isolates demo changes, including in English', () => {
  saveAppIdentity({ name: 'Private', icon: pixel });
  vi.stubGlobal('katanos', { demoMode: true });
  const view = render(<AppIdentitySettings lang="en" defaultIcon="theme.svg" />);
  expect(screen.queryByText('Private')).toBeNull();
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe('theme.svg');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Demo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(screen.getByRole('status').textContent).toContain('only for this session');
  expect(localStorage.getItem('housekeeper.appIdentity.v1')).toContain('Private');
  view.unmount();
  vi.unstubAllGlobals();
  render(<Title />);
  expect(screen.getByTestId('title').textContent).toBe('Private');
});

it('rejects hidden, malformed, or overlong names and refuses remote images', () => {
  expect(validAppName('🐳'.repeat(12))).toBe(true);
  for (const name of ['A\nB', '\u202E', 'A\0B', 'a\u200Bb', 'x\uD83D', 'x'.repeat(23) + '🐳']) {
    expect(validAppName(name)).toBe(false);
  }
  for (const icon of ['https://example.org/a.png', 'file:///tmp/a.png', 'data:image/svg+xml,<svg/>',
    'data:image/png;base64,' + btoa('<svg/>'), pixel + 'AA==', 'a'.repeat(400_001)]) {
    expect(() => saveAppIdentity({ name: 'A', icon })).toThrow();
  }
});

it('picks up external storage changes safely and reports storage failures', () => {
  render(<AppIdentitySettings defaultIcon="fallback" />);
  function set(value: string) {
    const key = 'housekeeper.appIdentity.v1';
    localStorage.setItem(key, value);
    act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
  }
  set('{"name":"External","icon":""}');
  expect(readName()).toBe('External');
  set('{"name":"Unsafe","icon":"https://example.org/a.png"}');
  expect(readName()).toBe('Housekeeper');
  set('{');
  expect(readName()).toBe('Housekeeper');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My app' } });
  fireEvent.click(screen.getByRole('button', { name: '应用更改' }));
  expect(screen.getByRole('status').textContent).toContain('保存失败');
});

it('filters non-raster inputs and fits the bitmap without stretching', async () => {
  const close = vi.fn(), drawImage = vi.fn();
  const bitmap = { width: 1024, height: 512, close };
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as any);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement, type) {
    expect([this.width, this.height, type]).toEqual([256, 256, 'image/png']);
    return pixel;
  });
  function file(data: string, type: string) {
    const bytes = Uint8Array.from(data, char => char.charCodeAt(0));
    return { type, size: data.length, slice: () => ({ arrayBuffer: async () => bytes.buffer }) } as unknown as File;
  }
  for (const type of ['image/png', 'image/svg+xml', 'text/html', 'image/webp', 'image/jpeg']) {
    await expect(makeAppIcon(file('<svg/>', type))).rejects.toThrow();
  }
  expect(createImageBitmap).not.toHaveBeenCalled();
  await expect(makeAppIcon(file(atob(pixel.split(',')[1]), 'image/png'))).resolves.toBe(pixel);
  expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 64, 256, 128);
  expect(close).toHaveBeenCalledOnce();
});
