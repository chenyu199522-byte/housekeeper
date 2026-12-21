import type { TodoItem } from '../types';

// Layout is an explicit undoable edit. Resizing changes only the scroll area.
export function arrangeNotes(notes: TodoItem[], width:number, size:number):TodoItem[] {
  const gap=18, margin=20, pitch=size+gap;
  const columns=Math.max(1,Math.floor((width-2*margin+gap)/pitch));
  return notes.map((note,i)=>({...note,
    x:margin+(i%columns)*pitch,y:margin+Math.floor(i/columns)*pitch,rotation:0,
  }));
}

export function noteCanvas(notes: TodoItem[], size:number) {
  const edge=(n?:number)=>(Number.isFinite(n)?Number(n):50)+size+20;
  return notes.reduce((extent,n)=>({
    minWidth:Math.max(extent.minWidth,edge(n.x)),minHeight:Math.max(extent.minHeight,edge(n.y)),
  }),{minWidth:0,minHeight:420});
}
