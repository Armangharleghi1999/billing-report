import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  createPot,
  currentMonth,
  fetchPots,
  monthTitle,
  num,
  pace,
  refreshPots,
  reorderPots,
  setPotBudgets,
  shiftMonth,
  withBudgets,
  type Pot,
  type PotsResponse,
} from "../../api/pots";
import { fetchFullCategories, fetchStatus, type Category } from "../../api/labelling";
import { usePerson } from "../../auth/Session";
import { ErrorPanel, MonthNav, NoPotModal, PotSettingsModal } from "../../components/pots/PotsUI";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { Icon } from "../../ui/Icon";
import { inkAt, PotKey, potsChanged } from "../../ui/ink";
import { Band, EBar, Rosette } from "../../ui/marks";
import { Fig, gbp } from "../../ui/money";
import { Page, StatusPill, type Status } from "../../ui/Page";
import { usePhone } from "../../ui/media";
import { useReorder } from "../../ui/reorder";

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
  const [toReview, setToReview] = useState<number | null>(null);
  // Edit pots: the budget typed for each pot, by pot id. null when not editing.
  const [drafts, setDrafts] = useState<Record<number, string> | null>(null);
  const [saving, setSaving] = useState(false);
  // Edit pots: the pot whose name and categories are open ("new" to add one).
  const [settingsFor, setSettingsFor] = useState<Pot | "new" | null>(null);
  const [categories, setCategories] = useState<Category[] | null>(null);
  // The popup for categories with money this month but no pot.
  const [noPotFor, setNoPotFor] = useState<"in" | "out" | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);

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
    fetchStatus()
      .then((s) => setToReview(s.live ? s.to_review : null))
      .catch(() => setToReview(null));
  }, [month]);

  useEffect(() => {
    setData(null);
    setDrafts(null); // edits belong to the month they were typed in
    load();
  }, [load]);

  // Changes from the phone or a sync show up here; not while editing.
  useLiveRefresh(load, drafts !== null || saving || noPotFor !== null || settingsFor !== null);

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

  /** Save a new order: shown straight away, put back if the server refuses it. */
  const saveOrder = async (ids: number[]) => {
    if (!data) return;
    const before = data;
    const byId = new Map(data.pots.map((p) => [p.id, p]));
    setData({ ...data, pots: ids.map((id) => byId.get(id)!).filter(Boolean) });
    setOrderError(null);
    try {
      setData(await reorderPots(ids).then((r) => (isCurrent ? r : fetchPots(month))));
      potsChanged();
    } catch (e) {
      setData(before);
      setOrderError(`Couldn't save the new order: ${(e as Error).message}`);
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

  const setMonth = (m: string) => setParams(m === currentMonth() ? {} : { month: m });

  const editing = drafts !== null;
  const parsed = parseDrafts(drafts ?? {});
  const saved = (id: number) => num(data?.pots.find((p) => p.id === id)?.budget);
  const changed: Record<number, number> = Object.fromEntries(
    Object.entries(parsed.values).filter(([id, v]) => Math.round(v * 100) !== Math.round(saved(Number(id)) * 100))
  );
  const shown = data && editing ? withBudgets(data, parsed.values) : data;

  const startEditing = () => {
    if (!data) return;
    setNotice(null);
    setDrafts(Object.fromEntries(data.pots.map((p) => [p.id, num(p.budget).toFixed(2)])));
  };

  // Getting started opens Edit pots directly.
  const askedToEdit = params.get("edit") === "1";
  useEffect(() => {
    if (!askedToEdit || !data) return;
    startEditing();
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedToEdit, data]);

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

  const reorder = useReorder({
    ids: data?.pots.map((p) => p.id) ?? [],
    names: (id) => data?.pots.find((p) => p.id === id)?.name ?? "Pot",
    onCommit: saveOrder,
    enabled: !!data && data.pots.length > 1,
  });

  const modals = data && (
    <>
      {noPotFor && (
        <NoPotModal
          direction={noPotFor}
          lines={(data.categories_without_pot ?? []).filter((c) => num(noPotFor === "in" ? c.money_in : c.money_out) > 0)}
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
          onSaved={(d) => (isCurrent ? setData(d) : load())}
        />
      )}
    </>
  );

  if (editing && data && shown) {
    return (
      <Page title="Edit pots" sub={monthTitle(month)}>
        <EditPots
          month={month}
          data={data}
          shown={shown}
          drafts={drafts}
          invalid={parsed.invalid}
          changed={changed}
          saving={saving}
          error={error}
          reorder={reorder}
          orderError={orderError}
          onDraft={(id, v) => setDrafts((d) => d && { ...d, [id]: v })}
          onOpen={openSettings}
          onAdd={async (name) => {
            const made = await createPot(name, 0, []);
            potsChanged();
            if (isCurrent) setData(made);
            else await load();
          }}
          onCancel={() => setDrafts(null)}
          onSave={saveBudgets}
        />
        {modals}
      </Page>
    );
  }

  const actions = (
    <>
      {isCurrent && (
        <button className="btn desk" onClick={refresh} disabled={refreshing}>
          <Icon name="refresh" />
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      )}
      {data && data.pots.length > 0 && canEdit && (
        <button className="btn pri desk" onClick={startEditing}>
          <Icon name="edit" />
          Edit pots
        </button>
      )}
      <span className="desk" style={{ width: 12 }} />
      <MonthNav month={month} onChange={setMonth} lastMonth={nextMonth} />
    </>
  );

  return (
    <Page
      title={monthTitle(month)}
      sub={data && (isCurrent ? `Day ${data.day_of_month} of ${data.days_in_month}` : isFuture ? "Next month" : "Past month")}
      actions={actions}
    >
      {error && !data && <ErrorPanel error={error} onRetry={load} />}
      {loading && !data && !error && <p className="faint">Loading pots…</p>}
      {data && shown && (
        <>
          <Overview data={data} isCurrent={isCurrent} isFuture={isFuture} toReview={toReview} />
          <Notes data={data} notice={notice} error={error} />
          {data.pots.length === 0 ? (
            <div className="panel empty">
              <h3>No pots yet</h3>
              <p className="muted">
                Run <code>python -m app.cli setup seed.json</code> on the server to create them.
              </p>
            </div>
          ) : (
            <PotNotes data={data} month={isCurrent ? undefined : month} reorder={reorder} />
          )}
          {orderError && <p className="err" role="alert" style={{ marginTop: 12 }}>{orderError}</p>}
          <Extras data={data} onChoosePots={setNoPotFor} />
          <div className="phone" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 16 }}>
            {isCurrent && (
              <button className="btn block" onClick={refresh} disabled={refreshing}>
                <Icon name="refresh" />
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            )}
            {data.pots.length > 0 && canEdit && (
              <button className="btn pri block" onClick={startEditing}>
                <Icon name="edit" />
                Edit pots
              </button>
            )}
          </div>
          {modals}
        </>
      )}
    </Page>
  );
}

// ---- the overview: rosette and the month's figures ---------------------------------

function monthStatus(data: PotsResponse): Status {
  const remaining = num(data.total_remaining);
  if (remaining < 0) return "over";
  const upfront = data.pots.reduce((sum, p) => sum + num(p.upfront ?? 0), 0);
  const ahead = pace(num(data.total_budget), num(data.total_spent) - num(data.total_income), upfront) > data.month_fraction + 0.05;
  return ahead ? "ahead" : "ok";
}

function Overview({
  data,
  isCurrent,
  isFuture,
  toReview,
}: {
  data: PotsResponse;
  isCurrent: boolean;
  isFuture: boolean;
  toReview: number | null;
}) {
  const budget = num(data.total_budget);
  const net = num(data.total_spent) - num(data.total_income);
  const left = num(data.total_remaining);
  const pending = data.pots.reduce((s, p) => s + num(p.pending), 0);
  const upfront = data.pots.reduce((s, p) => s + num(p.upfront ?? 0), 0);
  const salary = num(data.salary);
  const notInPot = salary - budget;
  const status = isFuture ? null : monthStatus(data);
  const rosette = (size: number, fs: number) => (
    <Rosette
      size={size}
      fs={fs}
      budget={budget}
      net={net}
      pending={pending}
      upfront={upfront}
      today={isCurrent ? data.month_fraction : null}
      center={gbp(left)}
      sub={`${isCurrent || isFuture ? "LEFT" : "LEFT AT THE END"} OF ${gbp(budget, { whole: true })}`}
      label={`${gbp(Math.max(0, net))} of ${gbp(budget, { whole: true })} spent${isCurrent ? `; the notch marks day ${data.day_of_month} of ${data.days_in_month}` : ""}`}
    />
  );
  const toReviewRow = toReview ? (
    <>
      <dt>To review</dt>
      <dd>
        <Link className="neg hit" to="/to-review" style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>
          {toReview} payment{toReview === 1 ? "" : "s"}
        </Link>
      </dd>
    </>
  ) : null;
  const money = (
    <>
      <dt>Spent</dt>
      <dd>{gbp(data.total_spent)}</dd>
      <dt>In</dt>
      <dd className="in">{gbp(data.total_income, { plus: true })}</dd>
      {salary > 0 && (
        <>
          <dt>Salary</dt>
          <dd>{gbp(salary)}</dd>
        </>
      )}
    </>
  );
  const second = (
    <>
      {salary > 0 && (
        <>
          <dt>Not in a pot</dt>
          <dd className={notInPot < 0 ? "neg" : ""}>{gbp(notInPot)}</dd>
        </>
      )}
      {toReviewRow}
    </>
  );
  return (
    <>
      <section className="desk overview">
        <div style={{ display: "grid", placeItems: "center" }}>{rosette(268, 40)}</div>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 20 }}>
            <h2 className="bod" style={{ fontSize: 40, lineHeight: 1.05 }}>
              Overview
            </h2>
            {status && <StatusPill status={status} />}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 40px", maxWidth: 680 }}>
            <dl className="kv">{money}</dl>
            <dl className="kv">{second}</dl>
          </div>
        </div>
      </section>
      <section className="phone">
        <div style={{ display: "grid", placeItems: "center", margin: "4px 0 12px" }}>{rosette(230, 34)}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <h2 className="bod" style={{ fontSize: 28 }}>
            Overview
          </h2>
          <span className="grow" />
          {status && <StatusPill status={status} />}
        </div>
        <dl className="kv" style={{ marginBottom: 20 }}>
          {money}
          {second}
        </dl>
      </section>
    </>
  );
}

/** The bank-data line, a refresh's message and any sync errors. */
function Notes({ data, notice, error }: { data: PotsResponse; notice: string | null; error: Error | null }) {
  const failing = data.accounts.filter((a) => a.last_sync_error);
  const newHere = data.pots.length > 0 && num(data.total_budget) === 0;
  const noBank = usePerson().can_connect_bank && data.accounts.length === 0 && !newHere;
  if (!notice && !error && failing.length === 0 && !noBank && !newHere) return null;
  return (
    <div style={{ display: "grid", gap: 8, marginBottom: 20 }}>
      {newHere && (
        <Link to="/welcome" className="callout">
          <Icon name="pots" />
          Your pots have no budgets yet. Finish getting started.
          <span className="grow" />
          <Icon name="chevronR" />
        </Link>
      )}
      {noBank && (
        <Link to="/live-setup" className="callout">
          <Icon name="setup" />
          No bank account linked yet.
          <span className="grow" />
          <Icon name="chevronR" />
        </Link>
      )}
      {notice && (
        <p className="callout" role="status">
          <Icon name="refresh" />
          {notice}
        </p>
      )}
      {error && (
        <p className="callout alert" role="alert">
          <Icon name="alert" />
          {error.message}
        </p>
      )}
      {failing.map((a) => (
        <p key={a.id} className="callout alert">
          <Icon name="alert" />
          {a.name}: {a.last_sync_error}
        </p>
      ))}
    </div>
  );
}

// ---- each pot as its own note ---------------------------------------------------------

function potNote(p: Pot): string {
  const bits = [];
  if (num(p.pending) > 0) bits.push(`${gbp(p.pending)} pending`);
  if (num(p.income) > 0) bits.push(`${gbp(p.income)} paid back`);
  return bits.join(" · ");
}

function PotNotes({ data, month, reorder }: { data: PotsResponse; month?: string; reorder: ReturnType<typeof useReorder> }) {
  const byId = useMemo(() => new Map(data.pots.map((p) => [p.id, p])), [data.pots]);
  return (
    <>
      <p id="reorder-help" className="sr-only">
        Drag a pot to move it. On a touch screen, press and hold it first. With a keyboard, focus its grip, press Space, move it with the arrow keys and press Space again.
      </p>
      <div className="pods" role="list" aria-label="Pots">
        {reorder.renderOrder.map((id) => {
          const p = byId.get(id);
          if (!p) return null;
          return <PotCard key={id} pot={p} index={data.pots.indexOf(p)} data={data} month={month} reorder={reorder} />;
        })}
      </div>
      <div className="sr-only" aria-live="polite">
        {reorder.announcement}
      </div>
    </>
  );
}

function PotCard({
  pot: p,
  index,
  data,
  month,
  reorder,
}: {
  pot: Pot;
  index: number;
  data: PotsResponse;
  month?: string;
  reorder: ReturnType<typeof useReorder>;
}) {
  const ink = inkAt(index);
  const left = num(p.remaining);
  const href = `/pots/${p.id}${month ? `?month=${month}` : ""}`;
  const note = potNote(p);
  const code = String(index + 1).padStart(2, "0");
  const bar = (
    <EBar
      budget={num(p.budget)}
      net={num(p.net_spent)}
      pending={num(p.pending)}
      upfront={num(p.upfront ?? 0)}
      ink={ink}
      today={month ? null : data.month_fraction}
    />
  );
  const props = reorder.itemProps(p.id);
  return (
    <article {...props} role="listitem" className={`pod pot-card ${p.status === "over" ? "over" : ""}`}>
      <div className="pod-in">
        <div className="pod-band">
          <Band w={220} h={34} col={ink} n={6} className="" />
          <span className="code fig" style={{ color: ink }}>
            {code}
          </span>
          {data.pots.length > 1 && (
            <button className="grip" data-no-drag {...reorder.gripProps(p.id, p.name)}>
              <Icon name="grip" />
            </button>
          )}
        </div>
        <div className="pod-b">
          <div className="pot-head">
            <h3 className="bod">
              <Link to={href} className="stretch" draggable={false}>
                {p.name}
              </Link>
            </h3>
            <Fig value={left} className="pot-left phone" over />
          </div>
          <Fig value={left} className="pot-left desk" over />
          <div className="pot-sub faint">
            <span className="phone">{note}</span>
            <span>left of {gbp(p.budget, { whole: true })}</span>
          </div>
          {bar}
          <div className="pot-foot">
            <StatusPill status={p.status} />
            {p.is_default && (
              <span className="tag" title="Catches spending whose category has no pot">
                Default
              </span>
            )}
            <span className="grow" />
            <span className="faint phone">
              <Icon name="chevronR" />
            </span>
          </div>
          <div className="pot-note faint desk">{note}</div>
        </div>
      </div>
    </article>
  );
}

// ---- things to look at --------------------------------------------------------------------

/** A list of names: "A", "A and B", "A, B and 2 more". */
function nameList(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

function Extras({ data, onChoosePots }: { data: PotsResponse; onChoosePots: (direction: "in" | "out") => void }) {
  const items = [];
  const noPot = data.categories_without_pot ?? [];
  const noPotIn = noPot.filter((c) => num(c.money_in) > 0);
  const noPotOut = noPot.filter((c) => num(c.money_out) > 0);
  const total = (key: "money_in" | "money_out", lines: typeof noPot) => lines.reduce((sum, c) => sum + num(c[key]), 0);
  if (data.unallocated_count > 0) {
    items.push(
      <Link key="in" to="/to-review" className="callout">
        <Icon name="arrowIn" />
        <span>
          <b className="in">{gbp(data.unallocated_income, { plus: true })}</b> in, waiting for a category
        </span>
        <span className="grow" />
        <Icon name="chevronR" />
      </Link>
    );
  }
  if (noPotIn.length > 0) {
    items.push(
      <button key="no-pot-in" className="callout" onClick={() => onChoosePots("in")}>
        <Icon name="alert" />
        <span>
          <b className="in">{gbp(total("money_in", noPotIn), { plus: true })}</b> in with no pot ({nameList(noPotIn.map((c) => c.name))})
        </span>
        <span className="grow" />
        <span className="linkish nowrap">Choose pots</span>
      </button>
    );
  }
  if (noPotOut.length > 0) {
    const fallback = data.pots.find((p) => p.is_default);
    items.push(
      <button key="no-pot-out" className="callout alert" onClick={() => onChoosePots("out")}>
        <Icon name="alert" />
        <span>
          <b>{gbp(total("money_out", noPotOut))}</b> out with no pot ({nameList(noPotOut.map((c) => c.name))})
          {fallback ? <span className="muted">, counted in {fallback.name}</span> : null}
        </span>
        <span className="grow" />
        <span className="linkish nowrap">Choose pots</span>
      </button>
    );
  } else if (num(data.unpotted_spend) > 0) {
    items.push(
      <Link key="out" to="/labelling?tab=categories" className="callout alert">
        <Icon name="alert" />
        <span>
          <b>{gbp(data.unpotted_spend)}</b> out in no pot. Choose a pot for its category, or set a default pot.
        </span>
      </Link>
    );
  }
  if (items.length === 0) return null;
  return <div style={{ display: "grid", gap: 8, marginTop: 20 }}>{items}</div>;
}

// ---- Edit pots ------------------------------------------------------------------------------

function EditPots({
  month,
  data,
  shown,
  drafts,
  invalid,
  changed,
  saving,
  error,
  reorder,
  orderError,
  onDraft,
  onOpen,
  onAdd,
  onCancel,
  onSave,
}: {
  month: string;
  data: PotsResponse;
  shown: PotsResponse;
  drafts: Record<number, string>;
  invalid: Set<number>;
  changed: Record<number, number>;
  saving: boolean;
  error: Error | null;
  reorder: ReturnType<typeof useReorder>;
  orderError: string | null;
  onDraft: (id: number, value: string) => void;
  onOpen: (pot: Pot | "new") => void;
  onAdd: (name: string) => Promise<void>;
  onCancel: () => void;
  onSave: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const phone = usePhone();
  const byId = new Map(shown.pots.map((p) => [p.id, p]));
  const wasById = new Map(data.pots.map((p) => [p.id, p]));
  const isCurrent = month === currentMonth();
  const salary = num(data.salary);

  const add = async () => {
    const name = newName.trim();
    if (!name) return;
    setAdding(true);
    setAddError(null);
    try {
      await onAdd(name);
      setNewName("");
    } catch (e) {
      setAddError((e as Error).message);
    } finally {
      setAdding(false);
    }
  };

  // What changes: the totals, then each pot whose budget changed.
  const rows: [string, number, number, boolean?][] = [];
  if (Object.keys(changed).length > 0) {
    rows.push(["Total budget", num(data.total_budget), num(shown.total_budget), true]);
    rows.push([isCurrent ? "Left this month" : "Left", num(data.total_remaining), num(shown.total_remaining)]);
    if (salary > 0) rows.push(["Not in a pot", salary - num(data.total_budget), salary - num(shown.total_budget)]);
    for (const id of Object.keys(changed).map(Number)) {
      const was = wasById.get(id);
      const now = byId.get(id);
      if (was && now) rows.push([`${now.name} left`, num(was.remaining), num(now.remaining)]);
    }
  }

  const budgetInput = (p: Pot) => (
    <label className="money-in" style={{ width: "100%" }}>
      <span aria-hidden="true">£</span>
      <input
        className="input"
        aria-label={`${p.name} monthly budget`}
        aria-invalid={invalid.has(p.id) || undefined}
        type="text"
        inputMode="decimal"
        value={drafts[p.id] ?? ""}
        onChange={(e) => onDraft(p.id, e.target.value)}
        onFocus={(e) => e.target.select()}
      />
    </label>
  );
  const wasNote = (p: Pot) => {
    const was = wasById.get(p.id);
    if (was && changed[p.id] !== undefined) return <div className="faint small">Was {gbp(was.budget, { whole: num(was.budget) % 1 === 0 })}</div>;
    if (p.is_default) return <div className="faint small">Default</div>;
    return null;
  };
  const bar = (p: Pot, index: number) => (
    <EBar budget={num(p.budget)} net={num(p.net_spent)} pending={num(p.pending)} upfront={num(p.upfront ?? 0)} ink={inkAt(index)} today={isCurrent ? data.month_fraction : null} h={11} />
  );
  const grip = (p: Pot) =>
    shown.pots.length > 1 ? (
      <button className="grip-row btn ghost icon" data-no-drag {...reorder.gripProps(p.id, p.name)}>
        <Icon name="grip" />
      </button>
    ) : null;
  const nameButton = (p: Pot, index: number, size: number) => (
    <button className="pot-name-btn" data-no-drag onClick={() => onOpen(p)} title="Name, categories, default">
      <PotKey index={index} />
      <span className="bod" style={{ fontSize: size }}>
        {p.name}
      </span>
      <Icon name="edit" className="ic edit-ic" />
    </button>
  );

  return (
    <>
      <p id="reorder-help" className="sr-only">
        Drag a row to move the pot. On a touch screen, press and hold it first. With a keyboard, focus the grip, press Space, move it with the arrow keys and press Space again.
      </p>
      <div className="edit-grid">
        <div>
          <p className="faint" style={{ fontSize: 13.5, marginBottom: 12 }}>
            Budgets apply from {monthTitle(month)} on; earlier months keep theirs. Order, names and categories save straight away.
          </p>
          {/* desktop: a ruled table */}
          {!phone && <div className="panel">
            <table className="t">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>
                    <span className="sr-only">Order</span>
                  </th>
                  <th>Pot</th>
                  <th style={{ width: 140 }}>Monthly budget</th>
                  <th style={{ minWidth: 120 }}>Spent</th>
                  <th className="r">Left</th>
                </tr>
              </thead>
              <tbody>
                {reorder.renderOrder.map((id) => {
                  const p = byId.get(id);
                  if (!p) return null;
                  const index = shown.pots.indexOf(p);
                  return (
                    <tr key={id} {...reorder.itemProps(id)} className={`drag-row ${changed[id] !== undefined ? "sel" : ""}`}>
                      <td>{grip(p)}</td>
                      <td>
                        {nameButton(p, index, 20)}
                        <div style={{ marginLeft: 23 }}>{wasNote(p)}</div>
                      </td>
                      <td>{budgetInput(p)}</td>
                      <td>{bar(p, index)}</td>
                      <td className="r nowrap">
                        <Fig value={p.remaining} over style={{ fontSize: 23 }} />
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <td />
                  <td colSpan={2}>
                    <input
                      className="input"
                      placeholder="New pot name"
                      aria-label="New pot name"
                      value={newName}
                      maxLength={40}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && add()}
                    />
                  </td>
                  <td colSpan={2} className="r">
                    <button className="btn" onClick={add} disabled={adding || !newName.trim()}>
                      <Icon name="plus" />
                      {adding ? "Adding…" : "Add a pot"}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="faint" style={{ fontSize: 13, padding: "12px 14px", borderTop: "1px solid var(--hair)" }}>
              New pots start at £0.{" "}
              {data.pots.find((p) => p.is_default) ? `Spending with no pot goes to ${data.pots.find((p) => p.is_default)!.name}.` : ""}{" "}
              <button className="linkish" onClick={() => onOpen("new")}>
                Add a pot with categories
              </button>
            </p>
          </div>}
          {/* phone: one card per pot */}
          {phone && <div className="panel">
            {reorder.renderOrder.map((id) => {
              const p = byId.get(id);
              if (!p) return null;
              const index = shown.pots.indexOf(p);
              const ip = reorder.itemProps(id);
              return (
                <div key={id} {...ip} className="drag-row edit-card" style={{ ...ip.style, background: changed[id] !== undefined ? "var(--sel)" : "var(--bg)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    {nameButton(p, index, 19)}
                    <span className="grow" />
                    <Fig value={p.remaining} over style={{ fontSize: 20 }} />
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ width: 112, flex: "none" }}>{budgetInput(p)}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>{bar(p, index)}</div>
                    {grip(p)}
                  </div>
                  {wasNote(p) && <div style={{ marginTop: 6 }}>{wasNote(p)}</div>}
                </div>
              );
            })}
            <div style={{ padding: "12px 14px", display: "flex", gap: 8 }}>
              <input className="input" placeholder="New pot name" aria-label="New pot name" value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} />
              <button className="btn icon" aria-label="Add a pot" onClick={add} disabled={adding || !newName.trim()}>
                <Icon name="plus" />
              </button>
            </div>
          </div>}
          {(addError || orderError) && (
            <p className="err" role="alert" style={{ marginTop: 10 }}>
              {addError ?? orderError}
            </p>
          )}
          <div className="sr-only" aria-live="polite">
            {reorder.announcement}
          </div>
        </div>

        <section className="panel what-changes">
          <div className="ph desk">
            <h2>What changes</h2>
          </div>
          <div className="pb">
            {rows.length === 0 ? (
              <p className="faint">Type a budget to see what changes.</p>
            ) : (
              <dl className="kv" style={{ gridTemplateColumns: "1fr auto auto" }}>
                {rows.map(([label, was, now, whole]) => (
                  <Change key={label} label={label} was={was} now={now} whole={whole} />
                ))}
              </dl>
            )}
            {invalid.size > 0 && (
              <p className="err" style={{ marginTop: 10 }}>
                Enter an amount of £0 or more for every pot.
              </p>
            )}
            {error && <p className="err" style={{ marginTop: 10 }}>{error.message}</p>}
            <div className="edit-buttons">
              <button className="btn" onClick={onCancel} disabled={saving}>
                Cancel
              </button>
              <button className="btn pri" onClick={onSave} disabled={saving || invalid.size > 0}>
                {saving ? "Saving…" : "Save pots"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

function Change({ label, was, now, whole }: { label: string; was: number; now: number; whole?: boolean }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="faint" style={{ fontWeight: 400, textDecoration: "line-through" }}>
        {gbp(was, { whole: whole && was % 1 === 0 })}
      </dd>
      <dd>
        <Fig value={now} whole={whole && now % 1 === 0} over style={{ fontSize: 18, whiteSpace: "nowrap" }} />
      </dd>
    </>
  );
}

/** The typed budgets as numbers; any that aren't £0 or more (to the penny) are left out as invalid. */
function parseDrafts(drafts: Record<number, string>) {
  const values: Record<number, number> = {};
  const invalid = new Set<number>();
  for (const [id, raw] of Object.entries(drafts)) {
    const text = raw.trim().replace(/^£/, "").replace(/,/g, "");
    const value = Number(text);
    if (text === "" || !Number.isFinite(value) || value < 0 || !/^\d*(\.\d{0,2})?$/.test(text)) {
      invalid.add(Number(id)); // the pot keeps showing its saved budget
    } else {
      values[Number(id)] = value;
    }
  }
  return { values, invalid };
}
