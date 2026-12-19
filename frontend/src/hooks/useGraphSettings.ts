const STORAGE_KEY = "dashboard_graph_visibility";

export const GRAPH_ITEMS = [
  { id: "monthly_spend",        label: "Each month" },
  { id: "pot_drilldown",        label: "Pot drilldown" },
  { id: "year_summary",         label: "The year so far" },
  { id: "income_vs_expenses",   label: "In and out" },
  { id: "spending_by_category", label: "Where the money went" },
  { id: "top_merchants",        label: "Top merchants" },
  { id: "unspent_money",        label: "Saved each month" },
  { id: "category_rings",       label: "Spending by category" },
  { id: "spending_flow",        label: "Spending flow" },
  { id: "category_month_table", label: "Categories by month" },
] as const;

export type GraphId = (typeof GRAPH_ITEMS)[number]["id"];

function readStorage(): Record<GraphId, boolean> {
  const defaults = Object.fromEntries(
    GRAPH_ITEMS.map((g) => [g.id, true])
  ) as Record<GraphId, boolean>;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as Partial<Record<GraphId, boolean>>;
    const shown = { ...defaults, ...saved };
    // These two used to follow other graphs; a choice made then still holds.
    if (saved.year_summary == null) shown.year_summary = shown.monthly_spend || shown.pot_drilldown;
    if (saved.category_rings == null) shown.category_rings = shown.spending_by_category;
    return shown;
  } catch {
    return defaults;
  }
}

export function getGraphVisibility(): Record<GraphId, boolean> {
  return readStorage();
}

export function setGraphVisible(id: GraphId, visible: boolean): void {
  const current = readStorage();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, [id]: visible }));
}
