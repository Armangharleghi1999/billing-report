import { beforeEach, describe, expect, it, vi } from "vitest";
import { GRAPH_ITEMS, getGraphVisibility, setGraphVisible } from "../../src/hooks/useGraphSettings";

const KEY = "dashboard_graph_visibility";

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
}

describe("which Dashboard graphs are shown", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("shows every graph to begin with", () => {
    const shown = getGraphVisibility();

    expect(Object.values(shown).every(Boolean)).toBe(true);
    expect(Object.keys(shown)).toHaveLength(GRAPH_ITEMS.length);
  });

  it("hides one graph and leaves the others", () => {
    setGraphVisible("top_merchants", false);

    const shown = getGraphVisibility();
    expect(shown.top_merchants).toBe(false);
    expect(shown.monthly_spend).toBe(true);
  });

  it("keeps the summary hidden for someone who had hidden the two graphs it came with", () => {
    localStorage.setItem(KEY, JSON.stringify({ monthly_spend: false, pot_drilldown: false }));

    expect(getGraphVisibility().year_summary).toBe(false);
  });

  it("keeps the category rings hidden for someone who had hidden Where the money went", () => {
    localStorage.setItem(KEY, JSON.stringify({ spending_by_category: false }));

    expect(getGraphVisibility().category_rings).toBe(false);
  });

  it("lets the summary and the category rings be hidden on their own", () => {
    setGraphVisible("year_summary", false);
    setGraphVisible("category_rings", false);

    const shown = getGraphVisibility();
    expect([shown.year_summary, shown.category_rings]).toEqual([false, false]);
    expect([shown.monthly_spend, shown.spending_by_category]).toEqual([true, true]);
  });
});
