import React from 'react';
import {cleanup, render, screen, fireEvent} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import SponsorDialog from './SponsorDialog';
import {activeWindowEscapeLayer} from './layout/windowEscape';

afterEach(cleanup);

it('opens only when mounted, distinguishes the one-time reminder and never invokes Ko-fi on its own',()=>{
  const open=vi.spyOn(window,'open').mockReturnValue(null);
  const close=vi.fn();
  const {rerender}=render(<SponsorDialog automatic onClose={close}/>);
  const dialog=screen.getByRole('dialog',{name:'赞助开发'});
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toContain('赞助完全自愿');
  expect(dialog.textContent).toContain('累计使用个人管家 2 小时');
  expect(dialog.textContent).toContain('唯一一次自动提醒');
  expect(dialog.textContent).toContain('侧栏');
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://ko-fi.com/chenyu2027');
  expect(screen.getByRole('img').getAttribute('src')).not.toMatch(/^https?:|^\/\//);
  rerender(<SponsorDialog automatic={false} onClose={close}/>);
  expect(dialog.textContent).not.toMatch(/自动提醒|2 小时/);
  expect(dialog.textContent).toContain('赞助完全自愿');
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
});

it('focuses the shell modal and restores focus when dismissed',()=>{
  const button=document.createElement('button');
  document.body.append(button);
  button.focus();
  try {
    const close=vi.fn();
    const {unmount}=render(<SponsorDialog automatic={false} onClose={close}/>);
    const dialog=screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(activeWindowEscapeLayer()?.current).toBe(close);
    fireEvent.keyDown(dialog,{key:'Escape',isComposing:true});
    fireEvent.keyDown(dialog,{key:'Escape',repeat:true});
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog,{key:'Escape'});
    expect(close).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(button);
    expect(activeWindowEscapeLayer()).toBeUndefined();
  } finally {button.remove()}
});

it('dismisses via either button or outside click, never on reading or scanning the code',()=>{
  const close=vi.fn();
  render(<SponsorDialog automatic onClose={close}/>);
  const dialog=screen.getByRole('dialog');
  fireEvent.click(dialog);
  fireEvent.click(screen.getByRole('img'));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(dialog.parentElement!);
  fireEvent.click(screen.getByRole('button',{name:'关闭赞助窗口'}));
  fireEvent.click(screen.getByRole('button',{name:'继续使用'}));
  expect(close).toHaveBeenCalledTimes(3);
});
