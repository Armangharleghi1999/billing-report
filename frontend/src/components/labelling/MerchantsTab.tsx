import { useCallback, useEffect, useMemo, useState } from "react";
import {
  changeMerchant,
  dismissMergeSuggestion,
  fetchMergeSuggestions,
  fetchMerchant,
  mergeMerchants,
  unmergeMerchant,
  type Category,
  type MergeSuggestion,
  type MerchantChange,
  type MerchantDetail,
  type MerchantSummary,
  type RuleDraft,
} from "../../api/labelling";
import { shortDate } from "../../api/pots";
import { announceLabelsChanged } from "../../pages/pots/ToReview";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { Cat } from "../../ui/ink";
import { usePhone } from "../../ui/media";
import { gbp } from "../../ui/money";
import { useCategoryPots } from "./CorrectionSheet";
import RuleEditor, { CategorySelect, loadMerchants, MerchantPicker } from "./RuleEditor";

type Filter = "all" | "usual" | "none" | "every" | "people";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "usual", label: "With a usual category" },
  { id: "none", label: "No usual category" },
  { id: "every", label: "Asked every time" },
  { id: "people", label: "People" },
];

const SOURCE_LABEL: Record<string, string> = {
  rule: "learned from an old rule",
  history: "learned from your past payments",
  decision: "from your review",
  review: "confirmed in To review",
  correction: "you set it",
};

/** Every merchant and payee: usual categories, merging, and their rules. */
export default function MerchantsTab({
  categories,
  openId,
  onOpen,
}: {
  categories: Category[];
  openId: number | null;
  onOpen: (id: number | null) => void;
}) {
  const phone = usePhone();
  const [merchants, setMerchants] = useState<MerchantSummary[] | null>(null);
  const [suggestions, setSuggestions] = useState<MergeSuggestion[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(50);
  const [error, setError] = useState<string | null>(null);
  const ink = useCategoryPots();
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const load = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([loadMerchants(true), fetchMergeSuggestions()]);
      setMerchants(m);
      setSuggestions(s);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const changed = useCallback(() => {
    announceLabelsChanged();
    load();
  }, [load]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (merchants ?? []).filter((m) => {
      if (q && !m.name.toLowerCase().includes(q)) return false;
      if (filter === "usual") return !!(m.out_category || m.in_category);
      if (filter === "none") return !m.out_category && !m.in_category && !m.checked_every_time;
      if (filter === "every") return m.checked_every_time;
      if (filter === "people") return m.is_payee;
      return true;
    });
  }, [merchants, query, filter]);

  if (error && !merchants) return <p className="err">{error}</p>;
  if (!merchants) return <p className="faint">Loading…</p>;

  const usual = (m: MerchantSummary) => {
    if (m.checked_every_time) return <Cat index={-1} unconfirmed>Asked every time</Cat>;
    const out = m.out_category_id != null ? catById.get(m.out_category_id) : undefined;
    return (
      <span className="usual">
        {m.out_category && <Cat index={ink.index(out)}>{m.out_category}</Cat>}
        {m.in_category && <span className="in small">In · {m.in_category}</span>}
        {!m.out_category && !m.in_category && <span className="faint small">No usual category</span>}
      </span>
    );
  };

  const search = (
    <span className="field-ic m-search">
      <Icon name="search" />
      <input
        className="input"
        type="search"
        placeholder="Search"
        aria-label="Search merchants"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setShown(50);
        }}
      />
    </span>
  );

  const chips = (
    <div className="chips" role="radiogroup" aria-label="Show">
      {FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          role="radio"
          aria-checked={filter === f.id}
          className={`chip ${filter === f.id ? "on" : ""}`}
          onClick={() => {
            setFilter(f.id);
            setShown(50);
          }}
        >
          {f.label}
        </button>
      ))}
    </div>
  );

  const more = rows.length > shown && (
    <button className="btn block" style={{ marginTop: 12 }} onClick={() => setShown((n) => n + 100)}>
      Show more
    </button>
  );

  const list = phone ? (
    <>
      {search}
      <div style={{ margin: "10px 0" }}>{chips}</div>
      <p className="note">
        {rows.length} of {merchants.length}
      </p>
      <div className="panel card-list">
        {rows.slice(0, shown).map((m) => (
          <button key={m.id} className="card-row" onClick={() => onOpen(m.id)}>
            <span className="row-flex">
              <b className="grow">{m.name}</b>
              {m.is_payee && <span className="tag">Person</span>}
              <span className="faint small">{m.payments}</span>
            </span>
            {usual(m)}
          </button>
        ))}
        {rows.length === 0 && <p className="note" style={{ padding: 16 }}>Nothing matches.</p>}
      </div>
      {more}
    </>
  ) : (
    <>
      <div className="panel">
        <div className="ph">
          <h2>Merchants</h2>
          <span className="faint small">
            {rows.length} of {merchants.length}
          </span>
          <span className="grow" />
          {search}
        </div>
        <div className="pb" style={{ paddingTop: 12, paddingBottom: 12, borderBottom: "1px solid var(--hair)" }}>
          {chips}
        </div>
        <table className="t">
          <thead>
            <tr>
              <th>Merchant</th>
              <th>Usual category</th>
              <th className="r">Payments</th>
              <th className="r">Latest</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((m) => (
              <tr
                key={m.id}
                className={`click ${openId === m.id ? "sel" : ""}`}
                tabIndex={0}
                onClick={() => onOpen(m.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(m.id))}
              >
                <td>
                  <b>{m.name}</b>
                  {m.is_payee && (
                    <span className="tag" style={{ marginLeft: 8 }}>
                      Person
                    </span>
                  )}
                  {m.rules > 0 && (
                    <div className="faint small">
                      {m.rules} rule{m.rules === 1 ? "" : "s"}
                    </div>
                  )}
                </td>
                <td>{usual(m)}</td>
                <td className="r">
                  {m.payments}
                  <div className="faint small nowrap">{gbp(Number(m.total))}</div>
                </td>
                <td className="r nowrap faint small">{m.latest ? shortDate(m.latest) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="note" style={{ padding: "16px 18px", margin: 0 }}>Nothing matches.</p>}
      </div>
      {more}
    </>
  );

  return (
    <>
      {error && <p className="err">{error}</p>}
      {phone ? (
        <>
          {suggestions.length > 0 && <MergeSuggestions suggestions={suggestions} onChanged={changed} />}
          {list}
        </>
      ) : (
        <div className="lb-grid">
          <div>{list}</div>
          <div className="lb-side">
            {suggestions.length > 0 ? (
              <MergeSuggestions suggestions={suggestions} onChanged={changed} />
            ) : (
              <div className="panel">
                <div className="ph">
                  <h2>Merchants</h2>
                </div>
                <p className="pb muted small" style={{ margin: 0 }}>
                  Everything the app has learned about who you pay and who pays you. Choose one to set its usual category, merge two names for the same business, or add a rule.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      {openId != null && <MerchantSheet id={openId} categories={categories} onClose={() => onOpen(null)} onOpen={onOpen} onChanged={changed} />}
    </>
  );
}

function MergeSuggestions({ suggestions, onChanged }: { suggestions: MergeSuggestion[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const shown = all ? suggestions : suggestions.slice(0, 5);
  return (
    <section className="panel merge-panel" style={{ borderColor: "var(--ink-3)" }}>
      <div className="ph">
        <h2>Maybe the same</h2>
        <span className="grow" />
        <span className="faint small">{suggestions.length}</span>
      </div>
      {shown.map((s) => {
        const [keep, ...rest] = s.merchants;
        return (
          <div key={s.key} className="merge-row">
            <b>{s.merchants.map((m) => m.name).join(" · ")}</b>
            <div className="faint small">
              {s.reason} · {s.merchants.map((m) => `${m.payments}`).join(" + ")} payments
            </div>
            <div className="row-flex" style={{ marginTop: 8, flexWrap: "wrap" }}>
              <button className="btn sm pri" disabled={busy === s.key} onClick={() => run(s.key, () => mergeMerchants(keep.id, rest.map((m) => m.id)))}>
                {busy === s.key ? "Merging…" : `Merge into ${keep.name}`}
              </button>
              <button className="btn sm ghost" disabled={busy === s.key} onClick={() => run(s.key, () => dismissMergeSuggestion(s.merchants.map((m) => m.id)))}>
                Not the same
              </button>
            </div>
          </div>
        );
      })}
      {error && <p className="err pb">{error}</p>}
      {suggestions.length > 5 && (
        <div className="pb" style={{ paddingTop: 10 }}>
          <button className="linkish small" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${suggestions.length}`}
          </button>
        </div>
      )}
    </section>
  );
}

function MerchantSheet({
  id,
  categories,
  onClose,
  onOpen,
  onChanged,
}: {
  id: number;
  categories: Category[];
  onClose: () => void;
  onOpen: (id: number) => void;
  onChanged: () => void;
}) {
  const [m, setM] = useState<MerchantDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [merging, setMerging] = useState(false);
  const [mergeId, setMergeId] = useState<number | null>(null);
  const [ruleStart, setRuleStart] = useState<RuleDraft | null>(null);

  useEffect(() => {
    let stale = false;
    setM(null);
    fetchMerchant(id)
      .then((d) => {
        if (stale) return;
        setM(d);
        setName(d.name);
      })
      .catch((e) => !stale && setError((e as Error).message));
    return () => {
      stale = true;
    };
  }, [id]);

  const run = async (action: () => Promise<MerchantDetail | unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result && typeof result === "object" && "aliases" in result) {
        setM(result as MerchantDetail);
        setName((result as MerchantDetail).name);
      } else {
        setM(await fetchMerchant(id));
      }
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const change = (c: MerchantChange) => run(() => changeMerchant(id, c));

  const title = !m ? (
    "Merchant"
  ) : renaming ? (
    <form
      className="row-flex grow"
      onSubmit={(e) => {
        e.preventDefault();
        setRenaming(false);
        if (name.trim() && name.trim() !== m.name) change({ name: name.trim() });
      }}
    >
      <input className="input grow" type="text" aria-label="Name" value={name} autoFocus maxLength={80} onChange={(e) => setName(e.target.value)} />
      <button className="btn sm pri" type="submit">
        Save
      </button>
    </form>
  ) : (
    <>
      <h2>{m.name}</h2>
      <button className="btn sm ghost" onClick={() => setRenaming(true)}>
        Rename
      </button>
      <span className="grow" />
    </>
  );

  return (
    <>
      <Dialog title={title} onClose={onClose} wide>
        {!m ? (
          error ? (
            <p className="err">{error}</p>
          ) : (
            <p className="faint">Loading…</p>
          )
        ) : (
          <div className="msheet">
            <div>
              <p className="muted small" style={{ marginTop: 0 }}>
                {m.is_payee ? "A person" : m.on_merchant_list ? "A business on the UK merchant list" : "A business"} · {m.payments} payment{m.payments === 1 ? "" : "s"} · {gbp(Number(m.total))}
                {m.source && !m.checked_every_time && (m.out_category || m.in_category) ? ` · usual category ${SOURCE_LABEL[m.source] ?? m.source}` : ""}
              </p>

              <label className="opt" style={{ marginBottom: 12 }}>
                <input type="checkbox" className="check" checked={m.checked_every_time} disabled={busy} onChange={(e) => change({ always_review: e.target.checked })} />
                <span>
                  Ask me about every payment
                  <small>No usual category: each payment waits in To review.</small>
                </span>
              </label>
              {!m.checked_every_time && (
                <>
                  <label className="field">
                    <span className="lbl">{m.is_payee ? "When you pay them" : "Usual category"}</span>
                    <CategorySelect categories={categories} value={m.out_category_id} allowIncome={false} label="Usual category for money out" onChange={(cid) => change({ out_category_id: cid })} />
                  </label>
                  <label className="field">
                    <span className="lbl">{m.is_payee ? "When they pay you" : "Money in (refunds)"}</span>
                    <CategorySelect categories={categories} value={m.in_category_id} allowIncome label="Usual category for money in" onChange={(cid) => change({ in_category_id: cid })} />
                  </label>
                  <p className="note">
                    Changing it relabels all their payments, except ones you set by hand.
                    {!m.is_payee && " Refunds follow the usual category unless you set one for money in."}
                  </p>
                </>
              )}

              <div className="msheet-h">
                <span className="lbl">Rules</span>
                <button className="btn sm ghost" onClick={() => setRuleStart({ conditions: { merchant_id: m.id }, actions: {} })}>
                  <Icon name="plus" />
                  New rule
                </button>
              </div>
              {m.rule_list.length === 0 ? (
                <p className="note" style={{ marginTop: 0 }}>None. Rules cover what the usual category can't, like an amount.</p>
              ) : (
                m.rule_list.map((r) => (
                  <p key={r.id} className={`small ${r.enabled ? "" : "faint"}`} style={{ margin: "0 0 6px" }}>
                    {r.text}
                    {!r.enabled && " (off)"}
                  </p>
                ))
              )}

              <div className="msheet-h">
                <span className="lbl">Names it goes by</span>
                {!merging && (
                  <button className="btn sm ghost" onClick={() => setMerging(true)}>
                    Merge another in
                  </button>
                )}
              </div>
              <p className="small" style={{ marginTop: 0 }}>
                {m.aliases.length ? m.aliases.map((a) => a.alias).join(" · ") : <span className="faint">Found through the UK merchant list</span>}
              </p>
              {merging && (
                <div className="msheet-merge">
                  <MerchantPicker value={mergeId} onChange={(x) => setMergeId(x?.id ?? null)} exclude={[m.id]} payees={m.is_payee} placeholder={`Which ${m.is_payee ? "person" : "business"} is also ${m.name}?`} />
                  <div className="row-flex" style={{ justifyContent: "flex-end", marginTop: 8 }}>
                    <button
                      className="btn sm"
                      onClick={() => {
                        setMerging(false);
                        setMergeId(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      className="btn sm pri"
                      disabled={busy || mergeId == null}
                      onClick={() =>
                        mergeId != null &&
                        run(async () => {
                          await mergeMerchants(m.id, [mergeId]);
                          setMerging(false);
                          setMergeId(null);
                          await loadMerchants(true);
                        })
                      }
                    >
                      Merge into {m.name}
                    </button>
                  </div>
                </div>
              )}
              {m.merged.length > 0 && (
                <p className="small">
                  Merged into this:{" "}
                  {m.merged.map((x) => (
                    <span key={x.id} className="nowrap" style={{ marginRight: 10 }}>
                      {x.name}{" "}
                      <button className="linkish" disabled={busy} onClick={() => run(() => unmergeMerchant(x.id).then(() => fetchMerchant(id)))}>
                        Undo
                      </button>
                    </span>
                  ))}
                </p>
              )}
            </div>

            <div>
              <span className="lbl">Recent payments</span>
              {m.recent.length === 0 ? (
                <p className="note">No payments.</p>
              ) : (
                <table className="t compact">
                  <tbody>
                    {m.recent.map((t) => (
                      <tr key={t.id}>
                        <td className="nowrap faint">{shortDate(t.date)}</td>
                        <td>
                          <div className="re-desc">{t.description}</div>
                          <div className="faint small">
                            {t.category ? `${t.category}${t.confirmed ? "" : "?"}` : "To review"}
                            {t.label_source === "manual" ? " (by hand)" : ""}
                          </div>
                        </td>
                        <td className={`r nowrap ${t.is_credit ? "in" : ""}`}>
                          {t.is_credit ? "+" : ""}
                          {gbp(Number(t.amount))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {error && <p className="err">{error}</p>}
          </div>
        )}
      </Dialog>
      {ruleStart && (
        <RuleEditor
          start={ruleStart}
          categories={categories}
          onClose={() => setRuleStart(null)}
          onSaved={() => {
            onChanged();
            fetchMerchant(id).then(setM).catch(() => undefined);
            onOpen(id);
          }}
        />
      )}
    </>
  );
}
