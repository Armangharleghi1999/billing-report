import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { devSignIn, signIn } from "../api/auth";
import { Icon } from "../ui/Icon";
import { Door } from "./Door";
import { pageAfterSignIn, passkeyProblem } from "./rules";
import { useMe } from "./Session";

/** Sign in with a passkey. There is nothing to type. */
export default function SignIn() {
  const { me, error: offline, retry } = useMe();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = pageAfterSignIn(window.location.search);
  const already = !!me?.person;
  useEffect(() => {
    if (already) window.location.replace(next);
  }, [already, next]);

  const enter = async (how: () => Promise<unknown>) => {
    setWorking(true);
    setError(null);
    try {
      await how();
      window.location.replace(next);
    } catch (e) {
      setError(passkeyProblem(e, "using"));
      setWorking(false);
    }
  };

  if (offline && !me) {
    return (
      <Door title="Can't reach Pots">
        <p className="muted">Check your connection, then try again.</p>
        <button className="btn pri block" onClick={retry}>
          Try again
        </button>
      </Door>
    );
  }
  if (!me || already) return null;
  if (me.address !== window.location.origin) {
    return (
      <Door title="Pots has moved">
        <p className="muted">Signing in only works at this address:</p>
        <a className="btn pri block" href={me.address + next}>
          {me.address.replace(/^https?:\/\//, "")}
        </a>
      </Door>
    );
  }
  return (
    <Door
      title="Sign in"
      foot={
        <>
          <p>Lost your passkey? Ask the person who invited you for a new link.</p>
          <p>New to Pots? You need an invite link to join.</p>
        </>
      }
    >
      <p className="muted">Use Face ID, your fingerprint or your device PIN.</p>
      {browserSupportsWebAuthn() ? (
        <button className="btn pri block" disabled={working} onClick={() => enter(signIn)}>
          <Icon name="key" />
          {working ? "Waiting for your passkey…" : "Sign in with a passkey"}
        </button>
      ) : (
        <p className="err">This browser can't use passkeys. Open Pots in Safari, Chrome or Edge.</p>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {me.dev_people && (
        <div className="door-dev">
          <div className="lbl">Sandbox: sign in as</div>
          {me.dev_people.map((p) => (
            <button key={p.id} className="btn sm" disabled={working} onClick={() => enter(() => devSignIn(p.id))}>
              {p.name}
            </button>
          ))}
        </div>
      )}
    </Door>
  );
}
