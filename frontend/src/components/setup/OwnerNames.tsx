import { useEffect, useState } from "react";
import { fetchOwnerNames, saveOwnerNames } from "../../api/account";
import { useLoaded } from "../../hooks/useLoaded";
import { Panel } from "../../ui/Page";

/** The fields to show: what's saved, and one empty one to add another. */
export function withSpare(names: string[]): string[] {
  const filled = names.filter((n) => n.trim());
  return [...filled, ""];
}

/** The names on your bank accounts, so a payment to yourself isn't counted as spending. */
export function OwnerNamesForm({ onSaved }: { onSaved?: (names: string[]) => void }) {
  const { data, error, reload } = useLoaded(fetchOwnerNames);
  const [names, setNames] = useState<string[]>([""]);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setNames(withSpare(data.names));
  }, [data]);
  const filled = names.map((n) => n.trim()).filter(Boolean);
  const changed = data !== null && filled.join("\n") !== data.names.join("\n");

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setProblem(null);
        try {
          const saved = await saveOwnerNames(filled);
          await reload();
          setNote("Saved. Your payments were checked again.");
          onSaved?.(saved.names);
        } catch (err) {
          setProblem((err as Error).message);
        } finally {
          setSaving(false);
        }
      }}
    >
      <p className="note" style={{ marginTop: 0 }}>
        First and last name, as your bank writes it. A payment to one of these is suggested as a transfer, not spending.
      </p>
      {names.map((n, i) => (
        <input
          key={i}
          className="input name-row"
          value={n}
          placeholder={i === 0 ? "Alex Taylor" : "Add another name"}
          aria-label={`Name ${i + 1}`}
          autoComplete="off"
          onChange={(e) => {
            setNote(null);
            const next = names.map((old, j) => (j === i ? e.target.value : old));
            setNames(next[next.length - 1].trim() ? [...next, ""] : next);
          }}
        />
      ))}
      <button className="btn" type="submit" disabled={!changed || saving}>
        {saving ? "Saving…" : "Save names"}
      </button>
      {note && !changed && (
        <p className="small in" role="status" style={{ margin: "8px 0 0" }}>
          {note}
        </p>
      )}
      {(error ?? problem) && <p className="err">{error ?? problem}</p>}
    </form>
  );
}

export function OwnerNames() {
  return (
    <Panel title="Names on your bank accounts">
      <OwnerNamesForm />
    </Panel>
  );
}
