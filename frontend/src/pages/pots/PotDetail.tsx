import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  currentMonth,
  deleteTap,
  fetchPotItems,
  fetchPots,
  money,
  monthTitle,
  type Item,
  type PotsResponse,
} from "../../api/pots";
import {
  ErrorPanel,
  ItemRow,
  MovePotModal,
  PotRow,
  RemoveTapModal,
  skipTapRemoveConfirm,
} from "../../components/pots/PotsUI";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";

export default function PotDetail() {
  const potId = Number(useParams().potId);
  const [params] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const isCurrent = month === currentMonth();

  const [pots, setPots] = useState<PotsResponse | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const [removing, setRemoving] = useState<Item | null>(null);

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

  useLiveRefresh(load, moving !== null || removing !== null);

  const pot = pots?.pots.find((p) => p.id === potId);
  const back = `/pots${isCurrent ? "" : `?month=${month}`}`;

  const remove = async (item: Item) => {
    setRemoving(null);
    try {
      await deleteTap(item.id);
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
                <button className="lp-btn lp-btn-small lp-btn-danger" onClick={(e) => {
                    e.stopPropagation();
                    if (skipTapRemoveConfirm()) remove(item);
                    else setRemoving(item);
                  }}>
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

      {removing && (
        <RemoveTapModal
          item={removing}
          onCancel={() => setRemoving(null)}
          onConfirm={() => remove(removing)}
        />
      )}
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
