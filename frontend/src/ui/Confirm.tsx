import { useState } from "react";
import { Dialog } from "./Dialog";

/**
 * Asks before something that can't be undone. With `type`, the button waits until that word has
 * been typed.
 */
export function Confirm({
  title,
  children,
  keep,
  go,
  working = "Working…",
  type,
  onGo,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  keep: string;
  go: string;
  working?: string;
  type?: string;
  onGo: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !type || typed.trim().toLowerCase() === type.trim().toLowerCase();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            {keep}
          </button>
          <button
            className="btn danger"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onGo();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {busy ? working : go}
          </button>
        </>
      }
    >
      {children}
      {type && (
        <label className="field">
          <span className="lbl">Type {type} to confirm</span>
          <input className="input" value={typed} autoFocus autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
