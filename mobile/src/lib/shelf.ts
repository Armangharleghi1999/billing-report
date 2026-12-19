// Where the phone keeps its copy: the server's last answers, and changes not sent yet.

import type { Change } from "./changes";

export interface Saved {
  path: string;
  body: string;
  at: number;
}

export interface Waiting {
  id: number;
  change: Change;
}

export interface Shelf {
  answers(): Saved[];
  keep(saved: Saved): void;
  forget(paths: string[]): void;
  waiting(): Waiting[];
  add(change: Change): Waiting;
  done(id: number): void;
  /** Throws everything away: signing out. */
  empty(): void;
}

/** Kept only in memory: for tests, and if the phone won't let the app keep a file. */
export function memoryShelf(): Shelf {
  let answers = new Map<string, Saved>();
  let queue: Waiting[] = [];
  let next = 1;
  return {
    answers: () => [...answers.values()],
    keep: (s) => void answers.set(s.path, s),
    forget: (paths) => paths.forEach((p) => answers.delete(p)),
    waiting: () => [...queue],
    add: (change) => {
      const w = { id: next++, change };
      queue.push(w);
      return w;
    },
    done: (id) => void (queue = queue.filter((w) => w.id !== id)),
    empty: () => {
      answers = new Map();
      queue = [];
    },
  };
}
