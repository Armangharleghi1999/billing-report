// What the widgets say, worked out from the pots. How they look is in src/widgets.

import { drawn } from "@/widgets/drawn";
import { gbp, pence } from "./money";
import type { PotsAnswer } from "./types";

/** Plain words and numbers only: a widget is drawn outside the app and can't work anything out. */
export interface WidgetFigures {
  /** False before the first sign-in, and after signing out. */
  ready: boolean;
  left: string;
  over: boolean;
  of: string;
  day: string;
  /** How much of the budget is spent, 0–1. */
  spent: number;
  pots: { name: string; left: string; over: boolean; spent: number; index: number }[];
}

export const NOTHING: WidgetFigures = { ready: false, left: "", over: false, of: "", day: "", spent: 0, pots: [] };

const share = (budget: number, left: number) => (budget > 0 ? Math.min(1, Math.max(0, (budget - left) / budget)) : left < 0 ? 1 : 0);

export function widgetFigures(answer: PotsAnswer): WidgetFigures {
  const budget = pence(answer.total_budget);
  const left = pence(answer.total_remaining);
  return {
    ready: true,
    left: gbp(left, { whole: true }),
    over: left < 0,
    of: `of ${gbp(budget, { whole: true })}`,
    day: `Day ${answer.day_of_month} of ${answer.days_in_month}`,
    spent: share(budget, left),
    pots: answer.pots.slice(0, 4).map((p, index) => {
      const l = pence(p.remaining);
      return { name: p.name, left: gbp(l, { whole: true }), over: l < 0, spent: share(pence(p.budget), l), index };
    }),
  };
}

export function showInWidgets(answer: PotsAnswer | undefined): void {
  const figures = answer ? widgetFigures(answer) : NOTHING;
  for (const widget of drawn) {
    try {
      widget.updateSnapshot(figures);
    } catch {
      // An old phone without widgets: the app works the same.
    }
  }
}
