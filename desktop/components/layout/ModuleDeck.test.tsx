import React, {useEffect, useLayoutEffect, useState} from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import type {User} from '../../types';
import {navigateTo, takeNavigation} from '../../services/navigation';
import ModuleDeck from './ModuleDeck';
import ModalPortal from '../ModalPortal';

let generation: number | undefined = 1;
let locked = false;
const tick = vi.fn();
vi.mock('../Protection', () => ({useProtection: () => ({locked})}));
vi.mock('../../services/storage', () => ({storageGeneration: () => generation}));
const owner = {id: 'demo'} as User;

function View({route}: {route: string}) {
  const [show, setShow] = useState(false);
  useLayoutEffect(() => {
    expect(document.querySelector('[data-hk-module]')?.getAttribute('data-hk-module')).toBe(route);
  }, [route]);
  useEffect(() => {
    const listen = () => tick(route);
    window.addEventListener('probe', listen);
    return () => window.removeEventListener('probe', listen);
  }, [route]);
  return <>
    <button onClick={() => setShow(true)}>{route}</button>
    <ModalPortal motion={false}>{show && <div role="dialog">{route} dialog</div>}</ModalPortal>
  </>;
}
const TestPage = () => null;
const deck = (route: string, user = owner, day = '2026-01-01', fromWork = false) =>
  <ModuleDeck key={user.id} route={route} day={day} fromWork={fromWork} user={user} page={TestPage}>
    <View route={route}/>
  </ModuleDeck>;
afterEach(() => {
  cleanup();
  generation = 1;
  locked = false;
  tick.mockReset();
  takeNavigation('finance');
});

it('reconnects the original page and only its own effects, including after multiple visits', () => {
  const view = render(deck('finance'));
  const source = screen.getByRole('button');
  for (const route of ['todo', 'agenda', 'journal', 'ubLedger', 'habits', 'archives', 'bookshelf', 'assistantActivity', 'finance']) {
    view.rerender(deck(route));
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button').textContent).toBe(route);
    window.dispatchEvent(new Event('probe'));
    expect(tick.mock.calls).toEqual([[route]]);
    tick.mockClear();
  }
  expect(screen.getByRole('button')).toBe(source);
  view.unmount();
  window.dispatchEvent(new Event('probe'));
  expect(tick).not.toHaveBeenCalled();
});

it('does not leave page dialogs attached to the shell or reopen one on return', () => {
  const view = render(deck('finance'));
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('dialog').textContent).toBe('finance dialog');
  view.rerender(deck('todo'));
  expect(screen.queryByRole('dialog')).toBeNull();
  view.rerender(deck('finance'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each(['day', 'profile', 'settings', 'lock', 'write', 'unversioned', 'navigation', 'work'])(
  'invalidates old page on %s', kind => {
    const view = render(deck('finance'));
    const source = screen.getByRole('button');
    view.rerender(deck('journal'));
    if (kind === 'lock') {
      locked = true;
      view.rerender(deck('journal'));
      locked = false;
    }
    if (kind === 'write') generation = 2;
    if (kind === 'unversioned') generation = undefined;
    if (kind === 'navigation') navigateTo({page:'finance', budgetId:'another'});
    if (kind === 'profile') view.rerender(deck('journal', {id:'second'} as User));
    const user = kind === 'settings' ? {...owner} : owner;
    view.rerender(deck('finance', user, kind === 'day' ? '2026-01-02' : undefined, kind === 'work'));
    expect(screen.getByRole('button')).not.toBe(source);
  },
);
