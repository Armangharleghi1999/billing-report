import { createContext, useContext, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { fetchMe, type Me, type Person } from "../api/auth";
import { SIGNED_OUT } from "../api/request";
import { signInPath } from "./rules";
import { Door } from "./Door";

const PersonContext = createContext<Person | null>(null);

/** The person signed in here. Only used inside the gate, so there always is one. */
export function usePerson(): Person {
  const person = useContext(PersonContext);
  if (!person) throw new Error("usePerson outside the gate");
  return person;
}

/** Who is signed in here: null while asking. */
export function useMe(): { me: Me | null; error: Error | null; retry: () => void } {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let stale = false;
    fetchMe()
      .then((m) => !stale && (setMe(m), setError(null)))
      .catch((e) => !stale && setError(e as Error));
    return () => {
      stale = true;
    };
  }, [tries]);
  return { me, error, retry: () => setTries((n) => n + 1) };
}

/** Lets a signed-in person through; sends anyone else to Sign in, and back afterwards. */
export function Gate({ children }: { children: React.ReactNode }) {
  const { me, error, retry } = useMe();
  const location = useLocation();
  const path = signInPath(location);
  // A full page load, so nothing of one person's is still in memory for the next.
  const out = me !== null && !me.person;
  useEffect(() => {
    if (out) window.location.replace(path);
  }, [out, path]);
  useEffect(() => {
    if (!me?.person) return;
    const leave = () => window.location.replace(path);
    window.addEventListener(SIGNED_OUT, leave);
    return () => window.removeEventListener(SIGNED_OUT, leave);
  }, [me, path]);

  if (error && !me) {
    return (
      <Door title="Can't reach Pots">
        <p className="muted">Check your connection, then try again.</p>
        <button className="btn pri block" onClick={retry}>
          Try again
        </button>
      </Door>
    );
  }
  if (!me?.person) return null;
  return <PersonContext.Provider value={me.person}>{children}</PersonContext.Provider>;
}
