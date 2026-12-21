import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enrollNewProfile, trackSponsorTime } from './sponsorTiming';

const twoHours = 7_200_000;
const show = vi.fn();
let cleanup: (() => void) | undefined;
let focused = true;
const start = (id='new', allow=()=>true) => {
  cleanup?.();
  cleanup = trackSponsorTime(id, allow, show);
};
beforeEach(() => {
  focused = true;
  show.mockReset();
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it('counts focused time over restarts and records the one reminder before rendering', () => {
  enrollNewProfile('new');
  start();
  vi.advanceTimersByTime(1234567);
  start();
  focused = false;
  window.dispatchEvent(new Event('blur'));
  vi.advanceTimersByTime(twoHours);
  focused = true;
  window.dispatchEvent(new Event('focus'));
  vi.advanceTimersByTime(twoHours - 1234567 - 1);
  expect(show).not.toHaveBeenCalled();
  show.mockImplementationOnce(() => expect(trackSponsorTime('new', () => true, show)).toBeUndefined());
  vi.advanceTimersByTime(1);
  expect(show).toHaveBeenCalledOnce();
  enrollNewProfile('new');
  start();
  vi.advanceTimersByTime(twoHours);
  expect(show).toHaveBeenCalledOnce();
});

it('never enrolls an existing profile implicitly or shows a reminder for a demo', () => {
  start('old');
  expect(cleanup).toBeUndefined();
  vi.stubGlobal('katanos', {demoMode:true});
  enrollNewProfile('demo');
  expect(localStorage.length).toBe(0);
  start('demo');
  expect(cleanup).toBeUndefined();
});

it('pauses when hidden and defers while editing or busy, even after a restart', () => {
  let hidden = true;
  vi.spyOn(document,'visibilityState','get').mockImplementation(()=>hidden?'hidden':'visible');
  let available = false;
  enrollNewProfile('new');
  start('new', () => available);
  vi.advanceTimersByTime(twoHours);
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(localStorage.getItem('hk:sponsor:v1:new')).toBe('0');
  vi.advanceTimersByTime(twoHours);
  expect(show).not.toHaveBeenCalled();
  available = true;
  const field = document.body.appendChild(document.createElement('textarea'));
  field.focus();
  start();
  vi.advanceTimersByTime(3000);
  expect(show).not.toHaveBeenCalled();
  field.remove();
  vi.advanceTimersByTime(3000);
  expect(show).toHaveBeenCalledOnce();
});

it('does not display a prompt when the shown state cannot be saved', () => {
  enrollNewProfile('new');
  start();
  vi.advanceTimersByTime(twoHours - 1);
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota');});
  vi.advanceTimersByTime(1);
  expect(show).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
