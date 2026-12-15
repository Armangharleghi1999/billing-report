import { useState } from "react";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { PotKey, potsChanged } from "../../ui/ink";
import { Fig, gbp } from "../../ui/money";
import { Link } from "react-router-dom";
import { changeCategory, type Category } from "../../api/labelling";
import {
  AuthError,
  clearSplits,
  createPot,
  editPot,
  removePot,
  type PotsResponse,
  moveItem,
  money,
  monthTitle,
  num,
  setPotMonth,
  setSplits,
  shiftMonth,
  shortDate,
  type Item,
  type NoPotCategory,
  type Pot,
} from "../../api/pots";

/** A payment's tags: Apple Pay, In, Pending, Split, statement, another month. */
export function PaymentTags({ item }: { item: Item }) {
  const splitCount = item.splits?.length ?? 0;
  return (
    <>
      {item.kind === "tap" && <span className="tag tap">Apple Pay</span>}
      {item.is_credit && <span className="tag in">In</span>}
      {item.status === "pending" && <span className="tag pend">Pending</span>}
      {splitCount > 0 && (
        <span className="tag" title={`Split across ${splitCount} pots`}>
          Split
        </span>
      )}
      {item.pot_month && (
        <span className="tag" title="Counts in another month's pots">
          {monthTitle(item.pot_month).split(" ")[0]}
        </span>
      )}
    </>
  );
}

/** Where a payment came from: the card for a tap, else the bank or statement. */
export function source(item: Item): string {
  if (item.kind === "tap") return item.card_name || "Apple Pay";
  if (item.origin === "amex statement") return "Amex statement";
  if (item.origin === "chase statement") return "Chase statement";
  return item.card_name || "Bank";
}

/** The amount shown: a split payment shows only this pot's part. */
export function partOf(item: Item): { amount: number; of: number | null } {
  const part = item.pot_amount != null && num(item.pot_amount) !== num(item.amount) ? num(item.pot_amount) : null;
  return { amount: part ?? num(item.amount), of: part != null ? num(item.amount) : null };
}

type SplitRow = { potId: number | null; amount: string };
type Mode = "pot" | "split" | "month";

const pence = (v: string | number) => Math.round(Number(String(v || 0).replace(/[£,]/g, "")) * 100);

function initialSplitRows(item: Item, pots: Pot[], inPot: number | null): SplitRow[] {
  if (item.splits && item.splits.length > 0) {
    return item.splits.map((s) => ({ potId: s.pot_id, amount: num(s.amount).toFixed(2) }));
  }
  const first = inPot ?? pots[0]?.id ?? null;
  const second = pots.find((p) => p.id !== first)?.id ?? null;
  return [
    { potId: first, amount: num(item.amount).toFixed(2) },
    { potId: second, amount: "" },
  ];
}

/**
 * Move a payment to another pot, split it across pots, or count it in another month.
 * The body of the allocation panel (desktop, beside the payments) and sheet (phone).
 */
function useAllocation(item: Item, pots: Pot[], onSaved: () => void, onClose: () => void, initialMode?: "pot" | "split", currentPotId?: number) {
  const canSplit = item.kind === "transaction";
  const hasSplit = (item.splits?.length ?? 0) > 0;
  const [mode, setMode] = useState<Mode>(initialMode && canSplit ? initialMode : hasSplit ? "split" : "pot");
  const inPot = item.pot_id ?? currentPotId ?? null; // where it counts now
  const [selected, setSelected] = useState<number | null>(inPot);
  const [rows, setRows] = useState<SplitRow[]>(() => initialSplitRows(item, pots, inPot));
  const [saveRule, setSaveRule] = useState(false);
  const [matchAmount, setMatchAmount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isIncome = item.is_credit && item.kind === "transaction";
  const paidMonth = item.date.slice(0, 7);
  const countsIn = item.pot_month ?? paidMonth;
  const [month, setMonth] = useState(countsIn);
  const index = new Map(pots.map((p, i) => [p.id, i]));

  const totalPence = pence(item.amount);
  const allocatedPence = rows.reduce((sum, r) => sum + pence(r.amount), 0);
  const leftPence = totalPence - allocatedPence;
  const chosenPots = rows.map((r) => r.potId);
  const splitProblem =
    rows.length < 2
      ? "Choose at least two pots"
      : chosenPots.some((p) => p === null)
        ? "Choose a pot for each part"
        : new Set(chosenPots).size !== chosenPots.length
          ? "Each pot once"
          : leftPence > 0
            ? `${gbp(leftPence / 100)} to allocate`
            : leftPence < 0
              ? `${gbp(-leftPence / 100)} too much`
              : rows.some((r) => pence(r.amount) <= 0)
                ? "Give each part an amount"
                : null;

  const updateRow = (i: number, change: Partial<SplitRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));

  const run = async (action: () => Promise<unknown>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const save = () =>
    run(() =>
      mode === "split"
        ? setSplits(item, rows.map((r) => ({ pot_id: r.potId as number, amount: (pence(r.amount) / 100).toFixed(2) })))
        : mode === "month"
          ? setPotMonth(item, month === paidMonth ? null : month)
          : moveItem(item, selected, { saveRule, matchAmount })
    );
  const canSave =
    !saving && (mode === "pot" ? selected !== null && (selected !== inPot || item.pot_id === null && saveRule) : mode === "split" ? splitProblem === null : month !== countsIn);

  const body = (
    <>
      {canSplit && (
        <div className="seg fill" role="radiogroup" aria-label="How to allocate" style={{ marginBottom: 16 }}>
          {(
            [
              ["pot", "Move"],
              ["split", "Split"],
              ["month", "Other month"],
            ] as const
          ).map(([m, label]) => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {mode === "pot" && (
        <>
          <div role="radiogroup" aria-label="Pot">
            {pots.map((p, i) => (
              <label key={p.id} className="opt center" style={{ padding: "7px 0", borderBottom: "1px solid var(--hair-2)" }}>
                <input type="radio" className="radio" name={`pot-${item.kind}-${item.id}`} checked={selected === p.id} onChange={() => setSelected(p.id)} />
                <span className="cat grow">
                  <PotKey index={i} />
                  {p.name}
                </span>
                <span className="faint small">
                  <Fig value={p.remaining} over style={{ fontWeight: 600 }} /> left
                </span>
              </label>
            ))}
          </div>
          {isIncome && (
            <div style={{ marginTop: 12 }}>
              <label className="opt">
                <input type="checkbox" className="check" checked={saveRule} onChange={(e) => setSaveRule(e.target.checked)} />
                <span>
                  Always this pot for this payer
                  <small>Their payments go straight here.</small>
                </span>
              </label>
              {saveRule && (
                <label className="opt" style={{ marginLeft: 26 }}>
                  <input type="checkbox" className="check" checked={matchAmount} onChange={(e) => setMatchAmount(e.target.checked)} />
                  <span>Only when it's {gbp(item.amount)}</span>
                </label>
              )}
            </div>
          )}
        </>
      )}

      {mode === "split" && (
        <div>
          {rows.map((r, i) => (
            <div key={i} className="split-row">
              <select
                className="select"
                aria-label={`Pot for part ${i + 1}`}
                value={r.potId ?? ""}
                onChange={(e) => updateRow(i, { potId: e.target.value ? Number(e.target.value) : null })}
                style={r.potId != null ? { color: "var(--ink)" } : undefined}
              >
                <option value="">Choose a pot</option>
                {pots.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <span className="money-in">
                <span aria-hidden="true">£</span>
                <input className="input" aria-label={`Amount for part ${i + 1}`} inputMode="decimal" placeholder="0.00" value={r.amount} onChange={(e) => updateRow(i, { amount: e.target.value })} />
              </span>
              <button className="btn sm ghost icon" aria-label={`Remove part ${i + 1}`} disabled={rows.length <= 2} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                <Icon name="x" />
              </button>
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
            <button
              className="btn sm ghost"
              style={{ paddingLeft: 0 }}
              onClick={() => {
                const unused = pots.find((p) => !chosenPots.includes(p.id));
                setRows((rs) => [...rs, { potId: unused?.id ?? null, amount: leftPence > 0 ? (leftPence / 100).toFixed(2) : "" }]);
              }}
              disabled={rows.length >= pots.length}
            >
              <Icon name="plus" />
              Add a part
            </button>
            <span className="grow" />
            <span aria-live="polite">
              {splitProblem === null ? (
                <span className="stamp">
                  <Icon name="check" />
                  All allocated
                </span>
              ) : (
                <span className="faint small">{splitProblem}</span>
              )}
            </span>
          </div>
          {rows.some((r) => r.potId != null) && (
            <p className="note" style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
              {rows
                .filter((r) => r.potId != null)
                .map((r) => (
                  <span key={r.potId} className="cat">
                    <PotKey index={index.get(r.potId!) ?? -1} />
                    {pots.find((p) => p.id === r.potId)?.name}
                  </span>
                ))}
            </p>
          )}
        </div>
      )}

      {mode === "month" && (
        <div>
          <label className="field">
            <span className="lbl">Counts in</span>
            <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value || paidMonth)} aria-label="Month whose pots this payment counts in" />
          </label>
          <p className="note">
            Paid in {monthTitle(paidMonth)}. Only the pots move; charts keep the real date.
          </p>
        </div>
      )}
      {error && <p className="err" style={{ marginTop: 10 }}>{error}</p>}
    </>
  );

  const buttons = (
    <>
      {mode === "split" && hasSplit && (
        <button className="btn ghost danger left" disabled={saving} onClick={() => run(() => clearSplits(item))}>
          Remove split
        </button>
      )}
      <button className="btn" onClick={onClose}>
        Cancel
      </button>
      <button className="btn pri" onClick={save} disabled={!canSave}>
        {saving ? "Saving…" : mode === "month" ? (month === paidMonth ? `Back to ${monthTitle(paidMonth).split(" ")[0]}` : `Move to ${monthTitle(month).split(" ")[0]}`) : "Save"}
      </button>
    </>
  );
  return { body, buttons };
}

function AllocTitle({ item }: { item: Item }) {
  const { amount } = partOf(item);
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, flex: 1, minWidth: 0 }}>
      <h2 style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.merchant || item.description}</h2>
      <Fig value={item.is_credit ? amount : amount} plus={item.is_credit} className={item.is_credit ? "in" : ""} style={{ fontSize: 20 }} />
    </div>
  );
}

function AllocMeta({ item }: { item: Item }) {
  return (
    <div className="micro" style={{ marginBottom: 14 }}>
      {shortDate(item.date)} · {source(item)} · {item.description}
    </div>
  );
}

/** The allocation as a panel beside the payments (desktop). */
export function AllocationPanel({
  item,
  pots,
  onClose,
  onSaved,
  currentPotId,
}: {
  item: Item;
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
  currentPotId?: number;
}) {
  const { body, buttons } = useAllocation(item, pots, onSaved, onClose, undefined, currentPotId);
  return (
    <section className="panel strong" aria-label={`Move ${item.merchant || item.description}`}>
      <div className="ph">
        <AllocTitle item={item} />
      </div>
      <div className="pb">
        <AllocMeta item={item} />
        {body}
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--hair)" }}>
          <span className="grow" />
          {buttons}
        </div>
      </div>
    </section>
  );
}

/** Choose the pot for a transaction or Apple Pay tap, split it, or move its month: a dialog (a sheet on a phone). */
export function MovePotModal({
  item,
  pots,
  onClose,
  onSaved,
  initialMode,
  onRemoveTap,
  currentPotId,
}: {
  item: Item;
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
  initialMode?: "pot" | "split";
  onRemoveTap?: () => void; // an Apple Pay tap can be removed from here
  currentPotId?: number; // the pot it's listed in
}) {
  const { body, buttons } = useAllocation(item, pots, onSaved, onClose, initialMode, currentPotId);
  const remove =
    item.kind === "tap" && onRemoveTap ? (
      <button className="btn ghost danger left icon" aria-label="Remove this Apple Pay tap" onClick={onRemoveTap}>
        <Icon name="trash" />
      </button>
    ) : null;
  return (
    <Dialog
      title={<AllocTitle item={item} />}
      onClose={onClose}
      foot={
        <>
          {remove}
          {buttons}
        </>
      }
    >
      <AllocMeta item={item} />
      {body}
    </Dialog>
  );
}

/** Month arrows; forward stops at `lastMonth` (pots go up to next month). */
export function MonthNav({
  month,
  onChange,
  lastMonth,
}: {
  month: string;
  onChange: (m: string) => void;
  lastMonth: string;
}) {
  return (
    <span style={{ display: "inline-flex", gap: 8 }}>
      <button className="btn sm icon" onClick={() => onChange(shiftMonth(month, -1))} aria-label={`Previous month, ${monthTitle(shiftMonth(month, -1))}`}>
        <Icon name="chevronL" />
      </button>
      <button
        className="btn sm icon"
        onClick={() => onChange(shiftMonth(month, 1))}
        disabled={month >= lastMonth}
        aria-label={`Next month, ${monthTitle(shiftMonth(month, 1))}`}
      >
        <Icon name="chevronR" />
      </button>
    </span>
  );
}

/** Shown in place of a page when it can't load; asks for a device token when that's why. */
export function ErrorPanel({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  if (error instanceof AuthError) {
    return (
      <div className="panel empty">
        <h3>Connect this browser</h3>
        <p className="muted">{error.message}. Make a device token on the server and paste it in Setup.</p>
        <Link className="btn pri" to="/live-setup">
          Open Setup
        </Link>
      </div>
    );
  }
  return (
    <div className="panel empty">
      <h3>Couldn't load</h3>
      <p className="err">{error.message}</p>
      {onRetry && (
        <button className="btn pri" onClick={onRetry}>
          <Icon name="refresh" />
          Try again
        </button>
      )}
    </div>
  );
}

// -- Removing an Apple Pay tap ---------------------------------------------

const SKIP_TAP_CONFIRM_KEY = "pots.skipTapRemoveConfirm";

/** "Don't ask again" for removing taps, kept in this browser (Settings turns it back on). */
export const skipTapRemoveConfirm = (): boolean =>
  localStorage.getItem(SKIP_TAP_CONFIRM_KEY) === "1";

export function setSkipTapRemoveConfirm(skip: boolean): void {
  if (skip) localStorage.setItem(SKIP_TAP_CONFIRM_KEY, "1");
  else localStorage.removeItem(SKIP_TAP_CONFIRM_KEY);
}

/** Asks before removing a tap, with a "Don't ask again" box. */
export function RemoveTapModal({ item, onCancel, onConfirm }: { item: Item; onCancel: () => void; onConfirm: () => void }) {
  const [dontAsk, setDontAsk] = useState(false);
  return (
    <Dialog
      title="Remove this Apple Pay tap?"
      onClose={onCancel}
      foot={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (dontAsk) setSkipTapRemoveConfirm(true);
              onConfirm();
            }}
          >
            <Icon name="trash" />
            Remove
          </button>
        </>
      }
    >
      <p style={{ display: "flex", gap: 10, alignItems: "baseline", marginBottom: 12 }}>
        <b>{item.merchant || item.description}</b>
        <span className="faint small">
          {shortDate(item.date)} · {source(item)}
        </span>
        <span className="grow" />
        <Fig value={item.amount} style={{ fontSize: 20 }} />
      </p>
      <label className="opt center">
        <input type="checkbox" className="check" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
        <span>Don't ask again</span>
      </label>
      <p className="note">Settings turns this question back on.</p>
    </Dialog>
  );
}

// -- Adding a pot, or a pot's name, categories and default -------------------

/**
 * Add a pot (no `pot`) or change one: name, categories and whether it's the
 * default pot. Categories ticked here that belong to another pot move here.
 * Saves straight away and hands back the new pots.
 */
export function PotSettingsModal({
  pot,
  pots,
  categories,
  onClose,
  onSaved,
}: {
  pot: Pot | null;
  pots: Pot[];
  categories: Category[];
  onClose: () => void;
  onSaved: (data: PotsResponse) => void;
}) {
  const potOf = new Map(pots.map((p) => [p.id, p.name]));
  const potIndex = new Map(pots.map((p, i) => [p.id, i]));
  const choices = categories.filter((c) => (c.kind === "spend" || c.kind === "income") && !c.hidden);
  const [name, setName] = useState(pot?.name ?? "");
  const [budget, setBudget] = useState("0");
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(pot ? choices.filter((c) => c.pot_id === pot.id).map((c) => c.name) : [])
  );
  const currentDefault = pots.find((p) => p.is_default);
  const [makeDefault, setMakeDefault] = useState(!!pot?.is_default);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const budgetValue = Number(budget);
  const budgetOk = budget.trim() !== "" && Number.isFinite(budgetValue) && budgetValue >= 0;
  const replacing =
    makeDefault && !pot?.is_default && currentDefault !== undefined && currentDefault.id !== pot?.id;

  const run = async (action: () => Promise<PotsResponse>) => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await action());
      potsChanged();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    if (replacing && !confirmReplace) {
      setConfirmReplace(true); // ask first: there can only be one default pot
      return;
    }
    const cats = [...chosen];
    run(async () => {
      if (!pot) {
        const created = await createPot(name, budgetValue, cats);
        const made = created.pots.find((p) => p.name === name.trim().replace(/\s+/g, " "));
        return makeDefault && made ? editPot(made.id, { make_default: true, replace_default: replacing }) : created;
      }
      return editPot(pot.id, {
        name,
        categories: cats,
        make_default: makeDefault && !pot.is_default,
        replace_default: replacing,
      });
    });
  };

  const toggle = (cat: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });

  const foot = confirmRemove && pot ? (
    <>
      <button className="btn" onClick={() => setConfirmRemove(false)}>
        Keep it
      </button>
      <button className="btn danger" onClick={() => run(() => removePot(pot.id))} disabled={saving}>
        <Icon name="trash" />
        Remove {pot.name}
      </button>
    </>
  ) : confirmReplace && currentDefault ? (
    <>
      <button className="btn" onClick={() => setConfirmReplace(false)}>
        Keep {currentDefault.name}
      </button>
      <button className="btn pri" onClick={save} disabled={saving}>
        Replace the default
      </button>
    </>
  ) : (
    <>
      {pot && (
        <button
          className="btn ghost danger left"
          disabled={saving || !!pot.is_default}
          title={pot.is_default ? "Make another pot the default first" : undefined}
          onClick={() => setConfirmRemove(true)}
        >
          <Icon name="trash" />
          Remove
        </button>
      )}
      <button className="btn" onClick={onClose}>
        Cancel
      </button>
      <button className="btn pri" onClick={save} disabled={saving || !name.trim() || (!pot && !budgetOk)}>
        {saving ? "Saving…" : pot ? "Save" : "Add pot"}
      </button>
    </>
  );

  return (
    <Dialog title={pot ? pot.name : "Add a pot"} onClose={onClose} foot={foot}>
      <div style={{ display: "grid", gridTemplateColumns: pot ? "1fr" : "1fr 140px", gap: 12 }}>
        <label className="field">
          <span className="lbl">Name</span>
          <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {!pot && (
          <label className="field">
            <span className="lbl">Budget</span>
            <span className="money-in">
              <span aria-hidden="true">£</span>
              <input className="input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-label="Budget this month" />
            </span>
          </label>
        )}
      </div>

      <span className="lbl">Categories</span>
      <div className="cat-grid">
        {choices.map((c) => {
          const elsewhere = c.pot_id !== null && c.pot_id !== pot?.id;
          return (
            <label key={c.id} className="opt">
              <input type="checkbox" className="check" checked={chosen.has(c.name)} onChange={() => toggle(c.name)} />
              <span>
                {c.name}
                {elsewhere && (
                  <small>
                    <span className="cat">
                      <PotKey index={potIndex.get(c.pot_id!) ?? -1} />
                      {chosen.has(c.name) ? `Moves from ${potOf.get(c.pot_id!)}` : potOf.get(c.pot_id!) ?? "A pot"}
                    </span>
                  </small>
                )}
              </span>
            </label>
          );
        })}
      </div>

      <label className="opt" style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--hair)" }}>
        <input
          type="checkbox"
          className="check"
          checked={makeDefault}
          disabled={!!pot?.is_default}
          onChange={(e) => {
            setMakeDefault(e.target.checked);
            setConfirmReplace(false);
          }}
        />
        <span>
          Default pot
          <small>
            {pot?.is_default ? "To change it, make another pot the default." : "Catches spending whose category has no pot."}
          </small>
        </span>
      </label>

      {confirmReplace && currentDefault && (
        <p className="callout alert" role="alert" style={{ marginTop: 12 }}>
          {currentDefault.name} is the default pot. Make {name.trim() || "this pot"} the default instead? {currentDefault.name} stays as an ordinary pot.
        </p>
      )}
      {confirmRemove && pot && (
        <p className="callout alert" role="alert" style={{ marginTop: 12 }}>
          Remove {pot.name}? Its categories, payments you put in it and its share of splits go to{" "}
          {currentDefault?.name ?? "the default pot"}. It disappears from past months too.
        </p>
      )}
      {error && <p className="err" style={{ marginTop: 10 }}>{error}</p>}
    </Dialog>
  );
}

// -- Categories with money this month but no pot ------------------------------

const NEW_POT = "new";

/**
 * Give each category with no pot a pot: one you have, or a new pot named
 * after it. `direction` picks the money in or the spending list.
 */
export function NoPotModal({
  direction,
  lines,
  pots,
  onClose,
  onSaved,
}: {
  direction: "in" | "out";
  lines: NoPotCategory[];
  pots: Pot[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState<Record<number, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.category_id, l.name]))
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const defaultPot = pots.find((p) => p.is_default);

  const chosen = lines.filter((l) => choice[l.category_id]);
  const names = chosen
    .filter((l) => choice[l.category_id] === NEW_POT)
    .map((l) => (newName[l.category_id] ?? "").trim().toLowerCase());
  const nameProblem = names.some((n) => !n)
    ? "Give each new pot a name."
    : names.some((n, i) => names.indexOf(n) !== i || pots.some((p) => p.name.toLowerCase() === n))
      ? "Each new pot needs a name no other pot has."
      : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const line of chosen) {
        const pick = choice[line.category_id];
        if (pick === NEW_POT) await createPot(newName[line.category_id], 0, [line.name]);
        else await changeCategory(line.category_id, { pot_id: Number(pick) });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      onSaved(); // show what did save
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={direction === "in" ? "In with no pot" : "Out with no pot"}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={saving || chosen.length === 0 || nameProblem !== null} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>
        {direction === "in"
          ? "Money in to these categories counts in no pot."
          : `These count in ${defaultPot?.name ?? "no pot"} until their category has a pot.`}{" "}
        Later payments follow the pot you choose.
      </p>
      <div>
        {lines.map((l) => {
          const amount = direction === "in" ? l.money_in : l.money_out;
          const count = direction === "in" ? l.payments_in : l.payments_out;
          const pick = choice[l.category_id] ?? "";
          return (
            <div key={l.category_id} style={{ display: "grid", gridTemplateColumns: "1fr 190px", gap: 12, alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--hair)" }}>
              <div>
                <b>{l.name}</b>
                <div className="faint small">
                  {gbp(amount)} · {count} payment{count === 1 ? "" : "s"}
                </div>
              </div>
              <div style={{ display: "grid", gap: 6 }}>
                <select className="select" aria-label={`Pot for ${l.name}`} value={pick} onChange={(e) => setChoice((c) => ({ ...c, [l.category_id]: e.target.value }))}>
                  <option value="">Leave for now</option>
                  {pots.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value={NEW_POT}>New pot…</option>
                </select>
                {pick === NEW_POT && (
                  <input
                    className="input"
                    aria-label={`Name of the new pot for ${l.name}`}
                    value={newName[l.category_id] ?? ""}
                    maxLength={40}
                    onChange={(e) => setNewName((n) => ({ ...n, [l.category_id]: e.target.value }))}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {chosen.some((l) => choice[l.category_id] === NEW_POT) && <p className="note" style={{ marginTop: 10 }}>New pots start at £0: set it in Edit pots.</p>}
      {(error || nameProblem) && <p className="err" style={{ marginTop: 10 }}>{error ?? nameProblem}</p>}
    </Dialog>
  );
}
