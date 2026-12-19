// The Dashboard's figures, worked out the same way as the web (frontend/src/pages/Dashboard.tsx).
// Every amount here is in pence.

import { isoDay, isoMonth, monthLong, monthShort, shiftMonth } from "./dates";
import { pence } from "./money";
import type { Category, DashboardAnswer, DrillRow, InOut, MerchantTotal, MonthlySpend, Pot } from "./types";

// --- which graphs show ----------------------------------------------------------------

/** The same list, and the same names, as the web's Settings. */
export const GRAPHS = [
  { id: "monthly_spend", label: "Each month" },
  { id: "pot_drilldown", label: "Pot drilldown" },
  { id: "year_summary", label: "The year so far" },
  { id: "income_vs_expenses", label: "In and out" },
  { id: "spending_by_category", label: "Where the money went" },
  { id: "top_merchants", label: "Top merchants" },
  { id: "unspent_money", label: "Saved each month" },
  { id: "category_rings", label: "Spending by category" },
  { id: "spending_flow", label: "Spending flow" },
  { id: "category_month_table", label: "Categories by month" },
] as const;
export type GraphId = (typeof GRAPHS)[number]["id"];

// --- the months shown -----------------------------------------------------------------

export type Preset = "statements" | "last12" | "thisYear" | "lastYear" | "all" | "custom";
export const PRESETS: { id: Preset; label: string }[] = [
  { id: "statements", label: "Months both cards cover" },
  { id: "last12", label: "Last 12 months" },
  { id: "thisYear", label: "This year" },
  { id: "lastYear", label: "Last year" },
  { id: "all", label: "All time" },
  { id: "custom", label: "Choose dates…" },
];

/** First and last day; "" leaves that end open. */
export interface Range {
  start: string;
  end: string;
}

export function presetRange(p: Preset, now = new Date()): Range {
  const year = now.getFullYear();
  switch (p) {
    case "last12":
      return { start: `${shiftMonth(isoMonth(now), -11)}-01`, end: "" };
    case "thisYear":
      return { start: `${year}-01-01`, end: "" };
    case "lastYear":
      return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31` };
    default:
      return { start: "", end: "" };
  }
}

export function rangeQuery(r: Range, more: Record<string, string> = {}): string {
  const q = { ...more, ...(r.start ? { start_date: r.start } : {}), ...(r.end ? { end_date: r.end } : {}) };
  const text = Object.entries(q)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return text ? `?${text}` : "";
}

/** The last 3 months of the range, not before it starts. */
export function lastThree(r: Range, now = new Date()): Range {
  const last = r.end || isoDay(now);
  const first = `${shiftMonth(last.slice(0, 7), -2)}-01`;
  return { start: r.start && r.start > first ? r.start : first, end: r.end };
}

/** "Jan – December 2026" */
export function rangeLabel(months: string[]): string {
  const first = months[0];
  const last = months[months.length - 1];
  if (!first || !last) return "No payments yet";
  if (first === last) return monthLong(first);
  const year = first.slice(0, 4) === last.slice(0, 4) ? "" : ` ${first.slice(0, 4)}`;
  return `${monthShort(first)}${year} – ${monthLong(last)}`;
}

// --- pots month by month --------------------------------------------------------------

export interface Series {
  name: string;
  /** Its place in the pot order, for its ink; -1 is spending with no pot. */
  index: number;
  vals: number[];
  budget: number | null;
  categories: string[];
}

export interface Month {
  month: string;
  in: number;
  out: number;
  saved: number;
}

export interface Figures {
  months: string[];
  series: Series[];
  /** Each month's spending across all pots. */
  totals: number[];
  budget: number | null;
  /** Whole months only: this month's salary may not be in yet. */
  inOut: Month[];
  merchants: MerchantTotal[];
  monthly: MonthlySpend[];
}

/**
 * Monthly spending by category, gathered into pots in their order. Spending with no pot
 * counts in the default pot, as it does on Pots; without pots it gets a band of its own.
 */
export function potSeries(rows: MonthlySpend[], months: string[], categories: Category[], pots: Pot[]): Series[] {
  const at = new Map(months.map((m, i) => [m, i]));
  const potOf = new Map(categories.filter((c) => c.pot_id !== null).map((c) => [c.name, c.pot_id!]));
  const fallback = pots.find((p) => p.is_default)?.id ?? null;
  const zeros = () => months.map(() => 0);
  const series: Series[] = pots.map((p, index) => ({ name: p.name, index, vals: zeros(), budget: pence(p.budget), categories: [] }));
  const byId = new Map(pots.map((p, i) => [p.id, series[i]!]));
  const none: Series = { name: "No pot", index: -1, vals: zeros(), budget: null, categories: [] };
  for (const r of rows) {
    const i = at.get(r.month);
    if (i === undefined) continue;
    const to = byId.get(potOf.get(r.category) ?? fallback ?? -1) ?? byId.get(fallback ?? -1) ?? none;
    to.vals[i]! += pence(r.total);
    if (!to.categories.includes(r.category)) to.categories.push(r.category);
  }
  return none.categories.length ? [...series, none] : series;
}

const whole = (r: InOut): Month => {
  // Money from people already comes off `expenses`, so money in is income only.
  const income = pence(r.income);
  const out = pence(r.expenses);
  return { month: r.month, in: income, out, saved: income - out };
};

export function figuresOf(data: DashboardAnswer, pots: Pot[], categories: Category[], now = new Date()): Figures {
  const months = [...new Set([...data.monthly, ...data.in_out].map((r) => r.month))].sort();
  const series = potSeries(data.monthly, months, categories, pots);
  const past = data.in_out.filter((r) => r.month < isoMonth(now));
  return {
    months,
    series,
    totals: months.map((_, i) => series.reduce((s, p) => s + p.vals[i]!, 0)),
    budget: pots.length ? pots.reduce((s, p) => s + pence(p.budget), 0) : null,
    inOut: (past.length ? past : data.in_out).map(whole).sort((a, b) => (a.month < b.month ? -1 : 1)),
    merchants: data.merchants,
    monthly: data.monthly,
  };
}

// --- the box at the top ---------------------------------------------------------------

/** The pot and category chosen in the box; nothing chosen is every pot. */
export interface Focus {
  pot: string | null;
  category: string | null;
}
export const EVERYTHING: Focus = { pot: null, category: null };

export function allCategories(f: Figures): string[] {
  return [...new Set(f.series.flatMap((s) => s.categories))];
}

/** The pot in focus: the one chosen, or the chosen category's. */
export function focusPot(f: Figures, focus: Focus): Series | null {
  return (
    f.series.find((s) => s.name === focus.pot) ??
    (focus.category ? f.series.find((s) => s.categories.includes(focus.category!)) : undefined) ??
    null
  );
}

export function focusCategories(f: Figures, focus: Focus): string[] {
  return f.series.find((s) => s.name === focus.pot)?.categories ?? allCategories(f);
}

/** The choice, less anything these figures no longer have. */
export function fit(f: Figures, focus: Focus): Focus {
  const pot = f.series.some((s) => s.name === focus.pot) ? focus.pot : null;
  const category = focus.category && focusCategories(f, { pot, category: null }).includes(focus.category) ? focus.category : null;
  return { pot, category };
}

export function categoryVals(f: Figures, category: string): number[] {
  return f.months.map((m) => f.monthly.filter((r) => r.month === m && r.category === category).reduce((s, r) => s + pence(r.total), 0));
}

/** What the box is showing: its name, its figures, and the budget to hold them against. */
export function focused(f: Figures, focus: Focus): { title: string; vals: number[]; budget: number | null; series: Series | null } {
  const series = focusPot(f, focus);
  if (focus.category) return { title: focus.category, vals: categoryVals(f, focus.category), budget: null, series };
  if (series) return { title: series.name, vals: series.vals, budget: series.budget || null, series };
  return { title: "All pots", vals: f.totals, budget: f.budget || null, series: null };
}

// --- one pot or category, by merchant --------------------------------------------------

export interface Line {
  name: string;
  vals: number[];
  total: number;
}
export const THE_REST = "Everything else";

/** Shorter, steadier names for statement descriptions: "TESCO STORES 2041" → "Tesco Stores". */
export function shortMerchant(description: string): string {
  const head = (description.split(/[0-9*#]/)[0] ?? "").replace(/[^\p{L} .&'-]/gu, " ").trim();
  return (head || description)
    .split(/\s+/)
    .slice(0, 3)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/** Payments by merchant, biggest first: the top few, then everything else. */
export function linesOf(rows: DrillRow[], months: string[], top = 5, name = shortMerchant): Line[] {
  const at = new Map(months.map((m, i) => [m, i]));
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const i = at.get(r.month);
    if (i === undefined) continue;
    const key = name(r.description);
    const vals = by.get(key) ?? months.map(() => 0);
    vals[i]! += pence(r.total);
    by.set(key, vals);
  }
  const sum = (vals: number[]) => vals.reduce((a, b) => a + b, 0);
  const ranked = [...by].map(([n, vals]) => ({ name: n, vals, total: sum(vals) })).sort((a, b) => b.total - a.total);
  if (ranked.length <= top) return ranked;
  const rest = months.map((_, i) => ranked.slice(top).reduce((s, l) => s + l.vals[i]!, 0));
  return [...ranked.slice(0, top), { name: THE_REST, vals: rest, total: sum(rest) }];
}

// --- scales ---------------------------------------------------------------------------

/** A round, readable top for a value axis. */
export function niceTop(v: number): number {
  if (v <= 0) return 1;
  const size = 10 ** Math.floor(Math.log10(v));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((s) => s * size).find((t) => t >= v) ?? 10 * size;
}

/** Three or four round lines across a chart, from low to high. */
export function ticks(low: number, high: number): number[] {
  const rough = (high - low) / 3;
  if (rough <= 0) return [low];
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * size).find((s) => s >= rough * 0.8) ?? 10 * size;
  const out: number[] = [];
  for (let v = Math.ceil(low / step - 1e-9) * step + 0; v <= high + step * 1e-6; v += step) out.push(v);
  return out;
}

/** Every month's name when they fit, or every second or third. */
export function monthTicks(count: number, width: number): number[] {
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / 42))));
  return Array.from({ length: count }, (_, i) => i).filter((i) => (count - 1 - i) % every === 0);
}
