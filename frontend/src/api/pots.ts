// Client for the live pots API (/api/app). The same API the iPhone app and the
// Apple Pay Shortcut use, so every call carries a device token.

const BASE = "/api/app";
const TOKEN_KEY = "pots.deviceToken";

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

export function setToken(token: string): void {
  if (token.trim()) localStorage.setItem(TOKEN_KEY, token.trim());
  else localStorage.removeItem(TOKEN_KEY);
}

export class AuthError extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getToken()}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new AuthError(
      getToken() ? "This device token was not accepted" : "No device token set"
    );
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = Array.isArray(body.detail)
      ? body.detail.map((d: { msg: string }) => d.msg).join(", ")
      : body.detail;
    throw new Error(detail || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// The API sends money as decimal strings ("12.50") to keep pence exact.
type Money = string | number;

export const num = (v: Money | null | undefined): number => Number(v ?? 0);

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
export const money = (v: Money | null | undefined): string => gbp.format(num(v));

export type PotStatus = "ok" | "ahead" | "over";

export interface Pot {
  id: number;
  name: string;
  budget: Money;
  spent: Money;
  pending: Money;
  income: Money;
  net_spent: Money; // spent - income: what the pot has really used
  remaining: Money; // budget - net_spent
  unconfirmed?: Money; // part of spent waiting in To review
  upfront?: Money; // part of spent paid upfront (rent, a trip): left out of the pace
  used_fraction: number;
  status: PotStatus;
  is_default?: boolean; // catches spending whose category has no pot
}

/**
 * A confirmed category with money in it this month but no pot. Its money in
 * counts in no pot; its spending counts in the default pot.
 */
export interface NoPotCategory {
  category_id: number;
  name: string;
  money_in: Money;
  payments_in: number;
  money_out: Money;
  payments_out: number;
}

export interface Account {
  id: number;
  name: string;
  institution: string | null;
  balance: Money | null;
  last_synced_at: string | null;
  last_sync_error: string | null;
  wallet_card_names: string | null;
}

export interface PotsResponse {
  month: string;
  day_of_month: number;
  days_in_month: number;
  month_fraction: number;
  total_budget: Money;
  total_spent: Money;
  total_income: Money;
  total_remaining: Money;
  salary: Money;
  unallocated_income: Money;
  unallocated_count: number;
  unpotted_spend: Money;
  unconfirmed_spend?: Money; // spending waiting in To review
  categories_without_pot?: NoPotCategory[]; // A-Z
  pots: Pot[];
  accounts: Account[];
  last_synced_at: string | null;
}

export interface Item {
  kind: "transaction" | "tap";
  id: number;
  date: string;
  description: string;
  merchant: string | null;
  amount: Money;
  is_credit: boolean;
  status: "booked" | "pending" | "tap";
  category: string | null; // the confirmed category
  category_id?: number | null;
  label_state?: "confirmed" | "suggested" | "unknown" | null;
  suggested_category?: string | null;
  suggested_category_id?: number | null;
  merchant_id?: number | null;
  why?: string | null;
  pot_id: number | null;
  pot_source: string | null;
  // Counts in this month's pots ("2026-04") rather than the month it was paid
  pot_month?: string | null;
  card_name: string | null;
  // bank (live sync), amex statement, chase statement, apple pay
  origin?: string | null;
  // Customise allocation: the pots this payment is split across
  splits?: Split[];
  // In a pot's list: the part of this payment that is in that pot
  pot_amount?: Money | null;
}

export interface Split {
  pot_id: number;
  amount: Money;
}

export interface RefreshResponse {
  synced: boolean;
  message: string;
  pots: PotsResponse;
}

export interface TapResponse {
  tap_id: number;
  status: string;
  amount: Money;
  currency: string;
  category: string | null; // the confirmed category
  category_id?: number | null;
  label_state?: "confirmed" | "suggested" | "unknown" | null;
  suggested_category?: string | null;
  suggested_category_id?: number | null;
  merchant_id?: number | null;
  why?: string | null;
  pot_id: number | null;
  pot_name: string | null;
  pot_remaining: Money | null;
  message: string;
}

const monthQuery = (month?: string) => (month ? `?month=${month}` : "");

export const fetchPots = (month?: string) =>
  request<PotsResponse>(`/pots${monthQuery(month)}`);

export const refreshPots = () =>
  request<RefreshResponse>("/refresh", { method: "POST" });

export const fetchPotItems = (potId: number, month?: string) =>
  request<Item[]>(`/pots/${potId}/items${monthQuery(month)}`);

export const fetchAccounts = () => request<Account[]>("/accounts");

export function moveItem(
  item: Item,
  potId: number | null,
  opts: { saveRule?: boolean; matchAmount?: boolean } = {}
): Promise<Item> {
  const path =
    item.kind === "tap" ? `/taps/${item.id}/pot` : `/transactions/${item.id}/pot`;
  return request<Item>(path, {
    method: "PUT",
    body: JSON.stringify({
      pot_id: potId,
      save_rule: !!opts.saveRule,
      match_amount: !!opts.matchAmount,
    }),
  });
}

/** Customise allocation: split a payment across pots (parts must add up). */
export const setSplits = (item: Item, splits: { pot_id: number; amount: string }[]) =>
  request<Item>(`/transactions/${item.id}/splits`, {
    method: "PUT",
    body: JSON.stringify({ splits }),
  });

/** Count a payment in another month's pots; null puts it back in the month it was paid. */
export const setPotMonth = (item: Item, month: string | null) =>
  request<Item>(`/transactions/${item.id}/month`, {
    method: "PUT",
    body: JSON.stringify({ month }),
  });

export const clearSplits = (item: Item) =>
  request<void>(`/transactions/${item.id}/splits`, { method: "DELETE" });

export const deleteTap = (tapId: number) =>
  request<void>(`/taps/${tapId}`, { method: "DELETE" });

/** Edit pots: save every changed budget together; returns the given month's pots. */
export const setPotBudgets = (budgets: Record<number, number>, month?: string) =>
  request<PotsResponse>(`/pots${month ? `?month=${month}` : ""}`, {
    method: "PUT",
    body: JSON.stringify({
      budgets: Object.entries(budgets).map(([potId, budget]) => ({
        pot_id: Number(potId),
        monthly_budget: budget.toFixed(2),
      })),
    }),
  });

// -- Managing pots (each returns this month's pots) --

export const createPot = (name: string, budget: number, categories: string[]) =>
  request<PotsResponse>("/pots", {
    method: "POST",
    body: JSON.stringify({ name, monthly_budget: budget.toFixed(2), categories }),
  });

export interface PotEdit {
  name?: string;
  categories?: string[]; // exactly this pot's categories
  make_default?: boolean;
  replace_default?: boolean; // when another pot is the default
}

export const editPot = (potId: number, edit: PotEdit) =>
  request<PotsResponse>(`/pots/${potId}`, { method: "PATCH", body: JSON.stringify(edit) });

export const removePot = (potId: number) =>
  request<PotsResponse>(`/pots/${potId}`, { method: "DELETE" });

export const reorderPots = (potIds: number[]) =>
  request<PotsResponse>("/pot-order", { method: "PUT", body: JSON.stringify({ pot_ids: potIds }) });

const toPence = (v: Money) => Math.round(num(v) * 100);

/**
 * How much of the budget left after upfront payments is used: what "ahead of
 * the month" is judged on. Same rule as the server's PotLine.pace.
 */
export function pace(budget: number, netSpent: number, upfront: number): number {
  const rest = budget - upfront;
  return rest > 0 ? (netSpent - upfront) / rest : 0;
}

/**
 * The pots as they would look with these budgets: each pot's amount left,
 * status and the totals follow the budgets as they are typed. Same rules as
 * the server's build_pots.
 */
export function withBudgets(data: PotsResponse, budgets: Record<number, number>): PotsResponse {
  const pots = data.pots.map((p): Pot => {
    const budget = toPence(budgets[p.id] ?? p.budget);
    const net = toPence(p.net_spent);
    const remaining = budget - net;
    const used = budget > 0 ? net / budget : net > 0 ? 1 : 0;
    const ahead = pace(budget, net, toPence(p.upfront ?? 0)) > data.month_fraction + 0.1;
    const status: PotStatus = remaining < 0 ? "over" : ahead ? "ahead" : "ok";
    return { ...p, budget: budget / 100, remaining: remaining / 100, used_fraction: used, status };
  });
  const total = (key: "budget" | "remaining") =>
    pots.reduce((sum, p) => sum + toPence(p[key]), 0) / 100;
  return { ...data, pots, total_budget: total("budget"), total_remaining: total("remaining") };
}

export const postTap = (amount: string, merchant: string, card: string) =>
  request<TapResponse>("/taps", {
    method: "POST",
    body: JSON.stringify({ amount, merchant, card }),
  });

// -- Month helpers (pots run on calendar months) --

export function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
}

export function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
