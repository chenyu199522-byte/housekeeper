import type { TodoItem } from '../types';

type Position = Pick<TodoItem, 'x' | 'y' | 'rotation'>;
export type TodoUndo =
  | { kind: 'delete'; removed: Array<{ row: TodoItem; index: number }> }
  | { kind: 'arrange'; moves: Array<{ id: string; before: Position; after: Position }> };

export function deletedNotes(before: TodoItem[], after: TodoItem[]): TodoUndo {
  const remaining = new Set(after.map(row => row.id));
  return { kind: 'delete', removed: before.flatMap((row, index) => remaining.has(row.id) ? [] : [{ row: { ...row }, index }]) };
}

export function arrangedNotes(before: TodoItem[], after: TodoItem[]): TodoUndo {
  const nextById = new Map(after.map(row => [row.id, row]));
  return { kind: 'arrange', moves: before.flatMap(row => {
    const next = nextById.get(row.id);
    return next ? [{ id: row.id, before: { x: row.x, y: row.y, rotation: row.rotation }, after: { x: next.x, y: next.y, rotation: next.rotation } }] : [];
  }) };
}

// 只撤销该次操作涉及的字段；之后的文字、完成状态、新便签和手动移动保持原样。
export function applyTodoUndo(current: TodoItem[], undo: TodoUndo): { rows: TodoItem[]; skipped: number } {
  let skipped = 0;
  if (undo.kind === 'delete') {
    const rows = [...current];
    const ids = new Set(rows.map(row => row.id));
    for (const { row, index } of undo.removed) {
      if (ids.has(row.id)) { skipped++; continue; }
      rows.splice(Math.min(index, rows.length), 0, { ...row });
      ids.add(row.id);
    }
    return { rows, skipped };
  }
  const moves = new Map(undo.moves.map(move => [move.id, move]));
  const rows = current.map(row => {
    const move = moves.get(row.id);
    if (!move) return row;
    moves.delete(row.id);
    if (row.x !== move.after.x || row.y !== move.after.y || row.rotation !== move.after.rotation) { skipped++; return row; }
    return { ...row, ...move.before };
  });
  return { rows, skipped: skipped + moves.size };
}
