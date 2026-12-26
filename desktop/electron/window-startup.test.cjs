'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createWindowReveal} = require('./window-startup.cjs');

function setup() {
  const calls = [];
  const frame = Promise.withResolvers();
  const capture = Promise.withResolvers();
  const win = {
    isVisible: () => true, isMinimized: () => false, isDestroyed: () => false,
    getContentSize: () => [1200, 800],
    setOpacity: n => calls.push(n), showInactive: () => calls.push('map'),
    show: () => calls.push('show'), focus: () => calls.push('focus'),
    webContents: {
      executeJavaScript: () => frame.promise,
      capturePage: () => { calls.push('capture'); return capture.promise; },
    },
  };
  return {calls, frame, capture, reveal: createWindowReveal(win, true)};
}

test('Windows quick quit waits for a pending GPU capture without bringing the window to front', async () => {
  const {calls, frame, capture, reveal} = setup();
  const opening = reveal();
  frame.resolve();
  await frame.promise;
  const quitting = reveal.prepareToQuit().then(() => calls.push('quit'));
  await Promise.resolve();
  assert.deepEqual(calls, [0, 'map', 'capture']);
  capture.resolve();
  await Promise.all([opening, quitting]);
  assert.deepEqual(calls, [0, 'map', 'capture', 'quit']);
});

test('a quit before first paint does not start a new capture', async () => {
  const {calls, frame, reveal} = setup();
  const opening = reveal();
  assert.equal(reveal.prepareToQuit(), undefined);
  frame.resolve();
  await opening;
  reveal();
  assert.deepEqual(calls, [0, 'map']);
});

test('a failed capture still shows the window and an ordinary quit needs no delay', async () => {
  const {calls, frame, capture, reveal} = setup();
  const opening = reveal();
  frame.resolve();
  await frame.promise;
  capture.reject(Error('GPU unavailable'));
  await opening;
  assert.deepEqual(calls, [0, 'map', 'capture', 1, 'show', 'focus']);
  assert.equal(reveal.prepareToQuit(), undefined);
});

test('a stalled readback cannot block showing the app or quitting indefinitely', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {calls, frame, reveal} = setup();
  const opening = reveal();
  frame.resolve();
  await frame.promise;
  t.mock.timers.tick(1500);
  await opening;
  const quitting = reveal.prepareToQuit().then(() => calls.push('quit'));
  t.mock.timers.tick(1500);
  await quitting;
  assert.deepEqual(calls, [0, 'map', 'capture', 1, 'show', 'focus', 'quit']);
});
