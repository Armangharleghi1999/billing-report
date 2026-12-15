import { useEffect, useState } from "react";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { PotKey } from "../../ui/ink";
import { gbp } from "../../ui/money";
import { Link } from "react-router-dom";
import { changeCategory, type Category } from "../../api/labelling";
import {
  AuthError,
  clearSplits,
  createPot,
  editPot,
  removePot,
  type PotsResponse,
  moveItem,
  money,
  monthTitle,
  num,
  setPotMonth,
  setSplits,
  shiftMonth,
  shortDate,
  type Item,
  type NoPotCategory,
  type Pot,
} from "../../api/pots";

/** Bar of money used, with a tick for how far through the month we are. */
export function PaceBar({
  used,
  pace,
  status,
}: {
  used: number;
  pace: number;
  status: string;
}) {
  const clamp = (v: number) => Math.min(Math.max(v, 0), 1) * 100;
  return (
    <div className="lp-bar" aria-hidden="true">
      <div className={`lp-bar-fill lp-${status}`} style={{ width: `${clamp(used)}%` }} />
      <div className="lp-bar-pace" style={{ left: `${clamp(pace)}%` }} />
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = {
  ok: "On track",
  ahead: "Ahead of the month",
  over: "Over budget",
};

/**
 * One pot: what's left in large type, then net spent / budget. Given a
 * `budgetInput` (Edit pots), the budget becomes a field and the card stops
 * being a link.
 */
export function PotRow({
  pot,
  monthFraction,
  month,
  budgetInput,
  budgetInvalid,
  onBudgetChange,
  editActions,
}: {
  pot: Pot;
  monthFraction: number;
  month?: string;
  budgetInput?: string;
  budgetInvalid?: boolean;
  onBudgetChange?: (value: string) => void;
  editActions?: React.ReactNode; // Edit pots: reorder and settings buttons
}) {
  const remaining = num(pot.remaining);
  const paidBack = num(pot.income);
  const pending = num(pot.pending);
  const editing = budgetInput !== undefined;
  const body = (
    <>
      <div className="lp-pot-head">
        <span className="lp-pot-name">
          <span className={`lp-dot lp-${pot.status}`} />
          {pot.name}
          {pot.is_default && (
            <span className="lp-tag" title="Catches spending whose category has no pot">
              Default
            </span>
          )}
        </span>
        <span className={`lp-pot-status lp-status-${pot.status}`}>{STATUS_LABEL[pot.status]}</span>
      </div>
      <div className={`lp-pot-left ${remaining < 0 ? "lp-neg" : ""}`}>
        {money(Math.abs(remaining))}
        <span className="lp-pot-left-label">{remaining < 0 ? "over" : "left"}</span>
      </div>
      {editing ? (
        <div className="lp-pot-detail lp-pot-detail-edit">
          {money(pot.net_spent)} /
          <label className={`lp-budget-field ${budgetInvalid ? "lp-invalid" : ""}`}>
            <span aria-hidden="true">£</span>
            <input
              aria-label={`${pot.name} monthly budget`}
              aria-invalid={budgetInvalid || undefined}
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={budgetInput}
              onChange={(e) => onBudgetChange?.(e.target.value)}
              onFocus={(e) => e.target.select()}
            />
          </label>
        </div>
      ) : (
        <div className="lp-pot-detail">
          {money(pot.net_spent)} / {money(pot.budget)}
        </div>
      )}
      <PaceBar used={pot.used_fraction} pace={monthFraction} status={pot.status} />
      {editing && editActions && <div className="lp-pot-edit-actions">{editActions}</div>}
      {(paidBack > 0 || pending > 0) && (
        <div className="lp-pot-meta">
          {paidBack > 0 && (
            <>
              {money(pot.spent)} spent − {money(paidBack)} paid back
            </>
          )}
          {paidBack > 0 && pending > 0 && " · "}
          {pending > 0 && <>{money(pending)} pending</>}
        </div>
      )}
    </>
  );
  if (editing) return <div className="lp-pot lp-pot-editing">{body}</div>;
  return (
    <Link
      to={`/pots/${pot.id}${month ? `?month=${month}` : ""}`}
      className="lp-pot"
      aria-label={`${pot.name}: ${money(Math.abs(remaining))} ${remaining < 0 ? "over" : "left"}, ${money(pot.net_spent)} of ${money(pot.budget)} used. ${STATUS_LABEL[pot.status]}`}
    >
      {body}
    </Link>
  );
}

export function ItemRow({
  item,
  potName,
  onClick,
  actions,
}: {
  item: Item;
  potName?: string | null;
  onClick?: () => void;
  actions?: React.ReactNode;
}) {
  const provisional = item.kind === "tap" || item.status === "pending";
  const splitCount = item.splits?.length ?? 0;
  // In a pot's list, a split payment shows only that pot's part of it.
  const part =
    item.pot_amount != null && num(item.pot_amount) !== num(item.amount) ? item.pot_amount : null;
  return (
    <div
      className={`lp-item ${provisional ? "lp-provisional" : ""} ${onClick ? "lp-clickable" : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="lp-item-main">
        <div className="lp-item-title">{item.merchant || item.description}</div>
        <div className="lp-item-meta">
          <span>{shortDate(item.date)}</span>
          {item.kind === "tap" && (
            <span className="lp-tag lp-tag-tap">Apple Pay · {item.card_name || "card"}</span>
          )}
          {item.status === "pending" && <span className="lp-tag">Pending</span>}
          {item.origin?.endsWith("statement") && (
            <span className="lp-tag" title="From an uploaded statement">
              {item.origin === "amex statement" ? "Amex" : "Chase"} statement
            </span>
          )}
          {item.pot_month && (
            <span className="lp-tag" title="Counts in another month's pots">
              Counts in {monthTitle(item.pot_month)}
            </span>
          )}
          {splitCount > 0 && (
            <span className="lp-tag lp-tag-split" title="Customised allocation">
              Split across {splitCount} pots
            </span>
          )}
          {item.category && <span>{item.category}</span>}
          {potName && <span>→ {potName}</span>}
        </div>
        {item.merchant && item.merchant !== item.description && (
          <div className="lp-item-desc">{item.description}</div>
        )}
      </div>
      <div className={`lp-item-amount ${item.is_credit ? "lp-pos" : ""}`}>
        {item.is_credit ? "+" : ""}
        {money(part ?? item.amount)}
        {part != null && <div className="lp-item-of">of {money(item.amount)}</div>}
      </div>
      {actions && (
        <div className="lp-item-actions" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      )}
    </div>
  );
}

type SplitRow = { potId: number | null; amount: string };

const pence = (v: string | number) => Math.round(Number(v || 0) * 100);

function initialSplitRows(item: Item, pots: Pot[]): SplitRow[] {
  if (item.splits && item.splits.length > 0) {
    return item.splits.map((s) => ({ potId: s.pot_id, amount: num(s.amount).toFixed(2) }));
  }
  const first = item.pot_id ?? pots[0]?.id ?? null;
  const second = pots.find((p) => p.id !== first)?.id ?? null;
  return [
    { potId: first, amount: num(item.amount).toFixed(2) },
    { potId: second, amount: "" },
  ];
}

/** Choose the pot for a transaction or Apple Pay tap, or split it across pots. */
export function MovePotModal({
  item,
  pots,
  onClose,
  onSaved,
  initialMode,
}: {
  item: Item;
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
  initialMode?: "pot" | "split";
}) {
  const canSplit = item.kind === "transaction";
  const hasSplit = (item.splits?.length ?? 0) > 0;
  const [mode, setMode] = useState<"pot" | "split">(
    initialMode && canSplit ? initialMode : hasSplit ? "split" : "pot"
  );
  const [selected, setSelected] = useState<number | null>(item.pot_id);
  const [rows, setRows] = useState<SplitRow[]>(() => initialSplitRows(item, pots));
  const [saveRule, setSaveRule] = useState(false);
  const [matchAmount, setMatchAmount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isIncome = item.is_credit && item.kind === "transaction";
  // Which month's pots it counts in (bank payments only).
  const paidMonth = item.date.slice(0, 7);
  const countsIn = item.pot_month ?? paidMonth;
  const [month, setMonth] = useState(countsIn);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const totalPence = pence(item.amount);
  const allocatedPence = rows.reduce((sum, r) => sum + pence(r.amount), 0);
  const leftPence = totalPence - allocatedPence;
  const chosenPots = rows.map((r) => r.potId);
  const splitProblem =
    rows.length < 2
      ? "Choose at least two pots"
      : chosenPots.some((p) => p === null)
        ? "Choose a pot for each part"
        : new Set(chosenPots).size !== chosenPots.length
          ? "Each pot can appear only once"
          : leftPence > 0
            ? `${money(leftPence / 100)} still to allocate`
            : leftPence < 0
              ? `${money(-leftPence / 100)} too much`
              : rows.some((r) => pence(r.amount) <= 0)
                ? "Give each part an amount, or remove it"
                : null;

  const updateRow = (i: number, change: Partial<SplitRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));

  const run = async (action: () => Promise<unknown>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const save = () =>
    run(() =>
      mode === "split"
        ? setSplits(
            item,
            rows.map((r) => ({ pot_id: r.potId as number, amount: (pence(r.amount) / 100).toFixed(2) }))
          )
        : moveItem(item, selected, { saveRule, matchAmount })
    );

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div
        className="lp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "split" ? "Customise allocation" : "Move to pot"}
        onClick={(e) => e.stopPropagation()}
      >
        <h3>{mode === "split" ? "Customise allocation" : "Move to pot"}</h3>
        <ItemRow item={item} />
        {canSplit && (
          <div className="lp-segmented" role="tablist" aria-label="How to allocate">
            <button
              role="tab"
              aria-selected={mode === "pot"}
              className={mode === "pot" ? "lp-seg-on" : ""}
              onClick={() => setMode("pot")}
            >
              One pot
            </button>
            <button
              role="tab"
              aria-selected={mode === "split"}
              className={mode === "split" ? "lp-seg-on" : ""}
              onClick={() => setMode("split")}
            >
              Split across pots
            </button>
          </div>
        )}

        {mode === "pot" ? (
          <>
            <div className="lp-pot-choices">
              {pots.map((p) => (
                <label key={p.id} className={`lp-choice ${selected === p.id ? "lp-chosen" : ""}`}>
                  <input
                    type="radio"
                    name="pot"
                    checked={selected === p.id}
                    onChange={() => setSelected(p.id)}
                  />
                  <span>{p.name}</span>
                  <span className="lp-muted">{money(p.remaining)} left</span>
                </label>
              ))}
            </div>
            {isIncome && (
              <div className="lp-rule-opts">
                <label>
                  <input
                    type="checkbox"
                    checked={saveRule}
                    onChange={(e) => setSaveRule(e.target.checked)}
                  />{" "}
                  Always use this pot for this payer
                </label>
                {saveRule && (
                  <label>
                    <input
                      type="checkbox"
                      checked={matchAmount}
                      onChange={(e) => setMatchAmount(e.target.checked)}
                    />{" "}
                    Only when the amount is {money(item.amount)}
                  </label>
                )}
                <p className="lp-muted">Future payments from them go straight to this pot.</p>
              </div>
            )}
          </>
        ) : (
          <div className="lp-split">
            <p className="lp-muted">
              Split {money(item.amount)} into parts, e.g. £75 Eating out and £25 Travel.
            </p>
            {rows.map((r, i) => (
              <div className="lp-split-row" key={i}>
                <select
                  aria-label={`Pot for part ${i + 1}`}
                  value={r.potId ?? ""}
                  onChange={(e) => updateRow(i, { potId: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Choose a pot…</option>
                  {pots.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <span className="lp-split-currency">£</span>
                <input
                  aria-label={`Amount for part ${i + 1}`}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={r.amount}
                  onChange={(e) => updateRow(i, { amount: e.target.value })}
                />
                <button
                  className="lp-btn lp-btn-icon"
                  aria-label={`Remove part ${i + 1}`}
                  disabled={rows.length <= 2}
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
            <div className="lp-split-foot">
              <button
                className="lp-btn"
                onClick={() => {
                  const unused = pots.find((p) => !chosenPots.includes(p.id));
                  setRows((rs) => [
                    ...rs,
                    { potId: unused?.id ?? null, amount: leftPence > 0 ? (leftPence / 100).toFixed(2) : "" },
                  ]);
                }}
                disabled={rows.length >= pots.length}
              >
                + Add a pot
              </button>
              <span className={leftPence === 0 ? "lp-split-ok" : "lp-split-left"} aria-live="polite">
                {leftPence === 0 ? "All allocated" : splitProblem}
              </span>
            </div>
          </div>
        )}

        {canSplit && (
          <div className="lp-rule-opts lp-month-move">
            <label>
              Counts in{" "}
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value || paidMonth)}
                aria-label="Month whose pots this payment counts in"
              />
            </label>{" "}
            <button
              className="lp-btn lp-btn-small"
              disabled={saving || month === countsIn}
              onClick={() => run(() => setPotMonth(item, month === paidMonth ? null : month))}
            >
              {month === paidMonth ? "Put back in" : "Move to"} {monthTitle(month)}
            </button>
            <p className="lp-muted">
              Paid in {monthTitle(paidMonth)}. Moving it changes which month's pots it counts in,
              e.g. to reconcile a payback with the month you paid. Charts keep the real date.
            </p>
          </div>
        )}

        {error && <p className="lp-error">{error}</p>}
        <div className="lp-modal-buttons">
          {mode === "split" && hasSplit && (
            <button
              className="lp-btn lp-btn-left"
              disabled={saving}
              onClick={() => run(() => clearSplits(item))}
            >
              Remove split
            </button>
          )}
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="lp-btn lp-btn-primary"
            onClick={save}
            disabled={saving || (mode === "pot" ? selected === null : splitProblem !== null)}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Month arrows; forward stops at `lastMonth` (pots go up to next month). */
export function MonthNav({
  month,
  onChange,
  lastMonth,
}: {
  month: string;
  onChange: (m: string) => void;
  lastMonth: string;
}) {
  return (
    <span style={{ display: "inline-flex", gap: 8 }}>
      <button className="btn sm icon" onClick={() => onChange(shiftMonth(month, -1))} aria-label={`Previous month, ${monthTitle(shiftMonth(month, -1))}`}>
        <Icon name="chevronL" />
      </button>
      <button
        className="btn sm icon"
        onClick={() => onChange(shiftMonth(month, 1))}
        disabled={month >= lastMonth}
        aria-label={`Next month, ${monthTitle(shiftMonth(month, 1))}`}
      >
        <Icon name="chevronR" />
      </button>
    </span>
  );
}

/** Shown in place of a page when it can't load; asks for a device token when that's why. */
export function ErrorPanel({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  if (error instanceof AuthError) {
    return (
      <div className="panel empty">
        <h3>Connect this browser</h3>
        <p className="muted">{error.message}. Make a device token on the server and paste it in Setup.</p>
        <Link className="btn pri" to="/live-setup">
          Open Setup
        </Link>
      </div>
    );
  }
  return (
    <div className="panel empty">
      <h3>Couldn't load</h3>
      <p className="err">{error.message}</p>
      {onRetry && (
        <button className="btn pri" onClick={onRetry}>
          <Icon name="refresh" />
          Try again
        </button>
      )}
    </div>
  );
}

// -- Removing an Apple Pay tap ---------------------------------------------

const SKIP_TAP_CONFIRM_KEY = "pots.skipTapRemoveConfirm";

/** "Don't ask again" for removing taps, kept in this browser (Settings turns it back on). */
export const skipTapRemoveConfirm = (): boolean =>
  localStorage.getItem(SKIP_TAP_CONFIRM_KEY) === "1";

export function setSkipTapRemoveConfirm(skip: boolean): void {
  if (skip) localStorage.setItem(SKIP_TAP_CONFIRM_KEY, "1");
  else localStorage.removeItem(SKIP_TAP_CONFIRM_KEY);
}

/** Asks before removing a tap, with a "Don't ask again" box. */
export function RemoveTapModal({
  item,
  onCancel,
  onConfirm,
}: {
  item: Item;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [dontAsk, setDontAsk] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="lp-modal-backdrop" onClick={onCancel}>
      <div
        className="lp-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Remove Apple Pay tap"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Remove this Apple Pay tap?</h3>
        <ItemRow item={item} />
        <div className="lp-rule-opts">
          <label>
            <input
              type="checkbox"
              checked={dontAsk}
              onChange={(e) => setDontAsk(e.target.checked)}
            />{" "}
            Don't ask again
          </label>
          <p className="lp-muted">You can turn this question back on in Settings.</p>
        </div>
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="lp-btn lp-btn-danger"
            onClick={() => {
              if (dontAsk) setSkipTapRemoveConfirm(true);
              onConfirm();
            }}
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}

// -- Adding a pot, or a pot's name, categories and default -------------------

/**
 * Add a pot (no `pot`) or change one: name, categories and whether it's the
 * default pot. Categories ticked here that belong to another pot move here.
 * Saves straight away and hands back the new pots.
 */
export function PotSettingsModal({
  pot,
  pots,
  categories,
  onClose,
  onSaved,
}: {
  pot: Pot | null;
  pots: Pot[];
  categories: Category[];
  onClose: () => void;
  onSaved: (data: PotsResponse) => void;
}) {
  const potOf = new Map(pots.map((p) => [p.id, p.name]));
  const potIndex = new Map(pots.map((p, i) => [p.id, i]));
  const choices = categories.filter((c) => (c.kind === "spend" || c.kind === "income") && !c.hidden);
  const [name, setName] = useState(pot?.name ?? "");
  const [budget, setBudget] = useState("0");
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(pot ? choices.filter((c) => c.pot_id === pot.id).map((c) => c.name) : [])
  );
  const currentDefault = pots.find((p) => p.is_default);
  const [makeDefault, setMakeDefault] = useState(!!pot?.is_default);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const budgetValue = Number(budget);
  const budgetOk = budget.trim() !== "" && Number.isFinite(budgetValue) && budgetValue >= 0;
  const replacing =
    makeDefault && !pot?.is_default && currentDefault !== undefined && currentDefault.id !== pot?.id;

  const run = async (action: () => Promise<PotsResponse>) => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await action());
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    if (replacing && !confirmReplace) {
      setConfirmReplace(true); // ask first: there can only be one default pot
      return;
    }
    const cats = [...chosen];
    run(async () => {
      if (!pot) {
        const created = await createPot(name, budgetValue, cats);
        const made = created.pots.find((p) => p.name === name.trim().replace(/\s+/g, " "));
        return makeDefault && made ? editPot(made.id, { make_default: true, replace_default: replacing }) : created;
      }
      return editPot(pot.id, {
        name,
        categories: cats,
        make_default: makeDefault && !pot.is_default,
        replace_default: replacing,
      });
    });
  };

  const toggle = (cat: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });

  const foot = confirmRemove && pot ? (
    <>
      <button className="btn" onClick={() => setConfirmRemove(false)}>
        Keep it
      </button>
      <button className="btn danger" onClick={() => run(() => removePot(pot.id))} disabled={saving}>
        <Icon name="trash" />
        Remove {pot.name}
      </button>
    </>
  ) : confirmReplace && currentDefault ? (
    <>
      <button className="btn" onClick={() => setConfirmReplace(false)}>
        Keep {currentDefault.name}
      </button>
      <button className="btn pri" onClick={save} disabled={saving}>
        Replace the default
      </button>
    </>
  ) : (
    <>
      {pot && (
        <button
          className="btn ghost danger left"
          disabled={saving || !!pot.is_default}
          title={pot.is_default ? "Make another pot the default first" : undefined}
          onClick={() => setConfirmRemove(true)}
        >
          <Icon name="trash" />
          Remove
        </button>
      )}
      <button className="btn" onClick={onClose}>
        Cancel
      </button>
      <button className="btn pri" onClick={save} disabled={saving || !name.trim() || (!pot && !budgetOk)}>
        {saving ? "Saving…" : pot ? "Save" : "Add pot"}
      </button>
    </>
  );

  return (
    <Dialog title={pot ? pot.name : "Add a pot"} onClose={onClose} foot={foot}>
      <div style={{ display: "grid", gridTemplateColumns: pot ? "1fr" : "1fr 140px", gap: 12 }}>
        <label className="field">
          <span className="lbl">Name</span>
          <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {!pot && (
          <label className="field">
            <span className="lbl">Budget</span>
            <span className="money-in">
              <span aria-hidden="true">£</span>
              <input className="input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-label="Budget this month" />
            </span>
          </label>
        )}
      </div>

      <span className="lbl">Categories</span>
      <div className="cat-grid">
        {choices.map((c) => {
          const elsewhere = c.pot_id !== null && c.pot_id !== pot?.id;
          return (
            <label key={c.id} className="opt">
              <input type="checkbox" className="check" checked={chosen.has(c.name)} onChange={() => toggle(c.name)} />
              <span>
                {c.name}
                {elsewhere && (
                  <small>
                    <span className="cat">
                      <PotKey index={potIndex.get(c.pot_id!) ?? -1} />
                      {chosen.has(c.name) ? `Moves from ${potOf.get(c.pot_id!)}` : potOf.get(c.pot_id!) ?? "A pot"}
                    </span>
                  </small>
                )}
              </span>
            </label>
          );
        })}
      </div>

      <label className="opt" style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--hair)" }}>
        <input
          type="checkbox"
          className="check"
          checked={makeDefault}
          disabled={!!pot?.is_default}
          onChange={(e) => {
            setMakeDefault(e.target.checked);
            setConfirmReplace(false);
          }}
        />
        <span>
          Default pot
          <small>
            {pot?.is_default ? "To change it, make another pot the default." : "Catches spending whose category has no pot."}
          </small>
        </span>
      </label>

      {confirmReplace && currentDefault && (
        <p className="callout alert" role="alert" style={{ marginTop: 12 }}>
          {currentDefault.name} is the default pot. Make {name.trim() || "this pot"} the default instead? {currentDefault.name} stays as an ordinary pot.
        </p>
      )}
      {confirmRemove && pot && (
        <p className="callout alert" role="alert" style={{ marginTop: 12 }}>
          Remove {pot.name}? Its categories, payments you put in it and its share of splits go to{" "}
          {currentDefault?.name ?? "the default pot"}. It disappears from past months too.
        </p>
      )}
      {error && <p className="err" style={{ marginTop: 10 }}>{error}</p>}
    </Dialog>
  );
}

// -- Categories with money this month but no pot ------------------------------

const NEW_POT = "new";

/**
 * Give each category with no pot a pot: one you have, or a new pot named
 * after it. `direction` picks the money in or the spending list.
 */
export function NoPotModal({
  direction,
  lines,
  pots,
  onClose,
  onSaved,
}: {
  direction: "in" | "out";
  lines: NoPotCategory[];
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState<Record<number, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.category_id, l.name]))
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const defaultPot = pots.find((p) => p.is_default);

  const chosen = lines.filter((l) => choice[l.category_id]);
  const names = chosen
    .filter((l) => choice[l.category_id] === NEW_POT)
    .map((l) => (newName[l.category_id] ?? "").trim().toLowerCase());
  const nameProblem = names.some((n) => !n)
    ? "Give each new pot a name."
    : names.some((n, i) => names.indexOf(n) !== i || pots.some((p) => p.name.toLowerCase() === n))
      ? "Each new pot needs a name no other pot has."
      : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const line of chosen) {
        const pick = choice[line.category_id];
        if (pick === NEW_POT) await createPot(newName[line.category_id], 0, [line.name]);
        else await changeCategory(line.category_id, { pot_id: Number(pick) });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      onSaved(); // show what did save
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={direction === "in" ? "In with no pot" : "Out with no pot"}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={saving || chosen.length === 0 || nameProblem !== null} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>
        {direction === "in"
          ? "Money in to these categories counts in no pot."
          : `These count in ${defaultPot?.name ?? "no pot"} until their category has a pot.`}{" "}
        Later payments follow the pot you choose.
      </p>
      <div>
        {lines.map((l) => {
          const amount = direction === "in" ? l.money_in : l.money_out;
          const count = direction === "in" ? l.payments_in : l.payments_out;
          const pick = choice[l.category_id] ?? "";
          return (
            <div key={l.category_id} style={{ display: "grid", gridTemplateColumns: "1fr 190px", gap: 12, alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--hair)" }}>
              <div>
                <b>{l.name}</b>
                <div className="faint small">
                  {gbp(amount)} · {count} payment{count === 1 ? "" : "s"}
                </div>
              </div>
              <div style={{ display: "grid", gap: 6 }}>
                <select className="select" aria-label={`Pot for ${l.name}`} value={pick} onChange={(e) => setChoice((c) => ({ ...c, [l.category_id]: e.target.value }))}>
                  <option value="">Leave for now</option>
                  {pots.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value={NEW_POT}>New pot…</option>
                </select>
                {pick === NEW_POT && (
                  <input
                    className="input"
                    aria-label={`Name of the new pot for ${l.name}`}
                    value={newName[l.category_id] ?? ""}
                    maxLength={40}
                    onChange={(e) => setNewName((n) => ({ ...n, [l.category_id]: e.target.value }))}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {chosen.some((l) => choice[l.category_id] === NEW_POT) && <p className="note" style={{ marginTop: 10 }}>New pots start at £0: set it in Edit pots.</p>}
      {(error || nameProblem) && <p className="err" style={{ marginTop: 10 }}>{error ?? nameProblem}</p>}
    </Dialog>
  );
}
