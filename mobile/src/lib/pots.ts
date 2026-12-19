// The pots and categories every screen needs, and questions about them.

import { useMemo } from "react";
import { useAnswer } from "./session";
import type { Category, Pot, PotsAnswer } from "./types";

export interface PotsView {
  answer: PotsAnswer | undefined;
  pots: Pot[];
  categories: Category[];
  /** A pot's place in the order, for its ink; -1 when it isn't one of the pots. */
  indexOf: (potId: number | null | undefined) => number;
  nameOf: (potId: number | null | undefined) => string | null;
  /** The pot a category's money goes to: its own, or the default pot. */
  potFor: (categoryId: number | null | undefined) => number | null;
}

/** Income categories are only for money in. */
export const fits = (c: Category, moneyIn: boolean) => !c.hidden && (moneyIn || (c.kind !== "income" && c.kind !== "salary"));

export function usePots(): PotsView {
  const { data: answer } = useAnswer<PotsAnswer>("/pots");
  const { data: categories } = useAnswer<Category[]>("/categories", 600);
  return useMemo(() => {
    const pots = answer?.pots ?? [];
    const list = categories ?? [];
    const indexOf = (id: number | null | undefined) => pots.findIndex((p) => p.id === id);
    return {
      answer,
      pots,
      categories: list,
      indexOf,
      nameOf: (id) => pots[indexOf(id)]?.name ?? null,
      potFor: (id) => {
        const category = list.find((c) => c.id === id);
        return category ? (category.pot_id ?? pots.find((p) => p.is_default)?.id ?? null) : null;
      },
    };
  }, [answer, categories]);
}
