// The Dashboard's answers: which months, what they say, and keeping a copy on the phone so
// it all still opens when the server doesn't answer.

import { useMemo } from "react";
import { type Figures, type Preset, type Range, allCategories, figuresOf, lastThree, presetRange, rangeQuery } from "@/lib/figures";
import { useAnswer } from "@/lib/session";
import type { Store } from "@/lib/store";
import type { Category, DashboardAnswer, PotsAnswer } from "@/lib/types";

const last12 = () => presetRange("last12");

export const pathsFor = {
  main: (r: Range) => `/dashboard${rangeQuery(r)}`,
  flow: (r: Range) => `/dashboard/flow${rangeQuery(r)}`,
  table: (r: Range) => `/dashboard/monthly${rangeQuery(lastThree(r), { include_money_from_friends: "true" })}`,
  drill: (r: Range, category: string) => `/dashboard/drilldown${rangeQuery(r, { category })}`,
  payments: (r: Range, category: string) => `/dashboard/payments${rangeQuery(r, { category })}`,
};

/** The months to show for a choice. The months both cards cover are only known from an answer. */
function rangeFor(preset: Preset, custom: Range, first: DashboardAnswer | undefined): Range {
  if (preset === "custom") return custom;
  return preset === "statements" && first?.statements_range ? first.statements_range : presetRange(preset);
}

export interface Dash {
  range: Range;
  preset: Preset;
  /** Whether there are months that both cards cover. */
  statements: boolean;
  figures: Figures | undefined;
  categories: Category[];
  problem: Error | undefined;
}

/** `chosen` is null until the person picks: then it opens on the months both cards cover. */
export function useDash(chosen: Preset | null, custom: Range): Dash {
  const { data: first, problem: noFirst } = useAnswer<DashboardAnswer>(pathsFor.main(last12()), 60);
  const { data: pots } = useAnswer<PotsAnswer>("/pots");
  const { data: categories } = useAnswer<Category[]>("/categories", 600);
  const preset = chosen ?? (first?.statements_range ? "statements" : "last12");
  const { start: from, end: to } = rangeFor(preset, custom, first);
  const range = useMemo(() => ({ start: from, end: to }), [from, to]);
  const { data, problem } = useAnswer<DashboardAnswer>(chosen || first ? pathsFor.main(range) : null, 60);
  const figures = useMemo(() => (data ? figuresOf(data, pots?.pots ?? [], categories ?? []) : undefined), [data, pots, categories]);
  return { range, preset, statements: !!first?.statements_range, figures, categories: categories ?? [], problem: problem ?? noFirst };
}

/** Everything the Dashboard shows now, asked for again: after a pull, or after labels change. */
export async function reloadDash(store: Store, range: Range): Promise<void> {
  const open = new Set([pathsFor.main(range), pathsFor.main(last12()), pathsFor.flow(range), pathsFor.table(range), "/merchant-notes"]);
  await Promise.all([...open].map((p) => store.load(p)));
}

const OLD = 6 * 3600;
let keeping = false;

/**
 * Fills in the Dashboard's copy, one question at a time so it never gets in the way, and
 * only when it's old. Holds the months it opens on: any others are kept once looked at.
 */
export async function keepDashboard(store: Store): Promise<void> {
  if (keeping) return;
  keeping = true;
  try {
    const get = async (path: string) => {
      if (store.status.connected && store.olderThan(path, OLD)) await store.load(path);
    };
    const first = pathsFor.main(last12());
    await get(first);
    const answer = store.read<DashboardAnswer>(first);
    if (!answer) return;
    const range = rangeFor(answer.statements_range ? "statements" : "last12", { start: "", end: "" }, answer);
    for (const p of [pathsFor.main(range), pathsFor.flow(range), pathsFor.table(range), "/merchant-notes"]) await get(p);
    const data = store.read<DashboardAnswer>(pathsFor.main(range));
    for (const c of data ? allCategories(figuresOf(data, [], [])) : []) await get(pathsFor.drill(range, c));
  } finally {
    keeping = false;
  }
}
