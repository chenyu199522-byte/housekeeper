import React from 'react';
import {cleanup, render, screen, fireEvent} from '@testing-library/react';
import {afterEach, expect, it} from 'vitest';
import AboutHousekeeper from './AboutHousekeeper';
import EmojiGlyph from './EmojiGlyph';
import {version} from '../package.json';

afterEach(cleanup);

it('shows both contributors with the AI role identified and keeps the upstream credits readable offline',()=>{
  const {container}=render(<AboutHousekeeper/>);
  expect(screen.getByRole('heading',{name:'YU'}).parentElement?.querySelector('p')?.textContent).toBe('联合作者');
  expect(screen.getByRole('heading',{name:'OpenAI Codex'}).parentElement?.querySelector('p')?.textContent).toBe('联合作者（AI）');
  expect(container.textContent).toContain(version);
  expect(container.textContent).toContain('Kevin Ricchiuto（Katania91）');
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://github.com/Katania91/KatanOS');
  expect(container.querySelector('pre')).toBeNull();
  expect(screen.getByRole('button',{name:/使用守则与许可/}).getAttribute('aria-expanded')).toBe('false');
  for (const [name,term] of [
    [/使用守则与许可/,'LicenseRef-YU-NonCommercial-1.1'],
    [/原作者声明/,'KatanOS © 2020-2026 Kevin Ricchiuto'],
    [/KatanOS 许可/,'END OF TERMS AND CONDITIONS'],
    [/本版修改说明/,'Independent adaptation by YU'],
    [/第三方组件与素材/,'Bank Bonus Tracker'],
  ] as const){
    const btn=screen.getByRole('button',{name});
    fireEvent.click(btn);
    expect(container.querySelectorAll('pre').length).toBe(1);
    const text=container.querySelector('pre')?.textContent;
    expect(text).toContain(term);
    if (term.startsWith('LicenseRef-')) {
      expect(text).toContain('可使用任意 AI 工具');
      expect(text).toContain('may use any AI tool');
      expect(text).toContain('不得删除或隐瞒原有署名');
      expect(text).toContain('Without YU’s separate written permission');
    }
    if (term==='Bank Bonus Tracker') expect(text).toContain('Copyright (c) Microsoft Corporation.');
    if (term==='END OF TERMS AND CONDITIONS') expect(text).not.toContain('LicenseRef-YU-NonCommercial');
    fireEvent.click(btn);
  }
});

it('keeps sponsorship voluntary and separate, with a fixed link and locally bundled QR code',()=>{
  const {container}=render(<AboutHousekeeper/>);
  const button=screen.getByRole('button',{name:'赞助开发'});
  fireEvent.click(button);
  expect(button.getAttribute('aria-current')).toBe('page');
  expect(container.textContent).toContain('赞助完全自愿');
  expect(container.textContent).toContain('开发者 YU');
  expect(container.textContent).not.toContain('自动提醒');
  expect(container.querySelector('input, form, iframe, [contenteditable]')).toBeNull();
  const link=screen.getByRole('link',{name:/Ko-fi/});
  expect(link.getAttribute('href')).toBe('https://ko-fi.com/chenyu2027');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  const code=screen.getByRole('img',{name:'YU 的 Ko-fi 赞助二维码'});
  expect(code.getAttribute('src')).toMatch(/\/assets\/sponsor\/ko-fi\.webp$/);
  expect(code.getAttribute('src')).not.toMatch(/^https?:|^\/\//);
  fireEvent.error(code);
  expect(screen.getByRole('status').textContent).toContain('无法显示');
  expect(screen.getByRole('link')).toBe(link);
  fireEvent.click(screen.getByRole('button',{name:'关于作者'}));
  expect(screen.getByRole('heading',{name:'KatanOS'})).toBeDefined();
});

it('keeps a compound Unicode glyph and the requested size without bundling a vendor sheet',()=>{
  render(<EmojiGlyph emoji="👩🏽‍💻" title="开发" size={27}/>);
  const glyph=screen.getByTitle('开发');
  expect(glyph.textContent).toBe('👩🏽‍💻');
  expect(glyph.style.backgroundImage).toBe('');
  expect(glyph.style.fontSize).toBe('27px');
});
