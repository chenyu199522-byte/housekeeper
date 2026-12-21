import {expect,it} from 'vitest';
import type {TodoItem} from '../types';
import {arrangeNotes,noteCanvas} from './notePlacement';
import {arrangedNotes,applyTodoUndo} from './todoUndo';

it.each([558,700,1090,1450])('keeps arranged notes separate in a %dpx wide scrolling board',width=>{
  const notes=Array.from({length:15},(_,i)=>({id:String(i),x:60,y:90,rotation:4,text:'待办'+i}) as TodoItem);
  const after=arrangeNotes(notes,width,256);
  const bounds=noteCanvas(after,256);
  expect(bounds.minWidth).toBeLessThanOrEqual(width);
  expect(bounds.minHeight).toBeGreaterThan(420);
  expect(new Set(after.map(n=>[n.x,n.y].join())).size).toBe(15);
  expect(arrangeNotes(after,width,256)).toEqual(after);
  const edits=arrangedNotes(notes,after);
  after[0].x!+=8;
  const undo=applyTodoUndo(after,edits);
  expect(undo.skipped).toBe(1);
  expect(undo.rows[0]).toEqual(after[0]);
  expect(undo.rows.slice(1)).toEqual(notes.slice(1));
  expect(notes[0].x).toBe(60);
});
