import { useCallback, useEffect, useMemo, useState } from "react";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { Link } from "react-router-dom";
import {
  confirmGroup,
  confirmPayment,
  dismissOlder,
  restoreDismissed,
  fetchFullCategories,
  fetchReview,
  fetchStatus,
  type Category,
  type Review,
  type ReviewGroup,
  type ReviewItem,
} from "../../api/labelling";
import { fetchPots, money, num, shortDate, type Item, type Pot } from "../../api/pots";
import CorrectionSheet, { GroupCategorySheet, type Payment } from "../../components/labelling/CorrectionSheet";
import { ErrorPanel, MovePotModal } from "../../components/pots/PotsUI";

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

type Sheet =
  | { kind: "correct"; item: ReviewItem; checkedEveryTime: boolean }
  | { kind: "group"; group: ReviewGroup }
  | { kind: "pot"; item: ReviewItem; mode: "pot" | "split" };

/** Every payment that isn't confirmed, from every month: grouped by merchant. */
export default function ToReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pots, setPots] = useState<Pot[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  // Clear older: the date, whether we're asking to confirm, and the result.
  const [dismissBefore, setDismissBefore] = useState(cutoffDate);
  const [askDismiss, setAskDismiss] = useState(false);
  const [dismissNote, setDismissNote] = useState<string | null>(null);
  const [toCheck, setToCheck] = useState(0);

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
  const potName = useMemo(() => {
    const byId = new Map((pots ?? []).map((p) => [p.id, p.name]));
    return (id: number | null) => (id != null ? byId.get(id) : undefined);
  }, [pots]);

  if (error && !review) return <ErrorPanel error={error} onRetry={load} />;
  if (!review) return <p className="lp-muted">Loading…</p>;

  if (!review.live) {
    return (
      <div className="lp-page">
        <div className="lp-header">
          <h2>To review</h2>
        </div>
        <div className="lp-card lp-empty">
          <h3>Not switched on yet</h3>
          <p className="lp-muted">
            This database still uses the old rules. Restart the app (or run{" "}
            <code>labelling-switch</code>) to switch to the new labelling.
          </p>
        </div>
      </div>
    );
  }

  const recentGroups = review.groups.filter((g) => g.latest >= cutoff);
  const olderGroups = review.groups.filter((g) => g.latest < cutoff);
  const recentEach = review.each.filter((i) => i.date >= cutoff);
  const olderEach = review.each.filter((i) => i.date < cutoff);
  const recentIn = review.money_in.filter((i) => i.date >= cutoff);
  const olderIn = review.money_in.filter((i) => i.date < cutoff);
  const olderCount =
    olderGroups.reduce((n, g) => n + g.count, 0) + olderEach.length + olderIn.length;

  // Clear older: bank payments before the chosen date (Apple Pay taps stay).
  const toDismiss = [...review.groups.flatMap((g) => g.items), ...review.each, ...review.money_in]
    .filter((i) => i.kind === "transaction" && i.date < dismissBefore);
  const withGuess = toDismiss.filter((i) => i.suggested_category_id != null).length;
  const dismissed = review.dismissed ?? 0;

  // Where unconfirmed spending counts until you confirm it (the default pot).
  const spendPots = [...review.groups.flatMap((g) => g.items), ...review.each]
    .map((i) => potName(i.pot_id))
    .filter(Boolean);
  const mainPot = spendPots.length > 0 ? mostCommon(spendPots as string[]) : null;
  const spend = num(review.unconfirmed_spend);

  const groupCards = (groups: ReviewGroup[]) =>
    groups.map((g) => (
      <GroupCard
        key={g.merchant_id}
        group={g}
        busy={busy === `g${g.merchant_id}`}
        onConfirm={() =>
          g.suggested_category_id != null &&
          run(`g${g.merchant_id}`, () => confirmGroup(g.merchant_id, g.suggested_category_id as number))
        }
        onChange={() => setSheet({ kind: "group", group: g })}
        onItem={(item) =>
          item.kind === "tap"
            ? pots && setSheet({ kind: "pot", item, mode: "pot" })
            : setSheet({ kind: "correct", item, checkedEveryTime: false })
        }
      />
    ));

  const eachRows = (items: ReviewItem[]) =>
    items.map((i) => (
      <EachRow
        key={`${i.kind}-${i.id}`}
        item={i}
        busy={busy === `t${i.id}`}
        canPot={pots != null}
        onConfirm={() => run(`t${i.id}`, () => confirmPayment(i.id))}
        onChange={() => setSheet({ kind: "correct", item: i, checkedEveryTime: true })}
        onPot={(mode) => setSheet({ kind: "pot", item: i, mode })}
      />
    ));

  const inRows = (items: ReviewItem[]) =>
    items.map((i) => (
      <MoneyInRow
        key={i.id}
        item={i}
        busy={busy === `t${i.id}`}
        onConfirm={() => run(`t${i.id}`, () => confirmPayment(i.id))}
        onChoose={() => setSheet({ kind: "correct", item: i, checkedEveryTime: false })}
      />
    ));

  return (
    <div className="lp-page">
      <div className="lp-header">
        <div>
          <Link to="/pots" className="lp-back">
            ‹ Pots
          </Link>
          <h2>To review</h2>
        </div>
      </div>

      {toCheck > 0 && (
        <Link to="/labelling" className="lp-card lp-callout lb-check-banner">
          <strong>
            {toCheck} merchant{toCheck === 1 ? "" : "s"} to check in one go
          </strong>
          <span className="lp-muted">
            {" "}
            · usual categories we learned or recognised. Ticking them clears many payments here at
            once. ›
          </span>
        </Link>
      )}

      {review.count === 0 ? (
        <div className="lp-card lp-empty">
          <h3>All reviewed</h3>
          <p className="lp-muted">Every payment has a confirmed category.</p>
        </div>
      ) : (
        <>
          <div className="lp-card lp-callout">
            {spend > 0 ? (
              <>
                <strong>{money(spend)}</strong> of spending
                {mainPot ? ` in ${mainPot}` : ""} is unconfirmed
              </>
            ) : (
              "No spending is waiting"
            )}
            <span className="lp-muted">
              {" "}
              · {review.count} payment{review.count === 1 ? "" : "s"} to review. Charts and budgets
              show them as "To review" until you confirm them.
            </span>
          </div>
          {actionError && <p className="lp-error">{actionError}</p>}

          {recentGroups.length > 0 && (
            <section className="lp-section">
              <h3>Spending</h3>
              <div className="lb-groups">{groupCards(recentGroups)}</div>
            </section>
          )}
          {recentEach.length > 0 && (
            <EachSection>{eachRows(recentEach)}</EachSection>
          )}
          {recentIn.length > 0 && <MoneyInSection>{inRows(recentIn)}</MoneyInSection>}

          {olderCount > 0 && (
            <section className="lp-section">
              <button
                className="lb-fold"
                aria-expanded={showOlder}
                onClick={() => setShowOlder((v) => !v)}
              >
                {showOlder ? "▾" : "▸"} Older ({olderCount}) · before {shortDate(cutoff)}
              </button>
              {showOlder && (
                <>
                  {olderGroups.length > 0 && <div className="lb-groups">{groupCards(olderGroups)}</div>}
                  {olderEach.length > 0 && <EachSection>{eachRows(olderEach)}</EachSection>}
                  {olderIn.length > 0 && <MoneyInSection>{inRows(olderIn)}</MoneyInSection>}
                </>
              )}
            </section>
          )}

          <section className="lp-section">
            <div className="lp-card lb-dismiss">
              <label>
                Clear everything before{" "}
                <input
                  type="date"
                  value={dismissBefore}
                  onChange={(e) => {
                    setDismissBefore(e.target.value || cutoffDate());
                    setAskDismiss(false);
                  }}
                />
              </label>
              <p className="lp-muted lp-small">
                {toDismiss.length === 0
                  ? "Nothing waiting before then."
                  : `${toDismiss.length} payment${toDismiss.length === 1 ? "" : "s"}: ` +
                    `${withGuess} with a guess get it confirmed, ` +
                    `${toDismiss.length - withGuess} without one are hidden ` +
                    "(they stay uncategorised). Apple Pay taps stay."}
              </p>
              {askDismiss ? (
                <div className="lp-modal-buttons">
                  <button className="lp-btn" onClick={() => setAskDismiss(false)}>
                    Cancel
                  </button>
                  <button
                    className="lp-btn lp-btn-primary"
                    disabled={busy !== null}
                    onClick={() =>
                      run("dismiss", async () => {
                        const r = await dismissOlder(dismissBefore);
                        setAskDismiss(false);
                        setDismissNote(`Confirmed ${r.confirmed}, hid ${r.dismissed}.`);
                      })
                    }
                  >
                    Clear {toDismiss.length} before {shortDate(dismissBefore)}
                  </button>
                </div>
              ) : (
                <button
                  className="lp-btn"
                  disabled={toDismiss.length === 0 || busy !== null}
                  onClick={() => {
                    setDismissNote(null);
                    setAskDismiss(true);
                  }}
                >
                  Clear older…
                </button>
              )}
              {(dismissNote || dismissed > 0) && (
                <p className="lp-muted lp-small">
                  {dismissNote} {dismissed > 0 && <>{dismissed} hidden. </>}
                  {dismissed > 0 && (
                    <button
                      className="lp-link"
                      disabled={busy !== null}
                      onClick={() =>
                        run("restore", async () => {
                          await restoreDismissed();
                          setDismissNote(null);
                        })
                      }
                    >
                      Bring them back
                    </button>
                  )}
                </p>
              )}
            </div>
          </section>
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
            changed();
          }}
        />
      )}
      {sheet?.kind === "pot" && pots && (
        <MovePotModal
          item={asItem(sheet.item)}
          pots={pots}
          initialMode={sheet.mode}
          onClose={() => setSheet(null)}
          onSaved={changed}
        />
      )}
    </div>
  );
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function Suggestion({ name }: { name: string | null }) {
  return name ? <span className="lb-suggest">{name}?</span> : <span className="lp-muted">No suggestion</span>;
}

function ItemLine({ item, onClick }: { item: ReviewItem; onClick?: () => void }) {
  return (
    <div
      className={`lp-item ${item.kind === "tap" || item.status === "pending" ? "lp-provisional" : ""} ${onClick ? "lp-clickable" : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <div className="lp-item-main">
        <div className="lp-item-title">{item.description}</div>
        <div className="lp-item-meta">
          <span>{shortDate(item.date)}</span>
          {item.kind === "tap" && <span className="lp-tag lp-tag-tap">Apple Pay</span>}
          {item.status === "pending" && <span className="lp-tag">Pending</span>}
          {item.origin?.endsWith("statement") && <span className="lp-tag">{item.origin}</span>}
          {item.suggested_category && <Suggestion name={item.suggested_category} />}
        </div>
      </div>
      <div className={`lp-item-amount ${item.is_credit ? "lp-pos" : ""}`}>
        {item.is_credit ? "+" : ""}
        {money(item.amount)}
      </div>
    </div>
  );
}

function GroupCard({
  group,
  busy,
  onConfirm,
  onChange,
  onItem,
}: {
  group: ReviewGroup;
  busy: boolean;
  onConfirm: () => void;
  onChange: () => void;
  onItem: (item: ReviewItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const hasSuggestion = group.suggested_category_id != null;
  return (
    <div className="lp-card lb-group">
      <div className="lb-group-head">
        <button
          className="lb-group-toggle"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} ${group.name}'s payments`}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "▾" : "▸"}
        </button>
        <div className="lb-group-main">
          <div className="lb-group-name">{group.name}</div>
          <div className="lp-item-meta">
            <span>
              {group.count} payment{group.count === 1 ? "" : "s"} · {money(group.total)}
            </span>
            <span>latest {shortDate(group.latest)}</span>
          </div>
          {group.why && <div className="lp-muted lp-small lb-why">{group.why}</div>}
        </div>
        <div className="lb-group-actions">
          {hasSuggestion ? (
            <>
              <Suggestion name={group.suggested_category} />
              <button className="lb-link" onClick={onChange} disabled={busy}>
                Change
              </button>
              <button className="lp-btn lp-btn-primary lp-btn-small" onClick={onConfirm} disabled={busy}>
                {busy ? "Confirming…" : "Confirm"}
              </button>
            </>
          ) : (
            <button className="lp-btn lp-btn-primary lp-btn-small" onClick={onChange} disabled={busy}>
              Choose a category
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="lb-group-items">
          {group.items.map((i) => (
            <ItemLine key={`${i.kind}-${i.id}`} item={i} onClick={() => onItem(i)} />
          ))}
          <p className="lp-muted lp-small lp-pad">
            Click a payment to give just that one (or a wider set) a different category.
          </p>
        </div>
      )}
    </div>
  );
}

function EachSection({ children }: { children: React.ReactNode }) {
  return (
    <section className="lp-section">
      <h3>Checked every time</h3>
      <p className="lp-muted lp-small lb-section-note">
        Shops that sell all sorts, payment services, and payments we couldn't match to a
        merchant: each is reviewed on its own. Split one if it covers several pots.
      </p>
      <div className="lp-card lp-list">{children}</div>
    </section>
  );
}

function EachRow({
  item,
  busy,
  canPot,
  onConfirm,
  onChange,
  onPot,
}: {
  item: ReviewItem;
  busy: boolean;
  canPot: boolean;
  onConfirm: () => void;
  onChange: () => void;
  onPot: (mode: "pot" | "split") => void;
}) {
  const isTap = item.kind === "tap";
  return (
    <div className="lb-each">
      <ItemLine item={item} />
      <div className="lb-each-actions">
        {isTap ? (
          canPot && (
            <button className="lp-btn lp-btn-small" onClick={() => onPot("pot")}>
              Choose pot
            </button>
          )
        ) : (
          <>
            {item.merchant && <span className="lp-muted lp-small">{item.merchant}</span>}
            <button className="lb-link" onClick={onChange} disabled={busy}>
              {item.suggested_category_id != null ? "Change" : "Choose a category"}
            </button>
            {canPot && (
              <button className="lp-btn lp-btn-small" onClick={() => onPot("split")} disabled={busy}>
                Split
              </button>
            )}
            {item.suggested_category_id != null && (
              <button className="lp-btn lp-btn-primary lp-btn-small" onClick={onConfirm} disabled={busy}>
                {busy ? "Confirming…" : "Confirm"}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function MoneyInSection({ children }: { children: React.ReactNode }) {
  return (
    <section className="lp-section">
      <h3>Money in</h3>
      <p className="lp-muted lp-small lb-section-note">
        The category decides the pot: money paid back for a meal out goes back into that pot.
      </p>
      <div className="lp-card lp-list">{children}</div>
    </section>
  );
}

function MoneyInRow({
  item,
  busy,
  onConfirm,
  onChoose,
}: {
  item: ReviewItem;
  busy: boolean;
  onConfirm: () => void;
  onChoose: () => void;
}) {
  return (
    <div className="lb-each">
      <ItemLine item={item} />
      <div className="lb-in-boxes">
        {item.suggested_category ? (
          <button className="lb-in-box lb-in-suggest" onClick={onConfirm} disabled={busy}
            title={item.why}>
            <span className="lp-muted lp-small">{busy ? "Confirming…" : "Confirm"}</span>
            {item.suggested_category}
          </button>
        ) : (
          <div className="lb-in-box lb-in-empty">
            <span className="lp-muted lp-small">No suggestion</span>
            {item.merchant || "New payer"}
          </div>
        )}
        <button className="lb-in-box" onClick={onChoose} disabled={busy}>
          <span className="lp-muted lp-small">or</span>
          Choose a category
        </button>
      </div>
    </div>
  );
}
