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
import { money, shortDate } from "../../api/pots";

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
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Choose a category…</option>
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

/** Search every merchant and payee; shows the chosen one with a Change link. */
export function MerchantPicker({
  value,
  onChange,
  exclude = [],
  payees,
  placeholder = "Search merchants and people…",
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
        <span>
          {chosen.name}
          {chosen.is_payee && <span className="lp-tag">person</span>}
        </span>
        <button type="button" className="lb-link" onClick={() => setOpen(true)}>
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="re-search">
      <input
        type="text"
        aria-label="Merchant or person"
        placeholder={placeholder}
        value={query}
        autoFocus={value == null}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="re-results" role="listbox">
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
              {m.is_payee && <span className="lp-tag">person</span>}
            </span>
            <span className="lp-muted lp-small">
              {m.payments} payment{m.payments === 1 ? "" : "s"}
              {m.out_category ? ` · ${m.out_category}` : ""}
            </span>
          </button>
        ))}
        {results.length === 0 && <p className="lp-muted lp-small lp-pad">No match.</p>}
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
 * pot or split>", with a live list of past payments it would match and a
 * warning for each rule it overlaps.
 */
export default function RuleEditor({
  rule,
  start,
  categories,
  onClose,
  onSaved,
}: {
  rule?: RuleText | null; // editing a saved rule
  start?: RuleDraft; // a new rule, filled in (e.g. from a payment)
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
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
  const [splitBy, setSplitBy] = useState<"category" | "pot">(
    a0.split?.some((p) => p.pot_id) ? "pot" : "category"
  );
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

  useEffect(() => {
    fetchOptions().then(setOptions).catch(() => setOptions({ accounts: [], pots: [] }));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
  }, [merchantId, advanced, textOp, textValue, amountOp, amount, amount2, accounts, direction, pin,
      then, categoryId, potId, splitBy, parts, note]);

  // What's missing, before asking the server.
  const missing = useMemo(() => {
    const c = draft.conditions;
    if (!c.merchant_id && !c.text) return "Choose a merchant or person (or, under Advanced, a description).";
    if (c.amount && (c.amount.value === "" || (c.amount.op === "between" && !c.amount.value2)))
      return "Fill in the amount.";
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
  const splitChoices = splitBy === "category"
    ? categories.filter((c) => !c.hidden).map((c) => ({ id: c.id, name: c.name }))
    : pots;
  const allowIncome = direction !== "out";

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal re-modal" role="dialog" aria-modal="true"
        aria-label={rule ? "Edit rule" : "New rule"} onClick={(e) => e.stopPropagation()}>
        <h3>{rule ? "Edit rule" : "New rule"}</h3>

        <section className="re-block">
          <div className="re-label">When</div>
          <MerchantPicker value={merchantId} onChange={(m) => setMerchantId(m?.id ?? null)} />
          {merchantId != null && (
            <button type="button" className="lb-link re-clear" onClick={() => setMerchantId(null)}>
              Any merchant (use a description instead)
            </button>
          )}

          <div className="re-row">
            <span className="re-sub">and the amount</span>
            <select aria-label="Amount" value={amountOp} onChange={(e) => setAmountOp(e.target.value as AmountOp | "")}>
              <option value="">is anything</option>
              <option value="eq">is exactly</option>
              <option value="gt">is over</option>
              <option value="lt">is under</option>
              <option value="between">is between</option>
            </select>
            {amountOp && (
              <label className="re-money">
                £<input type="number" min="0" step="0.01" aria-label="Amount" value={amount}
                  onChange={(e) => setAmount(e.target.value)} />
              </label>
            )}
            {amountOp === "between" && (
              <label className="re-money">
                and £<input type="number" min="0" step="0.01" aria-label="Second amount" value={amount2}
                  onChange={(e) => setAmount2(e.target.value)} />
              </label>
            )}
          </div>

          <div className="re-row">
            <span className="re-sub">and the money is</span>
            <div className="lp-segmented re-seg" role="radiogroup" aria-label="Direction">
              {(["either", "out", "in"] as const).map((d) => (
                <button type="button" key={d} role="radio" aria-checked={direction === d}
                  className={direction === d ? "lp-seg-on" : ""} onClick={() => setDirection(d)}>
                  {d === "either" ? "Either way" : d === "out" ? "Going out" : "Coming in"}
                </button>
              ))}
            </div>
          </div>

          {options && options.accounts.length > 0 && (
            <div className="re-row re-accounts">
              <span className="re-sub">on {accounts.length === 0 ? "any account" : ""}</span>
              <div className="re-acc-list">
                {options.accounts.map((a) => (
                  <label key={a.key} className="re-check">
                    <input type="checkbox" checked={accounts.includes(a.key)}
                      onChange={(e) => setAccounts((s) => e.target.checked ? [...s, a.key] : s.filter((k) => k !== a.key))} />
                    {a.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          <button type="button" className="lb-link re-adv" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}>
            {advanced ? "▾" : "▸"} Advanced
          </button>
          {advanced && (
            <div className="re-advanced">
              <div className="re-row">
                <span className="re-sub">and the description</span>
                <select aria-label="Description test" value={textOp} onChange={(e) => setTextOp(e.target.value as "contains" | "regex")}>
                  <option value="contains">contains</option>
                  <option value="regex">matches the pattern</option>
                </select>
                <input type="text" aria-label="Description text" value={textValue}
                  placeholder={textOp === "regex" ? "e.g. RENT|BILLS" : "e.g. RENT"}
                  onChange={(e) => setTextValue(e.target.value)} />
              </div>
              <label className="re-check">
                <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} />
                Pin above other rules (only when a more specific rule gets it wrong)
              </label>
            </div>
          )}
        </section>

        <section className="re-block">
          <div className="re-label">Then</div>
          <div className="lp-segmented re-seg re-seg-4" role="radiogroup" aria-label="What the rule sets">
            {([["category", "Category"], ["pot", "Pot"], ["category_pot", "Both"], ["split", "Split"]] as const).map(
              ([t, label]) => (
                <button type="button" key={t} role="radio" aria-checked={then === t}
                  className={then === t ? "lp-seg-on" : ""} onClick={() => setThen(t)}>
                  {label}
                </button>
              )
            )}
          </div>
          {(then === "category" || then === "category_pot") && (
            <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId}
              allowIncome={allowIncome} label="Category" />
          )}
          {(then === "pot" || then === "category_pot") && (
            <select aria-label="Pot" value={potId ?? ""} onChange={(e) => setPotId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Choose a pot…</option>
              {pots.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {then === "split" && (
            <div className="lp-split">
              <div className="re-row">
                <span className="re-sub">Split by</span>
                <select aria-label="Split by" value={splitBy} onChange={(e) => {
                  setSplitBy(e.target.value as "category" | "pot");
                  setParts((ps) => ps.map((p) => ({ ...p, id: null })));
                }}>
                  <option value="category">category (each part goes to its category's pot)</option>
                  <option value="pot">pot</option>
                </select>
              </div>
              {parts.map((p, i) => (
                <div className="lp-split-row" key={i}>
                  <select aria-label={`Part ${i + 1}`} value={p.id ?? ""}
                    onChange={(e) => setParts((ps) => ps.map((x, j) => j === i ? { ...x, id: e.target.value ? Number(e.target.value) : null } : x))}>
                    <option value="">Choose…</option>
                    {splitChoices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span />
                  <label className="re-money">
                    <input type="number" min="1" max="100" step="1" aria-label={`Percent for part ${i + 1}`}
                      value={p.percent} onChange={(e) => setParts((ps) => ps.map((x, j) => j === i ? { ...x, percent: e.target.value } : x))} />
                    %
                  </label>
                  <button type="button" className="lp-btn lp-btn-icon" aria-label={`Remove part ${i + 1}`}
                    disabled={parts.length <= 2} onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </div>
              ))}
              <div className="lp-split-foot">
                <button type="button" className="lp-btn" onClick={() => setParts((ps) => [...ps, { id: null, percent: "" }])}>
                  + Add a part
                </button>
                <span className="lp-muted">A payment split by category shows as its biggest part.</span>
              </div>
            </div>
          )}
          <input type="text" className="re-note" aria-label="Note" placeholder="Note (optional), e.g. rent share"
            value={note} onChange={(e) => setNote(e.target.value)} />
        </section>

        <RulePreviewPanel preview={preview} missing={missing} problem={problem} checking={checking} />

        {error && <p className="lp-error">{error}</p>}
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="lp-btn lp-btn-primary" onClick={save} disabled={saving || !preview || checking}>
            {saving ? "Saving…" : rule ? "Save rule" : "Add rule"}
          </button>
        </div>
      </div>
    </div>
  );
}

const DECIDED: Record<string, string> = {
  manual: "set by hand",
  transfer: "between your accounts",
  other_rule: "another rule",
};

function RulePreviewPanel({
  preview,
  missing,
  problem,
  checking,
}: {
  preview: RulePreview | null;
  missing: string | null;
  problem: string | null;
  checking: boolean;
}) {
  if (missing) return <p className="lp-muted lp-small re-preview">{missing}</p>;
  if (problem) return <p className="lp-warn lp-small re-preview">{problem}</p>;
  if (!preview || checking) return <p className="lp-muted lp-small re-preview">Checking your past payments…</p>;
  const p = preview;
  return (
    <div className="re-preview" aria-live="polite">
      <p className="re-sentence">{p.text}</p>
      <p className="lp-small">
        {p.matches === 0 ? (
          "No past payments match. It will apply to new ones."
        ) : (
          <>
            Matches <strong>{p.matches}</strong> past payment{p.matches === 1 ? "" : "s"}; it would decide{" "}
            <strong>{p.follows}</strong> ({money(p.total)}).
          </>
        )}
        {p.stops > 0 && (
          <span className="lp-warn"> {p.stops} payment{p.stops === 1 ? "" : "s"} it decides now won't follow it any more.</span>
        )}
      </p>
      {p.overlaps.map((o) => (
        <p key={o.rule_id} className={`lp-small ${o.this_wins ? "lp-muted" : "lp-warn"}`}>
          {o.this_wins
            ? `On ${o.payments} payment${o.payments === 1 ? "" : "s"} this rule takes over from “${o.text}”.`
            : `On ${o.payments} payment${o.payments === 1 ? "" : "s"} “${o.text}” still wins, because it's more specific (or pinned).`}
        </p>
      ))}
      {p.items.length > 0 && (
        <div className="lb-preview-list re-items">
          {p.items.map((i) => (
            <div key={i.id} className="lb-preview-row re-item">
              <span className="lb-preview-date">{shortDate(i.date)}</span>
              <span className="lb-preview-desc">{i.description}</span>
              <span className="lb-preview-was">
                {i.decided_by === "rule"
                  ? `${i.category ? `${i.category}${i.confirmed ? "" : "?"}` : "—"} → ${p.category ?? "this rule"}`
                  : `stays: ${DECIDED[i.decided_by]}`}
              </span>
              <span className={`lp-item-amount ${i.is_credit ? "lp-pos" : ""}`}>
                {i.is_credit ? "+" : ""}
                {money(i.amount)}
              </span>
            </div>
          ))}
          {p.matches > p.items.length && (
            <p className="lp-muted lp-small">…and {p.matches - p.items.length} more.</p>
          )}
        </div>
      )}
    </div>
  );
}
