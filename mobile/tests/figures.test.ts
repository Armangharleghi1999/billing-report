import {
  EVERYTHING, figuresOf, fit, focused, lastThree, linesOf, niceTop, presetRange, rangeLabel, rangeQuery, shortMerchant, ticks,
} from "@/lib/figures";
import type { Category, DashboardAnswer } from "@/lib/types";
import { pot } from "./made-up";

const now = new Date(2026, 11, 19);
const category = (id: number, name: string, pot_id: number | null): Category => ({ id, key: name, name, kind: "spend", hidden: false, pot_id });

const answer: DashboardAnswer = {
  monthly: [
    { month: "2026-11", category: "Groceries", total: "50.00" },
    { month: "2026-12", category: "Groceries", total: "20.00" },
    { month: "2026-11", category: "Gifts", total: "7.50" },
  ],
  in_out: [
    { month: "2026-11", income: "2000.00", expenses: "57.50", money_from_friends: "10.00", savings: "1942.50" },
    { month: "2026-12", income: "0", expenses: "20.00", money_from_friends: "0", savings: "-20.00" },
  ],
  merchants: [],
  statements_range: null,
};
const pots = [pot(1, { name: "Food" }), pot(2, { name: "Rest", is_default: true })];
const categories = [category(1, "Groceries", 1), category(2, "Gifts", null)];

describe("the Dashboard's figures", () => {
  it("gathers categories into their pots, and spending with no pot into the default one", () => {
    const f = figuresOf(answer, pots, categories, now);
    expect(f.series.map((s) => [s.name, s.vals])).toEqual([["Food", [5000, 2000]], ["Rest", [750, 0]]]);
    expect([f.totals, f.budget]).toEqual([[5750, 2000], 20000]);
  });

  it("gives spending a band of its own when there are no pots", () => {
    const f = figuresOf(answer, [], [], now);
    expect([f.series.map((s) => [s.name, s.index]), f.budget]).toEqual([[["No pot", -1]], null]);
  });

  it("leaves this month out of in and out, since the salary may not be in", () => {
    expect(figuresOf(answer, pots, categories, now).inOut).toEqual([{ month: "2026-11", in: 200000, out: 5750, saved: 194250 }]);
  });

  it("looks closer at a pot or a category, and lets go of one that's gone", () => {
    const f = figuresOf(answer, pots, categories, now);
    expect(focused(f, EVERYTHING)).toMatchObject({ title: "All pots", budget: 20000 });
    expect(focused(f, { pot: "Food", category: null })).toMatchObject({ title: "Food", vals: [5000, 2000], budget: 10000 });
    expect(focused(f, { pot: null, category: "Gifts" })).toMatchObject({ vals: [750, 0], budget: null, series: { name: "Rest" } });
    expect(fit(f, { pot: "Old pot", category: "Groceries" })).toEqual({ pot: null, category: "Groceries" });
    expect(fit(f, { pot: "Rest", category: "Groceries" })).toEqual({ pot: "Rest", category: null });
  });

  it("gathers payments by merchant: the biggest few, then everything else", () => {
    const rows = ["TESCO STORES 2041", "TESCO STORES 99", "SHELL 12", "BP"].map((description, i) => ({ month: "2026-12", description, total: `${10 - i}.00` }));
    expect(linesOf(rows, ["2026-11", "2026-12"], 2).map((l) => [l.name, l.vals])).toEqual([
      ["Tesco Stores", [0, 1900]], ["Shell", [0, 800]], ["Everything else", [0, 700]],
    ]);
    expect([shortMerchant("AMZNMKTPLACE*2K4"), shortMerchant("1234")]).toEqual(["Amznmktplace", "1234"]);
  });
});

describe("the months shown", () => {
  it("turns a choice into days", () => {
    expect(presetRange("last12", now)).toEqual({ start: "2026-01-01", end: "" });
    expect(presetRange("lastYear", now)).toEqual({ start: "2025-01-01", end: "2025-12-31" });
    expect(rangeQuery({ start: "2026-01-01", end: "" }, { category: "Bills & utilities" })).toBe("?category=Bills%20%26%20utilities&start_date=2026-01-01");
  });

  it("finds the last three months, but never before the start", () => {
    expect(lastThree({ start: "2026-01-01", end: "" }, now).start).toBe("2026-10-01");
    expect(lastThree({ start: "2025-11-15", end: "2025-12-31" }, now)).toEqual({ start: "2025-11-15", end: "2025-12-31" });
  });

  it("names them", () => {
    expect([rangeLabel([]), rangeLabel(["2026-11"]), rangeLabel(["2025-12", "2026-11"])]).toEqual([
      "No payments yet", "November 2026", "Dec 2025 – November 2026",
    ]);
  });
});

it("draws round numbers up the side of a chart", () => {
  expect([niceTop(215600), niceTop(0)]).toEqual([250000, 1]);
  expect(ticks(0, 250000)).toEqual([0, 100000, 200000]);
  expect(ticks(150000, 300000)).toEqual([150000, 200000, 250000, 300000]);
});
