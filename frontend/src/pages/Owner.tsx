import { useState } from "react";
import { cancelInvite, deleteServerAccount, fetchInvites, fetchServerAccounts, makeInvite, makePasskeyLink, type AccountOnServer } from "../api/owner";
import { longDate, shortDate, timeAgo } from "../api/pots";
import { useLoaded } from "../hooks/useLoaded";
import { Confirm } from "../ui/Confirm";
import { Icon } from "../ui/Icon";
import { Page, Panel } from "../ui/Page";
import { Secret } from "../ui/Secret";

interface Made {
  id: number;
  url: string;
  label: string;
  note: string;
}

/** For the person who runs this Pots: who is here, and links that let people in. */
export default function Owner() {
  const links = useLoaded(fetchInvites);
  const accounts = useLoaded(fetchServerAccounts);
  const [made, setMade] = useState<Made | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState("");
  const tell = (e: unknown) => setProblem((e as Error).message);

  const show = async (make: () => Promise<{ id: number; url: string }>, label: string, note: string) => {
    setProblem(null);
    try {
      setMade({ ...(await make()), label, note });
      await links.reload();
    } catch (e) {
      tell(e);
    }
  };

  return (
    <Page title="People and invites">
      <div className="settings-grid">
        <div className="settings-side">
          <Panel title="Invites">
            <p className="note" style={{ marginTop: 0 }}>
              Each link makes one new account, with its own pots and payments.
            </p>
            {links.data?.map((l) => (
              <div key={l.id} className="list-row">
                <Icon name={l.kind === "passkey" ? "key" : "setup"} />
                <div className="grow">
                  <b>{l.note ?? "Invite link"}</b>
                  <div className="faint small">
                    {l.kind === "passkey" ? "New passkey" : "New account"} · works until {shortDate(l.expires_at)}
                  </div>
                </div>
                <button
                  className="btn sm ghost"
                  aria-label={`Cancel the link for ${l.note ?? "an invite"}`}
                  onClick={() =>
                    cancelInvite(l.id).then(() => {
                      if (made?.id === l.id) setMade(null);
                      return links.reload();
                    }, tell)
                  }
                >
                  Cancel
                </button>
              </div>
            ))}
            <form
              className="row-flex add-row"
              onSubmit={async (e) => {
                e.preventDefault();
                await show(() => makeInvite(name.trim()), name.trim() ? `Send this link to ${name.trim()}` : "Send them this link", "It works once, for 7 days, and won't be shown again.");
                setName("");
              }}
            >
              <input className="input grow" value={name} maxLength={40} placeholder="Who it's for" aria-label="Who it's for" onChange={(e) => setName(e.target.value)} />
              <button className="btn" type="submit">
                <Icon name="plus" />
                Make invite
              </button>
            </form>
            {made && <Secret key={made.id} value={made.url} label={made.label} note={made.note} />}
            {(links.error ?? problem) && (
              <p className="err" role="alert">
                {links.error ?? problem}
              </p>
            )}
          </Panel>
        </div>
        <div className="settings-side">
          {accounts.error && <p className="err">{accounts.error}</p>}
          {accounts.data?.map((a) => (
            <AccountPanel
              key={a.id}
              account={a}
              onGone={accounts.reload}
              onLink={(personId, who) =>
                show(() => makePasskeyLink(personId), `Send this link to ${who}`, `It adds a new passkey for ${who}, and works once, for 7 days. Anyone with it can open their account, so check it's really them who asked.`)
              }
            />
          ))}
        </div>
      </div>
    </Page>
  );
}

export function sizeWords(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${Math.max(mb, 0.1).toFixed(1)} MB`;
}

function AccountPanel({ account, onGone, onLink }: { account: AccountOnServer; onGone: () => Promise<void>; onLink: (personId: string, name: string) => void }) {
  const [deleting, setDeleting] = useState(false);
  return (
    <Panel
      title={account.name}
      extra={
        !account.is_yours && (
          <button className="btn sm ghost" aria-label={`Delete ${account.name}'s account`} onClick={() => setDeleting(true)}>
            Delete
          </button>
        )
      }
    >
      {account.people.map((p) => (
        <div key={p.id} className="list-row">
          <Icon name="person" />
          <div className="grow">
            <b>{p.name}</b>
            {p.is_owner && <div className="faint small">Looks after this Pots</div>}
          </div>
          {!p.is_owner && (
            <button className="btn sm ghost" aria-label={`New passkey link for ${p.name}`} onClick={() => onLink(p.id, p.name)}>
              New passkey link
            </button>
          )}
        </div>
      ))}
      {account.people.length === 0 && <p className="note">Nobody has signed in to this one yet.</p>}
      <dl className="kv">
        <dt>Last here</dt>
        <dd>{account.last_active_at ? timeAgo(account.last_active_at) : "Not yet"}</dd>
        <dt>Since</dt>
        <dd>{longDate(account.created_at)}</dd>
        <dt>Space used</dt>
        <dd>{sizeWords(account.size)}</dd>
      </dl>
      {deleting && (
        <Confirm
          title={`Delete ${account.name}'s account?`}
          keep="Keep it"
          go="Delete account"
          working="Deleting…"
          type={account.name}
          onClose={() => setDeleting(false)}
          onGo={async () => {
            await deleteServerAccount(account.id, account.name);
            setDeleting(false);
            await onGone();
          }}
        >
          <p style={{ marginTop: 0 }}>
            The pots, payments and passkeys of {account.people.map((p) => p.name).join(" and ") || "this account"} are deleted for good. Ask them to download everything first.
          </p>
        </Confirm>
      )}
    </Panel>
  );
}
