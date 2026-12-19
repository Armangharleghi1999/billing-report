import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { lookAtInvite, signUp, type Invite } from "../api/auth";
import { ApiError } from "../api/request";
import { Icon } from "../ui/Icon";
import { Door } from "./Door";
import { canSignUp, inviteCode, joinWords, pageAfterSignUp, passkeyProblem } from "./rules";
import { useMe } from "./Session";

/** Sign Up: opened from a link, asks for a name, and makes a passkey. */
export default function Join() {
  const [code] = useState(() => inviteCode(window.location.hash));
  const { me } = useMe();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    lookAtInvite(code)
      .then((i) => !stale && setInvite(i))
      .catch((e) => !stale && setGone((e as Error).message));
    return () => {
      stale = true;
    };
  }, [code]);

  if (gone) {
    return (
      <Door title="This link doesn't work" foot={<Link to="/sign-in">Sign in instead</Link>}>
        <p className="muted">{gone}</p>
      </Door>
    );
  }
  if (!invite || !me) return null;
  if (me.address !== window.location.origin) {
    return (
      <Door title="Open this link again">
        <p className="muted">Passkeys only work at Pots' own address.</p>
        <a className="btn pri block" href={`${me.address}/join#${encodeURIComponent(code)}`}>
          {me.address.replace(/^https?:\/\//, "")}
        </a>
      </Door>
    );
  }

  const words = joinWords(invite);
  const submit = async () => {
    setWorking(true);
    setError(null);
    try {
      const made = await signUp(code, words.asksName ? name.trim() : undefined);
      window.location.replace(pageAfterSignUp(made.kind));
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setGone(e.message);
      else setError(passkeyProblem(e, "making"));
      setWorking(false);
    }
  };

  return (
    <Door title={words.title} foot={<Link to="/your-data">How Pots looks after your data</Link>}>
      <p className="muted">{words.intro}</p>
      {me.person && invite.kind !== "passkey" && (
        <p className="note">You're signed in here as {me.person.name}. Using this link signs this browser in as someone new.</p>
      )}
      {browserSupportsWebAuthn() ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSignUp(words, name)) submit();
          }}
        >
          {words.asksName && (
            <label className="field">
              <span className="lbl">Your name</span>
              <input className="input" value={name} maxLength={40} autoFocus autoComplete="given-name" onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <button className="btn pri block" type="submit" disabled={working || !canSignUp(words, name)}>
            <Icon name="key" />
            {working ? "Waiting for your passkey…" : words.button}
          </button>
          <p className="note">You'll sign in with Face ID, your fingerprint or your device PIN.</p>
        </form>
      ) : (
        <p className="err">This browser can't make passkeys. Open the link in Safari, Chrome or Edge.</p>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </Door>
  );
}
