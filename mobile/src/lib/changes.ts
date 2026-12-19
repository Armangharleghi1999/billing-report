// Changes made on the phone. Each one waits in a queue until the server has it, and until
// then it is drawn over the server's last answer. The server's answer itself is never
// edited, so when a change is sent, or refused, the right figures come back by themselves.

import type { Category, Item, Pot, PotsAnswer, ReviewAnswer, ReviewItem, Split } from "./types";
import { pence, toMoney } from "./money";

/** The payment a change is about, with enough to move its money between pots on screen. */
export interface Subject {
  kind: "transaction" | "tap";
  id: number;
  /** The pot it counts in now; null when it's in none, or the phone can't tell. */
  from: number | null;
  amount: string;
  is_credit: boolean;
  pending: boolean;
  splits: Split[];
  /** The month it counts in, "2026-12": other months don't change these pots. */
  month: string;
  /** Waiting in To review, so it counts there until it's dealt with. */
  unconfirmed: boolean;
}

/** A payment leaving To review, and the pot its category sends it to. */
export interface Clears {
  item: Subject;
  pot_id: number | null;
}

export type Scope = "one" | "future" | "payer_amount";

export type Change =
  | { kind: "budgets"; budgets: { pot_id: number; monthly_budget: string }[] }
  | { kind: "order"; pot_ids: number[] }
  | { kind: "move"; item: Subject; pot_id: number; save_rule: boolean; match_amount: boolean }
  | { kind: "split"; item: Subject; splits: Split[] }
  | { kind: "unsplit"; item: Subject }
  | { kind: "removeTap"; item: Subject }
  | { kind: "confirmGroup"; merchant_id: number; category_id: number; clears?: Clears[] }
  | { kind: "confirmPayment"; id: number; clears?: Clears[] }
  | { kind: "label"; id: number; category_id: number; scope: Scope; clears?: Clears[] }
  | { kind: "alwaysReview"; merchant_id: number }
  | { kind: "splitRule"; merchant_id: number; parts: { pot_id: number; percent: number }[] }
  | { kind: "categories"; changes: { id: number; category: string }[] }
  | { kind: "notes"; notes: { merchant: string; note: string }[] };

export interface Request {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
}

const place = (i: Subject) => `/${i.kind === "tap" ? "taps" : "transactions"}/${i.id}`;

/** What to send the server. */
export function toRequest(c: Change): Request {
  switch (c.kind) {
    case "budgets":
      return { method: "PUT", path: "/pots", body: { budgets: c.budgets } };
    case "order":
      return { method: "PUT", path: "/pot-order", body: { pot_ids: c.pot_ids } };
    case "move":
      return {
        method: "PUT",
        path: `${place(c.item)}/pot`,
        body: { pot_id: c.pot_id, save_rule: c.save_rule, match_amount: c.match_amount },
      };
    case "split":
      return { method: "PUT", path: `${place(c.item)}/splits`, body: { splits: c.splits } };
    case "unsplit":
      return { method: "DELETE", path: `${place(c.item)}/splits` };
    case "removeTap":
      return { method: "DELETE", path: place(c.item) };
    case "confirmGroup":
      return { method: "POST", path: "/review/confirm", body: { merchant_id: c.merchant_id, category_id: c.category_id } };
    case "confirmPayment":
      return { method: "POST", path: `/payments/${c.id}/confirm` };
    case "label":
      return { method: "POST", path: `/payments/${c.id}/label`, body: { category_id: c.category_id, scope: c.scope } };
    case "alwaysReview":
      return { method: "POST", path: `/merchants/${c.merchant_id}/always-review` };
    case "splitRule":
      return {
        method: "POST",
        path: "/rules",
        body: { conditions: { merchant_id: c.merchant_id, direction: "out" }, actions: { split: c.parts } },
      };
    case "categories":
      return { method: "PATCH", path: "/dashboard/payments", body: c.changes };
    case "notes":
      return { method: "POST", path: "/merchant-notes", body: c.notes };
  }
}

/** What the change was, for a message when the server wouldn't take it. */
export function inWords(c: Change): string {
  switch (c.kind) {
    case "budgets": return c.budgets.length === 1 ? "The new budget" : "The new budgets";
    case "order": return "The new order";
    case "move": return "Moving a payment";
    case "split": case "unsplit": return "The split";
    case "removeTap": return "Removing a tap";
    case "confirmGroup": case "confirmPayment": return "Confirming a payment";
    case "label": case "categories": return "The new category";
    case "alwaysReview": return "Asking every time";
    case "splitRule": return "The split rule";
    case "notes": return "The note";
  }
}

// --- drawing changes over the pots ---------------------------------------------------

/** A pot's figures worked out again, with the same rules as the server's build_pots. */
function settle(p: Pot, monthFraction: number): Pot {
  const budget = pence(p.budget);
  const net = pence(p.spent) - pence(p.income);
  const upfront = pence(p.upfront);
  const rest = budget - upfront;
  const pace = rest > 0 ? (net - upfront) / rest : 0;
  return {
    ...p,
    net_spent: toMoney(net),
    remaining: toMoney(budget - net),
    used_fraction: budget > 0 ? net / budget : net > 0 ? 1 : 0,
    status: budget - net < 0 ? "over" : pace > monthFraction + 0.1 ? "ahead" : "ok",
  };
}

function withPots(answer: PotsAnswer, pots: Pot[]): PotsAnswer {
  const sum = (of: (p: Pot) => string) => toMoney(pots.reduce((s, p) => s + pence(of(p)), 0));
  return {
    ...answer,
    pots,
    total_budget: sum((p) => p.budget),
    total_spent: sum((p) => p.spent),
    total_income: sum((p) => p.income),
    total_remaining: sum((p) => p.remaining),
  };
}

export function withBudgets(answer: PotsAnswer, budgets: Map<number, number>): PotsAnswer {
  return withPots(
    answer,
    answer.pots.map((p) => {
      const b = budgets.get(p.id);
      return b === undefined ? p : settle({ ...p, budget: toMoney(b) }, answer.month_fraction);
    })
  );
}

export function withOrder(answer: PotsAnswer, ids: number[]): PotsAnswer {
  const at = (p: Pot) => {
    const i = ids.indexOf(p.id);
    return i < 0 ? ids.length : i;
  };
  return { ...answer, pots: [...answer.pots].sort((a, b) => at(a) - at(b)) };
}

type Parts = { pot_id: number; pence: number }[];

const partsOf = (splits: Split[]): Parts => splits.map((s) => ({ pot_id: s.pot_id, pence: pence(s.amount) }));

function partsNow(item: Subject): Parts {
  if (item.splits.length) return partsOf(item.splits);
  return item.from === null ? [] : [{ pot_id: item.from, pence: pence(item.amount) }];
}

/** A payment's money taken out of the pots it was in and put in the ones it's going to. */
function moveMoney(answer: PotsAnswer, item: Subject, to: Parts): PotsAnswer {
  if (item.month !== answer.month) return answer;
  const by = new Map<number, number>();
  for (const part of partsNow(item)) by.set(part.pot_id, (by.get(part.pot_id) ?? 0) - part.pence);
  for (const part of to) by.set(part.pot_id, (by.get(part.pot_id) ?? 0) + part.pence);
  const add = (money: string, by: number) => toMoney(Math.max(0, pence(money) + by));
  const clears = item.unconfirmed ? -pence(item.amount) : 0;
  const waiting = item.is_credit
    ? { unallocated_income: add(answer.unallocated_income, clears), unallocated_count: Math.max(0, answer.unallocated_count - (clears ? 1 : 0)) }
    : { unconfirmed_spend: add(answer.unconfirmed_spend, clears) };
  return withPots(
    { ...answer, ...waiting },
    answer.pots.map((p) => {
      const change = by.get(p.id);
      if (!change) return p;
      const next = item.is_credit
        ? { ...p, income: add(p.income, change) }
        : { ...p, spent: add(p.spent, change), pending: item.pending ? add(p.pending, change) : p.pending };
      return settle(next, answer.month_fraction);
    })
  );
}

function potsWith(answer: PotsAnswer, c: Change): PotsAnswer {
  switch (c.kind) {
    case "budgets":
      return withBudgets(answer, new Map(c.budgets.map((b) => [b.pot_id, pence(b.monthly_budget)])));
    case "order":
      return withOrder(answer, c.pot_ids);
    case "move":
      // Where it was isn't known for money in with no pot: wait for the server's figures.
      return moveMoney(answer, c.item, [{ pot_id: c.pot_id, pence: pence(c.item.amount) }]);
    case "split":
      return moveMoney(answer, c.item, partsOf(c.splits));
    case "removeTap":
      return moveMoney(answer, c.item, []);
    case "confirmGroup":
    case "confirmPayment":
    case "label":
      return (c.clears ?? []).reduce(
        (a, { item, pot_id }) => moveMoney(a, item, pot_id === null ? [] : [{ pot_id, pence: pence(item.amount) }]),
        answer
      );
    default:
      return answer;
  }
}

// --- over a pot's payments -----------------------------------------------------------

function itemsWith(items: Item[], potId: number, c: Change): Item[] {
  if (c.kind === "categories") {
    const to = new Map(c.changes.map((x) => [x.id, x.category]));
    return items.map((i) => (i.kind === "transaction" && to.has(i.id) ? { ...i, category: to.get(i.id)! } : i));
  }
  if (c.kind !== "move" && c.kind !== "split" && c.kind !== "removeTap") return items;
  const same = (i: Item) => i.kind === c.item.kind && i.id === c.item.id;
  if (c.kind === "removeTap") return items.filter((i) => !same(i));
  const here = c.kind === "move" ? (c.pot_id === potId ? c.item.amount : null) : (c.splits.find((s) => s.pot_id === potId)?.amount ?? null);
  if (here === null) return items.filter((i) => !same(i));
  return items.map((i) =>
    same(i) ? { ...i, pot_id: c.kind === "move" ? potId : i.pot_id, splits: c.kind === "split" ? c.splits : [], pot_amount: here } : i
  );
}

// --- over To review ------------------------------------------------------------------

const everything = (r: ReviewAnswer): ReviewItem[] => [...r.groups.flatMap((g) => g.items), ...r.each, ...r.money_in];

/** Which waiting payments a change deals with. */
function dealtWith(review: ReviewAnswer, c: Change): ((i: ReviewItem) => boolean) | null {
  switch (c.kind) {
    case "confirmGroup":
      return (i) => i.merchant_id === c.merchant_id && !i.is_credit && i.kind === "transaction";
    case "confirmPayment":
      return (i) => i.kind === "transaction" && i.id === c.id;
    case "label": {
      const labelled = everything(review).find((i) => i.id === c.id && i.kind === "transaction");
      // Only a spending merchant's group is sure to go together; money in waits for the server.
      const all = c.scope === "future" && labelled && !labelled.is_credit ? labelled.merchant_id : null;
      return (i) => i.kind === "transaction" && (i.id === c.id || (all !== null && i.merchant_id === all && !i.is_credit));
    }
    case "split":
    case "removeTap":
      return (i) => i.kind === c.item.kind && i.id === c.item.id;
    default:
      return null;
  }
}

/**
 * The change with the pots its payments will go to, by the server's rule: a confirmed
 * payment counts in its category's pot, or the default one. Worked out when it's made,
 * from what's on screen then, so the pots follow before the server has it.
 */
export function withPotsToCome(c: Change, review?: ReviewAnswer, pots?: PotsAnswer, categories?: Category[]): Change {
  if ((c.kind !== "confirmGroup" && c.kind !== "confirmPayment" && c.kind !== "label") || !review || !pots || !categories) return c;
  const gone = dealtWith(review, c)!;
  const usual = pots.pots.find((p) => p.is_default)?.id ?? null;
  const clears: Clears[] = [];
  for (const i of everything(review).filter(gone)) {
    const category = categories.find((x) => x.id === (c.kind === "confirmPayment" ? i.suggested_category_id : c.category_id));
    if (!category) continue;
    const inNoPot = category.kind === "internal" || (i.is_credit && category.kind === "salary");
    const pot_id = inNoPot ? null : (category.pot_id ?? (i.is_credit ? null : usual));
    // Money in whose category has no pot still waits for one.
    if (i.is_credit && pot_id === null && !inNoPot) continue;
    clears.push({ item: subjectOf(i, i.pot_id), pot_id });
  }
  return { ...c, clears };
}

function reviewWith(review: ReviewAnswer, c: Change): ReviewAnswer {
  if (c.kind === "alwaysReview") {
    // Its payments stay, but one at a time.
    const group = review.groups.find((g) => g.merchant_id === c.merchant_id);
    if (!group) return review;
    return { ...review, groups: review.groups.filter((g) => g !== group), each: [...review.each, ...group.items] };
  }
  const gone = dealtWith(review, c);
  if (!gone) return review;
  let count = 0;
  let spend = 0;
  const keep = (items: ReviewItem[]) =>
    items.filter((i) => {
      if (!gone(i)) return true;
      count += 1;
      if (!i.is_credit) spend += pence(i.amount);
      return false;
    });
  const groups = review.groups
    .map((g) => {
      const items = keep(g.items);
      if (items.length === g.items.length) return g;
      return { ...g, items, count: items.length, total: toMoney(items.reduce((s, i) => s + pence(i.amount), 0)), latest: items[0]?.date ?? g.latest };
    })
    .filter((g) => g.items.length > 0);
  const each = keep(review.each);
  const money_in = keep(review.money_in);
  if (!count) return review;
  return {
    ...review,
    groups,
    each,
    money_in,
    count: Math.max(0, review.count - count),
    unconfirmed_spend: toMoney(Math.max(0, pence(review.unconfirmed_spend) - spend)),
  };
}

/** The server's answer for a path, with one change drawn over it. */
export function over(path: string, answer: unknown, c: Change): unknown {
  if (path === "/pots") return potsWith(answer as PotsAnswer, c);
  if (path === "/review") return reviewWith(answer as ReviewAnswer, c);
  const pot = /^\/pots\/(\d+)\/items/.exec(path);
  if (pot) return itemsWith(answer as Item[], Number(pot[1]), c);
  if (path === "/merchant-notes" && c.kind === "notes") {
    return { ...(answer as Record<string, string>), ...Object.fromEntries(c.notes.map((n) => [n.merchant, n.note])) };
  }
  return answer;
}

/** A payment from a pot's list, as the subject of a change. */
export function subjectOf(item: Item | ReviewItem, from: number | null): Subject {
  return {
    kind: item.kind,
    id: item.id,
    from,
    amount: item.amount,
    is_credit: item.is_credit,
    pending: item.status !== "booked",
    splits: "splits" in item ? item.splits : [],
    month: item.date.slice(0, 7),
    unconfirmed: "why" in item,
  };
}
