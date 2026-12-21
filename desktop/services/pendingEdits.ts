// Only autosaving editors register here; explicit-confirmation layout drafts do not.
const editors = new Set<() => Promise<void>>();
export function registerPendingEdit(save: () => Promise<void>) {
  editors.add(save);
  return () => { editors.delete(save); };
}
export async function flushPendingEdits() {
  for (const save of [...editors]) await save();
}
