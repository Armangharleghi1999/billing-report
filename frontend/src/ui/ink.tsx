import { useEffect, useState } from "react";
import { fetchOptions } from "../api/labelling";

// Pot inks. A pot is coloured by its place in the order: the first pot is always p1.
// Past five the inks repeat, and the key gets a dashed outline.

export const inkAt = (index: number): string => `var(--p${(index % 5) + 1})`;
export const repeats = (index: number): boolean => index >= 5;

export interface InkPot {
  id: number;
  name: string;
}

/** Ink lookups by pot id, from pots in their saved order. */
export function inks(pots: InkPot[]) {
  const at = new Map(pots.map((p, i) => [p.id, i]));
  return {
    ink: (potId: number | null | undefined) =>
      potId != null && at.has(potId) ? inkAt(at.get(potId)!) : "var(--ink-3)",
    index: (potId: number | null | undefined) => (potId != null ? at.get(potId) ?? -1 : -1),
  };
}

/** The round pot key: solid ink for pots 1–5, dashed after that, dashed grey for no pot. */
export function PotKey({ index }: { index: number }) {
  if (index < 0) return <i className="pk none" aria-hidden="true" />;
  return <i className={`pk ${repeats(index) ? "rep" : ""}`} style={{ color: inkAt(index) }} aria-hidden="true" />;
}

/** A category or pot name with its pot's key. */
export function Cat({
  index,
  children,
  unconfirmed,
  className = "",
}: {
  index: number;
  children: React.ReactNode;
  unconfirmed?: boolean;
  className?: string;
}) {
  return (
    <span className={`cat ${unconfirmed ? "unc" : ""} ${className}`}>
      <PotKey index={unconfirmed ? -1 : index} />
      {children}
    </span>
  );
}

// ---- pot order for pages that don't load pots themselves ----------------------------

let cached: Promise<InkPot[]> | null = null;
const POTS_CHANGED = "pots:order";

/** Forget the cached pot order (after pots are added, removed or reordered). */
export function potsChanged(): void {
  cached = null;
  window.dispatchEvent(new Event(POTS_CHANGED));
}

/** The pots in their saved order, for colouring categories by their pot's ink. */
export function usePotOrder(): InkPot[] {
  const [pots, setPots] = useState<InkPot[]>([]);
  useEffect(() => {
    let stale = false;
    const load = () => {
      cached ??= fetchOptions().then((o) => o.pots);
      cached.then((p) => !stale && setPots(p)).catch(() => {
        cached = null;
      });
    };
    load();
    window.addEventListener(POTS_CHANGED, load);
    return () => {
      stale = true;
      window.removeEventListener(POTS_CHANGED, load);
    };
  }, []);
  return pots;
}
