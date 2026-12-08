import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  currentMonth,
  deleteTap,
  fetchPotItems,
  fetchPots,
  money,
  monthTitle,
  num,
  setPotBudget,
  type Item,
  type PotsResponse,
} from "../../api/pots";
import { ErrorPanel, ItemRow, MovePotModal, PotRow } from "../../components/pots/PotsUI";

export default function PotDetail() {
  const potId = Number(useParams().potId);
  const [params] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const isCurrent = month === currentMonth();

  const [pots, setPots] = useState<PotsResponse | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const [editing, setEditing] = useState(false);
  const [budgetInput, setBudgetInput] = useState("");

  const load = useCallback(async () => {
    try {
      const [p, i] = await Promise.all([fetchPots(month), fetchPotItems(potId, month)]);
      setPots(p);
      setItems(i);
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }, [potId, month]);

  useEffect(() => {
    load();
  }, [load]);

  const pot = pots?.pots.find((p) => p.id === potId);
  const back = `/pots${isCurrent ? "" : `?month=${month}`}`;

  const remove = async (item: Item) => {
    if (!confirm(`Remove the Apple Pay tap at ${item.merchant || item.description}?`)) return;
    try {
      await deleteTap(item.id);
      load();
    } catch (e) {
      setError(e as Error);
    }
  };

  const saveBudget = async () => {
    const value = Number(budgetInput);
    if (!Number.isFinite(value) || value < 0) return;
    try {
      await setPotBudget(potId, value);
      setEditing(false);
      load();
    } catch (e) {
      setError(e as Error);
    }
  };

  if (error && !pots) return <ErrorPanel error={error} onRetry={load} />;
  if (!pots || !items) return <p className="lp-muted">Loading…</p>;
  if (!pot)
    return (
      <div className="lp-card lp-empty">
        <h3>Pot not found</h3>
        <Link to="/pots">Back to pots</Link>
      </div>
    );

  const spending = items.filter((i) => !i.is_credit);
  const incoming = items.filter((i) => i.is_credit);

  return (
    <div className="lp-page">
      <div className="lp-header">
        <div>
          <Link to={back} className="lp-back">
            ‹ {monthTitle(month)}
          </Link>
          <h2>{pot.name}</h2>
        </div>
        <div className="lp-header-actions">
          {editing ? (
            <form
              className="lp-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                saveBudget();
              }}
            >
              <label className="lp-muted lp-small" htmlFor="budget">
                Monthly budget £
              </label>
              <input
                id="budget"
                type="number"
                min="0"
                step="1"
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                autoFocus
              />
              <button className="lp-btn lp-btn-primary" type="submit">
                Save
              </button>
              <button className="lp-btn" type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <button
              className="lp-btn"
              onClick={() => {
                setBudgetInput(String(num(pot.budget)));
                setEditing(true);
              }}
            >
              Change budget
            </button>
          )}
        </div>
      </div>

      <div className="lp-card">
        <PotRow pot={pot} monthFraction={pots.month_fraction} />
      </div>
      {error && <p className="lp-error">{error.message}</p>}

      <Section title="Spending" empty="Nothing spent from this pot this month.">
        {spending.map((item) => (
          <ItemRow
            key={`${item.kind}-${item.id}`}
            item={item}
            onClick={() => setMoving(item)}
            actions={
              item.kind === "tap" && (
                <button className="lp-btn lp-btn-small lp-btn-danger" onClick={() => remove(item)}>
                  Remove
                </button>
              )
            }
          />
        ))}
      </Section>

      {incoming.length > 0 && (
        <Section title={`Money in · ${money(pot.income)}`}>
          {incoming.map((item) => (
            <ItemRow key={`${item.kind}-${item.id}`} item={item} onClick={() => setMoving(item)} />
          ))}
        </Section>
      )}
      <p className="lp-muted lp-small">
        Click a payment to move it to another pot. Pending and Apple Pay entries are shown faded
        until the bank books them.
      </p>

      {moving && (
        <MovePotModal
          item={moving}
          pots={pots.pots}
          onClose={() => setMoving(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

export function Section({
  title,
  empty,
  children,
}: {
  title: string;
  empty?: string;
  children: React.ReactNode[] | React.ReactNode;
}) {
  const hasItems = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <section className="lp-section">
      <h3>{title}</h3>
      <div className="lp-card lp-list">
        {hasItems ? children : <p className="lp-muted lp-pad">{empty}</p>}
      </div>
    </section>
  );
}
