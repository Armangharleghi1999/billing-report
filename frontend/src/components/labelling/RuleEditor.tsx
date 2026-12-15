import { useEffect, useMemo, useState } from "react";
import {
  fetchMerchants,
  fetchOptions,
  KIND_LABEL,
  previewRule,
  saveRule,
  type AmountOp,
  type Category,
  type CategoryKind,
  type MerchantSummary,
  type Options,
  type RuleActions,
  type RuleConditions,
  type RuleDraft,
  type RulePreview,
  type RuleText,
} from "../../api/labelling";
import { shortDate } from "../../api/pots";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { gbp } from "../../ui/money";

// Loaded once per page: every merchant and payee, for the "who" picker.
let merchantsPromise: Promise<MerchantSummary[]> | null = null;
export function loadMerchants(refresh = false): Promise<MerchantSummary[]> {
  if (!merchantsPromise || refresh) merchantsPromise = fetchMerchants();
  merchantsPromise.catch(() => (merchantsPromise = null));
  return merchantsPromise;
}

type Then = "category" | "pot" | "category_pot" | "split";
type Part = { id: number | null; percent: string };

const KIND_ORDER: CategoryKind[] = ["spend", "income", "salary", "internal"];

/** A category <select>, grouped by kind. Income kinds only for money in. */
export function CategorySelect({
  categories,
  value,
  onChange,
  allowIncome,
  label,
}: {
  categories: Category[];
  value: number | null;
  onChange: (id: number | null) => void;
  allowIncome: boolean;
  label: string;
}) {
  return (
    <select className="select" aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Choose a category</option>
      {KIND_ORDER.filter((k) => allowIncome || (k !== "income" && k !== "salary")).map((kind) => {
        const cats = categories.filter((c) => c.kind === kind && (!c.hidden || c.id === value));
        if (cats.length === 0) return null;
        return (
          <optgroup key={kind} label={KIND_LABEL[kind]}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

/** Search every merchant and payee; shows the chosen one with a Change button. */
export function MerchantPicker({
  value,
  onChange,
  exclude = [],
  payees,
  placeholder = "Search merchants and people",
}: {
  value: number | null;
  onChange: (m: MerchantSummary | null) => void;
  exclude?: number[];
  payees?: boolean; // only people (true), only businesses (false), or both
  placeholder?: string;
}) {
  const [all, setAll] = useState<MerchantSummary[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(value == null);
  useEffect(() => {
    loadMerchants().then(setAll).catch(() => setAll([]));
  }, []);
  const chosen = all.find((m) => m.id === value);
  const q = query.trim().toLowerCase();
  const results = all
    .filter((m) => !exclude.includes(m.id) && (payees == null || m.is_payee === payees))
    .filter((m) => !q || m.name.toLowerCase().includes(q))
    .slice(0, 12);

  if (!open && chosen) {
    return (
      <div className="re-chosen">
        <b>{chosen.name}</b>
        {chosen.is_payee && <span className="tag">Person</span>}
        <span className="grow" />
        <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="re-search">
      <span className="field-ic">
        <Icon name="search" />
        <input
          className="input"
          type="text"
          aria-label="Merchant or person"
          placeholder={placeholder}
          value={query}
          autoFocus={value == null && !window.matchMedia("(max-width: 700px)").matches}
          onChange={(e) => setQuery(e.target.value)}
        />
      </span>
      <div className="re-results" role="listbox" aria-label="Matches">
        {results.map((m) => (
          <button
            type="button"
            key={m.id}
            role="option"
            aria-selected={m.id === value}
            className="re-result"
            onClick={() => {
              onChange(m);
              setOpen(false);
              setQuery("");
            }}
          >
            <span>
              {m.name}
              {m.is_payee && <span className="tag">Person</span>}
            </span>
            <span className="faint small">
              {m.payments} payment{m.payments === 1 ? "" : "s"}
              {m.out_category ? ` · ${m.out_category}` : ""}
            </span>
          </button>
        ))}
        {results.length === 0 && <p className="faint small" style={{ padding: "8px 12px", margin: 0 }}>No match.</p>}
      </div>
    </div>
  );
}

function thenOf(a: RuleActions): Then {
  if (a.split?.length) return "split";
  if (a.category_id && a.pot_id) return "category_pot";
  if (a.pot_id) return "pot";
  return "category";
}

/**
 * The rule editor: "When <who, amount, account, direction> then <category,
 * pot or split>", with the past payments it would match and a warning for
 * each rule it overlaps. A dialog by default; `inline` puts it in a panel
 * beside the rules list.
 */
export default function RuleEditor({
  rule,
  start,
  categories,
  onClose,
  onSaved,
  inline,
  onDelete,
  onToggle,
}: {
  rule?: RuleText | null; // editing a saved rule
  start?: RuleDraft; // a new rule, filled in (e.g. from a payment)
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  inline?: boolean;
  onDelete?: () => void;
  onToggle?: () => void;
}) {
  const init = rule ?? start ?? { conditions: {}, actions: {} };
  const c0 = init.conditions;
  const a0 = init.actions;
  const [merchantId, setMerchantId] = useState<number | null>(c0.merchant_id ?? null);
  const [advanced, setAdvanced] = useState(!!(c0.text?.value || c0.pin));
  const [textOp, setTextOp] = useState<"contains" | "regex">(c0.text?.op ?? "contains");
  const [textValue, setTextValue] = useState(c0.text?.value ?? "");
  const [amountOp, setAmountOp] = useState<AmountOp | "">(c0.amount?.op ?? "");
  const [amount, setAmount] = useState(c0.amount?.value ?? "");
  const [amount2, setAmount2] = useState(c0.amount?.value2 ?? "");
  const [accounts, setAccounts] = useState<string[]>(c0.accounts ?? []);
  const [direction, setDirection] = useState<"out" | "in" | "either">(c0.direction ?? "either");
  const [pin, setPin] = useState(!!c0.pin);
  const [then, setThen] = useState<Then>(thenOf(a0));
  const [categoryId, setCategoryId] = useState<number | null>(a0.category_id ?? null);
  const [potId, setPotId] = useState<number | null>(a0.pot_id ?? null);
  const [splitBy, setSplitBy] = useState<"category" | "pot">(a0.split?.some((p) => p.pot_id) ? "pot" : "category");
  const [parts, setParts] = useState<Part[]>(
    a0.split?.length
      ? a0.split.map((p) => ({ id: (p.category_id ?? p.pot_id) as number, percent: String(p.percent) }))
      : [
          { id: null, percent: "50" },
          { id: null, percent: "50" },
        ]
  );
  const [note, setNote] = useState(rule?.note ?? "");
  const [options, setOptions] = useState<Options | null>(null);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    fetchOptions().then(setOptions).catch(() => setOptions({ accounts: [], pots: [] }));
  }, []);

  const draft = useMemo((): RuleDraft => {
    const conditions: RuleConditions = {};
    if (merchantId) conditions.merchant_id = merchantId;
    if (advanced && textValue.trim()) conditions.text = { op: textOp, value: textValue.trim() };
    if (amountOp) {
      conditions.amount = { op: amountOp, value: amount };
      if (amountOp === "between") conditions.amount.value2 = amount2;
    }
    if (accounts.length) conditions.accounts = accounts;
    if (direction !== "either") conditions.direction = direction;
    if (advanced && pin) conditions.pin = true;
    const actions: RuleActions = {};
    if (then === "category" || then === "category_pot") {
      if (categoryId) actions.category_id = categoryId;
    }
    if (then === "pot" || then === "category_pot") {
      if (potId) actions.pot_id = potId;
    }
    if (then === "split") {
      actions.split = parts.map((p) => ({
        ...(splitBy === "category" ? { category_id: p.id ?? undefined } : { pot_id: p.id ?? undefined }),
        percent: Number(p.percent || 0),
      }));
    }
    return { conditions, actions, note: note.trim() || null };
  }, [merchantId, advanced, textOp, textValue, amountOp, amount, amount2, accounts, direction, pin, then, categoryId, potId, splitBy, parts, note]);

  // What's missing, before asking the server.
  const missing = useMemo(() => {
    const c = draft.conditions;
    if (!c.merchant_id && !c.text) return "Choose a merchant or person (or, under More conditions, a description).";
    if (c.amount && (c.amount.value === "" || (c.amount.op === "between" && !c.amount.value2))) return "Fill in the amount.";
    if (then === "split") {
      if (parts.some((p) => !p.id)) return `Choose a ${splitBy} for each part.`;
      const total = parts.reduce((s, p) => s + Number(p.percent || 0), 0);
      if (total !== 100) return `The parts add up to ${total}%, not 100%.`;
    } else if ((then !== "pot" && !draft.actions.category_id) || (then !== "category" && !draft.actions.pot_id)) {
      return then === "pot" ? "Choose the pot." : "Choose the category.";
    }
    return null;
  }, [draft, then, parts, splitBy]);

  const key = JSON.stringify([draft.conditions, draft.actions]);
  useEffect(() => {
    setPreview(null);
    setProblem(null);
    if (missing) return;
    let stale = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      previewRule(draft, rule?.id)
        .then((p) => !stale && setPreview(p))
        .catch((e) => !stale && setProblem((e as Error).message))
        .finally(() => !stale && setChecking(false));
    }, 350);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // the draft is keyed by its JSON
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, missing]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveRule(draft, rule?.id);
      loadMerchants(true);
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const pots = options?.pots ?? [];
  const splitChoices = splitBy === "category" ? categories.filter((c) => !c.hidden).map((c) => ({ id: c.id, name: c.name })) : pots;
  const allowIncome = direction !== "out";
  const title = rule ? "Edit rule" : "New rule";
  const splitTotal = parts.reduce((s, p) => s + Number(p.percent || 0), 0);

  const body = (
    <div className="re">
      <div className="field">
        <span className="lbl">Payer or merchant</span>
        <MerchantPicker value={merchantId} onChange={(m) => setMerchantId(m?.id ?? null)} />
        {merchantId != null && (
          <button type="button" className="linkish small" style={{ marginTop: 6 }} onClick={() => setMerchantId(null)}>
            Any merchant: match a description instead
          </button>
        )}
      </div>

      <div className="re-two">
        <label className="field">
          <span className="lbl">In or out</span>
          <select className="select" value={direction} onChange={(e) => setDirection(e.target.value as "out" | "in" | "either")}>
            <option value="either">Either way</option>
            <option value="out">Out</option>
            <option value="in">In</option>
          </select>
        </label>
        <label className="field">
          <span className="lbl">Amount</span>
          <select className="select" value={amountOp} onChange={(e) => setAmountOp(e.target.value as AmountOp | "")}>
            <option value="">Any amount</option>
            <option value="eq">Exactly</option>
            <option value="gt">Over</option>
            <option value="lt">Under</option>
            <option value="between">Between</option>
          </select>
        </label>
      </div>
      {amountOp && (
        <div className="re-two">
          <span className="money-in">
            <span aria-hidden="true">£</span>
            <input className="input" type="number" min="0" step="0.01" inputMode="decimal" aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </span>
          {amountOp === "between" && (
            <span className="money-in">
              <span aria-hidden="true">£</span>
              <input className="input" type="number" min="0" step="0.01" inputMode="decimal" aria-label="Second amount" value={amount2} onChange={(e) => setAmount2(e.target.value)} />
            </span>
          )}
        </div>
      )}

      {options && options.accounts.length > 0 && (
        <fieldset className="field re-accounts">
          <legend className="lbl">On {accounts.length === 0 ? "any account" : "these accounts"}</legend>
          {options.accounts.map((a) => (
            <label key={a.key} className="opt center">
              <input
                type="checkbox"
                className="check"
                checked={accounts.includes(a.key)}
                onChange={(e) => setAccounts((s) => (e.target.checked ? [...s, a.key] : s.filter((k) => k !== a.key)))}
              />
              {a.name}
            </label>
          ))}
        </fieldset>
      )}

      <button type="button" className="btn sm ghost re-more" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}>
        <Icon name={advanced ? "up" : "down"} />
        More conditions
      </button>
      {advanced && (
        <div className="re-advanced">
          <div className="re-two">
            <label className="field">
              <span className="lbl">Description</span>
              <select className="select" value={textOp} onChange={(e) => setTextOp(e.target.value as "contains" | "regex")}>
                <option value="contains">Contains</option>
                <option value="regex">Matches the pattern</option>
              </select>
            </label>
            <label className="field">
              <span className="lbl">Text</span>
              <input className="input" type="text" value={textValue} placeholder={textOp === "regex" ? "e.g. RENT|BILLS" : "e.g. RENT"} onChange={(e) => setTextValue(e.target.value)} />
            </label>
          </div>
          <label className="opt">
            <input type="checkbox" className="check" checked={pin} onChange={(e) => setPin(e.target.checked)} />
            <span>
              Pin above other rules
              <small>Only when a more specific rule gets it wrong.</small>
            </span>
          </label>
        </div>
      )}

      <div className="field re-then">
        <span className="lbl">Goes to</span>
        <div className="seg sm fill" role="radiogroup" aria-label="What the rule sets">
          {(
            [
              ["category", "Category"],
              ["pot", "Pot"],
              ["category_pot", "Both"],
              ["split", "Split"],
            ] as const
          ).map(([t, label]) => (
            <button type="button" key={t} role="radio" aria-checked={then === t} onClick={() => setThen(t)}>
              {label}
            </button>
          ))}
        </div>
        {(then === "category" || then === "category_pot") && (
          <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} allowIncome={allowIncome} label="Category" />
        )}
        {(then === "pot" || then === "category_pot") && (
          <select className="select" aria-label="Pot" value={potId ?? ""} onChange={(e) => setPotId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Choose a pot</option>
            {pots.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {then === "split" && (
          <div className="re-split">
            <div className="seg sm" role="radiogroup" aria-label="Split by">
              {(["category", "pot"] as const).map((b) => (
                <button
                  type="button"
                  key={b}
                  role="radio"
                  aria-checked={splitBy === b}
                  onClick={() => {
                    if (b === splitBy) return;
                    setSplitBy(b);
                    setParts((ps) => ps.map((p) => ({ ...p, id: null })));
                  }}
                >
                  By {b}
                </button>
              ))}
            </div>
            {parts.map((p, i) => (
              <div className="re-part" key={i}>
                <select
                  className="select"
                  aria-label={`Part ${i + 1}`}
                  value={p.id ?? ""}
                  onChange={(e) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, id: e.target.value ? Number(e.target.value) : null } : x)))}
                >
                  <option value="">Choose a {splitBy}</option>
                  {splitChoices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <span className="pct-in">
                  <input
                    className="input"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    inputMode="numeric"
                    aria-label={`Percent for part ${i + 1}`}
                    value={p.percent}
                    onChange={(e) => setParts((ps) => ps.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)))}
                  />
                  <span aria-hidden="true">%</span>
                </span>
                <button type="button" className="btn sm ghost icon" aria-label={`Remove part ${i + 1}`} disabled={parts.length <= 2} onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}>
                  <Icon name="x" />
                </button>
              </div>
            ))}
            <div className="row-flex">
              <button type="button" className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={() => setParts((ps) => [...ps, { id: null, percent: "" }])}>
                <Icon name="plus" />
                Add a part
              </button>
              <span className="grow" />
              <span className={`small ${splitTotal === 100 ? "faint" : "neg"}`}>{splitTotal}% of 100%</span>
            </div>
            {splitBy === "category" && <p className="note" style={{ margin: 0 }}>A payment split by category shows as its biggest part.</p>}
          </div>
        )}
      </div>

      <label className="field">
        <span className="lbl">Note</span>
        <input className="input" type="text" placeholder="Optional, e.g. rent share" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>

      <RulePreviewPanel preview={preview} missing={missing} problem={problem} checking={checking} />
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </div>
  );

  const foot = (
    <>
      {rule && (onDelete || onToggle) && (
        <div className="left">
          {confirmDelete ? (
            <>
              <span className="small">Delete it?</span>
              <button className="btn sm" onClick={() => setConfirmDelete(false)}>
                No
              </button>
              <button className="btn sm danger" onClick={onDelete}>
                Yes, delete
              </button>
            </>
          ) : (
            <>
              {onDelete && (
                <button className="btn sm danger" onClick={() => setConfirmDelete(true)}>
                  <Icon name="trash" />
                  Delete
                </button>
              )}
              {onToggle && (
                <button className="btn sm ghost" onClick={onToggle}>
                  {rule.enabled ? "Switch off" : "Switch on"}
                </button>
              )}
            </>
          )}
        </div>
      )}
      <button className="btn sm" onClick={onClose}>
        Cancel
      </button>
      <button className="btn sm pri" onClick={save} disabled={saving || !preview || checking}>
        {saving ? "Saving…" : rule ? "Save rule" : "Add rule"}
      </button>
    </>
  );

  if (inline) {
    return (
      <section className="panel re-panel" aria-label={title}>
        <div className="ph">
          <h2>{title}</h2>
          <span className="grow" />
          {rule && !rule.enabled && <span className="tag">Off</span>}
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="pb">{body}</div>
        <div className="dialog-foot">{foot}</div>
      </section>
    );
  }
  return (
    <Dialog title={title} onClose={onClose} foot={foot}>
      {body}
    </Dialog>
  );
}

const DECIDED: Record<string, string> = {
  manual: "set by hand",
  transfer: "between your accounts",
  other_rule: "another rule",
};

function RulePreviewPanel({ preview, missing, problem, checking }: { preview: RulePreview | null; missing: string | null; problem: string | null; checking: boolean }) {
  if (missing) return <p className="note re-preview">{missing}</p>;
  if (problem) return <p className="err re-preview">{problem}</p>;
  if (!preview || checking) return <p className="note re-preview">Checking your past payments…</p>;
  const p = preview;
  return (
    <div className="re-preview" aria-live="polite">
      <p className="re-sentence">{p.text}</p>
      <div className="re-count">
        <span className="fig">{p.matches}</span>
        <div className="small">
          <b>past payment{p.matches === 1 ? " matches" : "s match"}</b>
          <div className="faint">{p.matches === 0 ? "It will apply to new ones." : `It would decide ${p.follows}, ${gbp(Number(p.total))} in all.`}</div>
        </div>
      </div>
      {p.stops > 0 && (
        <p className="small neg">
          {p.stops} payment{p.stops === 1 ? "" : "s"} it decides now won't follow it any more.
        </p>
      )}
      {p.overlaps.map((o) => (
        <p key={o.rule_id} className={`small ${o.this_wins ? "muted" : "neg"}`}>
          {o.this_wins
            ? `On ${o.payments} payment${o.payments === 1 ? "" : "s"} this rule takes over from “${o.text}”.`
            : `On ${o.payments} payment${o.payments === 1 ? "" : "s"} “${o.text}” still wins, because it's more specific (or pinned).`}
        </p>
      ))}
      {p.items.length > 0 && (
        <div className="re-items">
          <table className="t compact">
            <tbody>
              {p.items.map((i) => (
                <tr key={i.id}>
                  <td className="nowrap faint">{shortDate(i.date)}</td>
                  <td>
                    <div className="re-desc">{i.description}</div>
                    <div className="faint small">
                      {i.decided_by === "rule"
                        ? `${i.category ? `${i.category}${i.confirmed ? "" : "?"}` : "Nothing yet"} → ${p.category ?? "this rule"}`
                        : `Stays: ${DECIDED[i.decided_by]}`}
                    </div>
                  </td>
                  <td className={`r nowrap ${i.is_credit ? "in" : ""}`}>
                    {i.is_credit ? "+" : ""}
                    {gbp(Number(i.amount))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.matches > p.items.length && <p className="note">…and {p.matches - p.items.length} more.</p>}
        </div>
      )}
    </div>
  );
}
