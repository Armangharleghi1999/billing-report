import { useCallback, useEffect, useState } from "react";
import {
  fetchAccounts,
  getToken,
  money,
  postTap,
  setToken,
  timeAgo,
  type Account,
  type TapResponse,
} from "../../api/pots";
import { ErrorPanel } from "../../components/pots/PotsUI";

export default function LiveSetup() {
  const [tokenInput, setTokenInput] = useState(getToken());
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await fetchAccounts());
      setError(null);
    } catch (e) {
      setAccounts(null);
      setError(e as Error);
    }
  }, []);

  useEffect(() => {
    if (getToken()) load();
  }, [load]);

  const saveToken = async () => {
    setToken(tokenInput);
    setSavedNote(null);
    await load();
    setSavedNote(tokenInput.trim() ? "Saved in this browser" : "Token removed");
  };

  return (
    <div className="lp-page">
      <div className="lp-header">
        <h2>Setup</h2>
      </div>

      <section className="lp-section">
        <h3>Device token</h3>
        <div className="lp-card lp-pad">
          <p className="lp-muted lp-small">
            The pots API only answers registered devices. Create a token for this browser on the
            server, then paste it here. It is kept in this browser only.
          </p>
          <pre className="lp-code">docker compose exec api python -m app.cli create-device "Firefox"</pre>
          <form
            className="lp-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveToken();
            }}
          >
            <input
              type="password"
              placeholder="Paste device token"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              autoComplete="off"
              style={{ flex: 1 }}
              aria-label="Device token"
            />
            <button className="lp-btn lp-btn-primary" type="submit">
              Save
            </button>
          </form>
          {savedNote && !error && <p className="lp-ok lp-small">{savedNote}. Connected.</p>}
        </div>
      </section>

      <section className="lp-section">
        <h3>Linked accounts</h3>
        {error ? (
          <ErrorPanel error={error} onRetry={load} />
        ) : !accounts ? (
          <p className="lp-muted">Add a device token to see accounts.</p>
        ) : accounts.length === 0 ? (
          <div className="lp-card lp-pad lp-muted">
            No accounts yet. Check the Lunch Flow key in backend/.env, then run setup.
          </div>
        ) : (
          <div className="lp-card lp-list">
            {accounts.map((a) => (
              <div key={a.id} className="lp-item">
                <div className="lp-item-main">
                  <div className="lp-item-title">
                    {a.institution ? `${a.institution} · ` : ""}
                    {a.name}
                  </div>
                  <div className="lp-item-meta">
                    <span>Synced {timeAgo(a.last_synced_at)}</span>
                    {a.wallet_card_names && (
                      <span>Apple Pay cards matching “{a.wallet_card_names}”</span>
                    )}
                  </div>
                  {a.last_sync_error && <div className="lp-warn lp-small">{a.last_sync_error}</div>}
                </div>
                <div className="lp-item-amount">{a.balance != null ? money(a.balance) : "–"}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {accounts && <TapTester />}
    </div>
  );
}

/** Sends what the iPhone Shortcut sends, to try the tap flow from a browser. */
function TapTester() {
  const [amount, setAmount] = useState("£4.50");
  const [merchant, setMerchant] = useState("Pret A Manger");
  const [card, setCard] = useState("Chase debit");
  const [result, setResult] = useState<TapResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      setResult(await postTap(amount, merchant, card));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="lp-section">
      <h3>Test an Apple Pay tap</h3>
      <div className="lp-card lp-pad">
        <p className="lp-muted lp-small">
          This records a real tap, like the Shortcut does after you pay. It counts against a pot
          straight away. Remove it afterwards from its pot's page (a Chase tap with no matching
          bank payment also stops counting after 7 days).
        </p>
        <form
          className="lp-tap-form"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <label>
            Amount
            <input value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            Merchant
            <input value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </label>
          <label>
            Card
            <input value={card} onChange={(e) => setCard(e.target.value)} />
          </label>
          <button className="lp-btn lp-btn-primary" type="submit" disabled={sending}>
            {sending ? "Sending…" : "Send tap"}
          </button>
        </form>
        {result && (
          <div className="lp-notification" role="status">
            <strong>Notification:</strong> {result.message}
            <div className="lp-muted lp-small">
              Category {result.category ?? "none"} · status {result.status}
            </div>
          </div>
        )}
        {error && <p className="lp-error">{error}</p>}
      </div>
    </section>
  );
}
