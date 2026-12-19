import { useState } from "react";
import { connectBank, disconnectBank, fetchBankConnection } from "../../api/account";
import { useLoaded } from "../../hooks/useLoaded";
import { Confirm } from "../../ui/Confirm";
import { Icon } from "../../ui/Icon";
import { Panel } from "../../ui/Page";

/** A Lunch Flow key of your own. Once saved, nobody can read it back, so it's never shown. */
export function BankConnection({ onConnected }: { onConnected: () => void }) {
  const { data, error, reload } = useLoaded(fetchBankConnection);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  if (!data) return error ? <Panel title="Bank connection"><p className="err">{error}</p></Panel> : null;
  if (!data.allowed) return null;
  const asks = !data.connected || data.problem !== null;

  return (
    <Panel title="Bank connection">
      {data.connected && (
        <div className="list-row">
          <Icon name="bank" />
          <div className="grow">
            <b>Lunch Flow</b>
            <div className="faint small">
              {data.connected_at ? `Connected on ${new Date(data.connected_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : "Uses the key in the server's settings"}
            </div>
          </div>
          <button className="btn sm ghost" onClick={() => setRemoving(true)}>
            Disconnect
          </button>
        </div>
      )}
      {data.problem && (
        <p className="err" role="alert" style={{ margin: "12px 0" }}>
          {data.problem}
        </p>
      )}
      {note && (
        <p className="small in" role="status" style={{ margin: "12px 0 0" }}>
          {note}
        </p>
      )}
      {asks && !data.can_save && (
        <p className="note">To connect a bank, first set SECRET_KEY in the server's settings. Pots uses it to lock your key.</p>
      )}
      {asks && data.can_save && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setProblem(null);
            try {
              const { accounts } = await connectBank(key.trim());
              setKey("");
              setNote(accounts.length ? `Connected: ${accounts.join(", ")}. Your payments are on their way.` : "Connected, but Lunch Flow has no bank accounts yet. Add one there.");
              await reload();
              onConnected();
            } catch (err) {
              setProblem((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="note" style={{ margin: "0 0 14px" }}>
            Pots reads your payments through{" "}
            <a href="https://www.lunchflow.app" target="_blank" rel="noreferrer">
              Lunch Flow
            </a>
            , which needs an account of its own. Link your bank there, make an API key, and paste it here. Pots can read payments but never move money.
          </p>
          <label className="field">
            <span className="lbl">Lunch Flow key</span>
            <input className="input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button className="btn pri" type="submit" disabled={busy || !key.trim()}>
            <Icon name="bank" />
            {busy ? "Checking…" : "Connect"}
          </button>
        </form>
      )}
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      {removing && (
        <Confirm
          title="Disconnect your bank?"
          keep="Keep it"
          go="Disconnect"
          onClose={() => setRemoving(false)}
          onGo={async () => {
            await disconnectBank();
            setRemoving(false);
            setNote(null);
            await reload();
          }}
        >
          <p style={{ marginTop: 0 }}>Pots forgets your key, and new payments stop coming in. Payments already here stay.</p>
        </Confirm>
      )}
    </Panel>
  );
}
