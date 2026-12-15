const STORAGE_KEY = "dashboard_graph_visibility";

export const GRAPH_ITEMS = [
  { id: "monthly_spend",        label: "Each month" },
  { id: "pot_drilldown",        label: "Pot drilldown" },
  { id: "income_vs_expenses",   label: "In and out" },
  { id: "spending_by_category", label: "Where the money went" },
  { id: "top_merchants",        label: "Top merchants" },
  { id: "unspent_money",        label: "Saved each month" },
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
    return { ...defaults, ...JSON.parse(raw) };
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
