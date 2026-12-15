import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  changeCategory,
  checkLearned,
  createCategory,
  deleteCategory,
  fetchFullCategories,
  fetchLearned,
  fetchRules,
  KIND_LABEL,
  type Category,
  type CategoryKind,
  type LearnedAction,
  type LearnedItem,
} from "../api/labelling";
import { shortDate } from "../api/pots";
import { CategoryPicker, useCategoryPots } from "../components/labelling/CorrectionSheet";
import MerchantsTab from "../components/labelling/MerchantsTab";
import RulesTab from "../components/labelling/RulesTab";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Cat } from "../ui/ink";
import { usePhone } from "../ui/media";
import { gbp } from "../ui/money";
import { Page } from "../ui/Page";
import { announceLabelsChanged, LABELS_CHANGED } from "./pots/ToReview";

type Tab = "learned" | "rules" | "merchants" | "categories";

const TABS: { id: Tab; label: string }[] = [
  { id: "learned", label: "Learned" },
  { id: "rules", label: "Rules" },
  { id: "merchants", label: "Merchants" },
  { id: "categories", label: "Categories" },
];

/** Labelling: check what was learned, rules, merchants and payees, categories. */
export default function Labelling() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "learned";
  const merchantParam = params.get("merchant");
  const openMerchant = (id: number | null) => setParams(id == null ? { tab: "merchants" } : { tab: "merchants", merchant: String(id) });
  const [categories, setCategories] = useState<Category[]>([]);
  const [counts, setCounts] = useState<{ learned?: number; rules?: number }>({});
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
    const count = () =>
      Promise.all([fetchLearned(), fetchRules()])
        .then(([l, r]) => setCounts({ learned: l.length, rules: r.length }))
        .catch(() => undefined);
    count();
    window.addEventListener(LABELS_CHANGED, count);
    return () => window.removeEventListener(LABELS_CHANGED, count);
  }, [loadCategories]);

  return (
    <Page title="Labelling">
      <div className="lb-bar">
        <div className="seg" role="tablist" aria-label="Labelling">
          {TABS.map((t) => {
            const n = t.id === "learned" ? counts.learned : t.id === "rules" ? counts.rules : undefined;
            return (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setParams(t.id === "learned" ? {} : { tab: t.id })}>
                {t.label}
                {n ? <b>{n}</b> : null}
              </button>
            );
          })}
        </div>
      </div>
      {error && <p className="err">{error}</p>}
      {tab === "learned" && <Learned categories={categories} />}
      {tab === "merchants" && <MerchantsTab categories={categories} openId={merchantParam ? Number(merchantParam) : null} onOpen={openMerchant} />}
      {tab === "rules" && <RulesTab categories={categories} />}
      {tab === "categories" && <Categories categories={categories} reload={loadCategories} />}
    </Page>
  );
}

// --- Check what we learned ---------------------------------------------------

const QUEUE = 5; // categories shown at a time

type Pending = { action: "change"; categoryId: number } | { action: "ask" };

function Learned({ categories }: { categories: Category[] }) {
  const phone = usePhone();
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

  if (error && !items) return <p className="err">{error}</p>;
  if (!items) return <p className="faint">Loading…</p>;

  if (items.length === 0) {
    return (
      <div className="panel empty">
        <h3>All checked</h3>
        <p className="muted">Every merchant's usual category has been checked. New ones you confirm in To review don't need checking here.</p>
      </div>
    );
  }

  const done = Math.max(0, startCount - items.length);
  const shown = showAll ? byCategory : byCategory.slice(0, QUEUE);
  const hiddenCount = byCategory.length - shown.length;
  const sections = byCategory.length + (eachTime.length ? 1 : 0);
  const onDone = () => {
    announceLabelsChanged();
    load();
  };

  const intro = (
    <div className="panel">
      <div className="ph">
        <h2>Check what we learned</h2>
      </div>
      <div className="pb">
        <div className="lb-count">
          <span className="fig">{done}</span>
          <span className="muted small">of {startCount} checked</span>
        </div>
        <div className="lb-prog" role="progressbar" aria-valuemin={0} aria-valuemax={startCount} aria-valuenow={done} aria-label="Checked">
          <i style={{ width: `${startCount ? (done / startCount) * 100 : 0}%` }} />
        </div>
        <p className="note">
          {sections} categor{sections === 1 ? "y" : "ies"} to go.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Each merchant's usual category was learned from your old rules and past payments, or recognised from the UK merchant list. Ticked ones are confirmed, so their payments no longer wait in To review; unticked ones have no usual category, so their payments do.
        </p>
      </div>
    </div>
  );

  const queue = (
    <>
      {error && <p className="err">{error}</p>}
      {shown.map(([cid, rows]) => (
        <LearnedCategory key={cid} rows={rows} categories={categories} onDone={onDone} />
      ))}
      {hiddenCount > 0 && (
        <button className="btn block" onClick={() => setShowAll(true)}>
          Show {hiddenCount} more categor{hiddenCount === 1 ? "y" : "ies"}
        </button>
      )}
      {eachTime.length > 0 && (hiddenCount === 0 || showAll) && <EachTimeSection rows={eachTime} categories={categories} onDone={onDone} />}
    </>
  );

  return phone ? (
    <div className="lb-stack">
      {intro}
      {queue}
    </div>
  ) : (
    <div className="lb-grid">
      <div className="lb-stack">{queue}</div>
      <div className="lb-side sticky">{intro}</div>
    </div>
  );
}

const SOURCE_NOTE: Record<LearnedItem["source"], string> = {
  rule: "From an old rule",
  history: "From your past payments",
  list: "On the UK merchant list",
  list_review: "On the UK merchant list",
};

function meta(r: LearnedItem) {
  return `${r.payments} payment${r.payments === 1 ? "" : "s"} · ${gbp(Number(r.total))}${r.latest ? ` · latest ${shortDate(r.latest)}` : ""}`;
}

/** Marketplaces and payment services: every payment is asked about. */
function EachTimeSection({ rows, categories, onDone }: { rows: LearnedItem[]; categories: Category[]; onDone: () => void }) {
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
    <section className="panel" style={{ borderColor: "var(--ink-3)" }} aria-label="Asked about every time">
      <div className="ph">
        <Cat index={-1} unconfirmed>
          <h2>Asked about every time</h2>
        </Cat>
        <span className="grow" />
        <span className="faint small">{rows.length}</span>
      </div>
      <p className="pb muted small" style={{ margin: 0, paddingBottom: 4 }}>
        These sell all sorts of things, so one category wouldn't fit. Each payment waits in To review for you to choose its category, or split it across pots. If you only ever buy one kind of thing there, give it a usual category instead.
      </p>
      <table className="t lb-t each">
        <tbody>
          {rows.map((r) => {
            const cid = pending.get(r.merchant_id);
            return (
              <tr key={r.merchant_id}>
                <td>
                  <b>{r.name}</b>
                  <div className="faint small">{meta(r)}</div>
                  {r.examples.length > 0 && <div className="faint small lb-ex">{r.examples.join(" · ")}</div>}
                  {cid != null && (
                    <div className="small lb-pend">
                      Will always be {catName(cid)}{" "}
                      <button
                        className="linkish"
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
                </td>
                <td className="r lb-acts">
                  {cid == null && (
                    <button className="btn sm ghost" onClick={() => setChanging(r)}>
                      Give it a usual category
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="lb-foot">
        {error && <p className="err grow">{error}</p>}
        <button className="btn pri sm" onClick={save} disabled={saving}>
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

function LearnedCategory({ rows, categories, onDone }: { rows: LearnedItem[]; categories: Category[]; onDone: () => void }) {
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [changing, setChanging] = useState<LearnedItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ink = useCategoryPots();
  const name = rows[0].category;
  const cat = categories.find((c) => c.id === rows[0].category_id);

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
  const label = ticked.length === rows.length ? `Confirm all ${rows.length}` : `Confirm ${ticked.length}${forgetting ? `, send ${forgetting} to To review` : ""}`;

  return (
    <section className="panel" aria-label={name}>
      <div className="ph">
        <Cat index={ink.index(cat)}>
          <h2>{name}</h2>
        </Cat>
        <span className="grow" />
        <span className="faint small">{rows.length}</span>
      </div>
      <table className="t lb-t">
        <tbody>
          {rows.map((r) => {
            const key = learnedKey(r);
            const p = pending.get(key);
            return (
              <tr key={key} className={unticked.has(key) && !p ? "off" : ""}>
                <td className="lb-tick">
                  <label className="lb-hit">
                    <input type="checkbox" className="check" checked={!unticked.has(key) && !p} disabled={!!p} onChange={() => toggle(key)} aria-label={`Confirm ${r.name} as ${name}`} />
                  </label>
                </td>
                <td>
                  <b>{r.name}</b>
                  {r.direction === "in" && (
                    <span className="tag in" style={{ marginLeft: 8 }}>
                      In
                    </span>
                  )}
                  {r.is_payee && r.direction === "out" && (
                    <span className="tag" style={{ marginLeft: 8 }}>
                      Person
                    </span>
                  )}
                  <div className="faint small">
                    {meta(r)} · {SOURCE_NOTE[r.source]}
                  </div>
                  {r.examples.length > 0 && <div className="faint small lb-ex">{r.examples.join(" · ")}</div>}
                  {p && (
                    <div className="small lb-pend">
                      {p.action === "change" ? `Will change to ${catName(p.categoryId)}` : "Will ask every time"}{" "}
                      <button className="linkish" onClick={() => setRow(r, null)}>
                        Undo
                      </button>
                    </div>
                  )}
                </td>
                <td className="r lb-acts">
                  {!p && (
                    <>
                      <button className="btn sm ghost" onClick={() => setChanging(r)}>
                        Change
                      </button>
                      {r.direction === "out" && (
                        <button className="btn sm ghost" onClick={() => setRow(r, { action: "ask" })}>
                          Ask every time
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="lb-foot">
        {error && <p className="err grow">{error}</p>}
        <button className="btn pri sm" onClick={save} disabled={saving}>
          <Icon name="check" />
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

function ChangeLearned({ row, categories, onClose, onPick }: { row: LearnedItem; categories: Category[]; onClose: () => void; onPick: (categoryId: number) => void }) {
  const [cid, setCid] = useState<number | null>(row.category_id);
  return (
    <Dialog
      title={row.name}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={cid == null} onClick={() => cid != null && onPick(cid)}>
            Use this
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        The usual category for {row.direction === "in" ? "money in from" : "payments to"} {row.name}. All {row.payments} payment{row.payments === 1 ? "" : "s"} follow it, except ones you set by hand.
      </p>
      <CategoryPicker categories={categories} isCredit={row.direction === "in"} value={cid} onChange={setCid} autoFocus />
    </Dialog>
  );
}

// --- Categories --------------------------------------------------------------

const KINDS: CategoryKind[] = ["spend", "income", "salary", "internal"];
const KIND_TAG: Record<CategoryKind, string> = { spend: "Out", income: "In", salary: "Salary", internal: "Internal" };

function Categories({ categories, reload }: { categories: Category[]; reload: () => Promise<void> }) {
  const phone = usePhone();
  const ink = useCategoryPots();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<CategoryKind>("spend");
  const [hiding, setHiding] = useState<Category | null>(null);
  const [showHidden, setShowHidden] = useState(false);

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
  const rows = KINDS.flatMap((k) => categories.filter((c) => c.kind === k && (showHidden || !c.hidden)));
  const props = (c: Category) => ({
    cat: c,
    potIndex: ink.index(c),
    pots: c.kind === "spend" || c.kind === "income" ? ink.pots : null,
    busy: busy === c.id,
    phone,
    onRename: (name: string) => run(c.id, () => changeCategory(c.id, { name })),
    onPot: (potId: number | null) => run(c.id, () => changeCategory(c.id, { pot_id: potId ?? 0 })),
    onHide: () => (c.payments > 0 ? setHiding(c) : run(c.id, () => changeCategory(c.id, { hidden: true }))),
    onShow: () => run(c.id, () => changeCategory(c.id, { hidden: false })),
    onDelete: () => run(c.id, () => deleteCategory(c.id)),
  });

  const addPanel = (
    <form className="panel" onSubmit={add}>
      <div className="ph">
        <h2>Add a category</h2>
      </div>
      <div className="pb">
        <label className="field">
          <span className="lbl">Name</span>
          <input className="input" type="text" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} />
        </label>
        <label className="field">
          <span className="lbl">Kind</span>
          <select className="select" value={newKind} onChange={(e) => setNewKind(e.target.value as CategoryKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn pri block" type="submit" disabled={busy === -1 || !newName.trim()}>
          <Icon name="plus" />
          Add category
        </button>
        <p className="note" style={{ margin: "12px 0 0" }}>
          Rename a category, choose the pot its money goes to, or hide one you don't use. Hiding keeps past payments as they are. Built-in categories can be hidden but not deleted.
        </p>
      </div>
    </form>
  );

  const hiddenToggle = hiddenCount > 0 && (
    <button className="linkish small" style={{ marginTop: 12 }} onClick={() => setShowHidden((v) => !v)}>
      {showHidden ? "Leave out hidden categories" : `Show ${hiddenCount} hidden`}
    </button>
  );

  const table = phone ? (
    <div className="panel card-list">
      {rows.map((c) => (
        <CategoryRow key={c.id} {...props(c)} />
      ))}
    </div>
  ) : (
    <div className="panel">
      <table className="t cats-t">
        <thead>
          <tr>
            <th>Category</th>
            <th>Kind</th>
            <th>Pot</th>
            <th className="r">Payments</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <CategoryRow key={c.id} {...props(c)} />
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      {error && <p className="err">{error}</p>}
      {phone ? (
        <>
          {table}
          {hiddenToggle}
          <div style={{ marginTop: 22 }}>{addPanel}</div>
        </>
      ) : (
        <div className="lb-grid">
          <div>
            {table}
            {hiddenToggle}
          </div>
          <div className="lb-side">{addPanel}</div>
        </div>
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
  potIndex,
  pots,
  busy,
  phone,
  onRename,
  onPot,
  onHide,
  onShow,
  onDelete,
}: {
  cat: Category;
  potIndex: number;
  pots: { id: number; name: string }[] | null;
  busy: boolean;
  phone: boolean;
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

  const title = editing ? (
    <form onSubmit={submit}>
      <input
        className="input"
        type="text"
        aria-label={`New name for ${cat.name}`}
        value={name}
        maxLength={60}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            setName(cat.name);
            setEditing(false);
          }
        }}
      />
    </form>
  ) : (
    <>
      <b>{cat.name}</b>
      {cat.hidden && (
        <span className="tag" style={{ marginLeft: 8 }}>
          Hidden
        </span>
      )}
      {!cat.shipped && <div className="faint small">Yours</div>}
    </>
  );

  const kind = <span className={`tag ${cat.kind === "income" || cat.kind === "salary" ? "in" : cat.kind === "internal" ? "int" : ""}`}>{KIND_TAG[cat.kind]}</span>;

  const pot = pots ? (
    <span className="pot-pick">
      <Cat index={cat.pot_id == null ? -1 : potIndex}>
        <select className="select sm" aria-label={`Pot for ${cat.name}`} value={cat.pot_id ?? ""} disabled={busy} onChange={(e) => onPot(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Default pot</option>
          {pots.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Cat>
    </span>
  ) : (
    <span className="faint small">{cat.kind === "internal" ? "Never counted" : "Not in a pot"}</span>
  );

  const actions = (
    <>
      {!editing && !cat.hidden && (
        <button className="btn sm ghost" onClick={() => setEditing(true)} disabled={busy}>
          Rename
        </button>
      )}
      {cat.hidden ? (
        <button className="btn sm ghost" onClick={onShow} disabled={busy}>
          Show
        </button>
      ) : (
        <button className="btn sm ghost" onClick={onHide} disabled={busy}>
          Hide
        </button>
      )}
      {!cat.shipped && cat.payments === 0 && (
        <button className="btn sm ghost danger" onClick={onDelete} disabled={busy}>
          Delete
        </button>
      )}
    </>
  );

  if (phone) {
    return (
      <div className={`card-row cat-card ${cat.hidden ? "off" : ""}`}>
        <div className="row-flex">
          <div className="grow">{title}</div>
          {kind}
        </div>
        <div className="row-flex">
          {pot}
          <span className="grow" />
          <span className="faint small">
            {cat.payments} payment{cat.payments === 1 ? "" : "s"}
          </span>
        </div>
        <div className="cat-acts">{actions}</div>
      </div>
    );
  }
  return (
    <tr className={cat.hidden ? "off" : ""}>
      <td className="nowrap">{title}</td>
      <td>{kind}</td>
      <td>{pot}</td>
      <td className="r">{cat.payments}</td>
      <td className="r nowrap lb-acts">{actions}</td>
    </tr>
  );
}

function HideCategory({ cat, categories, onClose, onHide }: { cat: Category; categories: Category[]; onClose: () => void; onHide: (moveTo: number | null) => void }) {
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const others = categories.filter((c) => c.id !== cat.id);
  return (
    <Dialog
      title={`Hide ${cat.name}?`}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" onClick={() => onHide(moveTo)}>
            {moveTo == null ? "Hide" : `Hide, move to ${others.find((c) => c.id === moveTo)?.name}`}
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        Its {cat.payments} confirmed payment{cat.payments === 1 ? "" : "s"} keep {cat.name}. Merchants whose usual category is {cat.name} need a new one: choose it below, or leave it empty and their new payments wait in To review.
      </p>
      <CategoryPicker categories={others} isCredit={cat.kind === "income" || cat.kind === "salary"} value={moveTo} onChange={(id) => setMoveTo(id === moveTo ? null : id)} />
    </Dialog>
  );
}
