// Made-up answers, shaped like the server's.
import type { Item, Pot, PotsAnswer, ReviewAnswer, ReviewItem } from "@/lib/types";

export const pot = (id: number, over: Partial<Pot> = {}): Pot => ({
  id,
  name: `Pot ${id}`,
  budget: "100.00",
  spent: "40.00",
  pending: "0",
  income: "0",
  net_spent: "40.00",
  remaining: "60.00",
  unconfirmed: "0",
  upfront: "0",
  used_fraction: 0.4,
  status: "ok",
  is_default: false,
  ...over,
});

export const potsAnswer = (pots = [pot(1), pot(2)], over: Partial<PotsAnswer> = {}): PotsAnswer => ({
  month: "2026-12",
  day_of_month: 15,
  days_in_month: 31,
  month_fraction: 0.5,
  total_budget: "200.00",
  total_spent: "80.00",
  total_income: "0",
  total_remaining: "120.00",
  salary: "0",
  unallocated_income: "0",
  unallocated_count: 0,
  unpotted_spend: "0",
  unconfirmed_spend: "0",
  pots,
  accounts: [],
  last_synced_at: null,
  ...over,
});

export const item = (id: number, over: Partial<Item> = {}): Item => ({
  kind: "transaction",
  id,
  date: "2026-12-10",
  description: "TESCO STORES 2041",
  merchant: "Tesco",
  amount: "20.00",
  is_credit: false,
  status: "booked",
  category: "Groceries",
  pot_id: null,
  card_name: null,
  splits: [],
  pot_amount: "20.00",
  ...over,
});

export const waiting = (id: number, merchant_id: number | null, over: Partial<ReviewItem> = {}): ReviewItem => ({
  kind: "transaction",
  id,
  date: "2026-12-10",
  description: "PRET",
  amount: "5.00",
  is_credit: false,
  status: "booked",
  origin: "bank",
  merchant_id,
  merchant: "Pret",
  suggested_category_id: 4,
  suggested_category: "Coffee",
  why: "",
  pot_id: 1,
  ...over,
});

export const review = (over: Partial<ReviewAnswer> = {}): ReviewAnswer => ({
  live: true,
  count: 4,
  unconfirmed_spend: "20.00",
  groups: [
    {
      merchant_id: 5,
      name: "Pret",
      is_payee: false,
      count: 3,
      total: "15.00",
      latest: "2026-12-12",
      suggested_category_id: 4,
      suggested_category: "Coffee",
      why: "",
      items: [waiting(1, 5), waiting(2, 5), waiting(3, 5)],
    },
  ],
  each: [waiting(9, 7, { merchant: "Amazon" })],
  money_in: [],
  ...over,
});
