import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  currentMonth,
  fetchPots,
  fetchToSort,
  monthTitle,
  type Item,
  type PotsResponse,
} from "../../api/pots";
import { ErrorPanel, ItemRow, MovePotModal } from "../../components/pots/PotsUI";
import { Section } from "./PotDetail";

/** Money in with no pot yet, and spending no rule recognised. */
export default function ToSort() {
  const [params] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const [items, setItems] = useState<Item[] | null>(null);
  const [pots, setPots] = useState<PotsResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, p] = await Promise.all([fetchToSort(month), fetchPots(month)]);
      setItems(i);
      setPots(p);
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  if (error && !items) return <ErrorPanel error={error} onRetry={load} />;
  if (!items || !pots) return <p className="lp-muted">Loading…</p>;

  const incoming = items.filter((i) => i.is_credit);
  const spending = items.filter((i) => !i.is_credit);
  const back = `/pots${month === currentMonth() ? "" : `?month=${month}`}`;

  return (
    <div className="lp-page">
      <div className="lp-header">
        <div>
          <Link to={back} className="lp-back">
            ‹ {monthTitle(month)}
          </Link>
          <h2>To sort</h2>
        </div>
      </div>
      {items.length === 0 ? (
        <div className="lp-card lp-empty">
          <h3>All sorted</h3>
          <p className="lp-muted">Every payment this month has a pot.</p>
        </div>
      ) : (
        <>
          {incoming.length > 0 && (
            <Section title="Money in with no pot">
              {incoming.map((item) => (
                <ItemRow key={`${item.kind}-${item.id}`} item={item} onClick={() => setMoving(item)} />
              ))}
            </Section>
          )}
          {spending.length > 0 && (
            <Section title="Spending no rule recognised">
              {spending.map((item) => (
                <ItemRow key={`${item.kind}-${item.id}`} item={item} onClick={() => setMoving(item)} />
              ))}
            </Section>
          )}
          <p className="lp-muted lp-small">
            Click a payment to choose its pot. For money in, you can save the choice as a rule
            for that payer.
          </p>
        </>
      )}
      {moving && (
        <MovePotModal item={moving} pots={pots.pots} onClose={() => setMoving(null)} onSaved={load} />
      )}
    </div>
  );
}
