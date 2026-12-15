import { Fragment, useEffect, useMemo, useState } from "react";
import { fetchFullCategories, type Category } from "../api/labelling";
import CorrectionSheet, { useCategoryPots } from "../components/labelling/CorrectionSheet";
import {
  bulkUpdateTransactions,
  deleteTransaction,
  fetchMerchantNotes,
  fetchTransactions,
  saveMerchantNotes,
  type TransactionOut,
} from "../api/client";
import { shortDate } from "../api/pots";
import { useFetch } from "../hooks/useFetch";
import { useCategories } from "../hooks/useCategories";
import { useLiveRefresh } from "../hooks/useLiveRefresh";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Cat } from "../ui/ink";
import { usePhone } from "../ui/media";
import { Fig } from "../ui/money";
import { Page } from "../ui/Page";

type SortBy = "date" | "description" | "merchant" | "amount" | "category";
type SortOrder = "asc" | "desc";

interface NoteConflict {
  merchant: string;
  existing: string;
  pending: string;
}

const SOURCES: [string, string][] = [
  ["", "All accounts"],
  ["lunchflow", "Bank sync"],
  ["amex", "Amex statements"],
  ["chase", "Chase statements"],
  ["barclaycard", "Barclaycard statements"],
];

/** The last twelve months, newest first, as "YYYY-MM". */
function recentMonths(): string[] {
  const d = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`;
  });
}
const monthName = (ym: string) =>
  new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const lastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};

export default function Transactions() {
  const phone = usePhone();
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  // Time: a month, any time, or your own dates.
  const [period, setPeriod] = useState<string>("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("date");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const months = useMemo(recentMonths, []);
  const from = period === "custom" ? startDate : period ? `${period}-01` : "";
  const to = period === "custom" ? endDate : period ? lastDay(period) : "";

  // Edit several: the quick per-row category and merchant details, saved together.
  const [editing, setEditing] = useState(false);
  const [pendingCategories, setPendingCategories] = useState<Map<number, { txn: TransactionOut; newCategory: string }>>(new Map());
  const [pendingMerchantNotes, setPendingMerchantNotes] = useState<Map<string, string>>(new Map());
  const [existingNotes, setExistingNotes] = useState<Record<string, string>>({});

  // Conflict resolution state
  const [noteConflicts, setNoteConflicts] = useState<NoteConflict[]>([]);
  const [showConflictPanel, setShowConflictPanel] = useState(false);
  const [conflictResolutions, setConflictResolutions] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const { data: categoriesData } = useCategories();
  const categories = categoriesData ?? []; // A–Z from the server
  // The correction dialog (category and how far it reaches), details and delete.
  const [fullCategories, setFullCategories] = useState<Category[]>([]);
  const [correcting, setCorrecting] = useState<TransactionOut | null>(null);
  const [details, setDetails] = useState<TransactionOut | null>(null);
  const [deleting, setDeleting] = useState<TransactionOut | null>(null);
  useEffect(() => {
    fetchFullCategories()
      .then(setFullCategories)
      .catch(() => setFullCategories([]));
  }, []);
  const potOf = useCategoryPots();
  const catByName = useMemo(() => new Map(fullCategories.map((c) => [c.name, c])), [fullCategories]);

  const { data, loading, error, refetch, reload } = useFetch(
    () =>
      fetchTransactions({
        page,
        page_size: 50,
        category: category || undefined,
        search: search || undefined,
        source: source || undefined,
        start_date: from || undefined,
        end_date: to || undefined,
        sort_by: sortBy,
        sort_order: sortOrder,
      }),
    [page, category, search, source, from, to, sortBy, sortOrder]
  );
  // Changes from the phone or a sync show up here, but not over unsaved edits.
  useLiveRefresh(
    reload,
    pendingCategories.size > 0 ||
      pendingMerchantNotes.size > 0 ||
      correcting !== null ||
      details !== null ||
      deleting !== null ||
      saving ||
      showConflictPanel
  );

  useEffect(() => {
    fetchMerchantNotes().then(setExistingNotes).catch(() => setExistingNotes({}));
  }, []);

  const effectiveNote = (merchant: string | null): string => {
    if (!merchant) return "";
    if (pendingMerchantNotes.has(merchant)) return pendingMerchantNotes.get(merchant)!;
    return existingNotes[merchant] ?? "";
  };

  const handleSort = (col: SortBy) => {
    if (col === sortBy) {
      setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortOrder(col === "date" || col === "amount" ? "desc" : "asc");
    }
    setPage(1);
  };

  const handleCategoryChange = (txn: TransactionOut, newCat: string) => {
    setPendingCategories((prev) => {
      const next = new Map(prev);
      const existing = next.get(txn.id);
      const original = existing ? existing.txn : txn;
      if (newCat === (original.category ?? "")) {
        next.delete(txn.id);
      } else {
        next.set(txn.id, { txn: original, newCategory: newCat });
      }
      return next;
    });
  };

  const handleMerchantNoteChange = (merchant: string | null, note: string) => {
    if (!merchant) return;
    const existing = existingNotes[merchant] ?? "";
    setPendingMerchantNotes((prev) => {
      const next = new Map(prev);
      if (note === existing) {
        next.delete(merchant);
      } else {
        next.set(merchant, note);
      }
      return next;
    });
  };

  const handleSave = async () => {
    const totalPending = pendingCategories.size + pendingMerchantNotes.size;
    if (totalPending === 0) return;

    // Check for conflicts
    const conflicts: NoteConflict[] = [];
    for (const [merchant, newNote] of pendingMerchantNotes.entries()) {
      const existing = existingNotes[merchant];
      if (existing !== undefined && existing !== "" && existing !== newNote) {
        conflicts.push({ merchant, existing, pending: newNote });
      }
    }

    if (conflicts.length > 0) {
      const resolutions: Record<string, string> = {};
      conflicts.forEach((c) => {
        resolutions[c.merchant] = c.pending;
      });
      setConflictResolutions(resolutions);
      setNoteConflicts(conflicts);
      setShowConflictPanel(true);
      return;
    }

    await doSave();
  };

  const doSave = async (overrideResolutions?: Record<string, string>) => {
    setSaving(true);
    setSaveError(null);
    try {
      if (pendingCategories.size > 0) {
        const changes = [...pendingCategories.values()];
        await bulkUpdateTransactions(changes.map((c) => ({ id: c.txn.id, category: c.newCategory })));
      }

      const finalNotes = new Map(pendingMerchantNotes);
      if (overrideResolutions) {
        Object.entries(overrideResolutions).forEach(([m, n]) => finalNotes.set(m, n));
      }
      if (finalNotes.size > 0) {
        const items = [...finalNotes.entries()].map(([merchant, note]) => ({ merchant, note }));
        await saveMerchantNotes(items);
        setExistingNotes((prev) => ({ ...prev, ...Object.fromEntries(finalNotes.entries()) }));
      }

      setPendingCategories(new Map());
      setPendingMerchantNotes(new Map());
      setShowConflictPanel(false);
      refetch();
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setPendingCategories(new Map());
    setPendingMerchantNotes(new Map());
  };

  const pendingCount = pendingCategories.size + pendingMerchantNotes.size;
  const toReviewOnly = category === "To review";
  const items = data?.items ?? [];
  const filtered = !!(category || search || source || period);

  const merchantOf = (t: TransactionOut) => t.merchant_name ?? t.merchant ?? t.description;
  const catCell = (t: TransactionOut) => {
    if (t.category) {
      return <Cat index={potOf.index(catByName.get(t.category))}>{t.category}</Cat>;
    }
    return (
      <Cat index={-1} unconfirmed>
        {t.suggested_category ? `${t.suggested_category}, unconfirmed` : "To review"}
      </Cat>
    );
  };
  const statusTag = (t: TransactionOut) =>
    t.status === "pending" ? <span className="tag pend">Pending</span> : null;

  const sortTh = (col: SortBy, label: string, className = "") => (
    <th className={className} aria-sort={sortBy === col ? (sortOrder === "asc" ? "ascending" : "descending") : undefined}>
      <button onClick={() => handleSort(col)} style={{ color: sortBy === col ? "var(--ink)" : undefined }}>
        {label}
        {sortBy === col && <i className={`sort-ic ${sortOrder === "asc" ? "up" : ""}`} aria-hidden="true" />}
      </button>
    </th>
  );

  const filters = (
    <div className={`tx-filters ${phone ? "phone" : ""}`}>
      <div className="field-ic tx-search">
        <Icon name="search" />
        <input
          className="input"
          type="search"
          placeholder="Search merchant or description"
          aria-label="Search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <div className={phone ? "hscroll tx-selects" : "tx-selects"}>
        <select
          className="select"
          aria-label="When"
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Any time</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
          <option value="custom">Choose dates…</option>
        </select>
        <select
          className="select"
          aria-label="Category"
          value={toReviewOnly ? "" : category}
          disabled={toReviewOnly}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          className="select"
          aria-label="Account"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(1);
          }}
        >
          {SOURCES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <label className="opt center tx-review-only">
          <input
            type="checkbox"
            className="check"
            checked={toReviewOnly}
            onChange={(e) => {
              setCategory(e.target.checked ? "To review" : "");
              setPage(1);
            }}
          />
          To review only
        </label>
      </div>
      {period === "custom" && (
        <div className="tx-dates">
          <label>
            <span className="lbl">From</span>
            <input
              className="input"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            <span className="lbl">To</span>
            <input
              className="input"
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>
      )}
      {!phone && <span className="grow" />}
      {data && (
        <span className="faint small nowrap">
          {data.total === 0 ? "None" : `${(data.page - 1) * data.page_size + 1}–${Math.min(data.page * data.page_size, data.total)} of ${data.total}`}
        </span>
      )}
    </div>
  );

  const editButton = !phone && (
    <button
      className={`btn ${editing ? "pri" : ""}`}
      aria-pressed={editing}
      onClick={() => {
        if (editing && pendingCount > 0) return;
        setEditing((v) => !v);
      }}
      disabled={editing && pendingCount > 0}
      title={editing && pendingCount > 0 ? "Save or discard your changes first" : undefined}
    >
      <Icon name="edit" />
      {editing ? "Done editing" : "Edit several"}
    </button>
  );

  let prevDay = "";
  return (
    <Page title="Transactions" sub={data ? `${data.total} payment${data.total === 1 ? "" : "s"}${filtered ? " match" : ""}` : undefined} actions={editButton}>
      {filters}

      {editing && pendingCount > 0 && (
        <div className="callout pending-bar" role="status">
          <b>
            {pendingCount} unsaved change{pendingCount > 1 ? "s" : ""}
          </b>
          {saveError && <span className="err">{saveError}</span>}
          <span className="grow" />
          <button className="btn sm ghost" onClick={discard} disabled={saving}>
            Discard
          </button>
          <button className="btn sm pri" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      )}

      {error && !data ? (
        <div className="panel empty">
          <h3>Couldn't load payments</h3>
          <p className="muted">{error}</p>
          <button className="btn" onClick={refetch}>
            Try again
          </button>
        </div>
      ) : loading && !data ? (
        <p className="faint">Loading…</p>
      ) : items.length === 0 ? (
        <div className="panel empty">
          <h3>{filtered ? "No payments match" : "No payments yet"}</h3>
          <p className="muted">{filtered ? "Try a wider search or another month." : "Link a bank in Setup, or upload a statement."}</p>
        </div>
      ) : phone ? (
        <div className="tx-list">
          {items.map((t) => {
            const head = t.date !== prevDay ? <div className="dayh">{shortDate(t.date)}</div> : null;
            prevDay = t.date;
            return (
              <Fragment key={t.id}>
                {head}
                <button className="tx-row" onClick={() => setCorrecting(t)}>
                  <span className="tx-main">
                    <b className={t.is_credit ? "in" : ""}>{merchantOf(t)}</b>
                    {catCell(t)}
                  </span>
                  <span className="tx-side">
                    <Fig value={Number(t.amount)} plus={t.is_credit} className={t.is_credit ? "in" : ""} />
                    {statusTag(t) ?? <span className="faint small">{t.account}</span>}
                  </span>
                </button>
              </Fragment>
            );
          })}
        </div>
      ) : (
        <div className={`panel tx-panel ${loading ? "loading" : ""}`}>
          <table className="t tx-t">
            <thead>
              <tr>
                {sortTh("date", "Date")}
                {sortTh("merchant", "Merchant")}
                {sortTh("category", "Category")}
                {editing ? <th>Merchant details</th> : <th>Account</th>}
                <th>
                  <span className="sr-only">Status</span>
                </th>
                {sortTh("amount", "Amount", "r")}
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => {
                const pendingCat = pendingCategories.get(t.id);
                const note = effectiveNote(t.merchant);
                const isNotePending = t.merchant !== null && pendingMerchantNotes.has(t.merchant);
                return (
                  <tr key={t.id} className={editing ? "" : "click"} onClick={editing ? undefined : () => setCorrecting(t)}>
                    <td className="faint nowrap">{shortDate(t.date)}</td>
                    <td className="tx-m">
                      <b className={t.is_credit ? "in" : ""}>{merchantOf(t)}</b>
                      <span className="micro">{t.description}</span>
                      {!editing && note && <span className="tx-note">{note}</span>}
                    </td>
                    <td title={t.why ?? undefined}>
                      {editing ? (
                        <select
                          className={`select sm ${pendingCat ? "changed" : ""} ${t.category == null && !pendingCat ? "unc" : ""}`}
                          aria-label={`Category for ${t.description}`}
                          value={pendingCat?.newCategory ?? t.category ?? ""}
                          onChange={(e) => handleCategoryChange(t, e.target.value)}
                        >
                          {t.category == null && <option value="">{t.suggested_category ? `${t.suggested_category}?` : "To review"}</option>}
                          {categories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      ) : (
                        catCell(t)
                      )}
                    </td>
                    <td className="faint">
                      {editing ? (
                        t.merchant ? (
                          <input
                            className={`input sm ${isNotePending ? "changed" : ""}`}
                            type="text"
                            value={note}
                            placeholder="Add details"
                            aria-label={`Details for ${merchantOf(t)}`}
                            onChange={(e) => handleMerchantNoteChange(t.merchant, e.target.value)}
                          />
                        ) : (
                          <span className="small">No merchant</span>
                        )
                      ) : (
                        t.account
                      )}
                    </td>
                    <td>{statusTag(t)}</td>
                    <td className="r nowrap">
                      <Fig value={Number(t.amount)} plus={t.is_credit} className={t.is_credit ? "in" : ""} style={{ fontWeight: 600 }} />
                    </td>
                    <td className="r">
                      {editing ? (
                        <button className="btn sm ghost icon" aria-label={`Delete ${t.description}`} onClick={() => setDeleting(t)}>
                          <Icon name="trash" />
                        </button>
                      ) : (
                        <button
                          className="btn sm ghost icon"
                          aria-label={`Change ${merchantOf(t)} on ${shortDate(t.date)}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCorrecting(t);
                          }}
                        >
                          <Icon name="more" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && data.pages > 1 && (
        <div className="tx-pages">
          <span className="faint small">
            Page {data.page} of {data.pages}
          </span>
          <span className="grow" />
          <button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <Icon name="chevronL" />
            Previous
          </button>
          <button className="btn sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>
            Next
            <Icon name="chevronR" />
          </button>
        </div>
      )}

      {showConflictPanel && noteConflicts.length > 0 && (
        <Dialog
          title={`Merchant detail conflict${noteConflicts.length > 1 ? "s" : ""}`}
          onClose={() => setShowConflictPanel(false)}
          wide
          foot={
            <>
              <button className="btn" onClick={() => setShowConflictPanel(false)}>
                Cancel
              </button>
              <button className="btn pri" onClick={() => doSave(conflictResolutions)} disabled={saving}>
                {saving ? "Saving…" : "Save with these choices"}
              </button>
            </>
          }
        >
          <p className="muted small" style={{ marginTop: 0 }}>
            These merchants already have saved details. Choose which to keep.
          </p>
          <table className="t compact">
            <thead>
              <tr>
                <th>Merchant</th>
                <th>Saved</th>
                <th>New</th>
                <th>Keep</th>
              </tr>
            </thead>
            <tbody>
              {noteConflicts.map((c) => (
                <tr key={c.merchant}>
                  <td>
                    <b>{c.merchant}</b>
                  </td>
                  <td className="muted">{c.existing}</td>
                  <td>{c.pending}</td>
                  <td>
                    <div className="seg sm" role="radiogroup" aria-label={`Keep for ${c.merchant}`}>
                      {(
                        [
                          ["Saved", c.existing],
                          ["New", c.pending],
                        ] as const
                      ).map(([label, value]) => (
                        <button
                          key={label}
                          role="radio"
                          aria-checked={conflictResolutions[c.merchant] === value}
                          onClick={() => setConflictResolutions((prev) => ({ ...prev, [c.merchant]: value }))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Dialog>
      )}

      {correcting && (
        <CorrectionSheet
          payment={{
            ...correcting,
            merchant: correcting.merchant_name ?? correcting.merchant,
            suggested_category_id: fullCategories.find((c) => c.name === correcting.suggested_category)?.id,
          }}
          categories={fullCategories}
          onClose={() => setCorrecting(null)}
          onSaved={() => refetch()}
          actions={
            <>
              {correcting.merchant && (
                <button
                  className="btn sm"
                  onClick={() => {
                    setDetails(correcting);
                    setCorrecting(null);
                  }}
                >
                  Merchant details
                </button>
              )}
              <button
                className="btn sm ghost icon"
                aria-label="Delete this payment"
                onClick={() => {
                  setDeleting(correcting);
                  setCorrecting(null);
                }}
              >
                <Icon name="trash" />
              </button>
            </>
          }
        />
      )}
      {details && (
        <DetailsDialog
          txn={details}
          name={merchantOf(details)}
          note={existingNotes[details.merchant ?? ""] ?? ""}
          onClose={() => setDetails(null)}
          onSave={async (note) => {
            await saveMerchantNotes([{ merchant: details.merchant as string, note }]);
            setExistingNotes((prev) => ({ ...prev, [details.merchant as string]: note }));
          }}
        />
      )}
      {deleting && (
        <DeleteDialog
          txn={deleting}
          name={merchantOf(deleting)}
          onClose={() => setDeleting(null)}
          onDelete={async () => {
            await deleteTransaction(deleting.id);
            setPendingCategories((prev) => {
              const next = new Map(prev);
              next.delete(deleting.id);
              return next;
            });
            refetch();
          }}
        />
      )}
    </Page>
  );
}

/** A note about a merchant, shown under its name in the list. */
function DetailsDialog({
  txn,
  name,
  note,
  onClose,
  onSave,
}: {
  txn: TransactionOut;
  name: string;
  note: string;
  onClose: () => void;
  onSave: (note: string) => Promise<void>;
}) {
  const [value, setValue] = useState(note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(value.trim());
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Dialog
      title={`About ${name}`}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={save} disabled={saving || value.trim() === note}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="lbl">Details</span>
        <input
          className="input"
          value={value}
          autoFocus
          placeholder="What it is, who it's for"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
      </label>
      <p className="note">Shown on every payment from {txn.merchant}.</p>
      {error && <p className="err">{error}</p>}
    </Dialog>
  );
}

function DeleteDialog({
  txn,
  name,
  onClose,
  onDelete,
}: {
  txn: TransactionOut;
  name: string;
  onClose: () => void;
  onDelete: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title="Delete this payment?"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Keep it
          </button>
          <button
            className="btn danger"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onDelete();
                onClose();
              } catch (e) {
                setError((e as Error).message);
                setSaving(false);
              }
            }}
          >
            <Icon name="trash" />
            {saving ? "Deleting…" : "Delete"}
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        <b>{name}</b>, {shortDate(txn.date)}, <Fig value={Number(txn.amount)} plus={txn.is_credit} />. It comes out of every
        report and pot. This can't be undone.
      </p>
      {error && <p className="err">{error}</p>}
    </Dialog>
  );
}
