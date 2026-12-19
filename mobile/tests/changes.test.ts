import { over, subjectOf, toRequest, withBudgets, withOrder, withPotsToCome } from "@/lib/changes";
import type { Category, Item, PotsAnswer, ReviewAnswer } from "@/lib/types";
import { item, pot, potsAnswer, review, waiting } from "./made-up";

const pots = (a: unknown) => (a as PotsAnswer).pots;

describe("budgets and order", () => {
  it("works out what's left, the pace and the totals like the server does", () => {
    // Arrange: £40 spent half way through the month
    const answer = potsAnswer();

    // Act
    const after = withBudgets(answer, new Map([[1, 3000], [2, 6000]]));

    // Assert: one over budget, one ahead of the month
    expect(after.pots.map((p) => [p.remaining, p.status])).toEqual([["-10.00", "over"], ["20.00", "ahead"]]);
    expect([after.total_budget, after.total_remaining]).toEqual(["90.00", "10.00"]);
  });

  it("leaves rent paid upfront out of the pace", () => {
    const answer = potsAnswer([pot(1, { budget: "1500.00", spent: "1200.00", upfront: "1150.00" })]);
    expect(withBudgets(answer, new Map([[1, 145000]])).pots[0]!.status).toBe("ok");
  });

  it("keeps a pot the order doesn't mention, at the end", () => {
    expect(withOrder(potsAnswer([pot(1), pot(2), pot(3)]), [3, 1]).pots.map((p) => p.id)).toEqual([3, 1, 2]);
  });
});

describe("moving a payment", () => {
  const halves = [{ pot_id: 1, amount: "5.00" }, { pot_id: 2, amount: "15.00" }];

  it("takes its money out of one pot and puts it in the other", () => {
    // Arrange
    const move = { kind: "move" as const, item: subjectOf(item(1), 1), pot_id: 2, save_rule: false, match_amount: false };

    // Act
    const after = over("/pots", potsAnswer(), move) as PotsAnswer;

    // Assert
    expect(after.pots.map((p) => p.remaining)).toEqual(["80.00", "40.00"]);
    expect(after.total_remaining).toBe("120.00");
  });

  it("shares a split between its pots, and puts it back together when it moves", () => {
    const split = over("/pots", potsAnswer(), { kind: "split", item: subjectOf(item(1), 1), splits: halves });
    const wasSplit = subjectOf(item(1, { splits: halves }), 1);
    const moved = over("/pots", potsAnswer(), { kind: "move", item: wasSplit, pot_id: 2, save_rule: false, match_amount: false });

    expect(pots(split).map((p) => p.spent)).toEqual(["25.00", "55.00"]);
    expect(pots(moved).map((p) => p.spent)).toEqual(["35.00", "45.00"]);
  });

  it("counts a removed tap out of what's pending too", () => {
    const answer = potsAnswer([pot(1, { pending: "20.00" })]);
    const tap = subjectOf(item(3, { kind: "tap", status: "tap" }), 1);

    const after = pots(over("/pots", answer, { kind: "removeTap", item: tap }))[0]!;

    expect([after.spent, after.pending, after.remaining]).toEqual(["20.00", "0.00", "80.00"]);
  });

  it("leaves the list it was in, and a split keeps only this pot's part", () => {
    const list = [item(1), item(2)];
    const subject = subjectOf(list[0]!, 1);
    const path = "/pots/1/items?month=2026-12";

    const moved = over(path, list, { kind: "move", item: subject, pot_id: 2, save_rule: false, match_amount: false });
    const split = over(path, list, { kind: "split", item: subject, splits: halves });

    expect((moved as Item[]).map((i) => i.id)).toEqual([2]);
    expect((split as Item[])[0]!.pot_amount).toBe("5.00");
  });
});

describe("To review", () => {
  const after = (c: Parameters<typeof over>[2], r = review()) => over("/review", r, c) as ReviewAnswer;

  it("clears a merchant's payments when they're confirmed together", () => {
    const left = after({ kind: "confirmGroup", merchant_id: 5, category_id: 4 });
    expect([left.groups.length, left.count, left.unconfirmed_spend]).toEqual([0, 1, "5.00"]);
  });

  it("clears one payment from a group, or all of them when the answer is for good", () => {
    const one = after({ kind: "label", id: 2, category_id: 6, scope: "one" });
    const all = after({ kind: "label", id: 2, category_id: 6, scope: "future" });
    expect(one.groups[0]).toMatchObject({ count: 2, total: "10.00" });
    expect([one.count, all.count, all.groups.length]).toEqual([3, 1, 0]);
  });

  it("asks about a merchant's payments one at a time from now on", () => {
    const left = after({ kind: "alwaysReview", merchant_id: 5 });
    expect([left.groups.length, left.each.length, left.count]).toEqual([0, 4, 4]);
  });

  it("only clears the one payment when money in is labelled for good", () => {
    const moneyIn = [waiting(20, 8, { is_credit: true }), waiting(21, 8, { is_credit: true })];
    const r = review({ groups: [], each: [], money_in: moneyIn, count: 2 });
    expect(after({ kind: "label", id: 20, category_id: 1, scope: "future" }, r).money_in.map((i) => i.id)).toEqual([21]);
  });
});

describe("confirming a payment before the server has it", () => {
  const pots = potsAnswer([pot(1, { is_default: true, unconfirmed: "20.00" }), pot(2)], { unconfirmed_spend: "20.00" });
  const coffee: Category = { id: 4, key: "coffee", name: "Coffee", kind: "spend", hidden: false, pot_id: 2 };
  const confirm = { kind: "confirmGroup" as const, merchant_id: 5, category_id: 4 };
  const after = (r: ReviewAnswer, category = coffee) => over("/pots", pots, withPotsToCome(confirm, r, pots, [category])) as PotsAnswer;

  it("moves its money from the default pot to its category's pot, and out of To review", () => {
    const now = after(review());
    expect([now.pots[0]!.spent, now.pots[1]!.spent, now.unconfirmed_spend]).toEqual(["25.00", "55.00", "5.00"]);
  });

  it("takes money between your own accounts out of the pots", () => {
    const now = after(review(), { ...coffee, kind: "internal" });
    expect([now.total_spent, now.unconfirmed_spend]).toEqual(["65.00", "5.00"]);
  });

  it("leaves this month's pots alone for a payment from another month", () => {
    const group = review().groups[0]!;
    const old = review({ groups: [{ ...group, items: group.items.map((i) => ({ ...i, date: "2026-11-30" })) }] });
    expect(after(old).pots.map((p) => p.spent)).toEqual(["40.00", "40.00"]);
  });
});

it("sends each change to its own route", () => {
  const tap = subjectOf(item(3, { kind: "tap" }), 1);
  expect(toRequest({ kind: "move", item: tap, pot_id: 2, save_rule: false, match_amount: false })).toEqual({
    method: "PUT",
    path: "/taps/3/pot",
    body: { pot_id: 2, save_rule: false, match_amount: false },
  });
  expect(toRequest({ kind: "unsplit", item: subjectOf(item(4), 1) })).toEqual({ method: "DELETE", path: "/transactions/4/splits" });
  const parts = [{ pot_id: 1, percent: 50 }, { pot_id: 2, percent: 50 }];
  expect(toRequest({ kind: "splitRule", merchant_id: 5, parts })).toMatchObject({ method: "POST", path: "/rules" });
});
