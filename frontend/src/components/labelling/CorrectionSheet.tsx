import { useEffect, useMemo, useState } from "react";
import {
  applyLabel,
  askEveryTime,
  categoriesFor,
  KIND_LABEL,
  previewLabel,
  type Category,
  type CategoryKind,
  type Preview,
  type Scope,
} from "../../api/labelling";
import { Link } from "react-router-dom";
import type { RuleDraft } from "../../api/labelling";
import { money, shortDate } from "../../api/pots";
import RuleEditor from "./RuleEditor";

/** The payment being corrected: what To review and Transactions both have. */
export interface Payment {
  id: number;
  date: string;
  description: string;
  amount: string | number;
  is_credit: boolean;
  merchant_id: number | null;
  merchant: string | null;
  category_id?: number | null;
  suggested_category_id?: number | null;
  why?: string | null;
}

const KIND_ORDER: CategoryKind[] = ["spend", "income", "salary", "internal"];

/** Categories as a list of choices, grouped by kind. */
export function CategoryPicker({
  categories,
  isCredit,
  value,
  onChange,
}: {
  categories: Category[];
  isCredit: boolean;
  value: number | null;
  onChange: (id: number) => void;
}) {
  const [filter, setFilter] = useState("");
  const usable = categoriesFor(categories, isCredit).filter((c) =>
    c.name.toLowerCase().includes(filter.trim().toLowerCase())
  );
  // Money in: income kinds first, since that's what it usually is.
  const order = isCredit ? ["income", "salary", "spend", "internal"] : KIND_ORDER;
  return (
    <div className="lb-picker">
      <input
        type="text"
        placeholder="Find a category…"
        aria-label="Find a category"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="lb-picker-list" role="radiogroup" aria-label="Category">
        {order.map((kind) => {
          const cats = usable.filter((c) => c.kind === kind);
          if (cats.length === 0) return null;
          return (
            <div key={kind}>
              <div className="lb-picker-kind">
                {kind === "spend" && isCredit ? "Refunds of spending" : KIND_LABEL[kind as CategoryKind]}
              </div>
              <div className="lb-chips">
                {cats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={value === c.id}
                    className={`lb-chip ${value === c.id ? "lb-chip-on" : ""}`}
                    onClick={() => onChange(c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {usable.length === 0 && <p className="lp-muted lp-small">No category matches.</p>}
      </div>
    </div>
  );
}

function PaymentSummary({ p }: { p: Payment }) {
  return (
    <div className="lp-item">
      <div className="lp-item-main">
        <div className="lp-item-title">{p.merchant || p.description}</div>
        <div className="lp-item-meta">
          <span>{shortDate(p.date)}</span>
          {p.merchant && p.merchant !== p.description && <span>{p.description}</span>}
        </div>
      </div>
      <div className={`lp-item-amount ${p.is_credit ? "lp-pos" : ""}`}>
        {p.is_credit ? "+" : ""}
        {money(p.amount)}
      </div>
    </div>
  );
}

type ScopeChoice = { scope: Scope; label: string; hint: string };

function scopeChoices(p: Payment): ScopeChoice[] {
  const who = p.merchant || "this merchant";
  const one: ScopeChoice = {
    scope: "one",
    label: "Just this one",
    hint: `Only this payment. ${who}'s other payments stay as they are.`,
  };
  if (p.is_credit) {
    return [
      one,
      {
        scope: "payer_amount",
        label: `Only when it's ${money(p.amount)}`,
        hint: `Money in from ${who} of exactly ${money(p.amount)}, now and in future.`,
      },
      {
        scope: "future",
        label: "Always for this payer",
        hint: `Money in from ${who} from now on. Earlier ones you confirmed keep their category.`,
      },
      {
        scope: "past_and_future",
        label: "Always, earlier ones too",
        hint: `Every payment in from ${who}. You can untick any to leave alone.`,
      },
    ];
  }
  return [
    one,
    {
      scope: "future",
      label: "This and future",
      hint: `${who}'s usual category from now on. Earlier ones you confirmed keep theirs.`,
    },
    {
      scope: "past_and_future",
      label: "Past and future",
      hint: `Every payment from ${who}, earlier ones too. You can untick any to leave alone.`,
    },
  ];
}

/**
 * Change a payment's category, and say how far it reaches: just this one,
 * this and future, or past and future (with a preview to untick from).
 * Merchants checked every time only get "Just this one".
 */
export default function CorrectionSheet({
  payment,
  categories,
  checkedEveryTime = false,
  onClose,
  onSaved,
}: {
  payment: Payment;
  categories: Category[];
  checkedEveryTime?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [categoryId, setCategoryId] = useState<number | null>(
    payment.category_id ?? payment.suggested_category_id ?? null
  );
  const canWiden = payment.merchant_id != null && !checkedEveryTime;
  const choices = useMemo(
    () => (canWiden ? scopeChoices(payment) : scopeChoices(payment).slice(0, 1)),
    [canWiden, payment]
  );
  const [scope, setScope] = useState<Scope>("one");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [unticked, setUnticked] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a one-off: "you keep choosing different categories, ask every time?"
  const [askHint, setAskHint] = useState(false);
  // "More options…": a rule for this merchant and amount, in the rule editor.
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !ruleDraft && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, ruleDraft]);

  // Wider scopes show what would change before you save.
  const wide = scope === "future" || scope === "past_and_future";
  useEffect(() => {
    setPreview(null);
    setUnticked(new Set());
    setError(null);
    if (!wide || categoryId == null) return;
    let stale = false;
    setPreviewing(true);
    previewLabel(payment.id, categoryId, scope)
      .then((p) => !stale && setPreview(p))
      .catch((e) => !stale && setError((e as Error).message))
      .finally(() => !stale && setPreviewing(false));
    return () => {
      stale = true;
    };
  }, [wide, scope, categoryId, payment.id]);

  const save = async () => {
    if (categoryId == null) return;
    setSaving(true);
    setError(null);
    try {
      const keep = scope === "past_and_future" ? [...unticked] : [];
      const result = await applyLabel(payment.id, categoryId, scope, keep);
      onSaved();
      if (result.suggest_always_review && payment.merchant_id != null) setAskHint(true);
      else onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const askEvery = async () => {
    if (payment.merchant_id == null) return;
    setSaving(true);
    try {
      await askEveryTime(payment.merchant_id);
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const who = payment.merchant || "this merchant";

  if (askHint) {
    return (
      <div className="lp-modal-backdrop" onClick={onClose}>
        <div className="lp-modal" role="dialog" aria-modal="true" aria-label="Ask every time?"
          onClick={(e) => e.stopPropagation()}>
          <h3>Ask about {who} every time?</h3>
          <p className="lp-muted">
            You've given {who}'s payments three or more different categories. If it really
            varies, we can stop guessing and ask you about each payment.
          </p>
          {error && <p className="lp-error">{error}</p>}
          <div className="lp-modal-buttons">
            <button className="lp-btn" onClick={onClose} disabled={saving}>
              No, keep guessing
            </button>
            <button className="lp-btn lp-btn-primary" onClick={askEvery} disabled={saving}>
              Ask every time
            </button>
          </div>
        </div>
      </div>
    );
  }

  const changes = preview?.changes ?? [];
  const keptCount = changes.filter((c) => unticked.has(c.id)).length;
  const changing = changes.length - keptCount;
  const toggle = (id: number) =>
    setUnticked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div
        className="lp-modal lb-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Change category"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Change category</h3>
        <PaymentSummary p={payment} />
        {payment.why && <p className="lp-muted lp-small lb-why">{payment.why}</p>}

        <CategoryPicker
          categories={categories}
          isCredit={payment.is_credit}
          value={categoryId}
          onChange={setCategoryId}
        />

        <fieldset className="lb-scopes">
          <legend className="lb-picker-kind">Which payments?</legend>
          {choices.map((c) => (
            <label key={c.scope} className={`lp-choice lb-scope ${scope === c.scope ? "lp-chosen" : ""}`}>
              <input
                type="radio"
                name="scope"
                checked={scope === c.scope}
                onChange={() => setScope(c.scope)}
              />
              <span>
                {c.label}
                <span className="lb-scope-hint">{c.hint}</span>
              </span>
            </label>
          ))}
          {checkedEveryTime && (
            <p className="lp-muted lp-small">
              {who} is checked every time, so this changes just this payment.
            </p>
          )}
          {payment.merchant_id == null && (
            <p className="lp-muted lp-small">
              We don't know the merchant for this payment yet, so this changes just this one.
            </p>
          )}
        </fieldset>

        {wide && categoryId != null && (
          <div className="lb-preview" aria-live="polite">
            {previewing || !preview ? (
              <p className="lp-muted lp-small">Working out what changes…</p>
            ) : changes.length === 0 ? (
              <p className="lp-muted lp-small">No payments change.</p>
            ) : (
              <>
                <p className="lp-small">
                  {changing} payment{changing === 1 ? "" : "s"} change
                  {keptCount > 0 && <span className="lp-muted"> · {keptCount} left alone</span>}
                </p>
                <div className="lb-preview-list">
                  {changes.map((c) => {
                    const canUntick = scope === "past_and_future" && c.id !== payment.id;
                    return (
                      <label key={c.id} className="lb-preview-row">
                        {scope !== "past_and_future" && <span />}
                        {scope === "past_and_future" && (
                          <input
                            type="checkbox"
                            checked={!unticked.has(c.id)}
                            disabled={!canUntick}
                            onChange={() => toggle(c.id)}
                            aria-label={`Change ${c.description} on ${shortDate(c.date)}`}
                          />
                        )}
                        <span className="lb-preview-date">{shortDate(c.date)}</span>
                        <span className="lb-preview-desc">{c.description}</span>
                        <span className="lb-preview-was">
                          {c.old_category ? `${c.old_category}${c.old_confirmed ? "" : "?"}` : "—"} →{" "}
                          {c.new_category ?? "—"}
                        </span>
                        <span className="lp-item-amount">{money(c.amount)}</span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {payment.merchant_id != null && (
          <div className="lb-more">
            <button
              type="button"
              className="lb-link"
              onClick={() =>
                setRuleDraft({
                  conditions: {
                    merchant_id: payment.merchant_id as number,
                    amount: { op: "eq", value: Number(payment.amount).toFixed(2) },
                    direction: payment.is_credit ? "in" : "out",
                  },
                  actions: categoryId != null ? { category_id: categoryId } : {},
                })
              }
            >
              {checkedEveryTime ? "Repeat payment? Make a rule…" : "More options (a rule)…"}
            </button>
            <Link className="lb-link" to={`/labelling?tab=merchants&merchant=${payment.merchant_id}`}>
              Everything about {who}
            </Link>
          </div>
        )}

        {error && <p className="lp-error">{error}</p>}
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="lp-btn lp-btn-primary"
            onClick={save}
            disabled={saving || categoryId == null || (wide && previewing)}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      {ruleDraft && (
        <div onClick={(e) => e.stopPropagation()}>
          <RuleEditor
            start={ruleDraft}
            categories={categories}
            onClose={() => setRuleDraft(null)}
            onSaved={() => {
              onSaved();
              onClose();
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Pick a category for a whole merchant group in To review. */
export function GroupCategorySheet({
  name,
  count,
  total,
  categories,
  initial,
  onClose,
  onConfirm,
}: {
  name: string;
  count: number;
  total: string | number;
  categories: Category[];
  initial: number | null;
  onClose: () => void;
  onConfirm: (categoryId: number) => Promise<void>;
}) {
  const [categoryId, setCategoryId] = useState<number | null>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async () => {
    if (categoryId == null) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(categoryId);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal lb-sheet" role="dialog" aria-modal="true" aria-label={`Category for ${name}`}
        onClick={(e) => e.stopPropagation()}>
        <h3>{name}</h3>
        <p className="lp-muted lp-small">
          {count} payment{count === 1 ? "" : "s"} · {money(total)}. The category you choose becomes{" "}
          {name}'s usual one, for these payments and future ones.
        </p>
        <CategoryPicker categories={categories} isCredit={false} value={categoryId} onChange={setCategoryId} />
        {error && <p className="lp-error">{error}</p>}
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="lp-btn lp-btn-primary" onClick={save} disabled={saving || categoryId == null}>
            {saving ? "Saving…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
