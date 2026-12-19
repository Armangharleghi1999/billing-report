import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchAccounts, postTap, refreshPots, timeAgo, type Account, type TapResponse } from "../../api/pots";
import { ErrorPanel } from "../../components/pots/PotsUI";
import { BankConnection } from "../../components/setup/BankConnection";
import { OwnerNames } from "../../components/setup/OwnerNames";
import { Phones } from "../../components/setup/Phones";
import { Icon } from "../../ui/Icon";
import { usePhone } from "../../ui/media";
import { Fig } from "../../ui/money";
import { Page, Panel } from "../../ui/Page";

/** Setup: the bank connection, linked accounts, phones, the names on your accounts, and a test tap. */
export default function LiveSetup() {
  const phone = usePhone();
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
    load();
  }, [load]);

  // The first payments come in behind the scenes, so look again a few times.
  const [looks, setLooks] = useState(0);
  useEffect(() => {
    if (looks === 0) return;
    const timer = setTimeout(async () => {
      await load();
      setLooks(looks - 1);
    }, 3000);
    return () => clearTimeout(timer);
  }, [looks, load]);

  const side = (
    <>
      <Phones />
      <OwnerNames />
      {accounts && <TapTester accounts={accounts} />}
    </>
  );

  const main = (
    <>
      <BankConnection onConnected={() => setLooks(5)} />
      {error ? (
        <ErrorPanel error={error} onRetry={load} />
      ) : !accounts ? (
        <p className="faint">Loading…</p>
      ) : (
        <Accounts accounts={accounts} phone={phone} onSynced={load} />
      )}
      <Panel title="What counts where">
        <div className="counts-where muted">
          <p>
            <b>Bank payments</b> count against their category's pot.
          </p>
          <p>
            <b>Apple Pay taps</b> count the moment you pay; the bank's own payment replaces the tap when it arrives.
          </p>
          <p>
            <b>A Chase tap with no bank match</b> stops counting after 7 days.
          </p>
          <p>
            <b>Transfers</b> between your own accounts never count. <span className="in">Salary</span> is income, not a pot.
          </p>
        </div>
      </Panel>
    </>
  );

  return (
    <Page title="Setup & accounts">
      {phone ? (
        <div className="lb-stack">
          {main}
          {side}
        </div>
      ) : (
        <div className="lb-grid">
          <div className="lb-stack">{main}</div>
          <div className="lb-side">{side}</div>
        </div>
      )}
    </Page>
  );
}

function Accounts({ accounts, phone, onSynced }: { accounts: Account[]; phone: boolean; onSynced: () => Promise<void> }) {
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const sync = async () => {
    setSyncing(true);
    setNote(null);
    try {
      const r = await refreshPots();
      setNote(r.message);
      await onSynced();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };
  const status = (a: Account) =>
    a.last_sync_error ? (
      <span className="neg small">{a.last_sync_error}</span>
    ) : a.last_synced_at ? (
      <>
        <span className="stamp">
          <Icon name="check" />
          Live
        </span>
        <div className="faint small" style={{ marginTop: 3 }}>
          Synced {timeAgo(a.last_synced_at)}
        </div>
      </>
    ) : (
      <span className="faint small">Not synced yet</span>
    );
  const name = (a: Account) => (
    <>
      <b>{a.name}</b>
      {a.institution && <div className="faint small">{a.institution}</div>}
    </>
  );
  const via = (a: Account) => (a.wallet_card_names ? `Lunch Flow, and Apple Pay cards named “${a.wallet_card_names}”` : "Lunch Flow");
  const balance = (a: Account) => (a.balance != null ? <Fig value={Number(a.balance)} style={{ fontSize: 20 }} /> : <span className="faint">—</span>);

  return (
    <Panel
      title="Accounts"
      bodyClass={null}
      extra={
        accounts.length > 0 && (
          <button className="btn sm" onClick={sync} disabled={syncing}>
            <Icon name="refresh" />
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        )
      }
    >
      {note && (
        <p className="note" role="status" style={{ padding: "10px 18px 0", margin: 0 }}>
          {note}
        </p>
      )}
      {accounts.length === 0 ? (
        <p className="pb muted" style={{ margin: 0 }}>
          No bank accounts here yet. You can still <Link to="/upload">upload a statement</Link>, or record Apple Pay taps.
        </p>
      ) : phone ? (
        <div>
          {accounts.map((a) => (
            <div key={a.id} className="card-row acct-card">
              <div className="row-flex">
                <div className="grow">{name(a)}</div>
                {balance(a)}
              </div>
              <div>{status(a)}</div>
              <div className="faint small">{via(a)}</div>
            </div>
          ))}
        </div>
      ) : (
        <table className="t">
          <thead>
            <tr>
              <th>Account</th>
              <th>Comes in through</th>
              <th>Last update</th>
              <th className="r">Balance</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td>{name(a)}</td>
                <td className="muted small">{via(a)}</td>
                <td>{status(a)}</td>
                <td className="r">{balance(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

/** Sends what the iPhone Shortcut sends, to try the tap flow from a browser. */
function TapTester({ accounts }: { accounts: Account[] }) {
  const [amount, setAmount] = useState("£4.50");
  const [merchant, setMerchant] = useState("Pret A Manger");
  const [card, setCard] = useState("Chase debit");
  const [result, setResult] = useState<TapResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const cards = [...new Set(accounts.flatMap((a) => (a.wallet_card_names ?? "").split(",").map((s) => s.trim())).filter(Boolean))];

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
    <Panel title="Test an Apple Pay tap">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="tap-grid">
          <label className="field">
            <span className="lbl">Merchant</span>
            <input className="input" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </label>
          <label className="field">
            <span className="lbl">Amount</span>
            <input className="input" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
          </label>
        </div>
        <label className="field">
          <span className="lbl">Card</span>
          <input className="input" value={card} onChange={(e) => setCard(e.target.value)} list="tap-cards" />
          <datalist id="tap-cards">
            {cards.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <button className="btn pri" type="submit" disabled={sending}>
          <Icon name="tap" />
          {sending ? "Sending…" : "Send tap"}
        </button>
      </form>
      {result && (
        <div className="callout" role="status" style={{ marginTop: 14, display: "block" }}>
          <b>Notification:</b> {result.message}
          <div className="faint small">
            Category {result.category ?? "none"} · {result.status}
          </div>
        </div>
      )}
      {error && <p className="err">{error}</p>}
      <p className="note" style={{ marginBottom: 0 }}>
        This records a real tap, like the Shortcut does after you pay, and counts against a pot straight away. Remove it afterwards from its pot's page; a Chase tap with no matching bank payment also stops counting after 7 days.
      </p>
    </Panel>
  );
}
