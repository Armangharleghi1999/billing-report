// Who this phone is signed in as, and the copy of their pots. There is one of these for the
// whole app, outside React, so a background refresh can use it with nothing on screen.

import * as SecureStore from "expo-secure-store";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { call } from "./api";
import { KEPT, openShelf } from "./db";
import type { SignedIn } from "./signIn";
import { type Status, Store } from "./store";
import type { PotsAnswer } from "./types";
import { showInWidgets } from "./widgets";

const WHO = "pots.signedIn";

export interface Notice {
  text: string;
  bad?: boolean;
  undo?: () => void;
}

interface Session {
  who: SignedIn | null;
  store: Store | null;
  notice: Notice | null;
}

let session: Session = { who: null, store: null, notice: null };
let opened = false;
const listeners = new Set<() => void>();

function set(next: Partial<Session>): void {
  session = { ...session, ...next };
  for (const l of [...listeners]) l();
}

function start(who: SignedIn): void {
  const store = new Store(openShelf(), who, {
    onRefused: (text) => set({ notice: { text, bad: true } }),
    awake: () => AppState.currentState === "active",
  });
  let drawn: unknown;
  const widgets = () => {
    const pots = store.read<PotsAnswer>("/pots");
    if (pots !== drawn) showInWidgets((drawn = pots) as PotsAnswer | undefined);
  };
  store.subscribe(widgets);
  widgets();
  set({ who, store, notice: null });
}

/** Opens the phone's copy, the first time anything needs it. */
export function openSession(): Session {
  if (!opened) {
    opened = true;
    try {
      const who = SecureStore.getItem(WHO, KEPT);
      if (who) start(JSON.parse(who) as SignedIn);
    } catch {
      // Unreadable: sign in again
    }
  }
  return session;
}

export function signedIn(who: SignedIn): void {
  openSession();
  const before = session.who;
  if (before?.token === who.token) return;
  // Someone else's copy is never shown, or sent, as this person's.
  const same = before !== null && before.account === who.account && before.url === who.url;
  session.store?.close(!same);
  SecureStore.setItem(WHO, JSON.stringify(who), KEPT);
  start(who);
  void session.store?.refresh();
}

/** Forgets everything on this phone, and tells the server if it's there. */
export async function signOut(): Promise<void> {
  const { who, store } = session;
  store?.close(true);
  await SecureStore.deleteItemAsync(WHO, KEPT);
  showInWidgets(undefined);
  set({ who: null, store: null, notice: null });
  if (!who) return;
  try {
    await call(`${who.url}/api/app/this-phone`, { method: "DELETE", token: who.token });
  } catch {
    // No connection: the token is gone from the phone, and can be removed on the web.
  }
}

export const say = (text: string, more: Omit<Notice, "text"> = {}) => set({ notice: { text, ...more } });
export const hush = () => set({ notice: null });

// --- in screens ----------------------------------------------------------------------

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useSession(): Session {
  return useSyncExternalStore(subscribe, openSession);
}

/** Only used behind the sign-in screen, so there always is one. */
export function useStore(): Store {
  const { store } = useSession();
  if (!store) throw new Error("useStore without signing in");
  return store;
}

export function useStatus(): Status {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, () => store.status);
}

/** The phone's answer for a path, asked for again when it's older than `seconds`. Null asks nothing. */
export function useAnswer<T>(path: string | null, seconds = 30): { data: T | undefined; problem: Error | undefined } {
  const store = useStore();
  const data = useSyncExternalStore(store.subscribe, () => (path ? store.read<T>(path) : undefined));
  const problem = useSyncExternalStore(store.subscribe, () => (path ? store.problem(path) : undefined));
  const focused = useIsFocused();
  useEffect(() => {
    if (path && focused) store.want(path, seconds);
  }, [store, path, seconds, focused]);
  return { data, problem };
}

/** The same for several paths at once. */
export function useAnswers<T>(paths: string[], seconds = 30): (T | undefined)[] {
  const store = useStore();
  const key = paths.join("\n");
  const look = useMemo(() => {
    const list = key ? key.split("\n") : [];
    let last: (T | undefined)[] = [];
    return () => {
      const next = list.map((p) => store.read<T>(p));
      if (next.length !== last.length || next.some((v, i) => v !== last[i])) last = next;
      return last;
    };
  }, [store, key]);
  const data = useSyncExternalStore(store.subscribe, look);
  useEffect(() => {
    for (const p of key ? key.split("\n") : []) store.want(p, seconds);
  }, [store, key, seconds]);
  return data;
}
