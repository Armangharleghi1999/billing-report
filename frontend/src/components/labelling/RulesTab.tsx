import { useCallback, useEffect, useState } from "react";
import {
  deleteRule,
  fetchRules,
  setRuleEnabled,
  type Category,
  type RuleText,
} from "../../api/labelling";
import { shortDate } from "../../api/pots";
import { announceLabelsChanged } from "../../pages/pots/ToReview";
import RuleEditor from "./RuleEditor";

const FROM_LABEL: Record<string, string> = {
  migration: "from your old rules",
  decision: "from your review",
  correction: "from a correction",
  editor: "added here",
  seed: "from setup",
};

/** Your rules in words: add, edit, switch off, delete. */
export default function RulesTab({ categories }: { categories: Category[] }) {
  const [rules, setRules] = useState<RuleText[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RuleText | "new" | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setRules(await fetchRules());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (id: number, action: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
      announceLabelsChanged();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setConfirmDelete(null);
    }
  };

  if (!rules) return error ? <p className="lp-error">{error}</p> : <p className="lp-muted">Loading…</p>;

  return (
    <>
      <div className="rt-head">
        <p className="lp-muted lp-small">
          Rules are for when the merchant alone isn't enough: an amount, a reference, one account,
          or splitting a payment. The most specific rule wins; on a tie, the newest. Most labelling
          comes from each merchant's usual category instead (Merchants tab).
        </p>
        <button className="lp-btn lp-btn-primary" onClick={() => setEditing("new")}>
          New rule
        </button>
      </div>
      {error && <p className="lp-error">{error}</p>}
      {rules.length === 0 ? (
        <div className="lp-card lp-empty">
          <p className="lp-muted">No rules yet.</p>
        </div>
      ) : (
        <div className="lp-card lp-list">
          {rules.map((r) => (
            <div key={r.id} className={`lp-item ${r.enabled ? "" : "lb-off"}`}>
              <div className="lp-item-main">
                <div className="lb-rule-text">{r.text}</div>
                <div className="lp-item-meta">
                  <span>
                    decides {r.payments} payment{r.payments === 1 ? "" : "s"}
                    {r.latest ? `, latest ${shortDate(r.latest)}` : ""}
                  </span>
                  <span>{FROM_LABEL[r.created_from] ?? r.created_from}</span>
                  {r.note && <span>“{r.note}”</span>}
                  {!r.enabled && <span className="lp-tag">off</span>}
                </div>
              </div>
              <div className="lp-item-actions">
                {confirmDelete === r.id ? (
                  <>
                    <span className="lp-small">Delete it?</span>
                    <button className="lb-link" onClick={() => setConfirmDelete(null)}>No</button>
                    <button className="lb-link lb-danger" disabled={busy === r.id}
                      onClick={() => run(r.id, () => deleteRule(r.id))}>
                      Yes, delete
                    </button>
                  </>
                ) : (
                  <>
                    <button className="lb-link" onClick={() => setEditing(r)} disabled={busy === r.id}>
                      Edit
                    </button>
                    <button className="lb-link" disabled={busy === r.id}
                      onClick={() => run(r.id, () => setRuleEnabled(r.id, !r.enabled))}>
                      {r.enabled ? "Switch off" : "Switch on"}
                    </button>
                    <button className="lb-link lb-danger" onClick={() => setConfirmDelete(r.id)}
                      disabled={busy === r.id}>
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <RuleEditor
          rule={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            announceLabelsChanged();
            load();
          }}
        />
      )}
    </>
  );
}
