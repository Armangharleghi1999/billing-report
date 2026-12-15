import { useCallback, useEffect, useMemo, useState } from "react";
import { deleteRule, fetchRules, setRuleEnabled, type Category, type MerchantSummary, type RuleText } from "../../api/labelling";
import { shortDate } from "../../api/pots";
import { announceLabelsChanged } from "../../pages/pots/ToReview";
import { Icon } from "../../ui/Icon";
import { Cat } from "../../ui/ink";
import { usePhone } from "../../ui/media";
import { gbp } from "../../ui/money";
import { useCategoryPots } from "./CorrectionSheet";
import RuleEditor, { loadMerchants } from "./RuleEditor";

const FROM_LABEL: Record<string, string> = {
  migration: "From your old rules",
  decision: "From your review",
  correction: "From a correction",
  editor: "Added here",
  seed: "From setup",
};

const AMOUNT: Record<string, string> = { eq: "exactly", gt: "over", lt: "under", between: "between" };

/** Your rules: who, in or out, when, where it goes; add, edit, switch off, delete. */
export default function RulesTab({ categories }: { categories: Category[] }) {
  const phone = usePhone();
  const [rules, setRules] = useState<RuleText[] | null>(null);
  const [merchants, setMerchants] = useState<MerchantSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RuleText | "new" | null>(null);
  const ink = useCategoryPots();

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
    loadMerchants().then(setMerchants).catch(() => setMerchants([]));
  }, [load]);

  const merchantName = useMemo(() => new Map(merchants.map((m) => [m.id, m.name])), [merchants]);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const potIndex = (id: number) => ink.pots.findIndex((p) => p.id === id);
  const potName = (id: number) => ink.pots.find((p) => p.id === id)?.name ?? "A pot";

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      announceLabelsChanged();
      setEditing(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!rules) return error ? <p className="err">{error}</p> : <p className="faint">Loading…</p>;

  const who = (r: RuleText) => {
    const c = r.conditions;
    if (c.merchant_id) return merchantName.get(c.merchant_id) ?? "A merchant";
    if (c.text) return `“${c.text.value}”`;
    return "Anyone";
  };
  const when = (r: RuleText) => {
    const c = r.conditions;
    const bits: string[] = [];
    if (c.amount) {
      const a = gbp(Number(c.amount.value));
      bits.push(c.amount.op === "between" ? `Between ${a} and ${gbp(Number(c.amount.value2))}` : `${AMOUNT[c.amount.op]} ${a}`.replace(/^./, (x) => x.toUpperCase()));
    }
    if (c.merchant_id && c.text) bits.push(`description ${c.text.op === "regex" ? "matches" : "has"} “${c.text.value}”`);
    if (c.accounts?.length) bits.push(`on ${c.accounts.length} account${c.accounts.length === 1 ? "" : "s"}`);
    if (c.pin) bits.push("pinned");
    if (bits.length === 0) return "Always";
    const s = bits.join(", ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const goesTo = (r: RuleText) => {
    const a = r.actions;
    if (a.split?.length) {
      return (
        <span className="small">
          Split{" "}
          {a.split
            .map((p) => `${p.percent}% ${p.category_id ? catById.get(p.category_id)?.name ?? "?" : potName(p.pot_id ?? 0)}`)
            .join(", ")}
        </span>
      );
    }
    const cat = a.category_id ? catById.get(a.category_id) : undefined;
    if (cat && a.pot_id) {
      return (
        <Cat index={potIndex(a.pot_id)}>
          {cat.name} · {potName(a.pot_id)}
        </Cat>
      );
    }
    if (cat) return <Cat index={ink.index(cat)}>{cat.name}</Cat>;
    if (a.pot_id) return <Cat index={potIndex(a.pot_id)}>{potName(a.pot_id)} pot</Cat>;
    return <span className="faint">Nothing</span>;
  };
  const dir = (r: RuleText) => (r.conditions.direction === "in" ? <span className="in">In</span> : r.conditions.direction === "out" ? "Out" : <span className="faint">Either</span>);

  const editingRule = editing && editing !== "new" ? editing : null;
  const editor = editing && (
    <RuleEditor
      key={editing === "new" ? "new" : editing.id}
      inline={!phone}
      rule={editingRule}
      categories={categories}
      onClose={() => setEditing(null)}
      onSaved={() => {
        announceLabelsChanged();
        load();
      }}
      onDelete={editingRule ? () => run(() => deleteRule(editingRule.id)) : undefined}
      onToggle={editingRule ? () => run(() => setRuleEnabled(editingRule.id, !editingRule.enabled)) : undefined}
    />
  );

  const list =
    rules.length === 0 ? (
      <div className="panel empty">
        <h3>No rules yet</h3>
        <p className="muted">Most payments follow their merchant's usual category. Add a rule when that isn't enough.</p>
      </div>
    ) : phone ? (
      <div className="panel card-list">
        {rules.map((r) => (
          <button key={r.id} className={`card-row rule-card ${r.enabled ? "" : "off"}`} onClick={() => setEditing(r)}>
            <span className="row-flex">
              <b className="grow">{who(r)}</b>
              {!r.enabled && <span className="tag">Off</span>}
              <span className="fig">{r.payments}</span>
            </span>
            <span className="small muted">
              {r.conditions.direction === "in" ? "In" : r.conditions.direction === "out" ? "Out" : "Either way"} · {when(r)}
            </span>
            <span>{goesTo(r)}</span>
          </button>
        ))}
      </div>
    ) : (
      <div className="panel">
        <table className="t rules-t">
          <thead>
            <tr>
              <th>From</th>
              <th>In or out</th>
              <th>When</th>
              <th>Goes to</th>
              <th className="r">Matched</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr
                key={r.id}
                className={`click ${editingRule?.id === r.id ? "sel" : ""} ${r.enabled ? "" : "off"}`}
                tabIndex={0}
                onClick={() => setEditing(r)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setEditing(r))}
                aria-label={`Edit: ${r.text}`}
              >
                <td>
                  <span className="rule-who">{who(r)}</span>
                  <div className="faint small">
                    {FROM_LABEL[r.created_from] ?? r.created_from}
                    {r.note ? ` · “${r.note}”` : ""}
                  </div>
                </td>
                <td style={{ fontWeight: 600 }}>{dir(r)}</td>
                <td className="muted small nowrap">{when(r)}</td>
                <td>
                  {goesTo(r)}
                  {!r.enabled && (
                    <span className="tag" style={{ marginLeft: 8 }}>
                      Off
                    </span>
                  )}
                </td>
                <td className="r">
                  <span className="fig" style={{ fontSize: 20 }}>
                    {r.payments}
                  </span>
                  {r.latest && <div className="faint small nowrap">Latest {shortDate(r.latest)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  const newButton = (
    <button className="btn" onClick={() => setEditing("new")}>
      <Icon name="plus" />
      New rule
    </button>
  );

  return (
    <>
      {error && <p className="err">{error}</p>}
      {phone ? (
        <>
          <div className="row-flex" style={{ marginBottom: 14 }}>
            <p className="note grow" style={{ margin: 0 }}>
              The most specific rule wins; on a tie, the newest.
            </p>
            {newButton}
          </div>
          {list}
          {editor}
        </>
      ) : (
        <div className="lb-grid">
          <div>{list}</div>
          <div className="lb-side">
            {editor || (
              <div className="panel">
                <div className="ph">
                  <h2>Rules</h2>
                  <span className="grow" />
                  {newButton}
                </div>
                <div className="pb muted small">
                  <p style={{ marginTop: 0 }}>
                    Rules are for when the merchant alone isn't enough: an amount, a reference, one account, or splitting a payment.
                  </p>
                  <p>The most specific rule wins; on a tie, the newest. Most labelling comes from each merchant's usual category instead.</p>
                  <p style={{ marginBottom: 0 }}>Choose a rule to edit it.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
