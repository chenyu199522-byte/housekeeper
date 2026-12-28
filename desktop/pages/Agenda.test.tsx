import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import type {CalendarEvent, User} from '../types';
import {localDateKey} from '../services/localDate';
import Agenda from './Agenda';

const events: CalendarEvent[] = [];
vi.mock('../services/db', () => ({db:{events:{list:async () => events}}}));
vi.mock('../services/currentUser', () => ({getCurrentUserSettings:() => ({language:'zh'})}));
vi.mock('../services/useLocalToday', () => ({useLocalToday:() => localDateKey()}));
vi.mock('../services/useRecordNavigation', () => ({useRecordNavigation:() => {}}));
vi.mock('../services/aiContext', () => ({useAIContext:() => {}}));
vi.mock('../components/appearance/PageAppearanceEditor', () => ({default:({children}:React.PropsWithChildren) => children}));
vi.mock('../components/ModalPortal', () => ({default:({children}:React.PropsWithChildren) => children}));

afterEach(() => {
  cleanup();
  events.length = 0;
  vi.useRealTimers();
});

async function show(start:string, end:string) {
  vi.setSystemTime(new Date(start.slice(0,10)+'T12:00'));
  events.push({id:'e', userId:'u', title:'Evening shift', type:'meeting', color:'#818cf8', start, end});
  render(<Agenda user={{id:'u', language:'zh'} as User}/>);
  await screen.findByText('1 / 1');
}

describe('calendar date boundaries', () => {
  it.each([
    ['2026-03-08T23:00','2026-03-09T00:00', 1],
    ['2026-03-08T23:00','2026-03-09T00:01', 2],
    // Local midnight to midnight on the US spring-forward and fall-back dates.
    ['2026-03-08T00:00','2026-03-09T00:00', 1],
    ['2026-11-01T00:00','2026-11-02T00:00', 1],
    ['2026-03-07T23:00','2026-03-09T00:00', 2],
  ] as const)('renders %s through %s only on occupied dates', async (start,end,days) => {
    await show(start,end);
    expect(screen.getAllByText('Evening shift')).toHaveLength(days);
    const continues = end.endsWith('00:01');
    fireEvent.click(screen.getByLabelText(end.slice(0,10), {selector:'button'}));
    for (const view of ['天','周']) {
      fireEvent.click(screen.getByLabelText(view));
      expect(screen.queryAllByText('Evening shift')).toHaveLength(continues ? 1 : 0);
      expect(screen.getByRole('status').textContent).toBe(continues ? '1 / 1' : '0 / 0');
    }
    fireEvent.click(screen.getByLabelText('列表'));
    expect(screen.getAllByText('Evening shift')).toHaveLength(1);
  });

  it('excludes midnight endings from the following month and its counts', async () => {
    await show('2026-12-31T23:00','2027-01-01T00:00');
    fireEvent.click(screen.getByLabelText('下个月'));
    expect(screen.queryByText('Evening shift')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('0 / 0');
  });

  it.each([
    ['2026-03-08T00:00','2026-03-09T00:00', 0,1440],
    ['2026-11-01T00:00','2026-11-02T00:00', 0,1440],
    ['2026-03-08T01:30','2026-03-08T03:30',90,120],
    ['2026-11-01T00:30','2026-11-01T02:30',30,120],
    ['2026-03-08T12:30','2026-03-08T12:31',750,30],
    ['2026-03-08T23:59','2026-03-09T00:01',1439,1],
  ] as const)('uses local clock positions for %s through %s in both time grids', async (start,end,top,height) => {
    await show(start,end);
    for (const view of ['天','周']) {
      fireEvent.click(screen.getByLabelText(view));
      const block = screen.getByText('Evening shift').closest('button')!;
      expect(block.style.top).toBe(top+'px');
      expect(block.style.height).toBe(height+'px');
      if (height < 30) expect(block.style.paddingBlock).toBe('0');
    }
    expect(events[0]).toMatchObject({start,end});
  });
});
