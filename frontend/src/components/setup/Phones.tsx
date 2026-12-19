import { useState } from "react";
import { addPhone, fetchPhones, removePhone, type Phone } from "../../api/account";
import { timeAgo } from "../../api/pots";
import { useLoaded } from "../../hooks/useLoaded";
import { Confirm } from "../../ui/Confirm";
import { Icon } from "../../ui/Icon";
import { Panel } from "../../ui/Page";
import { Secret } from "../../ui/Secret";

/** Phones that record Apple Pay taps or run the iPhone app. Each has a token, shown once. */
export function Phones() {
  const { data: phones, error, reload } = useLoaded(fetchPhones);
  const [name, setName] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Phone | null>(null);

  return (
    <Panel title="Phones">
      <p className="note" style={{ marginTop: 0 }}>
        Add an iPhone to record Apple Pay taps with a Shortcut, or to use the Pots iPhone app.
      </p>
      {phones?.map((p) => (
        <div key={p.id} className="list-row">
          <Icon name="phone" />
          <div className="grow">
            <b>{p.name}</b>
            <div className="faint small">{p.last_seen_at ? `Last used ${timeAgo(p.last_seen_at)}` : "Not used yet"}</div>
          </div>
          <button className="btn sm ghost" onClick={() => setRemoving(p)} aria-label={`Remove ${p.name}`}>
            Remove
          </button>
        </div>
      ))}
      <form
        className="row-flex add-row"
        onSubmit={async (e) => {
          e.preventDefault();
          setProblem(null);
          try {
            setToken((await addPhone(name.trim())).token);
            setName("");
            await reload();
          } catch (err) {
            setProblem((err as Error).message);
          }
        }}
      >
        <input className="input grow" value={name} maxLength={40} placeholder="iPhone" aria-label="Name for the phone" onChange={(e) => setName(e.target.value)} />
        <button className="btn" type="submit" disabled={!name.trim()}>
          <Icon name="plus" />
          Add phone
        </button>
      </form>
      {token && <Secret value={token} label="Token for the phone" note="Copy it into the Shortcut or the iPhone app now. It won't be shown again." />}
      {(error ?? problem) && <p className="err">{error ?? problem}</p>}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          keep="Keep it"
          go="Remove phone"
          onClose={() => setRemoving(null)}
          onGo={async () => {
            await removePhone(removing.id);
            setRemoving(null);
            await reload();
          }}
        >
          <p style={{ marginTop: 0 }}>Its Apple Pay taps and the iPhone app stop working straight away. Taps it already sent stay.</p>
        </Confirm>
      )}
    </Panel>
  );
}
