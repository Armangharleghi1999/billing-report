import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

/**
 * A dialog: centred on desktop, a sheet rising from the bottom on a phone. Escape and the scrim
 * close it; focus moves in and returns to where it was.
 */
// Open dialogs, newest last: only the top one answers Escape and keeps Tab inside it.
const open: object[] = [];

export function Dialog({
  title,
  onClose,
  children,
  foot,
  wide,
  extra,
}: {
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  foot?: React.ReactNode;
  wide?: boolean;
  extra?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current;
    // a field asked for focus gets it; otherwise the dialog itself, so nothing looks pressed
    // (React has already focused an autoFocus field)
    if (!el?.contains(document.activeElement)) (el?.querySelector<HTMLElement>("[data-autofocus]") ?? el)?.focus();
    const me = {};
    open.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== me) return;
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab" && el) {
        const items = [...el.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea, [tabindex='0']")];
        if (items.length === 0) return;
        const a = items[0];
        const z = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      open.splice(open.indexOf(me), 1);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`dialog ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} tabIndex={-1}>
        <div className="grab" aria-hidden="true" />
        <div className="ph">
          {typeof title === "string" ? (
            <>
              <h2>{title}</h2>
              <span className="grow" />
            </>
          ) : (
            title
          )}
          {extra}
          <button className="btn ghost icon close-x" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="pb">{children}</div>
        {foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </div>
  );
}
