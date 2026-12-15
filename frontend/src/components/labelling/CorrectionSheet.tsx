import { useEffect, useMemo, useRef, useState } from "react";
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
import { shortDate } from "../../api/pots";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { PotKey, usePotOrder } from "../../ui/ink";
import { Fig } from "../../ui/money";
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

/** A category's pot, as its place in the pot order and its name. */
export function useCategoryPots() {
  const pots = usePotOrder();
  return useMemo(() => {
    const at = new Map(pots.map((p, i) => [p.id, i]));
    return {
      pots,
      index: (c: Category | undefined | null) => (c?.pot_id != null ? at.get(c.pot_id) ?? -1 : -1),
      name: (c: Category | undefined | null) => (c?.pot_id != null ? pots.find((p) => p.id === c.pot_id)?.name ?? null : null),
    };
  }, [pots]);
}

/**
 * Categories to choose from: type to narrow, each with its pot's key and name, grouped by kind.
 * Arrow keys move from the search into the list and along it.
 */
export function CategoryPicker({
  categories,
  isCredit,
  value,
  onChange,
  autoFocus,
}: {
  categories: Category[];
  isCredit: boolean;
  value: number | null;
  onChange: (id: number) => void;
  autoFocus?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const potOf = useCategoryPots();
  const usable = categoriesFor(categories, isCredit).filter((c) =>
    c.name.toLowerCase().includes(filter.trim().toLowerCase())
  );
  // Money in: income kinds first, since that's what it usually is.
  const order = isCredit ? ["income", "salary", "spend", "internal"] : KIND_ORDER;
  const rows = () => [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[role=radio]") ?? [])];
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? Math.min(at + 1, all.length - 1) : at - 1;
    if (next < 0) listRef.current?.parentElement?.querySelector<HTMLInputElement>("input")?.focus();
    else all[next]?.focus();
  };
  return (
    <div className="picker">
      <div className="field-ic">
        <Icon name="search" />
        <input
          className="input"
          type="text"
          placeholder="Find a category"
          aria-label="Find a category"
          value={filter}
          // not on a phone: the keyboard would cover the list
          autoFocus={autoFocus && !window.matchMedia("(max-width: 700px)").matches}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              rows()[0]?.focus();
            }
            if (e.key === "Enter" && usable.length > 0) {
              e.preventDefault();
              onChange(usable.find((c) => c.kind === order.find((k) => usable.some((u) => u.kind === k)))!.id);
            }
          }}
        />
      </div>
      <div className="picker-list" ref={listRef} role="radiogroup" aria-label="Category" onKeyDown={onListKey}>
        {order.map((kind) => {
          const cats = usable.filter((c) => c.kind === kind);
          if (cats.length === 0) return null;
          return (
            <div key={kind}>
              <div className="lbl picker-kind">{kind === "spend" && isCredit ? "Refunds of spending" : KIND_LABEL[kind as CategoryKind]}</div>
              {cats.map((c) => (
                <button key={c.id} type="button" role="radio" aria-checked={value === c.id} className="picker-row" onClick={() => onChange(c.id)}>
                  <span className="cat">
                    <PotKey index={potOf.index(c)} />
                    {c.name}
                  </span>
                  <span className="faint small">{potOf.name(c) ?? (kind === "spend" ? "No pot" : "")}</span>
                  {value === c.id && <Icon name="check" />}
                </button>
              ))}
            </div>
          );
        })}
        {usable.length === 0 && <p className="note" style={{ padding: "10px 2px" }}>No category matches.</p>}
      </div>
    </div>
  );
}

function PaymentSummary({ p }: { p: Payment }) {
  return (
    <div className="pay-sum">
      <div style={{ minWidth: 0 }}>
        <b className="bod" style={{ fontSize: 22, fontWeight: 500 }}>{p.merchant || p.description}</b>
        <div className="micro">
          {shortDate(p.date)}
          {p.merchant && p.merchant !== p.description && <> · {p.description}</>}
        </div>
      </div>
      <Fig value={Number(p.amount)} plus={p.is_credit} className={p.is_credit ? "in" : ""} style={{ fontSize: 26, whiteSpace: "nowrap" }} />
    </div>
  );
}

type ScopeChoice = { scope: Scope; label: string; hint: string };

function scopeChoices(p: Payment, gbp: (v: string | number) => string): ScopeChoice[] {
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
        label: `Only when it's ${gbp(p.amount)}`,
        hint: `Money in from ${who} of exactly ${gbp(p.amount)}, now and in future.`,
      },
      {
        scope: "future",
        label: `Always for ${p.merchant || "this payer"}`,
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

const pounds = (v: string | number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Math.abs(Number(v)));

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
  actions,
}: {
  payment: Payment;
  categories: Category[];
  checkedEveryTime?: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** More buttons for the footer's left side (Transactions: merchant details, delete). */
  actions?: React.ReactNode;
}) {
  const [categoryId, setCategoryId] = useState<number | null>(
    payment.category_id ?? payment.suggested_category_id ?? null
  );
  const canWiden = payment.merchant_id != null && !checkedEveryTime;
  const choices = useMemo(
    () => (canWiden ? scopeChoices(payment, pounds) : scopeChoices(payment, pounds).slice(0, 1)),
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
      <Dialog
        title={`Ask about ${who} every time?`}
        onClose={onClose}
        foot={
          <>
            <button className="btn" onClick={onClose} disabled={saving}>
              No, keep guessing
            </button>
            <button className="btn pri" onClick={askEvery} disabled={saving}>
              Ask every time
            </button>
          </>
        }
      >
        <p className="muted">
          You've given {who}'s payments three or more different categories. If it really varies, we can stop
          guessing and ask you about each payment.
        </p>
        {error && <p className="err">{error}</p>}
      </Dialog>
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

  if (ruleDraft) {
    return (
      <RuleEditor
        start={ruleDraft}
        categories={categories}
        onClose={() => setRuleDraft(null)}
        onSaved={() => {
          onSaved();
          onClose();
        }}
      />
    );
  }

  return (
    <Dialog
      title="Change category"
      onClose={onClose}
      wide
      foot={
        <>
          {(payment.merchant_id != null || actions) && (
            <div className="left">
              {actions}
              {payment.merchant_id != null && (
              <button
                type="button"
                className="linkish"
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
                {checkedEveryTime ? "Repeat payment? Make a rule" : "More options (a rule)"}
              </button>
              )}
            </div>
          )}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={save} disabled={saving || categoryId == null || (wide && previewing)}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <PaymentSummary p={payment} />
      {payment.why && <p className="note" style={{ margin: "6px 0 0" }}>{payment.why}</p>}

      <div className="correct-grid">
        <div>
          <span className="lbl">Category</span>
          <CategoryPicker categories={categories} isCredit={payment.is_credit} value={categoryId} onChange={setCategoryId} autoFocus />
        </div>
        <fieldset className="scopes">
          <legend className="lbl">Which payments</legend>
          {choices.map((c) => (
            <label key={c.scope} className="opt">
              <input type="radio" className="radio" name="scope" checked={scope === c.scope} onChange={() => setScope(c.scope)} />
              <span>
                {c.label}
                <small>{c.hint}</small>
              </span>
            </label>
          ))}
          {checkedEveryTime && <p className="note">{who} is checked every time, so this changes just this payment.</p>}
          {payment.merchant_id == null && (
            <p className="note">We don't know the merchant for this payment yet, so this changes just this one.</p>
          )}
          {payment.merchant_id != null && (
            <Link className="linkish small" to={`/labelling?tab=merchants&merchant=${payment.merchant_id}`}>
              Everything about {who}
            </Link>
          )}
        </fieldset>
      </div>

      {wide && categoryId != null && (
        <div className="preview" aria-live="polite">
          {previewing || !preview ? (
            <p className="note">Working out what changes…</p>
          ) : changes.length === 0 ? (
            <p className="note">No payments change.</p>
          ) : (
            <>
              <p className="small" style={{ margin: "0 0 6px" }}>
                <b>
                  {changing} payment{changing === 1 ? "" : "s"} change
                </b>
                {keptCount > 0 && <span className="faint"> · {keptCount} left alone</span>}
              </p>
              <div className="preview-list">
                <table className="t compact">
                  <tbody>
                    {changes.map((c) => {
                      const canUntick = scope === "past_and_future" && c.id !== payment.id;
                      return (
                        <tr key={c.id} className={unticked.has(c.id) ? "kept" : ""}>
                          {scope === "past_and_future" && (
                            <td style={{ width: 30 }}>
                              <input
                                type="checkbox"
                                className="check"
                                checked={!unticked.has(c.id)}
                                disabled={!canUntick}
                                onChange={() => toggle(c.id)}
                                aria-label={`Change ${c.description} on ${shortDate(c.date)}`}
                              />
                            </td>
                          )}
                          <td className="faint" style={{ whiteSpace: "nowrap" }}>{shortDate(c.date)}</td>
                          <td className="micro">{c.description}</td>
                          <td className="small">
                            <s className="faint">{c.old_category ? `${c.old_category}${c.old_confirmed ? "" : "?"}` : "None"}</s>{" "}
                            {c.new_category ?? "None"}
                          </td>
                          <td className="r">
                            <Fig value={Number(c.amount)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {error && <p className="err">{error}</p>}
    </Dialog>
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
    <Dialog
      title={name}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={save} disabled={saving || categoryId == null}>
            {saving ? "Saving…" : "Confirm"}
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        {count} payment{count === 1 ? "" : "s"} · {pounds(total)}. Also applies to future {name} payments.
      </p>
      <CategoryPicker categories={categories} isCredit={false} value={categoryId} onChange={setCategoryId} autoFocus />
      {error && <p className="err">{error}</p>}
    </Dialog>
  );
}
