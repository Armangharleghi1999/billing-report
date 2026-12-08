import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  currentMonth,
  fetchPots,
  money,
  num,
  refreshPots,
  timeAgo,
  type PotsResponse,
} from "../../api/pots";
import { ErrorPanel, MonthNav, PotRow } from "../../components/pots/PotsUI";

export default function PotsHome() {
  const [params, setParams] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const isCurrent = month === currentMonth();

  const [data, setData] = useState<PotsResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchPots(month));
      setError(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const r = await refreshPots();
      setNotice(r.message);
      if (isCurrent) setData(r.pots);
      setError(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setRefreshing(false);
    }
  };

  const setMonth = (m: string) =>
    setParams(m === currentMonth() ? {} : { month: m });

  return (
    <div className="lp-page">
      <div className="lp-header">
        <MonthNav month={month} onChange={setMonth} isCurrent={isCurrent} />
        <div className="lp-header-actions">
          <Link className="lp-btn" to={`/to-sort${isCurrent ? "" : `?month=${month}`}`}>
            To sort{data && data.unallocated_count > 0 ? ` (${data.unallocated_count})` : ""}
          </Link>
          {isCurrent && (
            <button className="lp-btn lp-btn-primary" onClick={refresh} disabled={refreshing}>
              {refreshing ? "Refreshing…" : "Refresh from bank"}
            </button>
          )}
        </div>
      </div>

      {error && !data && <ErrorPanel error={error} onRetry={load} />}
      {loading && !data && !error && <p className="lp-muted">Loading pots…</p>}

      {data && (
        <>
          <Summary data={data} isCurrent={isCurrent} notice={notice} error={error} />
          {data.pots.length === 0 ? (
            <div className="lp-card lp-empty">
              <h3>No pots yet</h3>
              <p className="lp-muted">
                Run <code>python -m app.cli setup seed.json</code> on the server to create them.
              </p>
            </div>
          ) : (
            <div className="lp-pot-grid">
              {data.pots.map((p) => (
                <PotRow
                  key={p.id}
                  pot={p}
                  monthFraction={data.month_fraction}
                  month={isCurrent ? undefined : month}
                />
              ))}
            </div>
          )}
          <Extras data={data} month={isCurrent ? undefined : month} />
        </>
      )}
    </div>
  );
}

function Summary({
  data,
  isCurrent,
  notice,
  error,
}: {
  data: PotsResponse;
  isCurrent: boolean;
  notice: string | null;
  error: Error | null;
}) {
  const remaining = num(data.total_remaining);
  const used = num(data.total_budget) > 0
    ? (num(data.total_spent) - num(data.total_income)) / num(data.total_budget)
    : 0;
  const behind = used > data.month_fraction + 0.05;
  return (
    <div className="lp-card lp-summary">
      <div>
        <div className="lp-muted">{isCurrent ? "Left this month" : "Left at month end"}</div>
        <div className={`lp-big ${remaining < 0 ? "lp-neg" : ""}`}>{money(remaining)}</div>
        <div className="lp-muted">
          of {money(data.total_budget)}
          {isCurrent && <> · day {data.day_of_month} of {data.days_in_month}</>}
        </div>
      </div>
      <div className="lp-summary-side">
        <Stat label="Spent" value={money(data.total_spent)} />
        <Stat label="Money in to pots" value={money(data.total_income)} />
        <Stat label="Salary" value={money(data.salary)} />
        {num(data.salary) > 0 && (
          <Stat
            label="Unbudgeted"
            value={money(num(data.salary) - num(data.total_budget))}
          />
        )}
      </div>
      <div className="lp-summary-foot">
        {isCurrent && (
          <div className="lp-month-progress" title="How far through the month you are">
            <div style={{ width: `${data.month_fraction * 100}%` }} />
          </div>
        )}
        <div className="lp-muted lp-small">
          {isCurrent && (behind ? "Spending is running ahead of the month. " : "On pace for the month. ")}
          Bank data updated {timeAgo(data.last_synced_at)}
          {data.accounts.length === 0 && " (no bank account linked yet)"}
          {notice && <> · {notice}</>}
        </div>
        {error && <div className="lp-error lp-small">{error.message}</div>}
        {data.accounts
          .filter((a) => a.last_sync_error)
          .map((a) => (
            <div key={a.id} className="lp-warn lp-small">
              {a.name}: {a.last_sync_error}
            </div>
          ))}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="lp-stat">
      <span className="lp-muted lp-small">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Extras({ data, month }: { data: PotsResponse; month?: string }) {
  const q = month ? `?month=${month}` : "";
  const items = [];
  if (data.unallocated_count > 0) {
    items.push(
      <Link key="in" to={`/to-sort${q}`} className="lp-card lp-callout">
        {money(data.unallocated_income)} received with no pot ({data.unallocated_count}{" "}
        payment{data.unallocated_count === 1 ? "" : "s"}) · Sort now ›
      </Link>
    );
  }
  if (num(data.unpotted_spend) > 0) {
    items.push(
      <div key="out" className="lp-card lp-callout lp-muted">
        {money(data.unpotted_spend)} of spending is in no pot. Set a default pot or map its
        category in seed.json.
      </div>
    );
  }
  return <>{items}</>;
}
