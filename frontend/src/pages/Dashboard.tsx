import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getGraphVisibility, GRAPH_ITEMS, setGraphVisible, type GraphId } from "../hooks/useGraphSettings";
import {
  fetchCategoryDrilldown,
  fetchImportHistory,
  fetchIncomeVsExpenses,
  fetchMerchantBreakdown,
  fetchMonthlySpend,
  fetchSpendingFlow,
  recategoriseTransactions,
  type IncomeVsExpenses,
  type MonthlySpend,
  type StatementOut,
} from "../api/client";
import { fetchFullCategories, type Category } from "../api/labelling";
import { fetchPots, type Pot } from "../api/pots";
import CategoryMonthTable from "../components/charts/CategoryMonthTable";
import CategoryPieChart from "../components/charts/CategoryPieChart";
import SpendingFlowChart from "../components/charts/SpendingFlow";
import { useFetch } from "../hooks/useFetch";
import { Icon } from "../ui/Icon";
import { MoreMenu } from "../ui/MoreMenu";
import { inkAt, PotKey, repeats, usePotOrder, type InkPot } from "../ui/ink";
import { Lines, niceScale, Stack, useWidth, type Series } from "../ui/marks";
import { usePhone } from "../ui/media";
import { Fig, gbp } from "../ui/money";
import { Page, Panel } from "../ui/Page";

/** First day of the last 3 months of the range (its end month and the two
 *  before), not before the range starts. No end date means up to today. */
function lastThreeMonthsStart(startDate: string, endDate: string): string {
  const end = endDate ? new Date(`${endDate}T00:00:00`) : new Date();
  const d = new Date(end.getFullYear(), end.getMonth() - 2, 1);
  const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  return startDate && startDate > first ? startDate : first;
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Compute the default date range from imported statement date ranges.
 *  If both AMEX and Chase are present, intersect their ranges and snap to whole calendar months.
 *  If only one source, return null (show all data). */
function computeDefaultDateRange(statements: StatementOut[]): { start: string; end: string } | null {
  const amex = statements.filter((s) => s.source === "amex");
  const chase = statements.filter((s) => s.source === "chase");
  if (amex.length === 0 || chase.length === 0) return null;
  const dates = (stmts: StatementOut[]) => {
    const starts = stmts.map((s) => s.period_start).filter(Boolean) as string[];
    const ends = stmts.map((s) => s.period_end).filter(Boolean) as string[];
    if (starts.length === 0 || ends.length === 0) return null;
    return { min: starts.sort()[0], max: ends.sort().reverse()[0] };
  };
  const amexRange = dates(amex);
  const chaseRange = dates(chase);
  if (!amexRange || !chaseRange) return null;
  const overlapStart = amexRange.min > chaseRange.min ? amexRange.min : chaseRange.min;
  const overlapEnd = amexRange.max < chaseRange.max ? amexRange.max : chaseRange.max;
  if (overlapStart >= overlapEnd) return null;
  // Snap to whole calendar months inside the overlap
  const os = new Date(overlapStart + "T00:00:00");
  const firstMonth = os.getDate() === 1 ? new Date(os.getFullYear(), os.getMonth(), 1) : new Date(os.getFullYear(), os.getMonth() + 1, 1);
  const oe = new Date(overlapEnd + "T00:00:00");
  const lastDayOfMonth = new Date(oe.getFullYear(), oe.getMonth() + 1, 0);
  const lastMonth = oe >= lastDayOfMonth ? lastDayOfMonth : new Date(oe.getFullYear(), oe.getMonth(), 0);
  if (firstMonth > lastMonth) return null;
  return { start: iso(firstMonth), end: iso(lastMonth) };
}

type Preset = "12m" | "year" | "lastyear" | "all" | "statements" | "custom";

function presetRange(p: Preset): { start: string; end: string } {
  const now = new Date();
  if (p === "12m") return { start: iso(new Date(now.getFullYear(), now.getMonth() - 11, 1)), end: "" };
  if (p === "year") return { start: `${now.getFullYear()}-01-01`, end: "" };
  if (p === "lastyear") return { start: `${now.getFullYear() - 1}-01-01`, end: `${now.getFullYear() - 1}-12-31` };
  return { start: "", end: "" };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthShort = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;
const monthLong = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** A chart drawn at its container's width, so its text stays the size it was set. */
function Measured({ children, className }: { children: (w: number) => React.ReactNode; className?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref} className={className} style={{ minWidth: 0 }}>
      {w > 0 && children(w)}
    </div>
  );
}

/** A panel that can be folded away; for the detailed charts below the main ones. */
function Fold({ title, children, menu }: { title: string; children: React.ReactNode; menu: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel
      title={title}
      extra={
        <>
          <button className="btn sm ghost" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} ${title}`} onClick={() => setOpen((o) => !o)}>
            <Icon name={open ? "chevronD" : "chevronR"} />
            {open ? "Close" : "Open"}
          </button>
          {menu}
        </>
      }
      bodyClass={open ? "pb" : null}
    >
      {open ? children : null}
    </Panel>
  );
}

interface PotSeries {
  id: number | null;
  name: string;
  ink: string;
  index: number;
  vals: number[];
  budget: number | null;
  categories: string[];
  /** Every pot together: the drilldown's view when no pot is chosen. */
  all?: boolean;
}

/** Each month stacked by pot, a pot month by month, in and out, merchants, what was saved. */
export default function Dashboard() {
  const [graphs, setGraphs] = useState(getGraphVisibility);
  const [justHidden, setJustHidden] = useState<GraphId | null>(null);
  const show = (id: GraphId, visible: boolean) => {
    setGraphVisible(id, visible);
    setGraphs(getGraphVisibility());
    setJustHidden(visible ? null : id);
  };
  const labelOf = (id: GraphId) => GRAPH_ITEMS.find((g) => g.id === id)!.label;
  /** The ••• on a graph: hide it here, rather than in Settings. */
  const menu = (id: GraphId, title: string = labelOf(id)) => <MoreMenu label={title} items={[{ label: "Hide this graph", onSelect: () => show(id, false) }]} />;
  const phone = usePhone();
  const [preset, setPreset] = useState<Preset>("12m");
  const [startDate, setStartDate] = useState(() => presetRange("12m").start);
  const [endDate, setEndDate] = useState("");
  const [statementsRange, setStatementsRange] = useState<{ start: string; end: string } | null>(null);
  const [recategorising, setRecategorising] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  // Both cards' statements cover the same months: offer (and start on) just those.
  useEffect(() => {
    fetchImportHistory()
      .then((statements) => {
        const range = computeDefaultDateRange(statements);
        if (range) {
          setStatementsRange(range);
          setPreset("statements");
          setStartDate(range.start);
          setEndDate(range.end);
        }
      })
      .catch(() => {});
  }, []);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p === "custom") return;
    const r = p === "statements" && statementsRange ? statementsRange : presetRange(p);
    setStartDate(r.start);
    setEndDate(r.end);
  };

  const s = startDate || undefined;
  const e = endDate || undefined;
  const { data: monthly } = useFetch(() => fetchMonthlySpend(s, e), [startDate, endDate, version]);
  const { data: inOut } = useFetch(() => fetchIncomeVsExpenses(s, e), [startDate, endDate, version]);
  const { data: merchants } = useFetch(() => fetchMerchantBreakdown(s, e, 8), [startDate, endDate, version]);
  const categoryTableStart = useMemo(() => lastThreeMonthsStart(startDate, endDate), [startDate, endDate]);
  const { data: categoryTableData, refetch: refetchCategoryTable } = useFetch(
    () => fetchMonthlySpend(categoryTableStart, e, true),
    [categoryTableStart, endDate, version]
  );
  const { data: spendingFlow } = useFetch(() => (graphs.spending_flow ? fetchSpendingFlow(s, e) : Promise.resolve(null)), [startDate, endDate, version]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [pots, setPots] = useState<Pot[] | null>(null);
  const order = usePotOrder();
  useEffect(() => {
    fetchFullCategories().then(setCategories).catch(() => setCategories([]));
    fetchPots()
      .then((r) => setPots(r.pots))
      .catch(() => setPots(null));
  }, [version]);

  const months = useMemo(() => {
    const set = new Set<string>();
    (monthly ?? []).forEach((r) => set.add(r.month));
    (inOut ?? []).forEach((r) => set.add(r.month));
    return [...set].sort();
  }, [monthly, inOut]);

  const series = useMemo(() => potSeries(monthly ?? [], months, categories, pots, order), [monthly, months, categories, pots, order]);
  /** Past six pots the legend would crowd the panel title, so it moves above the chart. */
  const crowded = series.length > 6;
  const totals = months.map((_, i) => series.reduce((a, p) => a + p.vals[i], 0));
  const budgetTotal = pots ? pots.reduce((a, p) => a + Number(p.budget), 0) : null;
  // In, out and saved only count whole months: this month's salary may not be in yet.
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const wholeInOut = (inOut ?? []).filter((r) => r.month < thisMonth);
  const inOutShown = wholeInOut.length > 0 ? wholeInOut : inOut ?? [];
  const inOutMonths = months.filter((m) => inOutShown.some((r) => r.month === m));
  // Opens on every pot; choosing a pot looks closer, choosing it again lets it go.
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked != null && picked < series.length ? picked : -1;
  const pick = (i: number) => setPicked((p) => (p === i ? null : i));

  const rangeLabel =
    months.length === 0
      ? "No payments yet"
      : months.length === 1
        ? monthLong(months[0])
        : `${monthShort(months[0])} ${months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4) ? months[0].slice(0, 4) + " " : ""}– ${monthLong(months[months.length - 1])}`;

  const recategorise = async () => {
    setRecategorising(true);
    setNote(null);
    try {
      const result = await recategoriseTransactions();
      setNote(`Recategorised ${result.updated} payment${result.updated === 1 ? "" : "s"}.`);
      setVersion((v) => v + 1);
    } catch (err) {
      setNote(`Couldn't recategorise: ${(err as Error).message}`);
    } finally {
      setRecategorising(false);
    }
  };

  const actions = (
    <div className="dash-acts">
      <select className="select" aria-label="Months shown" value={preset} onChange={(ev) => choose(ev.target.value as Preset)}>
        {statementsRange && <option value="statements">Months both cards cover</option>}
        <option value="12m">Last 12 months</option>
        <option value="year">This year</option>
        <option value="lastyear">Last year</option>
        <option value="all">All time</option>
        <option value="custom">Choose dates…</option>
      </select>
      {preset === "custom" && (
        <>
          <input className="input" type="date" aria-label="From" value={startDate} onChange={(ev) => setStartDate(ev.target.value)} />
          <input className="input" type="date" aria-label="To" value={endDate} onChange={(ev) => setEndDate(ev.target.value)} />
        </>
      )}
      <button className="btn" onClick={recategorise} disabled={recategorising}>
        <Icon name="refresh" />
        {recategorising ? "Recategorising…" : "Recategorise"}
      </button>
    </div>
  );

  const every = Math.max(1, Math.ceil(months.length / (phone ? 6 : 12)));
  const labels = months.map(monthShort);
  const pot: PotSeries =
    sel >= 0
      ? series[sel]
      : {
          id: null,
          name: "All pots",
          ink: "var(--ink)",
          index: -1,
          vals: totals,
          budget: budgetTotal,
          categories: [...new Set(series.flatMap((p) => p.categories))],
          all: true,
        };
  const showDrill = graphs.pot_drilldown && series.length > 0;
  const showYear = graphs.year_summary;
  const allHidden = !Object.values(graphs).some(Boolean);

  return (
    <Page title="Dashboard" sub={rangeLabel} actions={actions}>
      {note && (
        <div className="callout" role="status" style={{ marginBottom: 20 }}>
          <Icon name="check" />
          {note}
          <span className="grow" />
          <button className="btn sm ghost icon" aria-label="Dismiss" onClick={() => setNote(null)}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {justHidden && (
        <div className="toast" role="status">
          {labelOf(justHidden)} is hidden. You can bring it back in Settings.
          <button className="btn sm" onClick={() => show(justHidden, true)}>
            Undo
          </button>
          <button className="btn sm ghost icon" aria-label="Dismiss" onClick={() => setJustHidden(null)}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {!monthly || !inOut ? (
        <p className="faint">Loading…</p>
      ) : months.length === 0 ? (
        <div className="panel empty">
          <h3>Nothing to show yet</h3>
          <p className="muted">Once payments come in from a bank or a statement, each month appears here.</p>
        </div>
      ) : allHidden ? (
        <div className="panel empty">
          <h3>Every graph is hidden</h3>
          <p className="muted">
            Choose which ones to show in <Link to="/settings">Settings</Link>.
          </p>
        </div>
      ) : (
        <div className="dash">
          {graphs.monthly_spend && (
            <Panel
              title="Each month"
              extra={
                <>
                  {!phone && !crowded && <span className="dash-legend">
                    {series.map((p, i) => (
                      <button key={p.name} className={`cat plain-btn ${i === sel ? "on" : ""}`} aria-pressed={i === sel} onClick={() => pick(i)}>
                        <PotKey index={p.index} />
                        {p.name}
                      </button>
                    ))}
                  </span>}
                  {menu("monthly_spend")}
                </>
              }
              bodyClass="pb chart-pb"
            >
              {(phone || crowded) && (
                <span className="dash-legend" style={{ marginBottom: 10, justifyContent: "flex-start" }}>
                  {series.map((p, i) => (
                    <button key={p.name} className={`cat plain-btn ${i === sel ? "on" : ""}`} aria-pressed={i === sel} onClick={() => pick(i)}>
                      <PotKey index={p.index} />
                      {p.name}
                    </button>
                  ))}
                </span>
              )}
              <Measured>
                {(w) => (
                  <Stack
                    w={w}
                    h={phone ? 220 : 300}
                    months={labels}
                    pots={series.map((p) => ({ name: p.name, ink: p.ink, vals: p.vals, rep: repeats(p.index) }))}
                    budgets={months.map(() => budgetTotal)}
                    sel={graphs.pot_drilldown ? sel : -1}
                    totals={!phone && w > 640}
                    every={every}
                    onSelect={graphs.pot_drilldown ? pick : undefined}
                  />
                )}
              </Measured>
              {graphs.pot_drilldown && (
                <p className="note" style={{ margin: "6px 0 0" }}>
                  {sel >= 0 ? `Choose ${pot.name} again to see every pot.` : "Choose a pot to see it month by month."}
                </p>
              )}
            </Panel>
          )}

          {(showDrill || showYear) && (
            <div className={`dash-row drill ${showDrill ? "" : "solo"}`}>
              {showDrill && <PotDrill key={pot.name} pot={pot} months={months} labels={labels} every={every} start={s} end={e} phone={phone} menu={menu("pot_drilldown", pot.name)} />}
              {showYear && (
                <YearPanel
                  inOut={inOutShown}
                  months={inOutMonths}
                  totals={totals.filter((_, i) => inOutMonths.includes(months[i]))}
                  budget={budgetTotal}
                  menu={menu("year_summary")}
                />
              )}
            </div>
          )}

          {(graphs.income_vs_expenses || graphs.spending_by_category) && (
            <div className="dash-row two">
              {graphs.income_vs_expenses && <InAndOut inOut={inOutShown} labels={inOutMonths.map(monthShort)} months={inOutMonths} every={every} menu={menu("income_vs_expenses")} />}
              {graphs.spending_by_category && <WhereItWent series={series} months={months} inOut={inOut ?? []} menu={menu("spending_by_category")} />}
            </div>
          )}

          {(graphs.top_merchants || graphs.unspent_money) && (
            <div className="dash-row two rev">
              {graphs.top_merchants && (
                <Panel title="Top merchants" extra={menu("top_merchants")}>
                  {(merchants ?? []).length === 0 ? (
                    <p className="note">No merchants in these months.</p>
                  ) : (
                    <div className="merch-bars">
                      {(merchants ?? []).map((m) => (
                        <div key={m.merchant} className="merch-bar">
                          <div className="row-flex">
                            <span className="grow">{m.merchant}</span>
                            <span className="faint small">{m.count}×</span>
                            <b>{gbp(Number(m.total), { whole: true })}</b>
                          </div>
                          <div className="merch-track">
                            <i style={{ width: `${(Number(m.total) / Number(merchants![0].total)) * 100}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              )}
              {graphs.unspent_money && <SavedEach inOut={inOutShown} months={inOutMonths} menu={menu("unspent_money")} />}
            </div>
          )}

          {graphs.category_rings && (
            <Fold title="Spending by category" menu={menu("category_rings")}>
              <CategoryPieChart startDate={s} endDate={e} />
            </Fold>
          )}
          {graphs.spending_flow && (
            <Fold title="Spending flow" menu={menu("spending_flow")}>{spendingFlow ? <SpendingFlowChart data={spendingFlow} /> : <p className="faint">Loading…</p>}</Fold>
          )}
          {graphs.category_month_table && (
            <Fold title="Categories by month, last 3 months" menu={menu("category_month_table")}>
              <CategoryMonthTable data={categoryTableData ?? []} onDataChanged={refetchCategoryTable} />
            </Fold>
          )}
        </div>
      )}
    </Page>
  );
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

/** Monthly spending by category, gathered into pots in their order. Spending with no pot
 *  counts in the default pot, as it does on Pots; without pots it gets its own band. */
function potSeries(rows: MonthlySpend[], months: string[], categories: Category[], pots: Pot[] | null, order: InkPot[]): PotSeries[] {
  const list: { id: number; name: string; budget: number | null; is_default?: boolean }[] = pots
    ? pots.map((p) => ({ id: p.id, name: p.name, budget: Number(p.budget), is_default: p.is_default }))
    : order.map((p) => ({ id: p.id, name: p.name, budget: null }));
  const at = new Map(months.map((m, i) => [m, i]));
  const potOfCat = new Map(categories.map((c) => [c.name, c.pot_id]));
  const fallback = list.find((p) => p.is_default)?.id ?? null;
  const out: PotSeries[] = list.map((p, i) => ({ id: p.id, name: p.name, ink: inkAt(i), index: i, vals: months.map(() => 0), budget: p.budget, categories: [] }));
  const byId = new Map(out.map((p) => [p.id, p]));
  let none: PotSeries | null = null;
  for (const r of rows) {
    const i = at.get(r.month);
    if (i == null) continue;
    const target = byId.get(potOfCat.get(r.category) ?? fallback ?? -1) ?? (fallback != null ? byId.get(fallback) : undefined);
    const s =
      target ??
      (none ??= { id: null, name: "No pot", ink: "var(--ink-3)", index: -1, vals: months.map(() => 0), budget: null, categories: [] });
    s.vals[i] += Number(r.total);
    if (!s.categories.includes(r.category)) s.categories.push(r.category);
  }
  return none ? [...out, none] : out;
}

const LINE_DASH = ["", "6 4", "2 3", "9 3 2 3", "1 4"];

/** Shorter, steadier names for statement descriptions: "TESCO STORES 2041" → "Tesco Stores". */
function shortName(desc: string): string {
  const cut = desc.split(/[\d*#]/)[0].replace(/[^\p{L}\s.&'-]/gu, " ").trim();
  const words = (cut || desc).split(/\s+/).slice(0, 3).join(" ");
  return words.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

function PotDrill({
  pot,
  months,
  labels,
  every,
  start,
  end,
  phone,
  menu,
}: {
  pot: PotSeries;
  months: string[];
  labels: string[];
  every: number;
  start?: string;
  end?: string;
  phone: boolean;
  menu: React.ReactNode;
}) {
  const [view, setView] = useState<"total" | "items">("total");
  const [cat, setCat] = useState<string | null>(null);
  const [items, setItems] = useState<{ name: string; vals: number[] }[] | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set(["Everything else"]));
  const cats = cat ? [cat] : pot.categories;

  // Itemised: each category's payments by description, gathered into merchants.
  useEffect(() => {
    if (view !== "items") return;
    let stale = false;
    setItems(null);
    Promise.all(cats.map((c) => fetchCategoryDrilldown(c, start, end).catch(() => [])))
      .then((lists) => {
        if (stale) return;
        const at = new Map(months.map((m, i) => [m, i]));
        const by = new Map<string, number[]>();
        for (const row of lists.flat()) {
          const i = at.get(row.month);
          if (i == null) continue;
          const name = shortName(row.description);
          const v = by.get(name) ?? months.map(() => 0);
          v[i] += Number(row.total);
          by.set(name, v);
        }
        const ranked = [...by.entries()].sort((a, b) => sum(b[1]) - sum(a[1]));
        const top = ranked.slice(0, 5).map(([name, vals]) => ({ name, vals }));
        const rest = ranked.slice(5);
        if (rest.length) top.push({ name: "Everything else", vals: months.map((_, i) => sum(rest.map(([, v]) => v[i]))) });
        setItems(top);
      })
      .catch(() => !stale && setItems([]));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cat, pot.name, start, end, months.join()]);

  const totalVals = pot.vals;
  const catVals = useCatVals(cat, months, start, end);
  const shown = cat ? catVals : totalVals;
  const visibleItems = (items ?? []).filter((it) => !hidden.has(it.name));
  const top = Math.max(
    1,
    ...(view === "total" ? [...shown, cat ? 0 : pot.budget ?? 0] : visibleItems.flatMap((it) => it.vals))
  );
  // Net spending can dip below nothing (money back, or from people, beat the spending).
  const low = Math.min(0, ...(view === "total" ? shown : visibleItems.flatMap((it) => it.vals)));
  const scale = niceScale(low < 0 ? low * 1.08 : 0, top * 1.08, 4);
  const lineSeries: Series[] =
    view === "total"
      ? [
          ...(pot.budget != null && !cat ? [{ vals: months.map(() => pot.budget as number), color: "var(--ink-2)", width: 1.5, dash: "6 4", straight: true, name: "Budget" }] : []),
          { vals: shown, color: pot.ink, width: 2.5, dots: true, name: cat ?? "Spent" },
        ]
      : visibleItems.map((it) => {
          const n = (items ?? []).indexOf(it);
          return { vals: it.vals, color: it.name === "Everything else" ? "var(--ink-3)" : inkAt(n), dash: LINE_DASH[n % LINE_DASH.length] || undefined, width: 2.25, name: it.name };
        });

  return (
    <Panel
      title={
        <span className="row-flex" style={{ gap: 10, minWidth: 0 }}>
          {!pot.all && <PotKey index={pot.index} />}
          <h2>{pot.name}</h2>
        </span>
      }
      extra={
        <>
        <div className="seg sm" role="radiogroup" aria-label="Show">
          {(
            [
              ["total", "Total"],
              ["items", "Itemised"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)}>
              {l}
            </button>
          ))}
        </div>
        {menu}
        </>
      }
    >
      <div className="drill-chips">
        <div className="hscroll">
          <div className="row-flex" style={{ gap: 8 }}>
            {[null, ...pot.categories].map((c) => (
              <button key={c ?? "all"} className={`chip ${cat === c ? "on" : ""}`} aria-pressed={cat === c} onClick={() => setCat(c)}>
                {c ?? "All"}
              </button>
            ))}
          </div>
        </div>
        {view === "total" && pot.budget != null && !cat && (
          <span className="muted small nowrap row-flex" style={{ gap: 8 }}>
            <svg width="24" height="8" aria-hidden="true">
              <line x1="0" x2="24" y1="4" y2="4" stroke="var(--ink-2)" strokeWidth="1.5" strokeDasharray="6 4" />
            </svg>
            Budget {gbp(pot.budget, { whole: true })}
          </span>
        )}
      </div>
      {view === "items" && items == null ? (
        <p className="faint">Loading…</p>
      ) : (
        <div className={view === "items" && !phone ? "drill-items" : ""}>
          <Measured>
            {(w) => (
              <Lines
                w={w}
                h={phone ? 200 : 250}
                series={lineSeries}
                ymin={scale.min}
                ymax={scale.max}
                ystep={scale.step}
                labels={labels}
                every={every}
                padR={46}
                aria={`${cat ?? pot.name} each month${view === "items" ? ", by merchant" : ""}`}
              />
            )}
          </Measured>
          {view === "items" && items && (
            <div className="drill-list">
              {items.length === 0 && <p className="note">No payments in these months.</p>}
              {items.map((it, n) => {
                const off = hidden.has(it.name);
                const color = it.name === "Everything else" ? "var(--ink-3)" : inkAt(n);
                return (
                  <label key={it.name} className="opt center drill-item">
                    <input
                      type="checkbox"
                      className="check"
                      checked={!off}
                      onChange={() =>
                        setHidden((h) => {
                          const next = new Set(h);
                          if (next.has(it.name)) next.delete(it.name);
                          else next.add(it.name);
                          return next;
                        })
                      }
                    />
                    <svg width="24" height="8" aria-hidden="true">
                      <line x1="0" x2="24" y1="4" y2="4" stroke={color} strokeWidth="2.25" strokeDasharray={LINE_DASH[n % LINE_DASH.length] || undefined} />
                    </svg>
                    <span className={`grow ${it.name === "Everything else" ? "muted" : ""}`}>{it.name}</span>
                    <span className="faint small">{gbp(sum(it.vals), { whole: true })}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/** One category's months, for the drilldown's chips. */
function useCatVals(cat: string | null, months: string[], start?: string, end?: string): number[] {
  const [vals, setVals] = useState<number[]>(months.map(() => 0));
  useEffect(() => {
    if (!cat) return;
    let stale = false;
    fetchMonthlySpend(start, end)
      .then((rows) => {
        if (stale) return;
        const at = new Map(months.map((m, i) => [m, i]));
        const v = months.map(() => 0);
        rows.filter((r) => r.category === cat).forEach((r) => {
          const i = at.get(r.month);
          if (i != null) v[i] += Number(r.total);
        });
        setVals(v);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat, start, end, months.join()]);
  return vals;
}

function YearPanel({ inOut, months, totals, budget, menu }: { inOut: IncomeVsExpenses[]; months: string[]; totals: number[]; budget: number | null; menu: React.ReactNode }) {
  const n = inOut.length || 1;
  const saved = sum(inOut.map((r) => Number(r.income) - Number(r.expenses)));
  const out = inOut.map((r) => Number(r.expenses));
  const hi = inOut.reduce((b, r) => (b == null || Number(r.expenses) > Number(b.expenses) ? r : b), null as IncomeVsExpenses | null);
  const lo = inOut.reduce((b, r) => (b == null || Number(r.expenses) < Number(b.expenses) ? r : b), null as IncomeVsExpenses | null);
  const over = budget != null ? totals.filter((t) => t > budget).length : null;
  const title = months.length > 0 && months[0].slice(0, 4) === months[months.length - 1].slice(0, 4) && months[0].endsWith("-01") ? "The year so far" : "These months";
  return (
    <Panel title={title} extra={menu}>
      <div className="year-top">
        <div>
          <div className="faint small">Saved</div>
          <Fig value={saved} whole className={saved >= 0 ? "in" : ""} over style={{ fontSize: 34, lineHeight: 1.1 }} />
        </div>
        <div>
          <div className="faint small">A month</div>
          <Fig value={saved / n} whole className={saved >= 0 ? "in" : ""} over style={{ fontSize: 34, lineHeight: 1.1 }} />
        </div>
      </div>
      <dl className="kv">
        <dt>Average month out</dt>
        <dd>
          <Fig value={sum(out) / n} whole />
        </dd>
        <dt>Average month in</dt>
        <dd>
          <Fig value={sum(inOut.map((r) => Number(r.income))) / n} whole />
        </dd>
        {over != null && (
          <>
            <dt>Months over budget</dt>
            <dd className={over > 0 ? "neg" : ""}>
              {over} of {months.length}
            </dd>
          </>
        )}
        {hi && (
          <>
            <dt>Highest month</dt>
            <dd>
              {monthShort(hi.month)} · <Fig value={Number(hi.expenses)} whole />
            </dd>
          </>
        )}
        {lo && (
          <>
            <dt>Lowest month</dt>
            <dd>
              {monthShort(lo.month)} · <Fig value={Number(lo.expenses)} whole />
            </dd>
          </>
        )}
      </dl>
    </Panel>
  );
}

function InAndOut({ inOut, labels, months, every, menu }: { inOut: IncomeVsExpenses[]; labels: string[]; months: string[]; every: number; menu: React.ReactNode }) {
  const by = new Map(inOut.map((r) => [r.month, r]));
  const inVals = months.map((m) => (by.has(m) ? Number(by.get(m)!.income) : 0));
  const outVals = months.map((m) => Number(by.get(m)?.expenses ?? 0));
  const all = [...inVals, ...outVals].filter((v) => v > 0);
  const scale = niceScale(all.length ? Math.min(...all) * 0.9 : 0, Math.max(1, ...all) * 1.05, 4);
  return (
    <Panel
      title="In and out"
      extra={
        <>
          <span className="dash-legend">
            <span className="cat">
              <i className="pk" style={{ color: "var(--in)" }} />
              In
            </span>
            <span className="cat">
              <i className="pk" style={{ color: "var(--ink)" }} />
              Out
            </span>
          </span>
          {menu}
        </>
      }
    >
      <Measured>
        {(w) => (
          <Lines
            w={w}
            h={250}
            ymin={Math.max(0, scale.min)}
            ymax={scale.max}
            ystep={scale.step}
            labels={labels}
            every={every}
            padR={84}
            aria="Money in against money out each month"
            series={[
              { vals: inVals, color: "var(--in)", width: 2.25, label: "In" },
              { vals: outVals, color: "var(--ink)", width: 2.25, label: "Out", ly: 14 },
            ]}
          />
        )}
      </Measured>
    </Panel>
  );
}

function WhereItWent({ series, months, inOut, menu }: { series: PotSeries[]; months: string[]; inOut: IncomeVsExpenses[]; menu: React.ReactNode }) {
  // The last whole month, or the only month there is.
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const whole = months.filter((m) => m < thisMonth);
  const month = whole[whole.length - 1] ?? months[months.length - 1];
  const i = months.indexOf(month);
  const row = inOut.find((r) => r.month === month);
  const spent = series.map((p) => ({ p, v: i >= 0 ? p.vals[i] : 0 })).filter((x) => x.v > 0);
  const income = row ? Number(row.income) : 0;
  const saved = Math.max(0, income - sum(spent.map((x) => x.v)));
  if (!month) return null;
  return (
    <Panel title={`Where ${monthLong(month).split(" ")[0]}'s money went`} extra={menu}>
      <div className="went-bar" role="img" aria-label={spent.map((x) => `${x.p.name} ${gbp(x.v, { whole: true })}`).join(", ") + (saved > 0 ? `, saved ${gbp(saved, { whole: true })}` : "")}>
        {spent.map((x) => (
          <span key={x.p.name} style={{ flex: x.v, background: x.p.ink }} />
        ))}
        {saved > 0 && <span className="saved" style={{ flex: saved }} />}
      </div>
      <table className="t went-t">
        <tbody>
          {spent.map((x) => (
            <tr key={x.p.name}>
              <td>
                <span className="cat">
                  <PotKey index={x.p.index} />
                  {x.p.name}
                </span>
              </td>
              <td className="r">
                <Fig value={x.v} whole />
              </td>
            </tr>
          ))}
          {saved > 0 && (
            <tr>
              <td className="in">Saved</td>
              <td className="r in">
                <Fig value={saved} whole />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}

function SavedEach({ inOut, months, menu }: { inOut: IncomeVsExpenses[]; months: string[]; menu: React.ReactNode }) {
  const by = new Map(inOut.map((r) => [r.month, r]));
  const vals = months.map((m) => {
    const r = by.get(m);
    return r ? Number(r.income) - Number(r.expenses) : 0;
  });
  const max = Math.max(1, ...vals.map(Math.abs));
  const show = months.length > 14 ? months.slice(-14) : months;
  const off = months.length - show.length;
  return (
    <Panel title="Saved each month" extra={menu}>
      <div className="saved-bars" role="img" aria-label={show.map((m, i) => `${monthShort(m)} ${gbp(vals[i + off], { whole: true })}`).join(", ")}>
        {show.map((m, k) => {
          const v = vals[k + off];
          const h = (Math.abs(v) / max) * 46;
          return (
            <div key={m} className={`saved-col ${v < 0 ? "neg" : "pos"}`}>
              <span className="v" style={v >= 0 ? { bottom: `calc(50% + ${h}% + 4px)` } : { top: `calc(50% + ${h}% + 4px)` }}>
                {v < 0 ? "−" : ""}£{Math.abs(Math.round(v)).toLocaleString("en-GB")}
              </span>
              <i style={v >= 0 ? { bottom: "50%", height: `${h}%` } : { top: "50%", height: `${h}%` }} />
              <span className="m">{monthShort(m)}</span>
            </div>
          );
        })}
        <span className="axis" />
      </div>
    </Panel>
  );
}
