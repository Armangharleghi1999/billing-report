import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  currentMonth,
  fetchPots,
  money,
  monthTitle,
  num,
  pace,
  refreshPots,
  reorderPots,
  setPotBudgets,
  shiftMonth,
  timeAgo,
  withBudgets,
  type Pot,
  type PotsResponse,
} from "../../api/pots";
import { fetchFullCategories, type Category } from "../../api/labelling";
import {
  ErrorPanel,
  MonthNav,
  NoPotModal,
  PotRow,
  PotSettingsModal,
} from "../../components/pots/PotsUI";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";

export default function PotsHome() {
  const [params, setParams] = useSearchParams();
  const month = params.get("month") || currentMonth();
  const isCurrent = month === currentMonth();
  const nextMonth = shiftMonth(currentMonth(), 1);
  const isFuture = month > currentMonth();
  // Budgets can be set for this month and next; past months keep theirs.
  const canEdit = month >= currentMonth() && month <= nextMonth;

  const [data, setData] = useState<PotsResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Edit pots: the budget typed for each pot, by pot id. null when not editing.
  const [drafts, setDrafts] = useState<Record<number, string> | null>(null);
  const [saving, setSaving] = useState(false);
  // Edit pots: the pot whose settings are open ("new" to add one).
  const [settingsFor, setSettingsFor] = useState<Pot | "new" | null>(null);
  // Loaded when settings open; the dialog waits for them (its ticks start from them).
  const [categories, setCategories] = useState<Category[] | null>(null);
  // The popup for categories with money this month but no pot.
  const [noPotFor, setNoPotFor] = useState<"in" | "out" | null>(null);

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
    setDrafts(null); // edits belong to the month they were typed in
    load();
  }, [load]);

  // Changes from the phone or a sync show up here; not while editing budgets.
  useLiveRefresh(load, drafts !== null || saving || noPotFor !== null);

  // Pots added or removed while editing: give new ones a budget field, drop gone ones.
  useEffect(() => {
    if (!data) return;
    setDrafts((d) => {
      if (d === null) return d;
      const next: Record<number, string> = {};
      for (const p of data.pots) next[p.id] = d[p.id] ?? num(p.budget).toFixed(2);
      return next;
    });
  }, [data]);

  const openSettings = (pot: Pot | "new") => {
    setCategories(null);
    setSettingsFor(pot);
    fetchFullCategories()
      .then(setCategories)
      .catch((e) => {
        setSettingsFor(null);
        setError(e as Error);
      });
  };

  const move = async (index: number, by: number) => {
    if (!data) return;
    const ids = data.pots.map((p) => p.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id);
    try {
      await reorderPots(ids);
      await load();
    } catch (e) {
      setError(e as Error);
    }
  };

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

  const editing = drafts !== null;
  const parsed = parseDrafts(drafts ?? {});
  const saved = (id: number) => num(data?.pots.find((p) => p.id === id)?.budget);
  const changed: Record<number, number> = Object.fromEntries(
    Object.entries(parsed.values).filter(
      ([id, v]) => Math.round(v * 100) !== Math.round(saved(Number(id)) * 100)
    )
  );
  const shown = data && editing ? withBudgets(data, parsed.values) : data;

  const startEditing = () => {
    if (!data) return;
    setNotice(null);
    setDrafts(Object.fromEntries(data.pots.map((p) => [p.id, num(p.budget).toFixed(2)])));
  };

  const saveBudgets = async () => {
    if (parsed.invalid.size > 0) return;
    if (Object.keys(changed).length === 0) {
      setDrafts(null);
      return;
    }
    setSaving(true);
    try {
      setData(await setPotBudgets(changed, isCurrent ? undefined : month));
      setDrafts(null);
      setError(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="lp-page">
      <div className="lp-header">
        <MonthNav month={month} onChange={setMonth} lastMonth={nextMonth} />
        {editing ? (
          <div className="lp-header-actions">
            <button className="lp-btn" onClick={() => setDrafts(null)} disabled={saving}>
              Cancel
            </button>
            <button
              className="lp-btn lp-btn-primary"
              onClick={saveBudgets}
              disabled={saving || parsed.invalid.size > 0}
            >
              {saving ? "Saving…" : "Save pots"}
            </button>
          </div>
        ) : (
          <div className="lp-header-actions">
            <Link className="lp-btn" to="/to-review">
              To review
            </Link>
            {data && data.pots.length > 0 && canEdit && (
              <button className="lp-btn" onClick={startEditing}>
                Edit pots
              </button>
            )}
            {isCurrent && (
              <button className="lp-btn lp-btn-primary" onClick={refresh} disabled={refreshing}>
                {refreshing ? "Refreshing…" : "Refresh from bank"}
              </button>
            )}
          </div>
        )}
      </div>

      {error && !data && <ErrorPanel error={error} onRetry={load} />}
      {loading && !data && !error && <p className="lp-muted">Loading pots…</p>}

      {data && shown && (
        <>
          <Summary
            data={shown}
            isCurrent={isCurrent}
            isFuture={isFuture}
            notice={notice}
            error={error}
            budgetChange={editing ? num(shown.total_budget) - num(data.total_budget) : 0}
          />
          {editing && (
            <div className="lp-card lp-callout lp-edit-note" role="status">
              Editing {monthTitle(month)} pots. Budgets apply from {monthTitle(month)} on,
              except in months you set separately; earlier months keep theirs. The total and
              what's left update as you type.
              {parsed.invalid.size > 0 && (
                <span className="lp-error"> Enter an amount of £0 or more for every pot.</span>
              )}
              <div className="lp-edit-tools">
                <button className="lp-btn lp-btn-small" onClick={() => openSettings("new")}>
                  + Add a pot
                </button>
                <span className="lp-muted lp-small">
                  Adding, removing, renaming, categories and order save straight away and apply
                  to every month.
                </span>
              </div>
            </div>
          )}
          {data.pots.length === 0 ? (
            <div className="lp-card lp-empty">
              <h3>No pots yet</h3>
              <p className="lp-muted">
                Run <code>python -m app.cli setup seed.json</code> on the server to create them.
              </p>
            </div>
          ) : (
            <div className="lp-pot-grid">
              {shown.pots.map((p, i) => (
                <PotRow
                  key={p.id}
                  pot={p}
                  monthFraction={data.month_fraction}
                  month={isCurrent ? undefined : month}
                  budgetInput={drafts?.[p.id]}
                  budgetInvalid={parsed.invalid.has(p.id)}
                  onBudgetChange={(v) => setDrafts((d) => d && { ...d, [p.id]: v })}
                  editActions={
                    <>
                      <button
                        className="lp-btn lp-btn-small"
                        aria-label={`Move ${p.name} up`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        className="lp-btn lp-btn-small"
                        aria-label={`Move ${p.name} down`}
                        disabled={i === shown.pots.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </button>
                      <button className="lp-btn lp-btn-small" onClick={() => openSettings(p)}>
                        Name, categories…
                      </button>
                    </>
                  }
                />
              ))}
            </div>
          )}
          {!editing && <Extras data={data} onChoosePots={setNoPotFor} />}
          {noPotFor && (
            <NoPotModal
              direction={noPotFor}
              lines={(data.categories_without_pot ?? []).filter(
                (c) => num(noPotFor === "in" ? c.money_in : c.money_out) > 0
              )}
              pots={data.pots}
              onClose={() => setNoPotFor(null)}
              onSaved={() => load()}
            />
          )}
          {settingsFor && categories && (
            <PotSettingsModal
              pot={settingsFor === "new" ? null : settingsFor}
              pots={data.pots}
              categories={categories}
              onClose={() => setSettingsFor(null)}
              onSaved={() => load()}
            />
          )}
        </>
      )}
    </div>
  );
}

function Summary({
  data,
  isCurrent,
  isFuture,
  notice,
  error,
  budgetChange,
}: {
  data: PotsResponse;
  isCurrent: boolean;
  isFuture: boolean;
  notice: string | null;
  error: Error | null;
  budgetChange: number;
}) {
  const remaining = num(data.total_remaining);
  const upfront = data.pots.reduce((sum, p) => sum + num(p.upfront ?? 0), 0);
  const behind =
    pace(num(data.total_budget), num(data.total_spent) - num(data.total_income), upfront) >
    data.month_fraction + 0.05;
  return (
    <div className="lp-card lp-summary">
      <div>
        <div className="lp-muted">
          {isCurrent ? "Left this month" : isFuture ? "Budgeted for the month" : "Left at month end"}
        </div>
        <div className={`lp-big ${remaining < 0 ? "lp-neg" : ""}`}>{money(remaining)}</div>
        <div className="lp-muted">
          of {money(data.total_budget)}
          {Math.round(budgetChange * 100) !== 0 && (
            <span className={`lp-budget-change ${budgetChange < 0 ? "lp-neg" : "lp-pos"}`}>
              {" "}({budgetChange > 0 ? "+" : "−"}{money(Math.abs(budgetChange))})
            </span>
          )}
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

/** A list of names: "A", "A and B", "A, B and 2 more". */
function nameList(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

function Extras({
  data,
  onChoosePots,
}: {
  data: PotsResponse;
  onChoosePots: (direction: "in" | "out") => void;
}) {
  const items = [];
  const noPot = data.categories_without_pot ?? [];
  const noPotIn = noPot.filter((c) => num(c.money_in) > 0);
  const noPotOut = noPot.filter((c) => num(c.money_out) > 0);
  const total = (key: "money_in" | "money_out", lines: typeof noPot) =>
    lines.reduce((sum, c) => sum + num(c[key]), 0);
  const unconfirmed = num(data.unconfirmed_spend);
  if (unconfirmed > 0) {
    // Name the pot when it all sits in one (usually the default pot).
    const holding = data.pots.filter((p) => num(p.unconfirmed) > 0);
    items.push(
      <Link key="spend" to="/to-review" className="lp-card lp-callout">
        {money(unconfirmed)} of spending{holding.length === 1 ? ` in ${holding[0].name}` : ""} is
        unconfirmed · Review ›
      </Link>
    );
  }
  if (data.unallocated_count > 0) {
    items.push(
      <Link key="in" to="/to-review" className="lp-card lp-callout">
        {money(data.unallocated_income)} received and waiting for a category (
        {data.unallocated_count} payment{data.unallocated_count === 1 ? "" : "s"}) · Review ›
      </Link>
    );
  }
  if (noPotIn.length > 0) {
    items.push(
      <button key="no-pot-in" className="lp-card lp-callout lp-callout-button"
        onClick={() => onChoosePots("in")}>
        {money(total("money_in", noPotIn))} received in categories with no pot (
        {nameList(noPotIn.map((c) => c.name))}) · Choose pots ›
      </button>
    );
  }
  if (noPotOut.length > 0) {
    const fallback = data.pots.find((p) => p.is_default);
    items.push(
      <button key="no-pot-out" className="lp-card lp-callout lp-callout-button"
        onClick={() => onChoosePots("out")}>
        {money(total("money_out", noPotOut))} of spending in categories with no pot (
        {nameList(noPotOut.map((c) => c.name))})
        {fallback ? `, counted in ${fallback.name}` : ""} · Choose pots ›
      </button>
    );
  } else if (num(data.unpotted_spend) > 0) {
    items.push(
      <Link key="out" to="/labelling?tab=categories" className="lp-card lp-callout lp-muted">
        {money(data.unpotted_spend)} of spending is in no pot. Choose a pot for its category in
        Labelling › Categories, or set a default pot.
      </Link>
    );
  }
  return <>{items}</>;
}

/** The typed budgets as numbers; any that aren't £0 or more (to the penny) are left out as invalid. */
function parseDrafts(drafts: Record<number, string>) {
  const values: Record<number, number> = {};
  const invalid = new Set<number>();
  for (const [id, raw] of Object.entries(drafts)) {
    const text = raw.trim();
    const value = Number(text);
    if (text === "" || !Number.isFinite(value) || value < 0 || !/^\d*(\.\d{0,2})?$/.test(text)) {
      invalid.add(Number(id)); // the pot keeps showing its saved budget
    } else {
      values[Number(id)] = value;
    }
  }
  return { values, invalid };
}
