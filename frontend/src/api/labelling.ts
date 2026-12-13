// Client for rules v2 labelling: To review, corrections, "Check what we
// learned", rules (read-only) and categories. See backend/app/routers/labelling.py.

type Money = string | number;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = Array.isArray(body.detail)
      ? body.detail.map((d: { msg: string }) => d.msg).join(", ")
      : body.detail;
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return res.json();
}

const post = <T>(path: string, body: unknown) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body) });

// --- categories ---

export type CategoryKind = "spend" | "income" | "salary" | "internal";

export interface Category {
  id: number;
  key: string;
  name: string;
  kind: CategoryKind;
  hidden: boolean;
  shipped: boolean;
  pot_id: number | null;
  payments: number;
}

export const fetchFullCategories = () => request<Category[]>("/categories/full");

export const createCategory = (name: string, kind: CategoryKind) =>
  post<Category>("/categories", { name, kind });

export const changeCategory = (
  id: number,
  change: { name?: string; hidden?: boolean; move_to?: number | null; pot_id?: number }
) => request<Category>(`/categories/${id}`, { method: "PATCH", body: JSON.stringify(change) });

export const deleteCategory = (id: number) =>
  request<{ deleted: boolean }>(`/categories/${id}`, { method: "DELETE" });

/** Categories that fit a payment: income ones only for money in. */
export function categoriesFor(all: Category[], isCredit: boolean): Category[] {
  return all.filter((c) => !c.hidden && (isCredit || (c.kind !== "income" && c.kind !== "salary")));
}

export const KIND_LABEL: Record<CategoryKind, string> = {
  spend: "Spending",
  income: "Money in",
  salary: "Salary",
  internal: "Between my accounts",
};

// --- To review ---

export interface ReviewItem {
  kind: "transaction" | "tap";
  id: number;
  date: string;
  description: string;
  amount: Money;
  is_credit: boolean;
  status: string;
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

export interface Review {
  live: boolean;
  count: number;
  unconfirmed_spend: Money;
  groups: ReviewGroup[];
  each: ReviewItem[];
  money_in: ReviewItem[];
  dismissed?: number; // hidden with "dismiss older"; can be brought back
}

export interface LabellingStatus {
  live: boolean;
  switched_at: string | null;
  to_review: number;
  unconfirmed_spend: Money;
  learned_to_check: number;
}

export const fetchStatus = () => request<LabellingStatus>("/labelling/status");
export const fetchReview = () => request<Review>("/labelling/review");

export const confirmGroup = (merchantId: number, categoryId: number) =>
  post<LabelResult>("/labelling/review/confirm", { merchant_id: merchantId, category_id: categoryId });

/** Clear To review before a date: guesses are confirmed, the rest hidden. */
export const dismissOlder = (before: string) =>
  post<{ confirmed: number; dismissed: number }>("/labelling/review/dismiss", { before });

/** Bring every dismissed payment back into To review. */
export const restoreDismissed = () => post<LabelResult>("/labelling/review/restore", {});

export const confirmPayment = (txnId: number) =>
  post<LabelResult>(`/labelling/payments/${txnId}/confirm`, {});

// --- corrections ---

export type Scope = "one" | "future" | "past_and_future" | "payer_amount";

export interface LabelResult {
  changed: number;
  suggest_always_review: boolean;
}

export interface Change {
  id: number;
  date: string;
  description: string;
  amount: Money;
  is_credit: boolean;
  old_category: string | null;
  old_confirmed: boolean;
  new_category: string | null;
  new_confirmed: boolean;
}

export interface Preview {
  count: number;
  total: Money;
  changes: Change[];
}

export const previewLabel = (txnId: number, categoryId: number, scope: Scope) =>
  post<Preview>(`/labelling/payments/${txnId}/preview`, { category_id: categoryId, scope });

export const applyLabel = (txnId: number, categoryId: number, scope: Scope, keepIds: number[] = []) =>
  post<LabelResult>(`/labelling/payments/${txnId}/label`, {
    category_id: categoryId,
    scope,
    keep_ids: keepIds,
  });

export const askEveryTime = (merchantId: number) =>
  post<LabelResult>(`/labelling/merchants/${merchantId}/always-review`, {});

// --- check what we learned ---

export interface LearnedItem {
  merchant_id: number;
  name: string;
  is_payee: boolean;
  direction: "out" | "in";
  category_id: number;
  category: string;
  /** rule: an old rule · history: past payments · list: recognised from the UK
   *  merchant list · list_review: on the list as asked about every time */
  source: "rule" | "history" | "list" | "list_review";
  payments: number;
  total: Money;
  latest: string | null;
  examples: string[];
}

export type LearnedAction = {
  merchant_id: number;
  direction: "out" | "in";
  action: "ok" | "change" | "ask" | "forget";
  category_id?: number;
};

export const fetchLearned = () => request<LearnedItem[]>("/labelling/learned");
export const checkLearned = (actions: LearnedAction[]) =>
  post<LabelResult>("/labelling/learned", { actions });

// --- rules (the editor) ---

export type AmountOp = "eq" | "gt" | "lt" | "between";

export interface RuleConditions {
  merchant_id?: number;
  text?: { op: "contains" | "regex"; value: string };
  amount?: { op: AmountOp; value: string; value2?: string };
  accounts?: string[];
  direction?: "out" | "in" | "either";
  pin?: boolean;
}

export interface SplitPart {
  category_id?: number;
  pot_id?: number;
  percent: number;
}

export interface RuleActions {
  category_id?: number;
  pot_id?: number;
  split?: SplitPart[];
}

export interface RuleText {
  id: number;
  text: string;
  enabled: boolean;
  created_from: string;
  created_at: string | null;
  note: string | null;
  conditions: RuleConditions;
  actions: RuleActions;
  specificity: number;
  payments: number;
  latest: string | null;
}

export interface RuleDraft {
  conditions: RuleConditions;
  actions: RuleActions;
  note?: string | null;
}

export interface RuleMatch {
  id: number;
  date: string;
  description: string;
  amount: Money;
  is_credit: boolean;
  merchant: string | null;
  category: string | null;
  confirmed: boolean;
  decided_by: "rule" | "manual" | "transfer" | "other_rule";
  other_rule_id: number | null;
}

export interface RulePreview {
  text: string;
  specificity: number;
  matches: number;
  follows: number;
  total: Money;
  stops: number;
  category: string | null;
  overlaps: { rule_id: number; text: string; payments: number; this_wins: boolean }[];
  items: RuleMatch[];
}

export interface Options {
  accounts: { key: string; name: string }[];
  pots: { id: number; name: string }[];
}

export const fetchRules = () => request<RuleText[]>("/labelling/rules");
export const fetchOptions = () => request<Options>("/labelling/options");

export const previewRule = (draft: RuleDraft, ruleId?: number | null) =>
  post<RulePreview>("/labelling/rules/preview", { ...draft, rule_id: ruleId ?? null });

export const saveRule = (draft: RuleDraft, ruleId?: number | null) =>
  ruleId
    ? request<RuleText>(`/labelling/rules/${ruleId}`, { method: "PUT", body: JSON.stringify(draft) })
    : post<RuleText>("/labelling/rules", draft);

export const setRuleEnabled = (ruleId: number, enabled: boolean) =>
  request<RuleText>(`/labelling/rules/${ruleId}`, { method: "PATCH", body: JSON.stringify({ enabled }) });

export const deleteRule = (ruleId: number) =>
  request<{ deleted: boolean }>(`/labelling/rules/${ruleId}`, { method: "DELETE" });

// --- merchants ---

export interface MerchantSummary {
  id: number;
  name: string;
  is_payee: boolean;
  on_merchant_list: boolean;
  out_category_id: number | null;
  out_category: string | null;
  in_category_id: number | null;
  in_category: string | null;
  source: string | null;
  checked_every_time: boolean;
  payments: number;
  total: Money;
  latest: string | null;
  rules: number;
}

export interface MerchantDetail extends MerchantSummary {
  aliases: { alias: string; source: string }[];
  recent: {
    id: number;
    date: string;
    description: string;
    amount: Money;
    is_credit: boolean;
    category: string | null;
    confirmed: boolean;
    label_source: string | null;
  }[];
  rule_list: { id: number; text: string; enabled: boolean }[];
  merged: { id: number; name: string }[];
}

export interface MergeSuggestion {
  key: string;
  reason: string;
  merchants: MerchantSummary[];
}

export type MerchantChange = {
  name?: string;
  out_category_id?: number | null;
  in_category_id?: number | null;
  always_review?: boolean;
};

export const fetchMerchants = () => request<MerchantSummary[]>("/labelling/merchants");
export const fetchMerchant = (id: number) => request<MerchantDetail>(`/labelling/merchants/${id}`);
export const changeMerchant = (id: number, change: MerchantChange) =>
  request<MerchantDetail>(`/labelling/merchants/${id}`, { method: "PATCH", body: JSON.stringify(change) });
export const mergeMerchants = (keepId: number, mergeIds: number[]) =>
  post<{ moved: number }>(`/labelling/merchants/${keepId}/merge`, { merge_ids: mergeIds });
export const unmergeMerchant = (id: number) =>
  post<MerchantDetail>(`/labelling/merchants/${id}/unmerge`, {});
export const fetchMergeSuggestions = () =>
  request<MergeSuggestion[]>("/labelling/merchants/suggested-merges");
export const dismissMergeSuggestion = (ids: number[]) =>
  post<{ dismissed: boolean }>("/labelling/merchants/suggested-merges/dismiss", { ids });
