import { useState } from "react";
import { Link } from "react-router-dom";
import {
  addPasskey,
  cancelLink,
  deleteAccount,
  EXPORT_URL,
  fetchAccount,
  fetchLinks,
  fetchPasskeys,
  fetchPeople,
  inviteToShare,
  removePasskey,
  removePerson,
  renameMe,
  renamePasskey,
  type Member,
  type PasskeyInfo,
} from "../api/account";
import { signOut, signOutEverywhere } from "../api/auth";
import { longDate, shortDate, timeAgo } from "../api/pots";
import { passkeyProblem } from "../auth/rules";
import { usePerson } from "../auth/Session";
import { useLoaded } from "../hooks/useLoaded";
import { Confirm } from "../ui/Confirm";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Page, Panel } from "../ui/Page";
import { Secret } from "../ui/Secret";

/** Your account: how you get in, who shares your pots, and your data. */
export default function Account() {
  return (
    <Page title="Account">
      <div className="settings-grid">
        <div className="settings-side">
          <You />
          <Passkeys />
        </div>
        <div className="settings-side">
          <People />
          <Plan />
          <YourData />
        </div>
      </div>
    </Page>
  );
}

function You() {
  const person = usePerson();
  const [saved, setSaved] = useState(person.name);
  const [name, setName] = useState(person.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const leave = () => window.location.assign("/sign-in");
  return (
    <Panel title="You">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setProblem(null);
          try {
            const me = await renameMe(name.trim());
            setSaved(me.name);
            setName(me.name);
          } catch (err) {
            setProblem((err as Error).message);
          }
        }}
      >
        <label className="field">
          <span className="lbl">Your name</span>
          <span className="row-flex">
            <input className="input grow" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <button className="btn" type="submit" disabled={!name.trim() || name.trim() === saved}>
              Save
            </button>
          </span>
        </label>
      </form>
      <div className="row-flex wrap">
        <button className="btn" onClick={() => signOut().then(leave, (e) => setProblem((e as Error).message))}>
          Sign out
        </button>
        <button className="btn ghost" onClick={() => setEverywhere(true)}>
          Sign out everywhere
        </button>
      </div>
      {problem && <p className="err">{problem}</p>}
      {everywhere && (
        <Confirm title="Sign out everywhere?" keep="Stay signed in" go="Sign out everywhere" onClose={() => setEverywhere(false)} onGo={() => signOutEverywhere().then(leave)}>
          <p style={{ marginTop: 0 }}>You're signed out of every browser and phone, including this one. Your passkeys still work.</p>
        </Confirm>
      )}
    </Panel>
  );
}

function Passkeys() {
  const { data: passkeys, error, reload } = useLoaded(fetchPasskeys);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<PasskeyInfo | null>(null);
  const [removing, setRemoving] = useState<PasskeyInfo | null>(null);
  return (
    <Panel
      title="Passkeys"
      extra={
        <button
          className="btn sm"
          disabled={adding}
          onClick={async () => {
            setAdding(true);
            setProblem(null);
            try {
              await addPasskey();
              await reload();
            } catch (e) {
              setProblem(passkeyProblem(e, "making"));
            } finally {
              setAdding(false);
            }
          }}
        >
          <Icon name="plus" />
          {adding ? "Waiting…" : "Add"}
        </button>
      }
    >
      {passkeys?.map((p) => (
        <div key={p.id} className="list-row">
          <Icon name="key" />
          <div className="grow">
            <b>{p.label}</b>
            <div className="faint small">
              Added {longDate(p.created_at)}
              {p.last_used_at && ` · last used ${timeAgo(p.last_used_at)}`}
            </div>
          </div>
          <button className="btn sm ghost" onClick={() => setRenaming(p)} aria-label={`Rename ${p.label}`}>
            Rename
          </button>
          {passkeys.length > 1 && (
            <button className="btn sm ghost" onClick={() => setRemoving(p)} aria-label={`Remove ${p.label}`}>
              Remove
            </button>
          )}
        </div>
      ))}
      {passkeys?.length === 0 && <p className="note">No passkey yet. Add one, or you can't get back in after signing out.</p>}
      <p className="note" style={{ marginBottom: 0 }}>
        {passkeys && passkeys.length < 2
          ? "Add a second one on another device, so losing this one doesn't lock you out."
          : "Any of these signs you in. Remove one if you lose the device it's on."}
      </p>
      {(error ?? problem) && (
        <p className="err" role="alert">
          {error ?? problem}
        </p>
      )}
      {renaming && (
        <Rename
          passkey={renaming}
          onClose={() => setRenaming(null)}
          onSaved={async () => {
            setRenaming(null);
            await reload();
          }}
        />
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing.label}?`}
          keep="Keep it"
          go="Remove passkey"
          onClose={() => setRemoving(null)}
          onGo={async () => {
            await removePasskey(removing.id);
            setRemoving(null);
            await reload();
          }}
        >
          <p style={{ marginTop: 0 }}>It can't be used to sign in any more. Browsers that are already signed in stay signed in: use Sign out everywhere if you lost the device.</p>
        </Confirm>
      )}
    </Panel>
  );
}

function Rename({ passkey, onClose, onSaved }: { passkey: PasskeyInfo; onClose: () => void; onSaved: () => Promise<void> }) {
  const [label, setLabel] = useState(passkey.label);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    try {
      await renamePasskey(passkey.id, label.trim());
      await onSaved();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <Dialog
      title="Rename passkey"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" disabled={!label.trim()} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim()) save();
        }}
      >
        <label className="field">
          <span className="lbl">Name</span>
          <input className="input" value={label} maxLength={40} autoFocus onChange={(e) => setLabel(e.target.value)} />
        </label>
      </form>
      {problem && <p className="err">{problem}</p>}
    </Dialog>
  );
}

function People() {
  const { data: people, error, reload } = useLoaded(fetchPeople);
  const { data: links, reload: reloadLinks } = useLoaded(fetchLinks);
  const [made, setMade] = useState<{ id: number; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const tell = (e: unknown) => setProblem((e as Error).message);
  return (
    <Panel title="People">
      <p className="note" style={{ marginTop: 0 }}>
        Everyone here sees and changes the same pots and payments.
      </p>
      {people?.map((p) => (
        <div key={p.id} className="list-row">
          <Icon name="person" />
          <div className="grow">
            <b>{p.name}</b>
            <div className="faint small">{p.is_you ? "You" : `Joined ${longDate(p.joined_at)}`}</div>
          </div>
          {!p.is_you && !p.is_owner && (
            <button className="btn sm ghost" onClick={() => setRemoving(p)} aria-label={`Remove ${p.name}`}>
              Remove
            </button>
          )}
        </div>
      ))}
      {links?.map((l) => (
        <div key={l.id} className="list-row">
          <Icon name="setup" />
          <div className="grow">
            Invite link
            <div className="faint small">Works until {shortDate(l.expires_at)}</div>
          </div>
          <button
            className="btn sm ghost"
            onClick={() =>
              cancelLink(l.id).then(() => {
                if (made?.id === l.id) setMade(null);
                return reloadLinks();
              }, tell)
            }
          >
            Cancel
          </button>
        </div>
      ))}
      <button
        className="btn add-row"
        onClick={() =>
          inviteToShare().then((l) => {
            setProblem(null);
            setMade(l);
            return reloadLinks();
          }, tell)
        }
      >
        <Icon name="plus" />
        Invite someone to share
      </button>
      {made && <Secret value={made.url} label="Send them this link" note="It works once, for 7 days, and won't be shown again. Only send it to someone who may see all your payments." />}
      {(error ?? problem) && <p className="err">{error ?? problem}</p>}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          keep="Keep them"
          go={`Remove ${removing.name}`}
          onClose={() => setRemoving(null)}
          onGo={async () => {
            await removePerson(removing.id);
            setRemoving(null);
            await reload();
          }}
        >
          <p style={{ marginTop: 0 }}>
            They're signed out straight away and can't get back in. Your pots and payments stay as they are. If their phone records Apple Pay taps, remove it in{" "}
            <Link to="/live-setup">Setup</Link> too.
          </p>
        </Confirm>
      )}
    </Panel>
  );
}

function YourData() {
  const [deleting, setDeleting] = useState(false);
  const { data: people } = useLoaded(fetchPeople);
  const others = people?.filter((p) => !p.is_you).map((p) => p.name) ?? [];
  return (
    <Panel title="Your data">
      <p className="note" style={{ marginTop: 0 }}>
        The download has your payments as a spreadsheet, and everything else in a database file. <Link to="/your-data">How Pots looks after your data</Link>
      </p>
      <div className="row-flex wrap">
        <a className="btn" href={EXPORT_URL} download>
          <Icon name="arrowIn" />
          Download everything
        </a>
        <button className="btn ghost" onClick={() => setDeleting(true)}>
          Delete account
        </button>
      </div>
      {deleting && (
        <Confirm title="Delete your account?" keep="Keep it" go="Delete account" working="Deleting…" type="delete" onClose={() => setDeleting(false)} onGo={() => deleteAccount().then(() => window.location.assign("/sign-in"))}>
          <p style={{ marginTop: 0 }}>
            Your pots, payments, bank connection and passkeys are deleted for good{others.length > 0 && `, for ${others.join(" and ")} too`}. Download everything first if you might want it.
          </p>
        </Confirm>
      )}
    </Panel>
  );
}

function Plan() {
  const { data } = useLoaded(fetchAccount);
  return (
    <Panel title="Plan">
      <dl className="kv">
        <dt>Plan</dt>
        <dd>{data ? data.plan[0].toUpperCase() + data.plan.slice(1) : "—"}</dd>
        <dt>Since</dt>
        <dd>{data ? longDate(data.created_at) : "—"}</dd>
      </dl>
    </Panel>
  );
}
