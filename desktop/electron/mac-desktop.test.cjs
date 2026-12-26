'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {macMenu,macFullscreen} = require('./mac-desktop.cjs');

test('macOS menu keeps native editing, close, quit, and a way back to the window', () => {
  for (const lang of ['zh','en']) {
    let opened = false;
    const items = macMenu(lang, () => {opened = true;}).flatMap(group=>group.submenu);
    for (const role of ['paste','copy','cut','undo','selectAll']) assert(items.some(item=>item.role === role));
    for (const [role,key] of [['close','Command+W'],['quit','Command+Q'],['minimize','Command+M'],['togglefullscreen','Control+Command+F']]) {
      const item = items.find(it=>it.role===role);
      assert.equal(item.accelerator,key);
      assert.equal(/[一-龥]/.test(item.label),lang==='zh');
    }
    items.find(it=>it.click).click();
    assert(opened);
  }
});

test('fullscreen responds to rapid changes and native exits without intermediate jumps', () => {
  const win=new EventEmitter();
  const calls=[], events=[];
  let full=false;
  win.isDestroyed=()=>false;
  win.isFullScreen=()=>full;
  win.setFullScreen=value=>calls.push(value);
  const control=macFullscreen(win,value=>events.push(value));
  control.set(true);
  control.set(true);
  control.set(false);
  assert.equal(control.get(),false);
  assert.deepEqual(calls,[true]);
  full=true;
  win.emit('enter-full-screen');
  assert.deepEqual(calls,[true,false]);
  assert.deepEqual(events,[]);
  full=false;
  win.emit('leave-full-screen');
  assert.deepEqual(events,[false]);
  full=true;
  win.emit('enter-full-screen');
  assert.equal(control.get(),true);
  assert.deepEqual(events,[false,true]);
});
