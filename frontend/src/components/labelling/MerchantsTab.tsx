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
import { money, shortDate } from "../../api/pots";
import { announceLabelsChanged } from "../../pages/pots/ToReview";
import RuleEditor, { CategorySelect, loadMerchants, MerchantPicker } from "./RuleEditor";

type Filter = "all" | "usual" | "none" | "every" | "people";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "usual", label: "With a usual category" },
  { id: "none", label: "No usual category" },
  { id: "every", label: "Checked every time" },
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
  const [merchants, setMerchants] = useState<MerchantSummary[] | null>(null);
  const [suggestions, setSuggestions] = useState<MergeSuggestion[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(50);
  const [error, setError] = useState<string | null>(null);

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

  if (error && !merchants) return <p className="lp-error">{error}</p>;
  if (!merchants) return <p className="lp-muted">Loading…</p>;

  return (
    <>
      <p className="lp-muted lp-small">
        Everything the app has learned about who you pay and who pays you. Set a usual category
        here, merge two names for the same business, or add a rule.
      </p>
      {suggestions.length > 0 && (
        <MergeSuggestions suggestions={suggestions} onChanged={changed} />
      )}
      <div className="lp-inline-form mt-filters">
        <input type="text" placeholder="Search…" aria-label="Search merchants" value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(50);
          }} />
        <div className="mt-chips" role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id}
              className={`lb-chip ${filter === f.id ? "lb-chip-on" : ""}`} onClick={() => {
                setFilter(f.id);
                setShown(50);
              }}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <p className="lp-muted lp-small">
        {rows.length} of {merchants.length}
      </p>
      <div className="lp-card lp-list">
        {rows.slice(0, shown).map((m) => (
          <div key={m.id} className="lp-item lp-clickable" role="button" tabIndex={0}
            onClick={() => onOpen(m.id)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen(m.id))}>
            <div className="lp-item-main">
              <div className="lp-item-title">
                {m.name}
                {m.is_payee && <span className="lp-tag">person</span>}
              </div>
              <div className="lp-item-meta">
                <span>
                  {m.payments} payment{m.payments === 1 ? "" : "s"} · {money(m.total)}
                </span>
                {m.latest && <span>latest {shortDate(m.latest)}</span>}
                {m.rules > 0 && <span>{m.rules} rule{m.rules === 1 ? "" : "s"}</span>}
              </div>
            </div>
            <div className="mt-usual">
              {m.checked_every_time ? (
                <span className="lp-muted lp-small">Checked every time</span>
              ) : (
                <>
                  {m.out_category && <span>{m.out_category}</span>}
                  {m.in_category && <span className="lb-tag-in">in: {m.in_category}</span>}
                  {!m.out_category && !m.in_category && <span className="lp-muted lp-small">No usual category</span>}
                </>
              )}
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="lp-muted lp-pad">Nothing matches.</p>}
      </div>
      {rows.length > shown && (
        <button className="lp-btn mt-more" onClick={() => setShown((n) => n + 100)}>
          Show more
        </button>
      )}
      {openId != null && (
        <MerchantSheet id={openId} categories={categories} onClose={() => onOpen(null)}
          onOpen={onOpen} onChanged={changed} />
      )}
    </>
  );
}

function MergeSuggestions({
  suggestions,
  onChanged,
}: {
  suggestions: MergeSuggestion[];
  onChanged: () => void;
}) {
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
    <section className="lp-section">
      <h3>Maybe the same · {suggestions.length}</h3>
      <div className="lp-card lp-list">
        {shown.map((s) => {
          const [keep, ...rest] = s.merchants;
          return (
            <div key={s.key} className="lp-item">
              <div className="lp-item-main">
                <div className="lp-item-title">{s.merchants.map((m) => m.name).join(" · ")}</div>
                <div className="lp-item-meta">
                  <span>{s.reason}</span>
                  <span>{s.merchants.map((m) => `${m.payments}`).join(" + ")} payments</span>
                </div>
              </div>
              <div className="lp-item-actions">
                <button className="lb-link" disabled={busy === s.key}
                  onClick={() => run(s.key, () => dismissMergeSuggestion(s.merchants.map((m) => m.id)))}>
                  Not the same
                </button>
                <button className="lp-btn lp-btn-primary lp-btn-small" disabled={busy === s.key}
                  onClick={() => run(s.key, () => mergeMerchants(keep.id, rest.map((m) => m.id)))}>
                  {busy === s.key ? "Merging…" : `Merge into ${keep.name}`}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="lp-error">{error}</p>}
      {suggestions.length > 5 && (
        <button className="lb-link" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${suggestions.length}`}
        </button>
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !ruleStart && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, ruleStart]);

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

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <div className="lp-modal mt-sheet" role="dialog" aria-modal="true" aria-label={m?.name ?? "Merchant"}
        onClick={(e) => e.stopPropagation()}>
        {!m ? (
          error ? <p className="lp-error">{error}</p> : <p className="lp-muted">Loading…</p>
        ) : (
          <>
            {renaming ? (
              <form className="mt-rename" onSubmit={(e) => {
                e.preventDefault();
                setRenaming(false);
                if (name.trim() && name.trim() !== m.name) change({ name: name.trim() });
              }}>
                <input type="text" aria-label="Name" value={name} autoFocus maxLength={80}
                  onChange={(e) => setName(e.target.value)} />
                <button className="lp-btn lp-btn-small" type="submit">Save</button>
              </form>
            ) : (
              <div className="mt-title">
                <h3>{m.name}</h3>
                <button className="lb-link" onClick={() => setRenaming(true)}>Rename</button>
              </div>
            )}
            <p className="lp-muted lp-small">
              {m.is_payee ? "A person" : m.on_merchant_list ? "A business on the UK merchant list" : "A business"} ·{" "}
              {m.payments} payment{m.payments === 1 ? "" : "s"} · {money(m.total)}
              {m.source && !m.checked_every_time && (m.out_category || m.in_category)
                ? ` · usual category ${SOURCE_LABEL[m.source] ?? m.source}` : ""}
            </p>

            <div className="mt-usual-edit">
              <label className="re-check">
                <input type="checkbox" checked={m.checked_every_time} disabled={busy}
                  onChange={(e) => change({ always_review: e.target.checked })} />
                Ask me about every payment (no usual category)
              </label>
              {!m.checked_every_time && (
                <>
                  <label className="mt-field">
                    <span>{m.is_payee ? "When you pay them" : "Usual category"}</span>
                    <CategorySelect categories={categories} value={m.out_category_id} allowIncome={false}
                      label="Usual category for money out"
                      onChange={(cid) => change({ out_category_id: cid })} />
                  </label>
                  <label className="mt-field">
                    <span>{m.is_payee ? "When they pay you" : "Money in (refunds)"}</span>
                    <CategorySelect categories={categories} value={m.in_category_id} allowIncome
                      label="Usual category for money in"
                      onChange={(cid) => change({ in_category_id: cid })} />
                  </label>
                  <p className="lp-muted lp-small">
                    Changing it relabels all their payments, except ones you set by hand.
                    {!m.is_payee && " Refunds follow the usual category unless you set one for money in."}
                  </p>
                </>
              )}
            </div>

            <section>
              <div className="mt-head">
                <strong>Rules</strong>
                <button className="lb-link" onClick={() => setRuleStart({
                  conditions: { merchant_id: m.id }, actions: {},
                })}>
                  + New rule for {m.name}
                </button>
              </div>
              {m.rule_list.length === 0 ? (
                <p className="lp-muted lp-small">None. Rules cover what the usual category can't, like an amount.</p>
              ) : (
                m.rule_list.map((r) => (
                  <p key={r.id} className={`lp-small ${r.enabled ? "" : "lb-off"}`}>{r.text}</p>
                ))
              )}
            </section>

            <section>
              <div className="mt-head">
                <strong>Names it goes by</strong>
                {!merging && (
                  <button className="lb-link" onClick={() => setMerging(true)}>Merge another into this…</button>
                )}
              </div>
              <p className="lp-small mt-aliases">
                {m.aliases.length ? m.aliases.map((a) => a.alias).join(" · ") : <span className="lp-muted">Found through the UK merchant list</span>}
              </p>
              {merging && (
                <div className="mt-merge">
                  <MerchantPicker value={mergeId} onChange={(x) => setMergeId(x?.id ?? null)}
                    exclude={[m.id]} payees={m.is_payee}
                    placeholder={`Which ${m.is_payee ? "person" : "business"} is also ${m.name}?`} />
                  <div className="lp-modal-buttons">
                    <button className="lp-btn" onClick={() => { setMerging(false); setMergeId(null); }}>Cancel</button>
                    <button className="lp-btn lp-btn-primary" disabled={busy || mergeId == null}
                      onClick={() => mergeId != null && run(async () => {
                        await mergeMerchants(m.id, [mergeId]);
                        setMerging(false);
                        setMergeId(null);
                        await loadMerchants(true);
                      })}>
                      Merge into {m.name}
                    </button>
                  </div>
                </div>
              )}
              {m.merged.length > 0 && (
                <div className="lp-small">
                  Merged into this:{" "}
                  {m.merged.map((x) => (
                    <span key={x.id} className="mt-merged">
                      {x.name}{" "}
                      <button className="lb-link" disabled={busy}
                        onClick={() => run(() => unmergeMerchant(x.id).then(() => fetchMerchant(id)))}>
                        Undo
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section>
              <strong>Recent payments</strong>
              <div className="lb-preview-list mt-recent">
                {m.recent.map((t) => (
                  <div key={t.id} className="lb-preview-row re-item">
                    <span className="lb-preview-date">{shortDate(t.date)}</span>
                    <span className="lb-preview-desc">{t.description}</span>
                    <span className="lb-preview-was">
                      {t.category ? `${t.category}${t.confirmed ? "" : "?"}` : "To review"}
                      {t.label_source === "manual" ? " (by hand)" : ""}
                    </span>
                    <span className={`lp-item-amount ${t.is_credit ? "lp-pos" : ""}`}>
                      {t.is_credit ? "+" : ""}
                      {money(t.amount)}
                    </span>
                  </div>
                ))}
                {m.recent.length === 0 && <p className="lp-muted lp-small">No payments.</p>}
              </div>
            </section>

            {error && <p className="lp-error">{error}</p>}
            <div className="lp-modal-buttons">
              <button className="lp-btn" onClick={onClose}>Close</button>
            </div>
          </>
        )}
      </div>
      {ruleStart && (
        <div onClick={(e) => e.stopPropagation()}>
          <RuleEditor start={ruleStart} categories={categories} onClose={() => setRuleStart(null)}
            onSaved={() => {
              onChanged();
              fetchMerchant(id).then(setM).catch(() => undefined);
              onOpen(id);
            }} />
        </div>
      )}
    </div>
  );
}
