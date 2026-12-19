// The phone's copy of the pots. Screens read from here, never from the server, so the app
// opens at once and works the same with no connection:
//
//   what a screen sees = the server's last answer + the changes it doesn't have yet
//
// Reading asks the server again in the background. A change is drawn straight away, kept
// in a queue, and sent in order; if the server refuses one it's taken off again and the
// person is told.

import { BANK_PATIENCE, NoConnection, Refused, call } from "./api";
import { type Change, inWords, over, toRequest, withPotsToCome } from "./changes";
import { isoMonth } from "./dates";
import type { Shelf, Waiting } from "./shelf";
import type { Category, PotsAnswer, ReviewAnswer } from "./types";

export interface Server {
  url: string;
  token: string;
}

/** What became of a change: the server has it, or it's waiting for the connection. */
export type Outcome<T = unknown> = { sent: true; answer: T } | { sent: false };

export interface Status {
  /** False once the server has stopped answering, until it does again. */
  connected: boolean;
  /** When the server last answered with figures. */
  freshAt: number | null;
  /** Changes it doesn't have yet. */
  waiting: number;
  /** The server no longer knows this phone. */
  signedOut: boolean;
}

const KEEP_DAYS = 60;
const DAY = 86_400_000;
/** How soon to try again when the server is down, in seconds. */
const RETRY = [5, 10, 20, 40, 60];

export class Store {
  private answers = new Map<string, { data: unknown; body: string; at: number }>();
  private shown = new Map<string, unknown>();
  private queue: Waiting[];
  private failed = new Map<string, Error>();
  private asking = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private settled = new Map<number, (o: Outcome | Error) => void>();
  private sending: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private closed = false;
  status: Status;

  constructor(
    private shelf: Shelf,
    private server: Server,
    private opts: {
      /** A change the server wouldn't take, in words. */
      onRefused?: (message: string) => void;
      call?: typeof call;
      now?: () => number;
      /** False while the app is in the background: no retrying then. */
      awake?: () => boolean;
    } = {}
  ) {
    const now = this.now();
    const old: string[] = [];
    let freshAt: number | null = null;
    for (const s of shelf.answers()) {
      if (now - s.at > KEEP_DAYS * DAY) {
        old.push(s.path);
        continue;
      }
      try {
        this.answers.set(s.path, { data: JSON.parse(s.body), body: s.body, at: s.at });
        freshAt = Math.max(freshAt ?? 0, s.at);
      } catch {
        old.push(s.path);
      }
    }
    if (old.length) shelf.forget(old);
    this.queue = shelf.waiting();
    this.status = { connected: true, freshAt, waiting: this.queue.length, signedOut: false };
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  // --- reading -----------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private tell(status: Partial<Status> = {}): void {
    const next = { ...this.status, waiting: this.queue.length, ...status };
    const keys = Object.keys(next) as (keyof Status)[];
    if (keys.some((k) => next[k] !== this.status[k])) this.status = next;
    for (const listener of [...this.listeners]) listener();
  }

  /** What to show for a path: undefined until the phone has ever had an answer. */
  read<T>(path: string): T | undefined {
    const answer = this.answers.get(path);
    if (!answer) return undefined;
    if (!this.shown.has(path)) {
      this.shown.set(path, this.queue.reduce((data, w) => over(path, data, w.change), answer.data));
    }
    return this.shown.get(path) as T;
  }

  /** Why there is nothing new for a path, if asking for it failed. */
  problem(path: string): Error | undefined {
    return this.failed.get(path);
  }

  has(path: string): boolean {
    return this.answers.has(path);
  }

  // --- asking ------------------------------------------------------------------------

  private async fetch<T>(path: string, method = "GET", body?: unknown, patience?: number): Promise<T> {
    try {
      const answer = await (this.opts.call ?? call)<T>(`${this.server.url}/api/app${path}`, {
        method,
        body,
        patience,
        token: this.server.token,
      });
      this.answered();
      return answer;
    } catch (e) {
      if (e instanceof NoConnection) {
        if (!this.closed) {
          if (this.status.connected) this.tell({ connected: false });
          this.retryLater();
        }
      } else if (e instanceof Refused) {
        this.answered();
        if (e.status === 401 && !this.closed) this.tell({ signedOut: true });
      }
      throw e;
    }
  }

  private answered(): void {
    this.tries = 0;
    this.stopRetrying();
    if (!this.status.connected && !this.closed) this.tell({ connected: true });
  }

  private take(path: string, data: unknown): void {
    if (this.closed) return;
    const at = this.now();
    const body = JSON.stringify(data);
    const before = this.answers.get(path);
    // The same answer again keeps the same object, so nothing on screen redraws.
    if (before?.body === body) {
      before.at = at;
    } else {
      this.answers.set(path, { data, body, at });
      this.shown.delete(path);
    }
    this.failed.delete(path);
    this.shelf.keep({ path, body, at });
    this.tell({ freshAt: at });
  }

  /** Asks the server for a path. Never throws: look at read() and problem(). */
  load(path: string): Promise<void> {
    const already = this.asking.get(path);
    if (already) return already;
    const asked = this.fetch(path)
      .then((data) => this.take(path, data))
      .catch((e: Error) => {
        this.failed.set(path, e);
        this.tell();
      })
      .finally(() => this.asking.delete(path));
    this.asking.set(path, asked);
    return asked;
  }

  /** Asks only if the phone's answer is older than this many seconds. */
  want(path: string, seconds = 30): void {
    if (this.olderThan(path, seconds)) void this.load(path);
  }

  olderThan(path: string, seconds: number): boolean {
    const have = this.answers.get(path);
    return !have || this.now() - have.at > seconds * 1000;
  }

  /** The main figures, and each pot's payments so they're there with no connection. */
  async sync(): Promise<void> {
    await this.send();
    await Promise.all([this.load("/pots"), this.load("/review"), this.load("/categories")]);
    await this.fillPots();
  }

  /** Asks the bank for anything new first. Answers with what the server said about it. */
  async refresh(): Promise<string | null> {
    await this.send();
    try {
      const answer = await this.fetch<{ message: string; pots: PotsAnswer }>("/refresh", "POST", undefined, BANK_PATIENCE);
      this.take("/pots", answer.pots);
      await Promise.all([this.load("/review"), this.load("/categories")]);
      void this.fillPots();
      return answer.message;
    } catch (e) {
      if (!(e instanceof Refused)) return null;
      await this.sync();
      return e.message;
    }
  }

  /** Something only the server can do, such as labelling every payment again. */
  ask<T>(method: "GET" | "POST", path: string): Promise<T> {
    return this.fetch<T>(path, method, undefined, BANK_PATIENCE);
  }

  private async fillPots(): Promise<void> {
    const pots = this.answers.get("/pots")?.data as PotsAnswer | undefined;
    if (!pots || !this.status.connected) return;
    const paths = pots.pots.map((p) => itemsPath(p.id, pots.month));
    this.dropOldMonths(new Set(paths));
    for (let i = 0; i < paths.length && this.status.connected; i += 3) {
      await Promise.all(paths.slice(i, i + 3).map((p) => this.load(p)));
    }
  }

  /** Last month's payment lists, and those of pots that are gone. */
  private dropOldMonths(keep: Set<string>): void {
    const gone = [...this.answers.keys()].filter((p) => p.startsWith("/pots/") && !keep.has(p));
    for (const p of gone) {
      this.answers.delete(p);
      this.shown.delete(p);
    }
    if (gone.length) this.shelf.forget(gone);
  }

  // --- changing ----------------------------------------------------------------------

  /**
   * Draws a change at once and sends it. Resolves when the server has it, or when it's
   * clear it must wait; rejects with the server's words if it says no.
   */
  async change<T>(change: Change): Promise<Outcome<T>> {
    const waiting = this.shelf.add(
      withPotsToCome(change, this.read<ReviewAnswer>("/review"), this.read<PotsAnswer>("/pots"), this.read<Category[]>("/categories"))
    );
    this.queue.push(waiting);
    this.shown.clear();
    const outcome = new Promise<Outcome | Error>((resolve) => this.settled.set(waiting.id, resolve));
    this.tell();
    const wasDown = !this.status.connected;
    void this.send();
    // Don't keep the person waiting for an answer that isn't expected.
    if (wasDown) this.settle(waiting.id, { sent: false });
    const result = await outcome;
    if (result instanceof Error) throw result;
    return result as Outcome<T>;
  }

  private settle(id: number, outcome: Outcome | Error): boolean {
    const resolve = this.settled.get(id);
    this.settled.delete(id);
    resolve?.(outcome);
    return resolve !== undefined;
  }

  /** Sends what's waiting, oldest first, stopping if the server doesn't answer. */
  send(): Promise<void> {
    this.sending ??= this.sendAll();
    return this.sending;
  }

  private async sendAll(): Promise<void> {
    // Not before send() has kept the promise
    await null;
    try {
      await this.sendEach();
    } finally {
      this.sending = null;
    }
    // Something may have joined the queue just as it emptied.
    if (this.queue.length && this.status.connected && !this.status.signedOut && !this.closed) await this.send();
  }

  private async sendEach(): Promise<void> {
    while (this.queue.length && !this.status.signedOut && !this.closed) {
      const { id, change } = this.queue[0]!;
      const { path, method, body } = toRequest(change);
      let outcome: Outcome | Error;
      try {
        outcome = { sent: true, answer: await this.fetch(path, method, body) };
      } catch (e) {
        if (!(e instanceof Refused) || e.status === 401) {
          for (const w of this.queue) this.settle(w.id, { sent: false });
          return;
        }
        outcome = new Error(e.message);
      }
      if (this.closed) return;
      // Get the new figures before taking the change off, so nothing flicks back.
      if (!(outcome instanceof Error)) await this.reload(change);
      this.shelf.done(id);
      this.queue = this.queue.filter((w) => w.id !== id);
      this.shown.clear();
      this.tell();
      const heard = this.settle(id, outcome);
      if (outcome instanceof Error && !heard) {
        this.opts.onRefused?.(`${inWords(change)} couldn't be saved. ${outcome.message}`);
      }
    }
  }

  /** The answers a change alters, asked for again. */
  private async reload(change: Change): Promise<void> {
    const paths = new Set(["/pots"]);
    if (change.kind === "notes") paths.add("/merchant-notes");
    if (!["budgets", "order", "notes"].includes(change.kind)) paths.add("/review");
    if ("item" in change) {
      const pots = [
        change.item.from,
        ...change.item.splits.map((s) => s.pot_id),
        ...(change.kind === "move" ? [change.pot_id] : []),
        ...(change.kind === "split" ? change.splits.map((s) => s.pot_id) : []),
      ];
      for (const path of this.answers.keys()) {
        const pot = /^\/pots\/(\d+)\/items/.exec(path);
        if (pot && pots.includes(Number(pot[1]))) paths.add(path);
      }
    }
    await Promise.all([...paths].filter((p) => this.has(p)).map((p) => this.load(p)));
  }

  // --- the connection ----------------------------------------------------------------

  private stopRetrying(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
  }

  private retryLater(): void {
    if (this.retry || this.closed) return;
    const wait = RETRY[Math.min(this.tries, RETRY.length - 1)]! * 1000;
    this.tries += 1;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (this.opts.awake?.() ?? true) void this.tryAgain();
    }, wait);
  }

  /** Is the server back? If so, send what's waiting and get new figures. */
  async tryAgain(): Promise<void> {
    if (this.closed || this.status.signedOut) return;
    this.stopRetrying();
    await this.load("/pots");
    if (this.status.connected) await this.sync();
  }

  /** Puts everything away. `forget` also deletes the phone's copy: signing out. */
  close(forget = false): void {
    this.closed = true;
    this.stopRetrying();
    this.listeners.clear();
    if (forget) this.shelf.empty();
  }
}

/** A pot's payments in a month. */
export function itemsPath(potId: number, month = isoMonth(new Date())): string {
  return `/pots/${potId}/items?month=${month}`;
}
