import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchOwnerNames } from "../api/account";
import { fetchTransactions } from "../api/client";
import { fetchPots, currentMonth } from "../api/pots";
import { usePerson } from "../auth/Session";
import { OwnerNamesForm } from "../components/setup/OwnerNames";
import { progressOf, progressWords, type Progress } from "../components/setup/steps";
import { deviceFrom, install, isInstalled, watchInstall } from "../pwa/install";
import { Icon } from "../ui/Icon";
import { Page } from "../ui/Page";

/** Getting started: four short steps after signing up. Nothing here is compulsory. */
export default function Welcome() {
  const person = usePerson();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pots, names, payments] = await Promise.all([fetchPots(currentMonth()), fetchOwnerNames(), fetchTransactions({ page: 1, page_size: 1 })]);
      setProgress(progressOf({ installed: isInstalled(), budgets: pots.pots.map((p) => p.budget), names: names.names, payments: payments.total }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <Page title="Getting started" sub={progress ? progressWords(progress) : `Hello, ${person.name}`}>
      <div className="steps">
        {error && <p className="err">{error}</p>}
        <Step n={1} title="Put Pots on your Home Screen" done={progress?.installed}>
          <InstallStep />
        </Step>
        <Step n={2} title="Set your budgets" done={progress?.budgets}>
          <p className="muted">You have five pots to start with. Say how much each one gets a month. You can rename them, add more and change which categories they hold.</p>
          <Link className="btn" to="/pots?edit=1">
            <Icon name="edit" />
            Set budgets
          </Link>
        </Step>
        <Step n={3} title="Add the names on your bank accounts" done={progress?.names}>
          <OwnerNamesForm onSaved={load} />
        </Step>
        <Step n={4} title="Add your payments" done={progress?.payments}>
          <p className="muted">{person.can_connect_bank ? "Connect your bank, or upload" : "Upload"} a PDF statement from Amex, Chase or Barclaycard. Pots labels each payment, and asks about the ones it isn't sure of in To review.</p>
          <div className="row-flex wrap">
            <Link className="btn" to="/upload">
              <Icon name="upload" />
              Upload a statement
            </Link>
            <Link className="btn ghost" to="/live-setup">
              {person.can_connect_bank ? "Connect your bank" : "Other ways to add payments"}
            </Link>
          </div>
        </Step>
        <Link className="btn pri" to="/pots">
          Go to your pots
        </Link>
      </div>
    </Page>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <section className={`panel step ${done ? "done" : ""}`} aria-labelledby={`step-${n}`}>
      <div className="step-n" aria-hidden="true">
        {done ? <Icon name="check" /> : n}
      </div>
      <div className="step-b">
        <h2 id={`step-${n}`}>
          {title}
          {done && <span className="sr-only">, done</span>}
        </h2>
        {children}
      </div>
    </section>
  );
}

function InstallStep() {
  const device = deviceFrom(navigator.userAgent, navigator.maxTouchPoints);
  const [can, setCan] = useState(false);
  useEffect(() => watchInstall(setCan), []);
  if (isInstalled()) return <p className="muted">You're using it now.</p>;
  return (
    <>
      <p className="muted">
        {device === "iphone" ? (
          <>
            In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. Open Pots from there and sign in once more with your passkey.
          </>
        ) : can ? (
          "It opens like an app, without the browser around it."
        ) : device === "android" ? (
          <>
            In Chrome, open the <b>⋮</b> menu and tap <b>Add to Home screen</b>.
          </>
        ) : (
          "On your phone, open Pots and sign in, then add it to the Home Screen from the browser's Share or ⋮ menu. In Chrome or Edge on a computer, use the install button in the address bar."
        )}
      </p>
      {can && (
        <button className="btn" onClick={() => install()}>
          <Icon name="phone" />
          Install Pots
        </button>
      )}
    </>
  );
}
