import React from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {configureDisplayLanguage, displayProps} from '../../services/langlib/display';
import {MacWindowControls} from './MacWindowControls';
import {AssistantVoice} from '../AssistantVoice';
import LoginStart from '../LoginStart';

beforeEach(() => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
});
afterEach(() => {
  cleanup();
  configureDisplayLanguage('zh');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the protected window close guard and offers fullscreen only on unlocked windows', () => {
  const close = vi.fn(), minimize = vi.fn(), fullscreen = vi.fn();
  const panel = render(<MacWindowControls close={close} minimize={minimize} closeDisabled />);
  fireEvent.click(screen.getByLabelText('关闭管家'));
  fireEvent.click(screen.getByLabelText('最小化'));
  expect(close).not.toHaveBeenCalled();
  expect(minimize).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('全屏')).toBeNull();
  panel.rerender(<MacWindowControls close={close} minimize={minimize} fullscreen={fullscreen} />);
  fireEvent.click(screen.getByLabelText('全屏'));
  expect(fullscreen).toHaveBeenCalledOnce();
});

it('shows macOS login guidance only when needed and never changes startup on render', async () => {
  const setLoginStart = vi.fn(async () => 'enabled');
  vi.stubGlobal('katanos', {setLoginStart, loginStartStatus: async () => 'off'});
  const {container} = render(<LoginStart/>);
  await screen.findByText('已关闭');
  expect(container.textContent).not.toMatch(/Windows|托盘/);
  expect(setLoginStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('登录 Mac 时打开个人管家'));
  await screen.findByText('已开启');
  expect(setLoginStart).toHaveBeenCalledExactlyOnceWith(true);
});

it.each(['disabled','unavailable'] as const)('explains unavailable Mac login status %s in both languages', async status => {
  vi.stubGlobal('katanos', {setLoginStart:vi.fn(), loginStartStatus: async () => status});
  render(<LoginStart/>);
  const notice = await screen.findByText(status==='disabled'?/登录项」/:/应用程序/);
  expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(true);
  configureDisplayLanguage('en');
  const en = displayProps('span', {children:notice.textContent}).children;
  expect(en).toContain(status==='disabled'?'Login Items':'Applications');
  expect(en).not.toMatch(/Windows|[一-龥]/);
});

it('focuses the Mac dictation field without changing or sending the original draft', () => {
  const onInsert = vi.fn();
  const ref = React.createRef<HTMLTextAreaElement>();
  render(<><textarea ref={ref} defaultValue="Draft"/><AssistantVoice inputRef={ref} onInsert={onInsert}/></>);
  fireEvent.click(screen.getByText('系统听写'));
  expect(document.activeElement).toBe(ref.current);
  expect(ref.current?.value).toBe('Draft');
  expect(onInsert).not.toHaveBeenCalled();
  const hint = screen.getByRole('status').textContent;
  configureDisplayLanguage('en');
  expect(displayProps('span', {children:hint}).children).toContain('Dictation');
});
