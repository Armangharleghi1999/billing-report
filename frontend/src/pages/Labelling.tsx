import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  changeCategory,
  checkLearned,
  createCategory,
  deleteCategory,
  fetchFullCategories,
  fetchLearned,
  KIND_LABEL,
  type Category,
  type CategoryKind,
  type LearnedAction,
  type LearnedItem,
} from "../api/labelling";
import { fetchPots, money, shortDate, type Pot } from "../api/pots";
import { CategoryPicker } from "../components/labelling/CorrectionSheet";
import MerchantsTab from "../components/labelling/MerchantsTab";
import RulesTab from "../components/labelling/RulesTab";
import { announceLabelsChanged } from "./pots/ToReview";

type Tab = "learned" | "merchants" | "rules" | "categories";

const TABS: { id: Tab; label: string }[] = [
  { id: "learned", label: "Check what we learned" },
  { id: "merchants", label: "Merchants" },
  { id: "rules", label: "Rules" },
  { id: "categories", label: "Categories" },
];

/** Rules v2: check what was learned, merchants and payees, rules, categories. */
export default function Labelling() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "learned";
  const merchantParam = params.get("merchant");
  const openMerchant = (id: number | null) =>
    setParams(id == null ? { tab: "merchants" } : { tab: "merchants", merchant: String(id) });
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadCategories = useCallback(async () => {
    try {
      setCategories(await fetchFullCategories());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  return (
    <div className="lp-page">
      <div className="lp-header">
        <h2>Labelling</h2>
      </div>
      <div className="lb-tabs" role="tablist" aria-label="Labelling">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "lb-tab-on" : ""}
            onClick={() => setParams(t.id === "learned" ? {} : { tab: t.id })}
          >
            {t.label}
          </button>
        ))}
      </div>
      {error && <p className="lp-error">{error}</p>}
      {tab === "learned" && <Learned categories={categories} />}
      {tab === "merchants" && (
        <MerchantsTab categories={categories} openId={merchantParam ? Number(merchantParam) : null}
          onOpen={openMerchant} />
      )}
      {tab === "rules" && <RulesTab categories={categories} />}
      {tab === "categories" && <Categories categories={categories} reload={loadCategories} />}
    </div>
  );
}

// --- Check what we learned ---------------------------------------------------

const QUEUE = 5; // categories shown at a time

type Pending = { action: "change"; categoryId: number } | { action: "ask" };

function Learned({ categories }: { categories: Category[] }) {
  const [items, setItems] = useState<LearnedItem[] | null>(null);
  const [startCount, setStartCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await fetchLearned();
      setItems(rows);
      setStartCount((n) => Math.max(n, rows.length));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const eachTime = useMemo(() => (items ?? []).filter((i) => i.source === "list_review"), [items]);
  const byCategory = useMemo(() => {
    const groups = new Map<number, LearnedItem[]>();
    for (const i of (items ?? []).filter((i) => i.source !== "list_review")) {
      const list = groups.get(i.category_id) ?? [];
      list.push(i);
      groups.set(i.category_id, list);
    }
    return [...groups.entries()];
  }, [items]);

  if (error && !items) return <p className="lp-error">{error}</p>;
  if (!items) return <p className="lp-muted">Loading…</p>;

  if (items.length === 0) {
    return (
      <div className="lp-card lp-empty">
        <h3>All checked</h3>
        <p className="lp-muted">
          Every merchant's usual category has been checked. New ones you confirm in To review
          don't need checking here.
        </p>
      </div>
    );
  }

  const done = Math.max(0, startCount - items.length);
  const shown = showAll ? byCategory : byCategory.slice(0, QUEUE);
  const hiddenCount = byCategory.length - shown.length;
  const sections = byCategory.length + (eachTime.length ? 1 : 0);

  return (
    <>
      <div className="lp-card lp-pad lb-intro">
        <p>
          We've a usual category to check for <strong>{startCount}</strong> merchants and payers:
          learned from your old rules and past payments, or recognised from the UK merchant list.
          Check them a category at a time. Ticked ones are confirmed, so their payments no longer
          wait in To review; unticked ones have no usual category, so their payments do.
        </p>
        <div className="lb-progress" aria-label={`${done} of ${startCount} checked`}>
          <div className="lb-progress-fill" style={{ width: `${startCount ? (done / startCount) * 100 : 0}%` }} />
        </div>
        <p className="lp-muted lp-small">
          {done} of {startCount} checked · {sections} categor{sections === 1 ? "y" : "ies"} to go
        </p>
      </div>
      {error && <p className="lp-error">{error}</p>}
      {shown.map(([cid, rows]) => (
        <LearnedCategory
          key={cid}
          name={rows[0].category}
          rows={rows}
          categories={categories}
          onDone={() => {
            announceLabelsChanged();
            load();
          }}
        />
      ))}
      {hiddenCount > 0 && (
        <button className="lp-btn" onClick={() => setShowAll(true)}>
          Show {hiddenCount} more categor{hiddenCount === 1 ? "y" : "ies"}
        </button>
      )}
      {eachTime.length > 0 && (hiddenCount === 0 || showAll) && (
        <EachTimeSection
          rows={eachTime}
          categories={categories}
          onDone={() => {
            announceLabelsChanged();
            load();
          }}
        />
      )}
    </>
  );
}

const SOURCE_NOTE: Record<LearnedItem["source"], string> = {
  rule: "from an old rule",
  history: "from your past payments",
  list: "recognised from the UK merchant list",
  list_review: "on the UK merchant list",
};

/** Marketplaces and payment services: every payment is asked about (design §7). */
function EachTimeSection({
  rows,
  categories,
  onDone,
}: {
  rows: LearnedItem[];
  categories: Category[];
  onDone: () => void;
}) {
  const [pending, setPending] = useState<Map<number, number>>(new Map());
  const [changing, setChanging] = useState<LearnedItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const catName = (id: number) => categories.find((c) => c.id === id)?.name ?? "?";

  const save = async () => {
    const actions: LearnedAction[] = rows.map((r) => {
      const cid = pending.get(r.merchant_id);
      const base = { merchant_id: r.merchant_id, direction: r.direction };
      return cid != null ? { ...base, action: "change", category_id: cid } : { ...base, action: "ok" };
    });
    setSaving(true);
    setError(null);
    try {
      await checkLearned(actions);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <section className="lp-section">
      <h3>Asked about every time · {rows.length}</h3>
      <p className="lp-muted lp-small">
        These sell all sorts of things, so one category wouldn't fit. Each payment waits in To review
        for you to choose its category, or split it across pots. If you only ever buy one kind of
        thing there, give it a usual category instead.
      </p>
      <div className="lp-card lp-list">
        {rows.map((r) => {
          const cid = pending.get(r.merchant_id);
          return (
            <div key={r.merchant_id} className="lp-item lb-learned">
              <div className="lp-item-main">
                <div className="lp-item-title">{r.name}</div>
                <div className="lp-item-meta">
                  <span>
                    {r.payments} payment{r.payments === 1 ? "" : "s"} · {money(r.total)}
                  </span>
                  {r.latest && <span>latest {shortDate(r.latest)}</span>}
                </div>
                {r.examples.length > 0 && <div className="lp-item-desc">{r.examples.join(" · ")}</div>}
                {cid != null && (
                  <div className="lp-small lb-pending">
                    Will always be {catName(cid)}{" "}
                    <button
                      className="lb-link"
                      onClick={() =>
                        setPending((m) => {
                          const next = new Map(m);
                          next.delete(r.merchant_id);
                          return next;
                        })
                      }
                    >
                      Undo
                    </button>
                  </div>
                )}
              </div>
              {cid == null && (
                <div className="lp-item-actions">
                  <button className="lb-link" onClick={() => setChanging(r)}>
                    Give it a usual category
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="lp-error">{error}</p>}
      <div className="lb-row-end">
        <button className="lp-btn lp-btn-primary" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Got it"}
        </button>
      </div>
      {changing && (
        <ChangeLearned
          row={changing}
          categories={categories}
          onClose={() => setChanging(null)}
          onPick={(picked) => {
            setPending((m) => new Map(m).set(changing.merchant_id, picked));
            setChanging(null);
          }}
        />
      )}
    </section>
  );
}

const learnedKey = (i: LearnedItem) => `${i.merchant_id}-${i.direction}`;

function LearnedCategory({
  name,
  rows,
  categories,
  onDone,
}: {
  name: string;
  rows: LearnedItem[];
  categories: Category[];
  onDone: () => void;
}) {
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [changing, setChanging] = useState<LearnedItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ticked = rows.filter((r) => !unticked.has(learnedKey(r)) && !pending.has(learnedKey(r)));
  const catName = (id: number) => categories.find((c) => c.id === id)?.name ?? "?";

  const toggle = (key: string) =>
    setUnticked((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const setRow = (row: LearnedItem, p: Pending | null) =>
    setPending((m) => {
      const next = new Map(m);
      if (p) next.set(learnedKey(row), p);
      else next.delete(learnedKey(row));
      return next;
    });

  const save = async () => {
    const actions: LearnedAction[] = rows.map((r) => {
      const p = pending.get(learnedKey(r));
      const base = { merchant_id: r.merchant_id, direction: r.direction };
      if (p?.action === "change") return { ...base, action: "change", category_id: p.categoryId };
      if (p?.action === "ask") return { ...base, action: "ask" };
      return { ...base, action: unticked.has(learnedKey(r)) ? "forget" : "ok" };
    });
    setSaving(true);
    setError(null);
    try {
      await checkLearned(actions);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const forgetting = rows.filter((r) => unticked.has(learnedKey(r)) && !pending.has(learnedKey(r))).length;
  const label =
    ticked.length === rows.length
      ? "Confirm all"
      : `Confirm ${ticked.length}${forgetting ? `, send ${forgetting} to To review` : ""}`;

  return (
    <section className="lp-section">
      <h3>
        {name} · {rows.length}
      </h3>
      <div className="lp-card lp-list">
        {rows.map((r) => {
          const key = learnedKey(r);
          const p = pending.get(key);
          return (
            <div key={key} className="lp-item lb-learned">
              <input
                type="checkbox"
                checked={!unticked.has(key) && !p}
                disabled={!!p}
                onChange={() => toggle(key)}
                aria-label={`Confirm ${r.name} as ${name}`}
              />
              <div className="lp-item-main">
                <div className="lp-item-title">
                  {r.name}
                  {r.direction === "in" && <span className="lp-tag lb-tag-in">money in</span>}
                  {r.is_payee && r.direction === "out" && <span className="lp-tag">payee</span>}
                </div>
                <div className="lp-item-meta">
                  <span>
                    {r.payments} payment{r.payments === 1 ? "" : "s"} · {money(r.total)}
                  </span>
                  {r.latest && <span>latest {shortDate(r.latest)}</span>}
                  <span>{SOURCE_NOTE[r.source]}</span>
                </div>
                {r.examples.length > 0 && <div className="lp-item-desc">{r.examples.join(" · ")}</div>}
                {p && (
                  <div className="lp-small lb-pending">
                    {p.action === "change" ? `Will change to ${catName(p.categoryId)}` : "Will ask every time"}{" "}
                    <button className="lb-link" onClick={() => setRow(r, null)}>
                      Undo
                    </button>
                  </div>
                )}
              </div>
              {!p && (
                <div className="lp-item-actions">
                  <button className="lb-link" onClick={() => setChanging(r)}>
                    Change
                  </button>
                  {r.direction === "out" && (
                    <button className="lb-link" onClick={() => setRow(r, { action: "ask" })}>
                      Ask every time
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="lp-error">{error}</p>}
      <div className="lb-row-end">
        <button className="lp-btn lp-btn-primary" onClick={save} disabled={saving}>
          {saving ? "Saving…" : label}
        </button>
      </div>
      {changing && (
        <ChangeLearned
          row={changing}
          categories={categories}
          onClose={() => setChanging(null)}
          onPick={(cid) => {
            if (cid !== changing.category_id) setRow(changing, { action: "change", categoryId: cid });
            setChanging(null);
          }}
        />
      )}
    </section>
  );
}

function ChangeLearned({
  row,
  categories,
  onClose,
  onPick,
}: {
  row: LearnedItem;
  categories: Category[];
  onClose: () => void;
  onPick: (categoryId: number) => void;
}) {
  const [cid, setCid] = useState<number | null>(row.category_id);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal lb-sheet" role="dialog" aria-modal="true" aria-label={`Usual category for ${row.name}`}
        onClick={(e) => e.stopPropagation()}>
        <h3>{row.name}</h3>
        <p className="lp-muted lp-small">
          The usual category for {row.direction === "in" ? "money in from" : "payments to"} {row.name}.
          All {row.payments} payment{row.payments === 1 ? "" : "s"} follow it, except ones you set by hand.
        </p>
        <CategoryPicker categories={categories} isCredit={row.direction === "in"} value={cid} onChange={setCid} />
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="lp-btn lp-btn-primary" disabled={cid == null} onClick={() => cid != null && onPick(cid)}>
            Use this
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Categories --------------------------------------------------------------

const KINDS: CategoryKind[] = ["spend", "income", "salary", "internal"];

function Categories({ categories, reload }: { categories: Category[]; reload: () => Promise<void> }) {
  const [pots, setPots] = useState<Pot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<CategoryKind>("spend");
  const [hiding, setHiding] = useState<Category | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    // Pots need this browser's device token; without one, the pot column is left out.
    fetchPots()
      .then((p) => setPots(p.pots))
      .catch(() => setPots(null));
  }, []);

  const run = async (id: number | null, action: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
      await reload();
      announceLabelsChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    run(-1, async () => {
      await createCategory(name, newKind);
      setNewName("");
    });
  };

  const hiddenCount = categories.filter((c) => c.hidden).length;

  return (
    <>
      <p className="lp-muted lp-small">
        Rename a category, choose the pot its money goes to, or hide one you don't use. Hiding keeps
        past payments as they are. Built-in categories can be hidden but not deleted.
        {pots == null && " Connect this browser in Setup to choose pots here."}
      </p>
      <form className="lp-inline-form lb-add" onSubmit={add}>
        <input
          type="text"
          placeholder="New category"
          aria-label="New category name"
          value={newName}
          maxLength={60}
          onChange={(e) => setNewName(e.target.value)}
        />
        <select aria-label="Kind" value={newKind} onChange={(e) => setNewKind(e.target.value as CategoryKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <button className="lp-btn lp-btn-primary" type="submit" disabled={busy === -1 || !newName.trim()}>
          Add
        </button>
      </form>
      {error && <p className="lp-error">{error}</p>}

      {KINDS.map((kind) => {
        const rows = categories.filter((c) => c.kind === kind && (showHidden || !c.hidden));
        if (rows.length === 0) return null;
        return (
          <section key={kind} className="lp-section">
            <h3>{KIND_LABEL[kind]}</h3>
            <div className="lp-card lp-list">
              {rows.map((c) => (
                <CategoryRow
                  key={c.id}
                  cat={c}
                  pots={kind === "spend" || kind === "income" ? pots : null}
                  busy={busy === c.id}
                  onRename={(name) => run(c.id, () => changeCategory(c.id, { name }))}
                  onPot={(potId) => run(c.id, () => changeCategory(c.id, { pot_id: potId ?? 0 }))}
                  onHide={() => (c.payments > 0 ? setHiding(c) : run(c.id, () => changeCategory(c.id, { hidden: true })))}
                  onShow={() => run(c.id, () => changeCategory(c.id, { hidden: false }))}
                  onDelete={() => run(c.id, () => deleteCategory(c.id))}
                />
              ))}
            </div>
          </section>
        );
      })}
      {hiddenCount > 0 && (
        <button className="lb-link" onClick={() => setShowHidden((v) => !v)}>
          {showHidden ? "Leave out hidden categories" : `Show ${hiddenCount} hidden`}
        </button>
      )}
      {hiding && (
        <HideCategory
          cat={hiding}
          categories={categories}
          onClose={() => setHiding(null)}
          onHide={(moveTo) => {
            const c = hiding;
            setHiding(null);
            run(c.id, () => changeCategory(c.id, { hidden: true, move_to: moveTo }));
          }}
        />
      )}
    </>
  );
}

function CategoryRow({
  cat,
  pots,
  busy,
  onRename,
  onPot,
  onHide,
  onShow,
  onDelete,
}: {
  cat: Category;
  pots: Pot[] | null;
  busy: boolean;
  onRename: (name: string) => void;
  onPot: (potId: number | null) => void;
  onHide: () => void;
  onShow: () => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(cat.name);
  useEffect(() => setName(cat.name), [cat.name]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (n && n !== cat.name) onRename(n);
    setEditing(false);
  };

  return (
    <div className={`lp-item lb-cat ${cat.hidden ? "lb-off" : ""}`}>
      <div className="lp-item-main">
        {editing ? (
          <form onSubmit={submit} className="lb-rename">
            <input
              type="text"
              aria-label={`New name for ${cat.name}`}
              value={name}
              maxLength={60}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={submit}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setName(cat.name);
                  setEditing(false);
                }
              }}
            />
          </form>
        ) : (
          <div className="lp-item-title">
            {cat.name}
            {cat.hidden && <span className="lp-tag">hidden</span>}
          </div>
        )}
        <div className="lp-item-meta">
          <span>
            {cat.payments} payment{cat.payments === 1 ? "" : "s"}
          </span>
          {!cat.shipped && <span>yours</span>}
        </div>
      </div>
      {pots && (
        <select
          className="lb-pot-select"
          aria-label={`Pot for ${cat.name}`}
          value={cat.pot_id ?? ""}
          disabled={busy}
          onChange={(e) => onPot(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">Default pot</option>
          {pots.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      <div className="lp-item-actions">
        {!editing && !cat.hidden && (
          <button className="lb-link" onClick={() => setEditing(true)} disabled={busy}>
            Rename
          </button>
        )}
        {cat.hidden ? (
          <button className="lb-link" onClick={onShow} disabled={busy}>
            Show
          </button>
        ) : (
          <button className="lb-link" onClick={onHide} disabled={busy}>
            Hide
          </button>
        )}
        {!cat.shipped && cat.payments === 0 && (
          <button className="lb-link lb-danger" onClick={onDelete} disabled={busy}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

function HideCategory({
  cat,
  categories,
  onClose,
  onHide,
}: {
  cat: Category;
  categories: Category[];
  onClose: () => void;
  onHide: (moveTo: number | null) => void;
}) {
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const others = categories.filter((c) => c.id !== cat.id);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal lb-sheet" role="dialog" aria-modal="true" aria-label={`Hide ${cat.name}`}
        onClick={(e) => e.stopPropagation()}>
        <h3>Hide {cat.name}?</h3>
        <p className="lp-muted lp-small">
          Its {cat.payments} confirmed payment{cat.payments === 1 ? "" : "s"} keep {cat.name}. Merchants
          whose usual category is {cat.name} need a new one: choose it below, or leave it empty and their
          new payments wait in To review.
        </p>
        <CategoryPicker
          categories={others}
          isCredit={cat.kind === "income" || cat.kind === "salary"}
          value={moveTo}
          onChange={(id) => setMoveTo(id === moveTo ? null : id)}
        />
        <div className="lp-modal-buttons">
          <button className="lp-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="lp-btn lp-btn-primary" onClick={() => onHide(moveTo)}>
            {moveTo == null ? "Hide" : `Hide, move to ${others.find((c) => c.id === moveTo)?.name}`}
          </button>
        </div>
      </div>
    </div>
  );
}
