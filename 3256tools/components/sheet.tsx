"use client";

import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Mobile bottom sheet / desktop centered dialog. */
export function Sheet({
  open,
  onClose,
  title,
  eyebrow,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  eyebrow?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(open, panelRef, onClose);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center fade-in" role="dialog" aria-modal aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : "Actions"}>
      <div className="absolute inset-0" style={{ background: "rgba(24,21,31,0.45)" }} onClick={onClose} />
      <div
        ref={panelRef}
        className="sheet-enter relative w-full sm:max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl px-4 sm:px-5 pt-3 sm:pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)", border: "1px solid var(--line)" }}
      >
        {/* Grab handle — tapping it also closes on phones */}
        <button type="button" onClick={onClose} className="sm:hidden block mx-auto mb-2 py-2 px-6" aria-label="Close">
          <span className="block h-1 w-10 rounded-full" style={{ background: "var(--line)" }} />
        </button>
        {(title || eyebrow) && (
          <div className="sticky top-0 z-10 pb-3 mb-1 flex items-start justify-between gap-3" style={{ background: "var(--surface)" }}>
            <div className="min-w-0">
              {eyebrow && (
                <p className="eyebrow mb-1" style={{ color: "var(--muted)" }}>
                  {eyebrow}
                </p>
              )}
              {title && <h2 id={titleId} className="display text-3xl break-words">{title}</h2>}
            </div>
            <button type="button" onClick={onClose} className="btn btn-ghost w-11 h-11 p-0 shrink-0" aria-label="Close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Modal focus handling shared by Sheet and other overlays (e.g. Work's phone drawer): moves focus in
 * (a `data-autofocus` field, else the first control), keeps Tab inside, closes on Escape, locks the
 * page scroll, and puts focus back on the opener when it closes.
 */
export function useModalFocus(open: boolean, panelRef: RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const controls = () => Array.from(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []).filter(el => el.getClientRects().length);
    // A sheet whose job is typing (a field marked data-autofocus) starts in that field; others focus the
    // close control so opening them doesn't summon the phone keyboard.
    (panel?.querySelector<HTMLElement>("[data-autofocus]") ?? controls()[0])?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key !== "Tab") return;
      const focusable = controls();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!panel?.contains(document.activeElement)) { e.preventDefault(); first?.focus(); return; }
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      previousFocus?.focus({ preventScroll: true });
    };
  }, [open, panelRef]);
}
