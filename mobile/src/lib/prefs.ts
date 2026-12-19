// Choices kept on this phone: how it looks, whether it locks, which graphs show. Nothing
// about money, so these aren't in the encrypted copy.

import Storage from "expo-sqlite/kv-store";
import { useSyncExternalStore } from "react";
import type { GraphId } from "./figures";

export interface Prefs {
  appearance: "system" | "light" | "night";
  lock: boolean;
  hiddenGraphs: GraphId[];
}

const KEY = "prefs";
const FIRST: Prefs = { appearance: "system", lock: false, hiddenGraphs: [] };

function readPrefs(): Prefs {
  try {
    return { ...FIRST, ...(JSON.parse(Storage.getItemSync(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return FIRST;
  }
}

let prefs = readPrefs();
const listeners = new Set<() => void>();

export const getPrefs = () => prefs;

export function setPrefs(change: Partial<Prefs>): void {
  prefs = { ...prefs, ...change };
  Storage.setItemSync(KEY, JSON.stringify(prefs));
  for (const l of listeners) l();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, getPrefs);
}

export function showGraph(id: GraphId, on: boolean): void {
  const others = prefs.hiddenGraphs.filter((g) => g !== id);
  setPrefs({ hiddenGraphs: on ? others : [...others, id] });
}
