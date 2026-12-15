import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import {
  applyLabel,
  confirmGroup,
  confirmPayment,
  dismissOlder,
  restoreDismissed,
  fetchFullCategories,
  fetchReview,
  fetchStatus,
  saveRule,
  type Category,
  type Review,
  type ReviewGroup,
  type ReviewItem,
} from "../../api/labelling";
import { fetchPots, moveItem, num, setSplits, shortDate, type Item, type Pot } from "../../api/pots";
import CorrectionSheet, { CategoryPicker, GroupCategorySheet, useCategoryPots, type Payment } from "../../components/labelling/CorrectionSheet";
import { ErrorPanel, MovePotModal } from "../../components/pots/PotsUI";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Cat, inkAt, PotKey } from "../../ui/ink";
import { EBar } from "../../ui/marks";
import { usePhone } from "../../ui/media";
import { Fig, gbp } from "../../ui/money";
import { Page, Panel } from "../../ui/Page";

/** Other pages (the nav badge) listen for this to refresh their counts. */
export const LABELS_CHANGED = "labelling:changed";
export const announceLabelsChanged = () => window.dispatchEvent(new Event(LABELS_CHANGED));

/** Payments older than this are folded under "Older". */
const OPEN_MONTHS = 3;

function cutoffDate(): string {
  const d = new Date();
  d.setMonth(d.getMonth() - OPEN_MONTHS);
  return d.toISOString().slice(0, 10);
}

function asItem(i: ReviewItem): Item {
  return {
    kind: i.kind,
    id: i.id,
    date: i.date,
    description: i.description,
    merchant: i.merchant,
    amount: i.amount,
    is_credit: i.is_credit,
    status: i.kind === "tap" ? "tap" : i.status === "pending" ? "pending" : "booked",
    category: null,
    pot_id: i.pot_id,
    pot_source: null,
    card_name: null,
    origin: i.origin,
  };
}

const asPayment = (i: ReviewItem): Payment => ({
  id: i.id,
  date: i.date,
  description: i.description,
  amount: i.amount,
  is_credit: i.is_credit,
  merchant_id: i.merchant_id,
  merchant: i.merchant,
  suggested_category_id: i.suggested_category_id,
  why: i.why,
});

/** The engine's reasons, said shorter for a table cell. */
const shortWhy = (why: string) =>
  why
    .replace(/^Usual category for this merchant$/, "Usual for this merchant")
    .replace(/^Matched rule: /, "Rule: ");

type Sheet =
  | { kind: "correct"; item: ReviewItem; checkedEveryTime: boolean }
  | { kind: "group"; group: ReviewGroup }
  | { kind: "pot"; item: ReviewItem; mode: "pot" | "split" }
  | { kind: "clear" };

type Tab = "out" | "every" | "in" | "taps";
const TABS: [Tab, string][] = [
  ["out", "Out"],
  ["every", "Asked every time"],
  ["in", "In"],
  ["taps", "Apple Pay"],
];

/** Every payment that isn't confirmed, from every month, in four tabs. */
export default function ToReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pots, setPots] = useState<Pot[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toCheck, setToCheck] = useState(0);
  const [done, setDone] = useState<{ name: string; category: string | null } | null>(null);
  const [params, setParams] = useSearchParams();
  const phone = usePhone();

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([fetchReview(), fetchFullCategories()]);
      setReview(r);
      setCategories(c);
      setError(null);
    } catch (e) {
      setError(e as Error);
    }
    fetchStatus()
      .then((s) => setToCheck(s.learned_to_check))
      .catch(() => setToCheck(0));
    // Pots need this browser's device token; without one, Split and pot choices are hidden.
    fetchPots()
      .then((p) => setPots(p.pots))
      .catch(() => setPots(null));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useLiveRefresh(load, sheet !== null || busy !== null);

  const changed = useCallback(() => {
    announceLabelsChanged();
    load();
  }, [load]);

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setActionError(null);
    try {
      await action();
      changed();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const cutoff = useMemo(cutoffDate, []);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  if (error && !review) {
    return (
      <Page title="To review">
        <ErrorPanel error={error} onRetry={load} />
      </Page>
    );
  }
  if (!review) {
    return (
      <Page title="To review">
        <p className="faint">Loading…</p>
      </Page>
    );
  }

  if (!review.live) {
    return (
      <Page title="To review">
        <div className="panel empty">
          <h3>Not switched on yet</h3>
          <p className="muted">
            This database still uses the old rules. Restart the app (or run <code>labelling-switch</code>) to switch to
            the new labelling.
          </p>
        </div>
      </Page>
    );
  }

  const every = review.each.filter((i) => i.kind !== "tap");
  const taps = review.each.filter((i) => i.kind === "tap");
  const counts: Record<Tab, number> = {
    out: review.groups.length,
    every: every.length,
    in: review.money_in.length,
    taps: taps.length,
  };
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && counts[asked] !== undefined ? asked : (TABS.find(([t]) => counts[t] > 0)?.[0] ?? "out");
  const setTab = (t: Tab) => {
    setDone(null);
    setParams((p) => {
      p.set("tab", t);
      return p;
    }, { replace: true });
  };

  const confirmable = review.groups.filter((g) => g.suggested_category_id != null);
  const confirmAll = () =>
    run("all", async () => {
      for (const g of confirmable) await confirmGroup(g.merchant_id, g.suggested_category_id as number);
      setDone({ name: `${confirmable.length} merchant${confirmable.length === 1 ? "" : "s"}`, category: null });
    });
  const confirmOne = (g: ReviewGroup) =>
    g.suggested_category_id != null &&
    run(`g${g.merchant_id}`, async () => {
      await confirmGroup(g.merchant_id, g.suggested_category_id as number);
      setDone({ name: g.name, category: g.suggested_category });
    });

  const spend = num(review.unconfirmed_spend);
  const sub =
    review.count === 0
      ? "Every payment has a confirmed category"
      : `${review.count} payment${review.count === 1 ? "" : "s"}` + (spend > 0 ? ` · ${gbp(spend)} of spending unconfirmed` : "");

  const clearButton = (
    <button className={`btn ${phone ? "block" : ""}`} onClick={() => setSheet({ kind: "clear" })} disabled={busy !== null}>
      <Icon name="calendar" />
      Clear all before a date
    </button>
  );
  const confirmAllButton = tab === "out" && confirmable.length > 1 && (
    <button className={`btn pri ${phone ? "block" : ""}`} onClick={confirmAll} disabled={busy !== null}>
      <Icon name="check" />
      {busy === "all" ? "Confirming…" : `Confirm all ${confirmable.length}`}
    </button>
  );

  return (
    <Page title="To review" sub={sub}>
      {toCheck > 0 && (
        <Link to="/labelling" className="callout" style={{ marginBottom: 20, textDecoration: "none" }}>
          <Icon name="check" />
          <span>
            <b>
              {toCheck} merchant{toCheck === 1 ? "" : "s"} to check in one go
            </b>
            <span className="muted"> · usual categories we learned or recognised. Ticking them clears many payments here at once.</span>
          </span>
          <span className="grow" />
          <Icon name="chevronR" />
        </Link>
      )}

      {review.count === 0 ? (
        <div className="panel empty">
          <Icon name="check" />
          <h3>All reviewed</h3>
          <p className="muted">Every payment has a confirmed category.</p>
          <Dismissed count={review.dismissed ?? 0} busy={busy !== null} onRestore={() => run("restore", restoreDismissed)} />
        </div>
      ) : (
        <>
          <div className="review-bar">
            <div className="hscroll">
              <div className="seg" role="tablist" aria-label="What to review">
                {TABS.map(([t, label]) => (
                  <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                    {label} <b>{counts[t]}</b>
                  </button>
                ))}
              </div>
            </div>
            {!phone && (
              <>
                <span className="grow" />
                {clearButton}
                {confirmAllButton}
              </>
            )}
          </div>
          {actionError && (
            <p className="err" role="alert">
              {actionError}
            </p>
          )}

          <div role="tabpanel" aria-label={TABS.find(([t]) => t === tab)?.[1]}>
            {tab === "out" && (
              <OutTab
                groups={review.groups}
                cutoff={cutoff}
                phone={phone}
                busy={busy}
                catById={catById}
                onConfirm={confirmOne}
                onChange={(g) => setSheet({ kind: "group", group: g })}
                onItem={(item) =>
                  item.kind === "tap"
                    ? pots && setSheet({ kind: "pot", item, mode: "pot" })
                    : setSheet({ kind: "correct", item, checkedEveryTime: false })
                }
              />
            )}
            {tab === "every" && (
              <EveryTab
                items={every}
                pots={pots}
                categories={categories}
                phone={phone}
                onMore={(item) => setSheet({ kind: "correct", item, checkedEveryTime: true })}
                onDone={(item, category) => {
                  setDone({ name: item.merchant || item.description, category });
                  changed();
                }}
              />
            )}
            {tab === "in" && (
              <InTab
                items={review.money_in}
                cutoff={cutoff}
                busy={busy}
                phone={phone}
                catById={catById}
                onConfirm={(i) =>
                  run(`t${i.id}`, async () => {
                    await confirmPayment(i.id);
                    setDone({ name: i.merchant || i.description, category: i.suggested_category });
                  })
                }
                onChange={(i) => setSheet({ kind: "correct", item: i, checkedEveryTime: false })}
              />
            )}
            {tab === "taps" && (
              <TapsTab
                taps={taps}
                pots={pots}
                phone={phone}
                busy={busy}
                onPut={(tap, pot) =>
                  run(`t${tap.id}`, async () => {
                    await moveItem(asItem(tap), pot.id);
                    setDone({ name: tap.merchant || tap.description, category: pot.name });
                  })
                }
              />
            )}
            {counts[tab] === 0 && (
              <div className="panel empty">
                <h3>Nothing here</h3>
                <p className="muted">
                  {tab === "every"
                    ? "No payment from a merchant you're asked about every time is waiting."
                    : tab === "in"
                      ? "No money in is waiting."
                      : tab === "taps"
                        ? "No Apple Pay tap is waiting for a pot."
                        : "No merchant's spending is waiting."}
                </p>
              </div>
            )}
          </div>

          {done && (
            <div className="panel done-row" role="status">
              <span className="stamp">
                <Icon name="check" />
                Confirmed
              </span>
              <b>{done.name}</b>
              {done.category && <span className="muted">{done.category}</span>}
              <span className="grow" />
              <button className="btn sm ghost icon" aria-label="Dismiss" onClick={() => setDone(null)}>
                <Icon name="x" />
              </button>
            </div>
          )}

          {phone && (
            <div className="phone-actions">
              {confirmAllButton}
              {clearButton}
            </div>
          )}
          <Dismissed count={review.dismissed ?? 0} busy={busy !== null} onRestore={() => run("restore", restoreDismissed)} />
        </>
      )}

      {sheet?.kind === "correct" && (
        <CorrectionSheet
          payment={asPayment(sheet.item)}
          categories={categories}
          checkedEveryTime={sheet.checkedEveryTime}
          onClose={() => setSheet(null)}
          onSaved={changed}
        />
      )}
      {sheet?.kind === "group" && (
        <GroupCategorySheet
          name={sheet.group.name}
          count={sheet.group.count}
          total={sheet.group.total}
          categories={categories}
          initial={sheet.group.suggested_category_id}
          onClose={() => setSheet(null)}
          onConfirm={async (cid) => {
            await confirmGroup(sheet.group.merchant_id, cid);
            setDone({ name: sheet.group.name, category: catById.get(cid)?.name ?? null });
            changed();
          }}
        />
      )}
      {sheet?.kind === "pot" && pots && (
        <MovePotModal item={asItem(sheet.item)} pots={pots} initialMode={sheet.mode} onClose={() => setSheet(null)} onSaved={changed} />
      )}
      {sheet?.kind === "clear" && (
        <ClearDialog
          review={review}
          onClose={() => setSheet(null)}
          onClear={async (before) => {
            const r = await dismissOlder(before);
            changed();
            return r;
          }}
        />
      )}
    </Page>
  );
}

function Dismissed({ count, busy, onRestore }: { count: number; busy: boolean; onRestore: () => void }) {
  if (count === 0) return null;
  return (
    <p className="note" style={{ marginTop: 18 }}>
      {count} older payment{count === 1 ? "" : "s"} hidden.{" "}
      <button className="linkish" disabled={busy} onClick={onRestore}>
        Bring them back
      </button>
    </p>
  );
}

/** "Older (N)": folds payments from before the cutoff. */
function Fold({ count, cutoff, open, onToggle }: { count: number; cutoff: string; open: boolean; onToggle: () => void }) {
  return (
    <button className="btn ghost fold" aria-expanded={open} onClick={onToggle}>
      <Icon name={open ? "chevronD" : "chevronR"} />
      Older ({count}) · before {shortDate(cutoff)}
    </button>
  );
}

function ItemTags({ item }: { item: ReviewItem }) {
  return (
    <>
      {item.kind === "tap" && <span className="tag tap">Apple Pay</span>}
      {item.status === "pending" && <span className="tag pend">Pending</span>}
      {item.origin?.endsWith("statement") && <span className="tag">{item.origin}</span>}
    </>
  );
}

// ---- Out: one row per merchant --------------------------------------------------------

function Suggested({ id, name, catById }: { id: number | null; name: string | null; catById: Map<number, Category> }) {
  const potOf = useCategoryPots();
  if (id == null || !name) {
    return (
      <Cat index={-1} unconfirmed className="faint">
        No suggestion
      </Cat>
    );
  }
  const cat = catById.get(id);
  const pot = potOf.name(cat);
  return (
    <div>
      <Cat index={potOf.index(cat)} className="sugg">
        {name}
      </Cat>
      {pot && <div className="faint small sugg-pot">in {pot}</div>}
    </div>
  );
}

function OutTab({
  groups,
  cutoff,
  phone,
  busy,
  catById,
  onConfirm,
  onChange,
  onItem,
}: {
  groups: ReviewGroup[];
  cutoff: string;
  phone: boolean;
  busy: string | null;
  catById: Map<number, Category>;
  onConfirm: (g: ReviewGroup) => void;
  onChange: (g: ReviewGroup) => void;
  onItem: (item: ReviewItem) => void;
}) {
  const [showOlder, setShowOlder] = useState(false);
  if (groups.length === 0) return null;
  const recent = groups.filter((g) => g.latest >= cutoff);
  const older = groups.filter((g) => g.latest < cutoff);
  const olderCount = older.reduce((n, g) => n + g.count, 0);
  const list = (gs: ReviewGroup[]) =>
    phone ? (
      <div className="review-cards">
        {gs.map((g) => (
          <GroupCard key={g.merchant_id} g={g} busy={busy} catById={catById} onConfirm={onConfirm} onChange={onChange} onItem={onItem} />
        ))}
      </div>
    ) : (
      <div className="panel">
        <table className="t review-t">
          <thead>
            <tr>
              <th>Merchant</th>
              <th className="r">Payments</th>
              <th>Suggested</th>
              <th>Why</th>
              <th className="r">Total</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {gs.map((g) => (
              <GroupRow key={g.merchant_id} g={g} busy={busy} catById={catById} onConfirm={onConfirm} onChange={onChange} onItem={onItem} />
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <>
      {recent.length > 0 && list(recent)}
      {older.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Fold count={olderCount} cutoff={cutoff} open={showOlder} onToggle={() => setShowOlder((v) => !v)} />
          {showOlder && <div style={{ marginTop: 10 }}>{list(older)}</div>}
        </div>
      )}
    </>
  );
}

type GroupProps = {
  g: ReviewGroup;
  busy: string | null;
  catById: Map<number, Category>;
  onConfirm: (g: ReviewGroup) => void;
  onChange: (g: ReviewGroup) => void;
  onItem: (item: ReviewItem) => void;
};

function GroupActions({ g, busy, onConfirm, onChange, block }: GroupProps & { block?: boolean }) {
  const mine = busy === `g${g.merchant_id}`;
  const b = block ? "block" : "sm";
  if (g.suggested_category_id == null) {
    return (
      <button className={`btn pri ${b}`} onClick={() => onChange(g)} disabled={busy !== null}>
        Choose a category
      </button>
    );
  }
  return (
    <>
      <button className={`btn ${b}`} onClick={() => onChange(g)} disabled={busy !== null}>
        Change
      </button>
      <button className={`btn pri ${b}`} onClick={() => onConfirm(g)} disabled={busy !== null}>
        {mine ? "Confirming…" : "Confirm"}
      </button>
    </>
  );
}

function GroupRow(props: GroupProps) {
  const { g, catById, onItem } = props;
  const [open, setOpen] = useState(false);
  return (
    <Fragment>
      <tr className={open ? "sel" : ""}>
        <td>
          <button className="group-name" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name={open ? "chevronD" : "chevronR"} />
            <span>
              <b className="bod">{g.name}</b>
              <span className="micro">Latest {shortDate(g.latest)}</span>
            </span>
          </button>
        </td>
        <td className="r">
          <span className="fig big">{g.count}</span>
        </td>
        <td>
          <Suggested id={g.suggested_category_id} name={g.suggested_category} catById={catById} />
        </td>
        <td className="muted why">{shortWhy(g.why)}</td>
        <td className="r">
          <Fig value={num(g.total)} className="big" />
        </td>
        <td className="r nowrap acts">
          <GroupActions {...props} />
        </td>
      </tr>
      {open && (
        <tr className="sel sub-items">
          <td colSpan={6}>
            <table className="t">
              <tbody>
                {g.items.map((i) => (
                  <tr key={`${i.kind}-${i.id}`} className="click" onClick={() => onItem(i)}>
                    <td className="faint" style={{ width: 80 }}>
                      {shortDate(i.date)}
                    </td>
                    <td className="micro">{i.description}</td>
                    <td>
                      <ItemTags item={i} />
                    </td>
                    <td className="r">
                      <Fig value={num(i.amount)} />
                    </td>
                    <td className="r" style={{ width: 90 }}>
                      <button
                        className="btn sm ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          onItem(i);
                        }}
                      >
                        {i.kind === "tap" ? "Pot" : "Change"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function GroupCard(props: GroupProps) {
  const { g, catById, onItem } = props;
  const [open, setOpen] = useState(false);
  return (
    <div className="panel review-card">
      <div className="row-flex" style={{ alignItems: "baseline" }}>
        <span className="bod" style={{ fontSize: 22 }}>
          {g.name}
        </span>
        <span className="grow" />
        <Fig value={num(g.total)} style={{ fontSize: 22 }} />
      </div>
      <div className="faint small" style={{ margin: "2px 0 10px" }}>
        {g.count} payment{g.count === 1 ? "" : "s"} · latest {shortDate(g.latest)} · {shortWhy(g.why)}
      </div>
      <Suggested id={g.suggested_category_id} name={g.suggested_category} catById={catById} />
      <div className={g.suggested_category_id == null ? "one-col" : "two-col"}>
        <GroupActions {...props} block />
      </div>
      <button className="linkish small" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{ marginTop: 10 }}>
        {open ? "Hide the payments" : `See the ${g.count === 1 ? "payment" : `${g.count} payments`}`}
      </button>
      {open && (
        <div className="card-list" style={{ marginTop: 8 }}>
          {g.items.map((i) => (
            <button key={`${i.kind}-${i.id}`} className="card-row" onClick={() => onItem(i)}>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span className="micro" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {i.description}
                </span>
                <span className="faint small">
                  {shortDate(i.date)} <ItemTags item={i} />
                </span>
              </span>
              <Fig value={num(i.amount)} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Asked every time: one payment at a time ------------------------------------------

type Part = { potId: number | null; pct: string };

/** Pence for each part, by percentage; the last part takes what rounding leaves. */
function partPence(total: number, parts: Part[]): number[] {
  const out = parts.map((p) => Math.round((total * Number(p.pct || 0)) / 100));
  const sum = out.reduce((a, b) => a + b, 0);
  if (out.length) out[out.length - 1] += total - sum;
  return out;
}

function EveryTab({
  items,
  pots,
  categories,
  phone,
  onMore,
  onDone,
}: {
  items: ReviewItem[];
  pots: Pot[] | null;
  categories: Category[];
  phone: boolean;
  onMore: (item: ReviewItem) => void;
  onDone: (item: ReviewItem, category: string | null) => void;
}) {
  const [at, setAt] = useState(0);
  if (items.length === 0) return null;
  const index = Math.min(at, items.length - 1);
  const item = items[index];
  const card = (
    <EveryCard
      key={`${item.kind}-${item.id}`}
      item={item}
      position={`${index + 1} of ${items.length}`}
      pots={pots}
      categories={categories}
      phone={phone}
      onSkip={items.length > 1 ? () => setAt((index + 1) % items.length) : undefined}
      onMore={() => onMore(item)}
      onDone={onDone}
    />
  );
  if (phone || items.length === 1) return card;
  return (
    <div className="every-grid">
      {card}
      <Panel title="Waiting" extra={<span className="faint small">{items.length}</span>} bodyClass={null}>
        <table className="t">
          <tbody>
            {items.map((i, n) => (
              <tr key={`${i.kind}-${i.id}`} className={`click ${n === index ? "sel" : ""}`} onClick={() => setAt(n)}>
                <td className="faint nowrap" style={{ width: 70 }}>
                  {shortDate(i.date)}
                </td>
                <td>
                  <button className="plain-btn" aria-current={n === index ? "true" : undefined} onClick={() => setAt(n)}>
                    <b>{i.merchant || i.description}</b>
                  </button>
                  <div className="micro">{i.description}</div>
                </td>
                <td className="r">
                  <Fig value={num(i.amount)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

function EveryCard({
  item,
  position,
  pots,
  categories,
  phone,
  onSkip,
  onMore,
  onDone,
}: {
  item: ReviewItem;
  position: string;
  pots: Pot[] | null;
  categories: Category[];
  phone: boolean;
  onSkip?: () => void;
  onMore: () => void;
  onDone: (item: ReviewItem, category: string | null) => void;
}) {
  const potOf = useCategoryPots();
  const catById = new Map(categories.map((c) => [c.id, c]));
  const [catId, setCatId] = useState<number | null>(item.suggested_category_id);
  const [picking, setPicking] = useState(false);
  const [split, setSplit] = useState(false);
  // Two halves to start: where it counts now, and the next pot along.
  const startParts = (): Part[] => {
    const first = item.pot_id ?? pots?.[0]?.id ?? null;
    const second = pots?.find((p) => p.id !== first)?.id ?? null;
    return [
      { potId: first, pct: "50" },
      { potId: second, pct: "50" },
    ];
  };
  const [parts, setParts] = useState<Part[]>(startParts);
  const [always, setAlways] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = item.merchant || "this merchant";
  const total = Math.round(num(item.amount) * 100);
  const shares = partPence(total, parts);
  const pctSum = parts.reduce((s, p) => s + Number(p.pct || 0), 0);
  const potIndex = new Map((pots ?? []).map((p, i) => [p.id, i]));
  const ids = parts.map((p) => p.potId);
  const problem = !split
    ? catId == null
      ? "Choose a category"
      : null
    : parts.length < 2
      ? "Choose at least two pots"
      : ids.some((p) => p == null)
        ? "Choose a pot for each part"
        : new Set(ids).size !== ids.length
          ? "Each pot once"
          : parts.some((p) => !(Number(p.pct) > 0))
            ? "Give each part a percentage"
            : Math.abs(pctSum - 100) > 0.001
              ? `${pctSum}% of 100%`
              : null;

  const quick = [item.suggested_category_id, catId].filter((v, i, a): v is number => v != null && a.indexOf(v) === i);
  const update = (i: number, change: Partial<Part>) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...change } : p)));

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      if (catId != null) {
        if (catId === item.suggested_category_id) await confirmPayment(item.id);
        else await applyLabel(item.id, catId, "one");
      }
      if (split) {
        if (always && item.merchant_id != null) {
          await saveRule({
            conditions: { merchant_id: item.merchant_id, direction: "out" },
            actions: { split: parts.map((p) => ({ pot_id: p.potId as number, percent: Number(p.pct) })) },
          });
        }
        await setSplits(
          asItem(item),
          parts.map((p, i) => ({ pot_id: p.potId as number, amount: (shares[i] / 100).toFixed(2) }))
        );
      }
      onDone(item, split ? `Split ${parts.length} ways` : catId != null ? catById.get(catId)?.name ?? null : null);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Panel
      title="Asked every time"
      extra={<span className="faint small">{position}</span>}
      className="every-card"
      style={{ borderColor: "var(--ink-3)" }}
    >
      <div className="every-head">
        <span className="bod every-who">{who}</span>
        <Fig value={num(item.amount)} className="every-amt" />
      </div>
      <div className="micro" style={{ margin: "10px 0 20px" }}>
        {item.description} · {shortDate(item.date)}
        {item.origin && item.origin !== "bank" ? ` · ${item.origin}` : ""}
      </div>

      <span className="lbl">Category</span>
      <div className="quick">
        {quick.map((id) => (
          <button key={id} className={`btn sm ${catId === id ? "pri" : ""}`} aria-pressed={catId === id} onClick={() => setCatId(id)}>
            <PotKey index={potOf.index(catById.get(id))} />
            {catById.get(id)?.name ?? "Category"}
          </button>
        ))}
        <button className="btn sm ghost" onClick={() => setPicking(true)}>
          {phone ? "Another" : "Another category"}
        </button>
      </div>

      {pots && item.kind === "transaction" && (
        <>
          <label className="opt center" style={{ fontWeight: 600, marginTop: 20 }}>
            <input type="checkbox" className="check" checked={split}
              onChange={(e) => {
                setSplit(e.target.checked);
                if (e.target.checked && parts.some((p) => p.potId == null)) setParts(startParts());
              }}
            />
            Split across pots
          </label>
          {split && (
            <div className="split-box">
              {parts.map((p, i) => (
                <div key={i} className="pct-row">
                  <div className="pct-pot">
                    <PotKey index={p.potId != null ? potIndex.get(p.potId) ?? -1 : -1} />
                    <select
                      className="select"
                      aria-label={`Pot for part ${i + 1}`}
                      value={p.potId ?? ""}
                      onChange={(e) => update(i, { potId: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">Choose a pot</option>
                      {pots.map((pt) => (
                        <option key={pt.id} value={pt.id}>
                          {pt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="pct-in">
                    <input
                      className="input"
                      inputMode="decimal"
                      aria-label={`Percentage for part ${i + 1}`}
                      value={p.pct}
                      onChange={(e) => update(i, { pct: e.target.value.replace(/[^\d.]/g, "") })}
                    />
                    <span className="faint">%</span>
                  </label>
                  <span className="pct-amt">{gbp(shares[i] / 100)}</span>
                  <button
                    className="btn sm ghost icon"
                    aria-label={`Remove part ${i + 1}`}
                    disabled={parts.length <= 2}
                    onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}
                  >
                    <Icon name="x" />
                  </button>
                </div>
              ))}
              <div className="row-flex">
                <button
                  className="btn sm ghost"
                  style={{ paddingLeft: 0 }}
                  disabled={parts.length >= pots.length}
                  onClick={() => setParts((ps) => [...ps, { potId: pots.find((pt) => !ps.some((x) => x.potId === pt.id))?.id ?? null, pct: "" }])}
                >
                  <Icon name="plus" />
                  Add a part
                </button>
                <span className="grow" />
                {Math.abs(pctSum - 100) < 0.001 ? (
                  <span className="stamp">
                    <Icon name="check" />
                    100%
                  </span>
                ) : (
                  <span className="small neg" aria-live="polite">
                    {pctSum}% of 100%
                  </span>
                )}
              </div>
            </div>
          )}
          {split && item.merchant_id != null && (
            <label className="opt">
              <input type="checkbox" className="check" checked={always} onChange={(e) => setAlways(e.target.checked)} />
              <span>
                <b>Always split {who} this way</b>
                <small>Stops asking for {who}</small>
              </span>
            </label>
          )}
        </>
      )}

      {error && <p className="err">{error}</p>}
      {problem && catId != null && phone && <p className="faint small" style={{ margin: "14px 0 0", textAlign: "right" }}>{problem}</p>}
      <div className="every-foot">
        <button className="linkish small" onClick={onMore}>
          More options
        </button>
        <span className="grow" />
        {problem && catId != null && !phone && <span className="faint small">{problem}</span>}
        {onSkip && (
          <button className="btn" onClick={onSkip} disabled={saving}>
            Skip
          </button>
        )}
        <button className="btn pri" onClick={confirm} disabled={saving || problem !== null}>
          {saving ? "Saving…" : "Confirm"}
        </button>
      </div>

      {picking && (
        <Dialog
          title="Choose a category"
          onClose={() => setPicking(false)}
          foot={
            <button className="btn" onClick={() => setPicking(false)}>
              Cancel
            </button>
          }
        >
          <CategoryPicker
            categories={categories}
            isCredit={false}
            value={catId}
            autoFocus
            onChange={(id) => {
              setCatId(id);
              setPicking(false);
            }}
          />
        </Dialog>
      )}
    </Panel>
  );
}

// ---- In -------------------------------------------------------------------------------

function InTab({
  items,
  cutoff,
  busy,
  phone,
  catById,
  onConfirm,
  onChange,
}: {
  items: ReviewItem[];
  cutoff: string;
  busy: string | null;
  phone: boolean;
  catById: Map<number, Category>;
  onConfirm: (i: ReviewItem) => void;
  onChange: (i: ReviewItem) => void;
}) {
  const [showOlder, setShowOlder] = useState(false);
  const potOf = useCategoryPots();
  if (items.length === 0) return null;
  const recent = items.filter((i) => i.date >= cutoff);
  const older = items.filter((i) => i.date < cutoff);
  const rows = (list: ReviewItem[]) => (
    <div className="panel">
      {list.map((i) => {
        const cat = i.suggested_category_id != null ? catById.get(i.suggested_category_id) : undefined;
        const pot = potOf.name(cat);
        const mine = busy === `t${i.id}`;
        return (
          <div key={i.id} className={`in-row ${phone ? "phone" : ""}`}>
            <div className="in-main">
              <b className="in">{i.merchant || i.description}</b>{" "}
              <span className="faint small">
                {shortDate(i.date)} · {i.merchant ? shortWhy(i.why) : "new payer"}
              </span>
              <div className="muted small">
                {cat ? (
                  <>
                    Into{" "}
                    <Cat index={potOf.index(cat)}>
                      <b>{cat.name}</b>
                    </Cat>
                    {pot && pot !== cat.name && <span className="faint"> · {pot}</span>}
                  </>
                ) : (
                  "No suggestion yet"
                )}{" "}
                <ItemTags item={i} />
              </div>
            </div>
            <Fig value={num(i.amount)} plus className="in in-amt" />
            <div className="in-acts">
              {cat ? (
                <>
                  <button className={`btn ${phone ? "block" : "sm"}`} onClick={() => onChange(i)} disabled={busy !== null}>
                    Change
                  </button>
                  <button className={`btn pri ${phone ? "block" : "sm"}`} onClick={() => onConfirm(i)} disabled={busy !== null}>
                    {mine ? "Confirming…" : "Confirm"}
                  </button>
                </>
              ) : (
                <button className={`btn pri ${phone ? "block" : "sm"}`} onClick={() => onChange(i)} disabled={busy !== null}>
                  Choose a category
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
  return (
    <>
      <p className="note" style={{ marginTop: 0 }}>
        The category decides the pot: money paid back for a meal out goes back into that pot. Change says how far it
        reaches: just this one, only this amount, or always for this payer.
      </p>
      {recent.length > 0 && rows(recent)}
      {older.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Fold count={older.length} cutoff={cutoff} open={showOlder} onToggle={() => setShowOlder((v) => !v)} />
          {showOlder && <div style={{ marginTop: 10 }}>{rows(older)}</div>}
        </div>
      )}
    </>
  );
}

// ---- Apple Pay taps -------------------------------------------------------------------

function TapsTab({
  taps,
  pots,
  phone,
  busy,
  onPut,
}: {
  taps: ReviewItem[];
  pots: Pot[] | null;
  phone: boolean;
  busy: string | null;
  onPut: (tap: ReviewItem, pot: Pot) => void;
}) {
  if (taps.length === 0) return null;
  if (!pots) {
    return (
      <div className="panel empty">
        <p className="muted">Pots need this browser to be set up as a device. Set it up in Setup to choose a pot for each tap.</p>
      </div>
    );
  }
  return (
    <div className="taps">
      {taps.map((t) => (
        <TapCard key={t.id} tap={t} pots={pots} phone={phone} busy={busy} onPut={onPut} />
      ))}
    </div>
  );
}

function TapCard({
  tap,
  pots,
  phone,
  busy,
  onPut,
}: {
  tap: ReviewItem;
  pots: Pot[];
  phone: boolean;
  busy: string | null;
  onPut: (tap: ReviewItem, pot: Pot) => void;
}) {
  const [chosen, setChosen] = useState<number | null>(tap.pot_id);
  const pot = pots.find((p) => p.id === chosen);
  const mine = busy === `t${tap.id}`;
  return (
    <Panel title="Apple Pay tap">
      <div className="every-head" style={{ marginBottom: 14 }}>
        <div>
          <b style={{ fontSize: 16 }}>{tap.merchant || tap.description}</b>{" "}
          <span className="faint small">
            {shortDate(tap.date)}
            {tap.suggested_category ? ` · ${tap.suggested_category}?` : ""}
          </span>
        </div>
        <Fig value={num(tap.amount)} style={{ fontSize: 24 }} />
      </div>
      <span className="lbl" id={`tap-${tap.id}-pot`}>
        Pot
      </span>
      <div className={phone ? "tap-list" : "tap-pots"} role="radiogroup" aria-labelledby={`tap-${tap.id}-pot`}>
        {pots.map((p, i) => {
          const on = p.id === chosen;
          const left = num(p.remaining);
          return (
            <button key={p.id} role="radio" aria-checked={on} className={`tap-pot ${on ? "on" : ""}`} onClick={() => setChosen(p.id)}>
              <span className="tap-pot-name">
                <PotKey index={i} />
                {p.name}
              </span>
              {!phone && <Fig value={left} whole={Math.abs(left) >= 100} over className="tap-pot-left" />}
              <EBar budget={num(p.budget)} net={num(p.net_spent)} pending={num(p.pending)} upfront={num(p.upfront ?? 0)} ink={inkAt(i)} h={phone ? 8 : 7} label={`${p.name}: ${gbp(left)} left`} />
              {phone && <Fig value={left} over className="tap-pot-left" />}
            </button>
          );
        })}
      </div>
      <div className="every-foot">
        <span className="grow" />
        <button className={`btn pri ${phone ? "block" : ""}`} disabled={!pot || busy !== null} onClick={() => pot && onPut(tap, pot)}>
          {mine ? "Saving…" : pot ? `Put in ${pot.name}` : "Choose a pot"}
        </button>
      </div>
    </Panel>
  );
}

// ---- Clear all before a date ----------------------------------------------------------

function ClearDialog({
  review,
  onClose,
  onClear,
}: {
  review: Review;
  onClose: () => void;
  onClear: (before: string) => Promise<{ confirmed: number; dismissed: number }>;
}) {
  const [before, setBefore] = useState(cutoffDate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  // Bank payments before the date (Apple Pay taps stay).
  const toDismiss = [...review.groups.flatMap((g) => g.items), ...review.each, ...review.money_in].filter(
    (i) => i.kind === "transaction" && i.date < before
  );
  const withGuess = toDismiss.filter((i) => i.suggested_category_id != null).length;
  const clear = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await onClear(before);
      setResult(`Confirmed ${r.confirmed}, hid ${r.dismissed}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      title="Clear all before a date"
      onClose={onClose}
      foot={
        result ? (
          <button className="btn pri" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn pri" onClick={clear} disabled={saving || toDismiss.length === 0}>
              {saving ? "Clearing…" : `Clear ${toDismiss.length} before ${shortDate(before)}`}
            </button>
          </>
        )
      }
    >
      {result ? (
        <p role="status">
          <span className="stamp">
            <Icon name="check" />
            Cleared
          </span>{" "}
          {result} You can bring hidden ones back from the bottom of To review.
        </p>
      ) : (
        <>
          <label className="field">
            <span className="lbl">Before</span>
            <input className="input" type="date" value={before} onChange={(e) => setBefore(e.target.value || cutoffDate())} data-autofocus />
          </label>
          <p className="muted small">
            {toDismiss.length === 0
              ? "Nothing waiting before then."
              : `${toDismiss.length} payment${toDismiss.length === 1 ? "" : "s"}: ${withGuess} with a guess get it confirmed, ` +
                `${toDismiss.length - withGuess} without one are hidden (they stay uncategorised). Apple Pay taps stay.`}
          </p>
          {error && <p className="err">{error}</p>}
        </>
      )}
    </Dialog>
  );
}
