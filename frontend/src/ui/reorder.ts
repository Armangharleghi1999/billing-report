// Drag to reorder: click and drag with a mouse, press and hold then drag on touch, or pick up
// with the keyboard (Space, arrows, Space to drop, Escape to cancel). Works for grids and lists.
//
// Items stay in their DOM order while dragging; each is moved with a transform to its new slot,
// so the others glide out of the way and nothing jumps when the order is saved.

import { useCallback, useEffect, useRef, useState } from "react";

/** The ids with the one at `from` moved to `to`. */
export function moveItem<T>(ids: readonly T[], from: number, to: number): T[] {
  const out = [...ids];
  if (from < 0 || from >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Which slot a point is over: the one containing it, else the nearest centre. */
export function slotAt(slots: readonly Rect[], x: number, y: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (x >= s.left && x <= s.left + s.width && y >= s.top && y <= s.top + s.height) return i;
    const dx = s.left + s.width / 2 - x;
    const dy = s.top + s.height / 2 - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

const HOLD_MS = 350; // press and hold on touch before dragging
const SLOP = 6; // px a mouse moves before a press becomes a drag
const TOUCH_SLOP = 9; // px a finger moves before the hold turns into scrolling

interface DragState {
  id: number;
  from: number;
  to: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  slots: Rect[]; // page coordinates, captured when the drag starts
}

export interface Reorder {
  /** The order shown: the saved order, or the order being dragged into. */
  order: number[];
  /** The order to render items in: the saved order while a pointer drags (transforms move them), else `order`. */
  renderOrder: number[];
  /** Spread onto each item; `id` is the item's id. */
  itemProps: (id: number) => {
    ref: (el: HTMLElement | null) => void;
    onPointerDown: (e: React.PointerEvent) => void;
    onClickCapture: (e: React.MouseEvent) => void;
    onDragStart: (e: React.DragEvent) => void;
    onContextMenu: (e: React.MouseEvent) => void;
    style: React.CSSProperties;
    "data-dragging"?: boolean;
  };
  /** Spread onto each item's grip button, for the keyboard. */
  gripProps: (id: number, name: string) => {
    onKeyDown: (e: React.KeyboardEvent) => void;
    onBlur: () => void;
    "aria-label": string;
    "aria-pressed": boolean;
    "aria-describedby": string;
  };
  dragging: number | null;
  /** What a screen reader hears after each move. */
  announcement: string;
}

export function useReorder({
  ids,
  names,
  onCommit,
  enabled = true,
  describedBy = "reorder-help",
}: {
  ids: number[];
  names: (id: number) => string;
  onCommit: (ids: number[]) => void;
  enabled?: boolean;
  describedBy?: string;
}): Reorder {
  const els = useRef(new Map<number, HTMLElement>());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [kb, setKb] = useState<{ id: number; from: number; to: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const suppressClick = useRef(false);
  const pending = useRef<{ cancel: () => void } | null>(null);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  const measure = (): Rect[] =>
    idsRef.current.map((id) => {
      const r = els.current.get(id)?.getBoundingClientRect();
      return r ? { left: r.left + scrollX, top: r.top + scrollY, width: r.width, height: r.height } : { left: 0, top: 0, width: 0, height: 0 };
    });

  const start = useCallback((id: number, x: number, y: number) => {
    const from = idsRef.current.indexOf(id);
    if (from < 0) return;
    suppressClick.current = true;
    const st = { id, from, to: from, startX: x, startY: y, x, y, slots: measure() };
    dragRef.current = st;
    setDrag(st);
    setAnnouncement(`${names(id)} picked up.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names]);

  const moveTo = (x: number, y: number) => {
    const d = dragRef.current;
    if (!d) return;
    // the slot under the dragged item's centre
    const grab = d.slots[d.from];
    const cx = grab.left + grab.width / 2 + (x - d.startX);
    const cy = grab.top + grab.height / 2 + (y - d.startY);
    const to = slotAt(d.slots, cx, cy);
    const next = { ...d, x, y, to: to < 0 ? d.to : to };
    dragRef.current = next;
    setDrag(next);
  };

  const finish = (save: boolean) => {
    const d = dragRef.current;
    dragRef.current = null; // pointerup and touchend both arrive: act once
    setDrag(null);
    if (!d) return;
    if (save && d.to !== d.from) {
      commitRef.current(moveItem(idsRef.current, d.from, d.to));
      setAnnouncement(`${names(d.id)} moved to position ${d.to + 1} of ${idsRef.current.length}.`);
    } else {
      setAnnouncement(`${names(d.id)} put back.`);
    }
  };

  // Window listeners while a drag is live: follow the pointer, scroll near the edges, drop.
  useEffect(() => {
    if (!drag) return;
    let lastX = drag.x;
    let lastY = drag.y;
    let raf = 0;
    const edge = () => {
      const cy = lastY - scrollY;
      const step = cy < 70 ? -12 : cy > innerHeight - 70 ? 12 : 0;
      if (step) {
        scrollBy(0, step);
        lastY += step;
        moveTo(lastX, lastY);
      }
      raf = requestAnimationFrame(edge);
    };
    raf = requestAnimationFrame(edge);
    const select = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const onMove = (e: PointerEvent) => {
      lastX = e.pageX;
      lastY = e.pageY;
      moveTo(e.pageX, e.pageY);
    };
    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault(); // the page doesn't scroll while a pot is held
      const t = e.touches[0];
      lastX = t.pageX;
      lastY = t.pageY;
      moveTo(t.pageX, t.pageY);
    };
    const onUp = () => finish(true);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("touchend", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.userSelect = select;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("touchend", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null]);

  const onPointerDown = (id: number) => (e: React.PointerEvent) => {
    if (!enabled || e.button !== 0 || drag) return;
    if ((e.target as HTMLElement).closest("input, select, textarea, [data-no-drag]")) return;
    suppressClick.current = false;
    pending.current?.cancel();
    const x0 = e.pageX;
    const y0 = e.pageY;
    if (e.pointerType === "mouse") {
      // a press becomes a drag once the mouse moves; otherwise it's a click
      const mv = (ev: PointerEvent) => {
        if (Math.hypot(ev.pageX - x0, ev.pageY - y0) > SLOP) {
          stop();
          start(id, x0, y0);
          moveTo(ev.pageX, ev.pageY);
        }
      };
      const stop = () => {
        window.removeEventListener("pointermove", mv);
        window.removeEventListener("pointerup", stop);
        pending.current = null;
      };
      window.addEventListener("pointermove", mv);
      window.addEventListener("pointerup", stop);
      pending.current = { cancel: stop };
      return;
    }
    // touch and pen: press and hold, then drag; moving first means scrolling
    let lx = x0;
    let ly = y0;
    const timer = window.setTimeout(() => {
      stop();
      navigator.vibrate?.(10);
      start(id, x0, y0);
      moveTo(lx, ly);
    }, HOLD_MS);
    const mv = (ev: PointerEvent) => {
      lx = ev.pageX;
      ly = ev.pageY;
      if (Math.hypot(lx - x0, ly - y0) > TOUCH_SLOP) stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      pending.current = null;
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    pending.current = { cancel: stop };
  };

  useEffect(() => () => pending.current?.cancel(), []);

  // The order being shown, from either a pointer drag or the keyboard.
  const live = drag ? { from: drag.from, to: drag.to } : kb;
  const order = live ? moveItem(ids, live.from, live.to) : ids;
  const slotsNow = drag?.slots;

  const itemProps = (id: number) => {
    const style: React.CSSProperties = { touchAction: enabled ? "pan-y" : undefined };
    if (drag && slotsNow) {
      const orig = ids.indexOf(id);
      if (id === drag.id) {
        Object.assign(style, {
          transform: `translate(${drag.x - drag.startX}px, ${drag.y - drag.startY}px)`,
          zIndex: 20,
          position: "relative",
          boxShadow: "var(--shadow-pop)",
          cursor: "grabbing",
          transition: "box-shadow var(--t-row) var(--ease)",
        });
      } else {
        const now = order.indexOf(id);
        const a = slotsNow[orig];
        const b = slotsNow[now];
        Object.assign(style, {
          transform: a && b ? `translate(${b.left - a.left}px, ${b.top - a.top}px)` : undefined,
          transition: "transform var(--t-bar) var(--ease)",
        });
      }
    }
    return {
      ref: (el: HTMLElement | null) => {
        if (el) els.current.set(id, el);
        else els.current.delete(id);
      },
      onPointerDown: onPointerDown(id),
      onClickCapture: (e: React.MouseEvent) => {
        // the click that ends a drag doesn't open the pot
        if (suppressClick.current) {
          e.preventDefault();
          e.stopPropagation();
          suppressClick.current = false;
        }
      },
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
      onContextMenu: (e: React.MouseEvent) => {
        if (pending.current || drag) e.preventDefault(); // no link menu on a long press
      },
      style,
      "data-dragging": drag?.id === id || kb?.id === id ? true : undefined,
    };
  };

  const gripProps = (id: number, name: string) => ({
    onKeyDown: (e: React.KeyboardEvent) => {
      const n = ids.length;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (!kb) {
          const from = ids.indexOf(id);
          setKb({ id, from, to: from });
          setAnnouncement(`${name} picked up, position ${from + 1} of ${n}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`);
        } else {
          if (kb.to !== kb.from) commitRef.current(moveItem(ids, kb.from, kb.to));
          setAnnouncement(`${name} dropped at position ${kb.to + 1} of ${n}.`);
          setKb(null);
        }
        return;
      }
      if (!kb) return;
      if (e.key === "Escape") {
        e.preventDefault();
        setKb(null);
        setAnnouncement(`${name} put back.`);
        return;
      }
      const by = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : 0;
      if (by) {
        e.preventDefault();
        const to = Math.max(0, Math.min(n - 1, kb.to + by));
        setKb({ ...kb, to });
        setAnnouncement(`Position ${to + 1} of ${n}.`);
      }
    },
    onBlur: () => {
      if (kb?.id === id) setKb(null);
    },
    "aria-label": `Reorder ${name}`,
    "aria-pressed": kb?.id === id,
    "aria-describedby": describedBy,
  });

  return { order, renderOrder: drag ? ids : order, itemProps, gripProps, dragging: drag?.id ?? kb?.id ?? null, announcement };
}
