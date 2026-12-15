import { useEffect, useMemo, useState } from "react";
import {
  deleteBudget,
  fetchAvailableMonths,
  fetchBudgetComparison,
  fetchBudgets,
  fetchBudgetTemplate,
  type BudgetComparisonOut,
} from "../api/client";
import { fetchFullCategories, type Category } from "../api/labelling";
import BudgetForm, { type CategoryFormRow, type IncomeFormRow } from "../components/BudgetForm";
import { useFetch } from "../hooks/useFetch";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { inkAt, PotKey, usePotOrder } from "../ui/ink";
import { EBar, Pie, type Slice } from "../ui/marks";
import { usePhone } from "../ui/media";
import { Fig, gbp } from "../ui/money";
import { Page, Panel } from "../ui/Page";

const KEY = "pots.budget";
const monthLong = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

type Draft = { categories: CategoryFormRow[]; incomeItems: IncomeFormRow[] } | null;

/** A budget against what was really spent, category by category, in the month you choose. */
export default function Budgeting() {
  const [view, setView] = useState<"plan" | "form">("plan");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  const { data: budgets, loading, error, refetch } = useFetch(fetchBudgets);
  const [chosen, setChosen] = useState<number | null>(() => Number(localStorage.getItem(KEY)) || null);
  const budget = budgets?.find((b) => b.id === chosen) ?? budgets?.[0] ?? null;
  const [months, setMonths] = useState<string[]>([]);
  const [month, setMonth] = useState("");
  const [cmp, setCmp] = useState<BudgetComparisonOut | null>(null);
  const [cmpError, setCmpError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const phone = usePhone();

  useEffect(() => {
    fetchAvailableMonths()
      .then((m) => {
        setMonths(m);
        setMonth((cur) => cur || m[0] || "");
      })
      .catch(() => setMonths([]));
  }, []);

  useEffect(() => {
    if (!budget || !month) return;
    let stale = false;
    setCmpError(null);
    fetchBudgetComparison(budget.id, month)
      .then((c) => !stale && setCmp(c))
      .catch((e) => !stale && setCmpError((e as Error).message));
    return () => {
      stale = true;
    };
  }, [budget?.id, month, budget?.updated_at]);

  const choose = (id: number) => {
    setChosen(id);
    localStorage.setItem(KEY, String(id));
  };

  if (view === "form") {
    return (
      <Page title={editingId ? "Edit budget" : "New budget"} back={{ to: "/budgeting", label: "Budgeting" }}>
        <BudgetForm
          budgetId={editingId}
          initialData={draft}
          onSave={() => {
            setView("plan");
            refetch();
          }}
          onCancel={() => setView("plan")}
        />
      </Page>
    );
  }

  const startNew = (d: Draft) => {
    setEditingId(null);
    setDraft(d);
    setView("form");
  };

  const picker = budgets && budgets.length > 0 && (
    <div className="budget-pick">
      <select className="select" aria-label="Budget" value={budget?.id ?? ""} onChange={(e) => choose(Number(e.target.value))}>
        {budgets.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      {months.length > 0 && (
        <select className="select" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLong(m)}
            </option>
          ))}
        </select>
      )}
    </div>
  );

  return (
    <Page
      title="Budgeting"
      sub={budget ? `${budget.name}${month ? ` · ${monthLong(month)}` : ""}` : undefined}
    >
      {loading && !budgets ? (
        <p className="faint">Loading…</p>
      ) : error ? (
        <div className="panel empty">
          <h3>Couldn't load budgets</h3>
          <p className="muted">{error}</p>
          <button className="btn" onClick={refetch}>
            Try again
          </button>
        </div>
      ) : !budget ? (
        <div className="budget-first">
          <div className="panel empty">
            <h3>No budget yet</h3>
            <p className="muted">A budget plans each category's month. Start from what you usually spend, or from nothing.</p>
          </div>
          <NewBudget onStart={startNew} />
        </div>
      ) : (
        <div className="budget-grid">
          <div className="budget-main">
            {phone && picker}
            {cmpError && <p className="err">{cmpError}</p>}
            {!cmp ? (
              months.length === 0 ? (
                <div className="panel empty">
                  <h3>No months to compare yet</h3>
                  <p className="muted">Once payments come in, each month's spending is set against this budget.</p>
                </div>
              ) : (
                <p className="faint">Loading…</p>
              )
            ) : (
              <Comparison cmp={cmp} phone={phone} />
            )}
          </div>
          <div className="budget-side">
            {!phone && picker}
            {cmp && <Pies cmp={cmp} />}
            <div className="row-flex" style={{ margin: "16px 0 24px", flexWrap: "wrap" }}>
              <button
                className="btn"
                onClick={() => {
                  setEditingId(budget.id);
                  setDraft(null);
                  setView("form");
                }}
              >
                <Icon name="edit" />
                Edit budget
              </button>
              <button className="btn ghost" onClick={() => setDeleting(true)}>
                <Icon name="trash" />
                Delete
              </button>
            </div>
            <NewBudget onStart={startNew} />
          </div>
        </div>
      )}
      {deleting && budget && (
        <Dialog
          title={`Delete ${budget.name}?`}
          onClose={() => setDeleting(false)}
          foot={
            <>
              <button className="btn" onClick={() => setDeleting(false)}>
                Keep it
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  await deleteBudget(budget.id);
                  setDeleting(false);
                  setChosen(null);
                  localStorage.removeItem(KEY);
                  setCmp(null);
                  refetch();
                }}
              >
                <Icon name="trash" />
                Delete
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0 }}>The budget's plan goes; your payments stay as they are.</p>
        </Dialog>
      )}
    </Page>
  );
}

/** Which pot each category is in, for its key and ink. */
function useCategoryInk() {
  const pots = usePotOrder();
  const [cats, setCats] = useState<Category[]>([]);
  useEffect(() => {
    fetchFullCategories().then(setCats).catch(() => setCats([]));
  }, []);
  return useMemo(() => {
    const at = new Map(pots.map((p, i) => [p.id, i]));
    const byName = new Map(cats.map((c) => [c.name, c]));
    return {
      pots,
      index: (name: string) => {
        const c = byName.get(name);
        return c?.pot_id != null ? at.get(c.pot_id) ?? -1 : -1;
      },
      pot: (name: string) => {
        const c = byName.get(name);
        return c?.pot_id != null ? pots.find((p) => p.id === c.pot_id)?.name ?? null : null;
      },
    };
  }, [pots, cats]);
}

function Comparison({ cmp, phone }: { cmp: BudgetComparisonOut; phone: boolean }) {
  const ink = useCategoryInk();
  const rows = [...cmp.categories].sort((a, b) => {
    const ia = ink.index(a.category);
    const ib = ink.index(b.category);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || Number(b.projected) - Number(a.projected);
  });
  const incomeDiff = Number(cmp.total_actual_income) - Number(cmp.total_projected_income);
  return (
    <>
      <Panel bodyClass={null}>
        {phone ? (
          <div className="card-list" style={{ border: 0 }}>
            {rows.map((r) => {
              const over = Number(r.actual) > Number(r.projected);
              const i = ink.index(r.category);
              return (
                <div key={r.category} className={`budget-card ${over ? "over" : ""}`}>
                  <div className="row-flex">
                    <b className="grow">{r.category}</b>
                    <Fig value={Number(r.projected) - Number(r.actual)} over style={{ fontSize: 18 }} />
                  </div>
                  <EBar budget={Number(r.projected)} net={Number(r.actual)} ink={i >= 0 ? inkAt(i) : "var(--ink-3)"} h={9} />
                  <div className="faint small row-flex">
                    <span className="cat grow">
                      <PotKey index={i} />
                      {ink.pot(r.category) ?? "No pot"}
                    </span>
                    {gbp(Number(r.actual))} of {gbp(Number(r.projected), { whole: true })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <table className="t compact budget-t">
            <thead>
              <tr>
                <th>Category</th>
                <th>Pot</th>
                <th style={{ width: 112 }}>
                  <span className="sr-only">Spent of budget</span>
                </th>
                <th className="r">Spent</th>
                <th className="r">Budget</th>
                <th className="r">Left</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const over = Number(r.actual) > Number(r.projected);
                const i = ink.index(r.category);
                return (
                  <tr key={r.category} className={over ? "sel" : ""}>
                    <td className="nowrap" style={{ fontWeight: 600 }}>
                      {r.category}
                    </td>
                    <td>
                      <span className="cat faint small">
                        <PotKey index={i} />
                        {ink.pot(r.category) ?? "No pot"}
                      </span>
                    </td>
                    <td>
                      <EBar w={96} budget={Number(r.projected)} net={Number(r.actual)} ink={i >= 0 ? inkAt(i) : "var(--ink-3)"} h={9} label={`${r.category}: ${gbp(Number(r.actual))} of ${gbp(Number(r.projected))}`} />
                    </td>
                    <td className="r">
                      <Fig value={Number(r.actual)} />
                    </td>
                    <td className="r faint">
                      <Fig value={Number(r.projected)} whole />
                    </td>
                    <td className="r">
                      <Fig value={Number(r.projected) - Number(r.actual)} over style={{ fontSize: 18 }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>
                  <b>All spending</b>
                </td>
                <td className="r">
                  <Fig value={Number(cmp.total_actual_spend)} style={{ fontWeight: 600 }} />
                </td>
                <td className="r faint">
                  <Fig value={Number(cmp.total_projected_spend)} whole />
                </td>
                <td className="r">
                  <Fig value={Number(cmp.total_projected_spend) - Number(cmp.total_actual_spend)} over style={{ fontSize: 18 }} />
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </Panel>

      {cmp.income.length > 0 && (
        <Panel title="Money in" bodyClass={null} style={{ marginTop: 22 }}>
          <table className="t compact">
            <thead>
              <tr>
                <th>Type</th>
                <th className="r">Planned</th>
                <th className="r">Actual</th>
                <th className="r">Difference</th>
              </tr>
            </thead>
            <tbody>
              {cmp.income.map((r) => (
                <tr key={r.income_type}>
                  <td style={{ fontWeight: 600 }}>{r.income_type === "Money From Friends" ? "Money from friends" : r.income_type}</td>
                  <td className="r faint">
                    <Fig value={Number(r.projected)} />
                  </td>
                  <td className="r">
                    <Fig value={Number(r.actual)} />
                  </td>
                  <td className="r">
                    <Fig value={Number(r.actual) - Number(r.projected)} plus over />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  <b>All money in</b>
                </td>
                <td className="r faint">
                  <Fig value={Number(cmp.total_projected_income)} />
                </td>
                <td className="r">
                  <Fig value={Number(cmp.total_actual_income)} style={{ fontWeight: 600 }} />
                </td>
                <td className="r">
                  <Fig value={incomeDiff} plus over />
                </td>
              </tr>
            </tfoot>
          </table>
        </Panel>
      )}

      <dl className="kv surplus">
        <dt>Planned to save</dt>
        <dd>
          <Fig value={Number(cmp.projected_surplus)} over className={Number(cmp.projected_surplus) >= 0 ? "in" : ""} />
        </dd>
        <dt>Saved</dt>
        <dd>
          <Fig value={Number(cmp.actual_surplus)} over className={Number(cmp.actual_surplus) >= 0 ? "in" : ""} />
        </dd>
      </dl>
    </>
  );
}

function Pies({ cmp }: { cmp: BudgetComparisonOut }) {
  const ink = useCategoryInk();
  const slices = (key: "projected" | "actual"): Slice[] => {
    const rows = cmp.categories
      .filter((r) => Number(r[key]) > 0)
      .map((r) => ({ r, i: ink.index(r.category) }))
      .sort((a, b) => (a.i < 0 ? 99 : a.i) - (b.i < 0 ? 99 : b.i));
    let last = -2;
    let alt = false;
    return rows.map(({ r, i }) => {
      alt = i === last ? !alt : false;
      last = i;
      return { name: r.category, v: Number(r[key]), ink: i >= 0 ? inkAt(i) : "var(--ink-3)", alt };
    });
  };
  return (
    <Panel bodyClass={null}>
      <div className="pb pies">
        <div>
          <b>Planned</b>
          <Pie size={156} slices={slices("projected")} center={gbp(Number(cmp.total_projected_spend), { whole: true })} label="budget" />
        </div>
        <div>
          <b>Actual</b>
          <Pie size={156} slices={slices("actual")} center={gbp(Number(cmp.total_actual_spend), { whole: true })} label="spent" />
        </div>
      </div>
      <div className="pie-legend muted">
        {ink.pots.map((p, i) => (
          <span key={p.id} className="cat">
            <PotKey index={i} />
            {p.name}
          </span>
        ))}
      </div>
    </Panel>
  );
}

function NewBudget({ onStart }: { onStart: (d: Draft) => void }) {
  const [from, setFrom] = useState<"history" | "blank">("history");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const create = async () => {
    if (from === "blank") return onStart(null);
    setBusy(true);
    setNote(null);
    try {
      const tmpl = await fetchBudgetTemplate();
      if (tmpl.months_analyzed === 0 || tmpl.categories.length === 0) {
        setNote("There isn't enough history yet, so this starts blank.");
        onStart(null);
        return;
      }
      onStart({
        categories: tmpl.categories.map((cat) => ({
          category: cat.category,
          useLineItems: true,
          projectedTotal: "",
          lineItems: cat.line_items.map((li) => ({ description: li.merchant, amount: li.median_amount })),
        })),
        incomeItems: [],
      });
    } catch {
      setNote("Couldn't read your history, so this starts blank.");
      onStart(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="New budget">
      <div role="radiogroup" aria-label="Start from">
        <label className="opt">
          <input type="radio" className="radio" name="new-budget" checked={from === "history"} onChange={() => setFrom("history")} />
          <span>
            From my history
            <small>What you usually spend in each category, merchant by merchant</small>
          </span>
        </label>
        <label className="opt">
          <input type="radio" className="radio" name="new-budget" checked={from === "blank"} onChange={() => setFrom("blank")} />
          <span>Blank</span>
        </label>
      </div>
      {note && <p className="note">{note}</p>}
      <button className="btn pri block" style={{ marginTop: 12 }} onClick={create} disabled={busy}>
        {busy ? "Reading your history…" : "Create budget"}
      </button>
    </Panel>
  );
}
