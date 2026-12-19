import { useState } from "react";
import { Link } from "react-router-dom";
import { letPhoneIn } from "../api/account";
import { Icon } from "../ui/Icon";
import { Door } from "./Door";
import { phoneAsking, phoneReturn } from "./rules";
import { usePerson } from "./Session";

/** Opened by the phone app, in the phone's browser. Saying yes hands the app its key. */
export default function PhoneSignIn() {
  const person = usePerson();
  const asking = phoneAsking(window.location.search);
  const [working, setWorking] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!asking) {
    return (
      <Door title="Open the Pots app">
        <p className="muted">This page finishes signing in on the phone app. Start from the app, and it opens here by itself.</p>
        <Link className="btn block" to="/pots">
          Go to your pots
        </Link>
      </Door>
    );
  }

  const agree = async () => {
    setWorking(true);
    setError(null);
    try {
      const link = phoneReturn((await letPhoneIn(asking.challenge, asking.name)).code);
      setBack(link);
      window.location.href = link;
    } catch (e) {
      setError((e as Error).message);
    }
    setWorking(false);
  };

  if (back) {
    return (
      <Door title="You're signed in">
        <p className="muted">Pots should open by itself.</p>
        <a className="btn pri block" href={back}>
          Open Pots
        </a>
      </Door>
    );
  }
  return (
    <Door title="Use Pots on this phone?" foot={<p>You can remove a phone at any time, on Setup &amp; accounts.</p>}>
      <p className="muted">
        The Pots app on {asking.name} will see {person.name}'s pots and payments. Only say yes if you've just pressed Sign in in the app.
      </p>
      <button className="btn pri block" disabled={working} onClick={agree}>
        <Icon name="key" />
        {working ? "One moment…" : "Yes, sign in"}
      </button>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </Door>
  );
}
