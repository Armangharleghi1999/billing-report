import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { fetchFullCategories } from "../../api/labelling";
import { currentMonth, deleteTap, fetchPotItems, fetchPots, monthTitle, num, shortDate, type Item, type PotsResponse } from "../../api/pots";
import {
  AllocationPanel,
  ErrorPanel,
  MovePotModal,
  partOf,
  PaymentTags,
  RemoveTapModal,
  skipTapRemoveConfirm,
  source,
} from "../../components/pots/PotsUI";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { Icon } from "../../ui/Icon";
import { inkAt } from "../../ui/ink";
import { EBar } from "../../ui/marks";
import { usePhone } from "../../ui/media";
import { Fig, gbp } from "../../ui/money";
import { Page, StatusPill } from "../../ui/Page";

const key = (i: Item) => `${i.kind}-${i.id}`;

export default function PotDetail() {
  const potId = Number(useParams().potId);
  const [params] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const isCurrent = month === currentMonth();
  const phone = usePhone();

  const [pots, setPots] = useState<PotsResponse | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [cats, setCats] = useState<string[] | null>(null);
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
    fetchFullCategories()
      .then((cs) => setCats(cs.filter((c) => c.pot_id === potId && !c.hidden).map((c) => c.name)))
      .catch(() => setCats(null));
  }, [load, potId]);

  useLiveRefresh(load, moving !== null || removing !== null);

  const index = pots?.pots.findIndex((p) => p.id === potId) ?? -1;
  const pot = index >= 0 ? pots!.pots[index] : undefined;
  const back = { to: `/pots${isCurrent ? "" : `?month=${month}`}`, label: isCurrent ? "Pots" : monthTitle(month) };

  const remove = async (item: Item) => {
    setRemoving(null);
    if (moving && key(moving) === key(item)) setMoving(null);
    try {
      await deleteTap(item.id);
      load();
    } catch (e) {
      setError(e as Error);
    }
  };
  const askRemove = (item: Item) => (skipTapRemoveConfirm() ? remove(item) : setRemoving(item));

  if (error && !pots) {
    return (
      <Page title="Pot" back={back}>
        <ErrorPanel error={error} onRetry={load} />
      </Page>
    );
  }
  if (!pots || !items) {
    return (
      <Page title="Pot" back={back}>
        <p className="faint">Loading…</p>
      </Page>
    );
  }
  if (!pot) {
    return (
      <Page title="Pot not found" back={back}>
        <div className="panel empty">
          <h3>No such pot</h3>
          <Link className="btn" to="/pots">
            All pots
          </Link>
        </div>
      </Page>
    );
  }

  const ink = inkAt(index);
  const left = num(pot.remaining);
  const sorted = [...items].sort((a, b) => b.date.localeCompare(a.date));

  const summary = (
    <div>
      <Fig value={left} over style={{ fontSize: phone ? 52 : 64, lineHeight: 1, display: "block" }} />
      <div className="muted" style={{ fontSize: 16, margin: "6px 0 16px" }}>
        left of {gbp(pot.budget, { whole: num(pot.budget) % 1 === 0 })}
      </div>
      <EBar budget={num(pot.budget)} net={num(pot.net_spent)} pending={num(pot.pending)} upfront={num(pot.upfront ?? 0)} ink={ink} h={phone ? 18 : 20} today={isCurrent ? pots.month_fraction : null} />
      <div style={{ marginTop: 14 }}>
        <StatusPill status={pot.status} />
      </div>
      <dl className="kv" style={{ marginTop: 18 }}>
        <dt>Spent</dt>
        <dd>
          <Fig value={pot.spent} style={{ fontSize: 21 }} />
        </dd>
        {num(pot.income) > 0 && (
          <>
            <dt>In</dt>
            <dd className="in">
              <Fig value={pot.income} plus style={{ fontSize: 21 }} />
            </dd>
          </>
        )}
        {num(pot.pending) > 0 && (
          <>
            <dt>Pending</dt>
            <dd>
              <Fig value={pot.pending} style={{ fontSize: 21 }} />
            </dd>
          </>
        )}
        {num(pot.upfront ?? 0) > 0 && (
          <>
            <dt>Paid upfront</dt>
            <dd>
              <Fig value={pot.upfront} style={{ fontSize: 21 }} />
            </dd>
          </>
        )}
      </dl>
    </div>
  );

  const amount = (i: Item) => {
    const { amount: a, of } = partOf(i);
    return (
      <>
        <span className={i.is_credit ? "in" : ""} style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
          {gbp(a, { plus: i.is_credit })}
        </span>
        {of != null && <div className="faint" style={{ fontSize: 12, fontWeight: 400 }}>of {gbp(of)}</div>}
      </>
    );
  };

  const payments = phone ? (
    <>
      <h2 className="bod" style={{ fontSize: 21, margin: "22px 0 10px" }}>
        Payments this month
      </h2>
      {sorted.length === 0 ? (
        <p className="faint">Nothing in this pot yet.</p>
      ) : (
        <div className="card-list">
          {sorted.map((i) => (
            <button key={key(i)} className={`card-row pay-row ${i.status === "pending" || i.kind === "tap" ? "prov" : ""}`} onClick={() => setMoving(i)}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b className={i.is_credit ? "in" : ""} style={{ display: "block", fontWeight: 600 }}>
                  {i.merchant || i.description}
                </b>
                <span className="faint" style={{ fontSize: 13 }}>
                  {shortDate(i.date)}
                  {i.category ? ` · ${i.category}` : ""}
                </span>
              </span>
              <PaymentTags item={i} />
              <span style={{ textAlign: "right" }}>{amount(i)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  ) : (
    <section className="panel">
      <div className="ph">
        <h2>Payments this month</h2>
      </div>
      {sorted.length === 0 ? (
        <p className="pb faint">Nothing in this pot yet.</p>
      ) : (
        <table className="t">
          <thead>
            <tr>
              <th>Date</th>
              <th>Payment</th>
              <th />
              <th className="r">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sorted.map((i) => {
              const on = moving && key(moving) === key(i);
              return (
                <tr key={key(i)} className={`click ${on ? "sel" : ""}`} onClick={() => setMoving(i)}>
                  <td className="faint nowrap">{shortDate(i.date)}</td>
                  <td className="m">
                    <b className={i.is_credit ? "in" : ""}>{i.merchant || i.description}</b>
                    <span>
                      {i.category ?? "No category"} · {source(i)}
                    </span>
                  </td>
                  <td>
                    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                      <PaymentTags item={i} />
                    </span>
                  </td>
                  <td className="r">{amount(i)}</td>
                  <td className="r nowrap" onClick={(e) => e.stopPropagation()}>
                    {i.kind === "tap" && (
                      <button className="btn sm ghost icon" aria-label={`Remove the Apple Pay tap at ${i.merchant || i.description}`} onClick={() => askRemove(i)}>
                        <Icon name="trash" />
                      </button>
                    )}
                    <button className={`btn sm ${on ? "" : "ghost"}`} onClick={() => setMoving(i)}>
                      Move
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );

  return (
    <Page title={pot.name} sub={cats && cats.length > 0 ? cats.join(", ") : pot.is_default ? "Spending with no pot of its own" : undefined} back={back}>
      {error && <p className="callout alert" style={{ marginBottom: 16 }}>{error.message}</p>}
      <div className="detail-grid">
        <div>
          {summary}
          {!phone && moving && (
            <div style={{ marginTop: 26 }}>
              <AllocationPanel key={key(moving)} item={moving} pots={pots.pots} onClose={() => setMoving(null)} onSaved={load} currentPotId={potId} />
            </div>
          )}
        </div>
        {payments}
      </div>
      {phone && moving && (
        <MovePotModal key={key(moving)} item={moving} pots={pots.pots} onClose={() => setMoving(null)} onSaved={load} onRemoveTap={() => askRemove(moving)} currentPotId={potId} />
      )}
      {removing && <RemoveTapModal item={removing} onCancel={() => setRemoving(null)} onConfirm={() => remove(removing)} />}
    </Page>
  );
}
