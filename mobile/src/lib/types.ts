// What the server sends (backend/app/schemas/phone.py and the routes beside it).

/** An amount as the server writes it: "12.50". Work in pence (money.ts), never in floats. */
export type Money = string;

export interface Pot {
  id: number;
  name: string;
  budget: Money;
  spent: Money;
  /** Part of `spent` that hasn't settled yet: pending payments and phone taps. */
  pending: Money;
  income: Money;
  net_spent: Money;
  remaining: Money;
  unconfirmed: Money;
  /** Part of `spent` paid upfront (rent, a trip): left out of the pace. */
  upfront: Money;
  used_fraction: number;
  status: "ok" | "ahead" | "over";
  is_default: boolean;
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

export interface PotsAnswer {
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
  unconfirmed_spend: Money;
  pots: Pot[];
  accounts: Account[];
  last_synced_at: string | null;
}

export interface Split {
  pot_id: number;
  amount: Money;
}

/** A payment or a phone tap in a pot's list. */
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
  card_name: string | null;
  splits: Split[];
  /** The part of a split payment that is in this pot. */
  pot_amount: Money | null;
}

export interface ReviewItem {
  kind: "transaction" | "tap";
  id: number;
  date: string;
  description: string;
  amount: Money;
  is_credit: boolean;
  status: "booked" | "pending" | "tap";
  origin: string | null;
  merchant_id: number | null;
  merchant: string | null;
  suggested_category_id: number | null;
  suggested_category: string | null;
  why: string;
  pot_id: number | null;
}

export interface ReviewGroup {
  merchant_id: number;
  name: string;
  is_payee: boolean;
  count: number;
  total: Money;
  latest: string;
  suggested_category_id: number | null;
  suggested_category: string | null;
  why: string;
  items: ReviewItem[];
}

export interface ReviewAnswer {
  live: boolean;
  count: number;
  unconfirmed_spend: Money;
  groups: ReviewGroup[];
  /** Merchants asked about every time, and taps: one payment at a time. */
  each: ReviewItem[];
  money_in: ReviewItem[];
}

export interface Category {
  id: number;
  key: string;
  name: string;
  kind: "spend" | "income" | "salary" | "internal";
  hidden: boolean;
  /** The pot its money goes to; null means the default pot. */
  pot_id: number | null;
}

export interface MonthlySpend {
  month: string;
  category: string;
  total: Money;
}

export interface InOut {
  month: string;
  income: Money;
  expenses: Money;
  money_from_friends: Money;
  savings: Money;
}

export interface MerchantTotal {
  merchant: string;
  total: Money;
  count: number;
}

export interface DashboardAnswer {
  monthly: MonthlySpend[];
  in_out: InOut[];
  merchants: MerchantTotal[];
  statements_range: { start: string; end: string } | null;
}

export interface DrillRow {
  month: string;
  description: string;
  total: Money;
}

export interface Flow {
  income: Money;
  categories: { name: string; total: Money; merchants: { name: string; total: Money }[] }[];
  unspent: Money;
}

export interface Payment {
  id: number;
  date: string;
  description: string;
  merchant: string | null;
  merchant_name: string | null;
  amount: Money;
  category: string | null;
  is_credit: boolean;
}
