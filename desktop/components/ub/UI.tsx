import React, { useEffect, useRef } from "react";
import { X } from "lucide-react";
import ModalPortal from "../ModalPortal";
import "./ub.css";
export function Button({
  children,
  primary = false,
  danger = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  primary?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={`ub-button ${primary ? "ub-primary" : ""} ${danger ? "ub-danger" : ""}`}
      {...props}
    >
      {children}
    </button>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  key?: string;
}) {
  return (
    <label className="ub-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Metric({
  label,
  value,
  detail,
  tone = "blue",
  layoutId,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone?: string;
  layoutId?: string;
}) {
  return (
    <div className={`ub-metric ub-tone-${tone}`} data-layout-box={layoutId}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <ModalPortal onEscape={onClose}>
      <div className="ub-overlay">
        <div
          ref={ref}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={`ub ub-modal ${wide ? "ub-modal-wide" : ""}`}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.stopPropagation(); onClose(); return;
            }
            if (e.key === "Tab") {
              const nodes = ref.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
              );
              if (!nodes?.length) return;
              const first = nodes[0],
                last = nodes[nodes.length - 1];
              if (
                e.shiftKey &&
                (document.activeElement === first ||
                  document.activeElement === ref.current)
              ) {
                e.preventDefault();
                last.focus();
              } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
              }
            }
          }}
        >
          <header>
            <h2>{title}</h2>
            <Button onClick={onClose} aria-label="关闭">
              <X size={17} />
            </Button>
          </header>
          {children}
        </div>
      </div>
    </ModalPortal>
  );
}
export const ErrorNote = ({ message }: { message: string }) =>
  message ? (
    <p role="alert" className="ub-error">
      {message}
    </p>
  ) : null;
