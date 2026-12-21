// Capture handlers can predate the lock curtain or another modal. Defer to
// its native keyboard handling without discarding an underlying layout draft.
export function canHandleLayoutKey(e: KeyboardEvent) {
  return !e.isComposing && !document.documentElement.hasAttribute('data-hk-locked') &&
    !(e.target instanceof Element && e.target.closest('dialog[open],[role="dialog"],[aria-modal="true"]'));
}
