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
  remaining: Money;
  used_fraction: number;
  status: PotStatus;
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
  category: string | null;
  pot_id: number | null;
  pot_source: string | null;
  card_name: string | null;
  // bank (live sync), amex statement, chase statement, apple pay
  origin?: string | null;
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
  category: string | null;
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

export const fetchToSort = (month?: string) =>
  request<Item[]>(`/to-sort${monthQuery(month)}`);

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

export const deleteTap = (tapId: number) =>
  request<void>(`/taps/${tapId}`, { method: "DELETE" });

export const setPotBudget = (potId: number, monthlyBudget: number) =>
  request<PotsResponse>(`/pots/${potId}`, {
    method: "PUT",
    body: JSON.stringify({ monthly_budget: monthlyBudget.toFixed(2) }),
  });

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
