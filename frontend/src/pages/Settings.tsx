import { useState } from "react";
import { clearAllData } from "../api/client";
import { setSkipTapRemoveConfirm, skipTapRemoveConfirm } from "../components/pots/PotsUI";
import { GRAPH_ITEMS, type GraphId, getGraphVisibility, setGraphVisible } from "../hooks/useGraphSettings";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Page, Panel } from "../ui/Page";
import { useAppearance } from "../ui/theme";

const APPEARANCE = [
  ["light", "Light"],
  ["night", "Night"],
  ["system", "Match system"],
] as const;

export default function Settings() {
  const [visibility, setVisibility] = useState(getGraphVisibility);
  const [askTapRemove, setAskTapRemove] = useState(() => !skipTapRemoveConfirm());
  const [appearance, setAppearance] = useAppearance();
  const [clearing, setClearing] = useState(false);

  function toggle(id: GraphId) {
    const next = !visibility[id];
    setGraphVisible(id, next);
    setVisibility((prev) => ({ ...prev, [id]: next }));
  }

  return (
    <Page title="Settings" sub="Saved in this browser">
      <div className="settings-grid">
        <Panel title="Dashboard graphs">
          <p className="note" style={{ marginTop: 0 }}>
            Choose which graphs the Dashboard shows.
          </p>
          {GRAPH_ITEMS.map((item) => (
            <label key={item.id} className="opt center settings-row">
              <input type="checkbox" className="check" checked={visibility[item.id]} onChange={() => toggle(item.id)} />
              {item.label}
            </label>
          ))}
        </Panel>

        <div className="settings-side">
          <Panel title="Pots">
            <label className="opt center">
              <input
                type="checkbox"
                className="check"
                checked={askTapRemove}
                onChange={(e) => {
                  setAskTapRemove(e.target.checked);
                  setSkipTapRemoveConfirm(!e.target.checked);
                }}
              />
              Ask before removing an Apple Pay tap
            </label>
          </Panel>

          <Panel title="Appearance">
            <div className="seg" role="radiogroup" aria-label="Appearance">
              {APPEARANCE.map(([value, label]) => (
                <button key={value} role="radio" aria-checked={appearance === value} onClick={() => setAppearance(value)}>
                  {label}
                </button>
              ))}
            </div>
            <p className="note" style={{ marginBottom: 0 }}>
              Match system follows your device's light or dark setting.
            </p>
          </Panel>

          <section className="danger-zone" aria-labelledby="clear-title">
            <h2 id="clear-title" className="bod neg">
              Clear data
            </h2>
            <p className="muted">Delete all statements and transactions. This can't be undone.</p>
            <button className="btn danger" onClick={() => setClearing(true)}>
              <Icon name="trash" />
              Clear data
            </button>
          </section>
        </div>
      </div>
      {clearing && <ClearDataDialog onClose={() => setClearing(false)} />}
    </Page>
  );
}

/** Type CLEAR to confirm: there's no way back. */
function ClearDataDialog({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toUpperCase() === "CLEAR";
  return (
    <Dialog
      title="Clear all data?"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Keep my data
          </button>
          <button
            className="btn danger"
            disabled={!ready || working}
            onClick={async () => {
              setWorking(true);
              setError(null);
              try {
                await clearAllData();
                window.location.assign("/pots");
              } catch (e) {
                setError((e as Error).message);
                setWorking(false);
              }
            }}
          >
            <Icon name="trash" />
            {working ? "Clearing…" : "Clear data"}
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        Every statement and transaction is deleted, with their categories and pot choices. This can't be undone.
      </p>
      <label className="field">
        <span className="lbl">Type CLEAR to confirm</span>
        <input className="input" value={typed} autoFocus autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </label>
      {error && <p className="err">{error}</p>}
    </Dialog>
  );
}
