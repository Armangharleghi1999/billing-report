import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AuthError,
  moveItem,
  money,
  monthTitle,
  num,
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

export function PotRow({
  pot,
  monthFraction,
  month,
}: {
  pot: Pot;
  monthFraction: number;
  month?: string;
}) {
  const remaining = num(pot.remaining);
  return (
    <Link
      to={`/pots/${pot.id}${month ? `?month=${month}` : ""}`}
      className="lp-pot"
      title={STATUS_LABEL[pot.status]}
    >
      <div className="lp-pot-head">
        <span className="lp-pot-name">
          <span className={`lp-dot lp-${pot.status}`} />
          {pot.name}
        </span>
        <span className={`lp-amount ${remaining < 0 ? "lp-neg" : ""}`}>
          {money(remaining)}
        </span>
      </div>
      <PaceBar used={pot.used_fraction} pace={monthFraction} status={pot.status} />
      <div className="lp-pot-meta">
        {money(pot.spent)} of {money(pot.budget)}
        {num(pot.pending) > 0 && <> · {money(pot.pending)} pending</>}
        {num(pot.income) > 0 && <> · {money(pot.income)} in</>}
      </div>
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
          {item.category && <span>{item.category}</span>}
          {potName && <span>→ {potName}</span>}
        </div>
        {item.merchant && item.merchant !== item.description && (
          <div className="lp-item-desc">{item.description}</div>
        )}
      </div>
      <div className={`lp-item-amount ${item.is_credit ? "lp-pos" : ""}`}>
        {item.is_credit ? "+" : ""}
        {money(item.amount)}
      </div>
      {actions && (
        <div className="lp-item-actions" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      )}
    </div>
  );
}

/** Choose the pot for a transaction or Apple Pay tap. */
export function MovePotModal({
  item,
  pots,
  onClose,
  onSaved,
}: {
  item: Item;
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<number | null>(item.pot_id);
  const [saveRule, setSaveRule] = useState(false);
  const [matchAmount, setMatchAmount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isIncome = item.is_credit && item.kind === "transaction";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await moveItem(item, selected, { saveRule, matchAmount });
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div
        className="lp-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Move to pot"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Move to pot</h3>
        <ItemRow item={item} />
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
        {error && <p className="lp-error">{error}</p>}
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="lp-btn lp-btn-primary"
            onClick={save}
            disabled={selected === null || saving}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MonthNav({
  month,
  onChange,
  isCurrent,
}: {
  month: string;
  onChange: (m: string) => void;
  isCurrent: boolean;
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
        disabled={isCurrent}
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
