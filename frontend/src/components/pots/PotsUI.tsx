import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AuthError,
  clearSplits,
  moveItem,
  money,
  monthTitle,
  num,
  setPotMonth,
  setSplits,
  shiftMonth,
  shortDate,
  type Item,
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
}: {
  pot: Pot;
  monthFraction: number;
  month?: string;
  budgetInput?: string;
  budgetInvalid?: boolean;
  onBudgetChange?: (value: string) => void;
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
    <div className="lp-month-nav">
      <button className="lp-btn" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">
        ‹
      </button>
      <span className="lp-month-title">{monthTitle(month)}</span>
      <button
        className="lp-btn"
        onClick={() => onChange(shiftMonth(month, 1))}
        disabled={month >= lastMonth}
        aria-label="Next month"
      >
        ›
      </button>
    </div>
  );
}

/** Shown in place of a page when the API refuses the device token. */
export function ErrorPanel({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  if (error instanceof AuthError) {
    return (
      <div className="lp-card lp-empty">
        <h3>Connect this browser</h3>
        <p className="lp-muted">
          {error.message}. Create a device token on the server and paste it in Setup.
        </p>
        <Link className="lp-btn lp-btn-primary" to="/live-setup">
          Open Setup
        </Link>
      </div>
    );
  }
  return (
    <div className="lp-card lp-empty">
      <h3>Couldn't load</h3>
      <p className="lp-error">{error.message}</p>
      {onRetry && (
        <button className="lp-btn lp-btn-primary" onClick={onRetry}>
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
