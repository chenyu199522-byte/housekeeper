/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import { createPortal } from 'react-dom';
import {usePageOverlays} from './layout/pageOverlays';
import { Children, ReactNode, useLayoutEffect, useRef } from 'react';
import { useSurfacePresence } from './motion';
import {useWindowEscapeLayer} from './layout/windowEscape';

interface ModalPortalProps {
  children: ReactNode;
  motion?: boolean;
  onEscape?: () => void;
}

// Portal that renders modals directly to document.body
// This bypasses any transform or overflow constraints from parent elements
const ModalPortal = ({ children, motion = true, onEscape }: ModalPortalProps) => {
  const pageTarget = usePageOverlays();
  const ref = useRef<HTMLDivElement>(null);
  const open = Children.toArray(children).length > 0;
  useWindowEscapeLayer(open, onEscape);
  const last = useRef(children);
  if (open) last.current = children;
  // Capture before the portal commits: a child autoFocus has already run by
  // the time layout effects execute.
  const focusOrigin = typeof document === 'undefined' ? null : document.activeElement;
  const restoreFocus = useRef<(() => void) | null>(null);
  const present = useSurfacePresence(open, ref, 'modal');
  useLayoutEffect(() => {
    if (!open || !motion) {
      restoreFocus.current?.();
      restoreFocus.current = null;
      return;
    }
    const node = ref.current;
    if (!node || !(focusOrigin instanceof HTMLElement) || node.contains(focusOrigin)) return;
    restoreFocus.current = () => {
      const active = document.activeElement;
      if (focusOrigin.isConnected && !focusOrigin.closest('[inert]') &&
        (active === document.body || node.contains(active))) {
        focusOrigin.focus({preventScroll:true});
      }
    };
  }, [open, motion]);
  useLayoutEffect(() => {
    if (!open || !motion) return;
    const panel: HTMLElement | null | undefined = ref.current?.querySelector<HTMLElement>('[data-hk-modal-focus]');
    if (!panel) return;
    if (!panel.contains(document.activeElement)) panel.focus({preventScroll:true});
    const cycle = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing) return;
      const controls = Array.from(panel.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]'
      )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.checkVisibility({visibilityProperty:true}));
      const first = controls[0], last = controls[controls.length - 1];
      if (!first || (event.shiftKey ? document.activeElement === first || document.activeElement === panel : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    panel.addEventListener('keydown', cycle);
    return () => panel.removeEventListener('keydown', cycle);
  }, [open, motion]);
  useLayoutEffect(() => () => restoreFocus.current?.(), []);
  if (typeof document === 'undefined') return null;
  if (!motion) return createPortal(children, pageTarget);
  return present ? createPortal(<div ref={ref} className="hk-modal-presence"
    data-exiting={!open} inert={!open} aria-hidden={!open || undefined}>
    {open ? children : last.current}
  </div>, pageTarget) : null;
};

export default ModalPortal;
