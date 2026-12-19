import { useEffect, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { fetchStatus } from "./api/labelling";
import { useLiveRefresh } from "./hooks/useLiveRefresh";
import { fetchAccounts, timeAgo, type Account as BankAccount } from "./api/pots";
import Join from "./auth/Join";
import { Gate, usePerson } from "./auth/Session";
import SignIn from "./auth/SignIn";
import PhoneSignIn from "./auth/PhoneSignIn";
import YourData from "./auth/YourData";
import Account from "./pages/Account";
import Budgeting from "./pages/Budgeting";
import Dashboard from "./pages/Dashboard";
import LiveSetup from "./pages/pots/LiveSetup";
import PotDetail from "./pages/pots/PotDetail";
import PotsHome from "./pages/pots/PotsHome";
import ToReview, { LABELS_CHANGED } from "./pages/pots/ToReview";
import Owner from "./pages/Owner";
import Labelling from "./pages/Labelling";
import Settings from "./pages/Settings";
import Transactions from "./pages/Transactions";
import Upload from "./pages/Upload";
import Welcome from "./pages/Welcome";
import { UpdateBar } from "./pwa/UpdateBar";
import { Icon, type IconName } from "./ui/Icon";
import { Mark } from "./ui/marks";

const navGroups: { label: string; items: { to: string; label: string; icon: IconName }[] }[] = [
  {
    label: "Live pots",
    items: [
      { to: "/pots", label: "Pots", icon: "pots" },
      { to: "/to-review", label: "To review", icon: "review" },
      { to: "/live-setup", label: "Setup & accounts", icon: "setup" },
    ],
  },
  {
    label: "History",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: "dashboard" },
      { to: "/upload", label: "Upload", icon: "upload" },
      { to: "/transactions", label: "Transactions", icon: "transactions" },
      { to: "/budgeting", label: "Budgeting", icon: "budgeting" },
      { to: "/labelling", label: "Labelling", icon: "labelling" },
      { to: "/settings", label: "Settings", icon: "settings" },
      { to: "/account", label: "Account", icon: "person" },
    ],
  },
];

/** Only for the person who runs this Pots. The server refuses everyone else. */
const ownerItem = { to: "/owner", label: "People and invites", icon: "key" } as const;

/** How many payments wait in To review, kept fresh as you label things. */
function useToReviewCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  const [changed, setChanged] = useState(0);
  const location = useLocation();
  // A payment or tap from the phone or a bank sync changes the count too.
  useLiveRefresh(() => setChanged((n) => n + 1));
  useEffect(() => {
    let stale = false;
    const load = () =>
      fetchStatus()
        .then((s) => !stale && setCount(s.live ? s.to_review : null))
        .catch(() => !stale && setCount(null));
    load();
    window.addEventListener(LABELS_CHANGED, load);
    return () => {
      stale = true;
      window.removeEventListener(LABELS_CHANGED, load);
    };
  }, [location.pathname, changed]);
  return count;
}

/** "Chase synced 4 min ago": the most recently synced account. */
function useSyncNote(): string | null {
  const [accounts, setAccounts] = useState<BankAccount[] | null>(null);
  const location = useLocation();
  useEffect(() => {
    let stale = false;
    fetchAccounts()
      .then((a) => !stale && setAccounts(a))
      .catch(() => !stale && setAccounts(null));
    return () => {
      stale = true;
    };
  }, [location.pathname]);
  if (!accounts || accounts.length === 0) return null;
  const latest = [...accounts].sort((a, b) => (b.last_synced_at ?? "").localeCompare(a.last_synced_at ?? ""))[0];
  return `${latest.institution || latest.name} synced ${timeAgo(latest.last_synced_at)}`;
}

function NavItems({ toReview, onPick }: { toReview: number | null; onPick?: () => void }) {
  const { is_owner } = usePerson();
  return (
    <>
      {navGroups.map((group, i) => (
        <div key={group.label}>
          <div className="grp">{group.label}</div>
          {(is_owner && i === navGroups.length - 1 ? [...group.items, ownerItem] : group.items).map((item) => (
            <NavLink key={item.to} to={item.to} onClick={onPick} className={({ isActive }) => `nav-a ${isActive ? "on" : ""}`}>
              <Icon name={item.icon} />
              {item.label}
              {item.to === "/to-review" && toReview ? (
                <b className="badge" aria-label={`${toReview} waiting`}>
                  {toReview}
                </b>
              ) : null}
            </NavLink>
          ))}
        </div>
      ))}
    </>
  );
}

/** Sign Up, Sign in and the privacy notice are open to anyone; the rest is behind the gate. */
export default function App() {
  return (
    <>
      <UpdateBar />
      <Routes>
        <Route path="/join" element={<Join />} />
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="/your-data" element={<YourData />} />
        <Route
          path="/phone-sign-in"
          element={
            <Gate>
              <PhoneSignIn />
            </Gate>
          }
        />
        <Route
          path="*"
          element={
            <Gate>
              <Shell />
            </Gate>
          }
        />
      </Routes>
    </>
  );
}

function Shell() {
  const toReview = useToReviewCount();
  const syncNote = useSyncNote();
  const { is_owner } = usePerson();
  const [menu, setMenu] = useState(false);
  const location = useLocation();
  useEffect(() => setMenu(false), [location.pathname]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  return (
    <div className="app">
      <nav className="side" aria-label="Main">
        <Link to="/pots" className="wm">
          <Mark />
          <span>Pots</span>
        </Link>
        <NavItems toReview={toReview} />
        {syncNote && <div className="foot">{syncNote}</div>}
      </nav>

      <div className="abar">
        <Link to="/pots" className="wm">
          <Mark size={26} />
          <span>Pots</span>
        </Link>
        <span className="grow" />
        <Link to="/to-review" className="tb" aria-label={`To review${toReview ? `, ${toReview}` : ""}`}>
          <Icon name="review" />
          {toReview ? <b className="badge">{toReview}</b> : null}
        </Link>
        <button className="tb" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(true)}>
          <Icon name="menu" />
        </button>
      </div>
      <div className="menu" hidden={!menu} role="dialog" aria-modal="true" aria-label="Menu">
        <div className="menu-head">
          <Link to="/pots" className="wm">
            <Mark size={26} />
            <span>Pots</span>
          </Link>
          <span className="grow" />
          <button className="close" aria-label="Close menu" onClick={() => setMenu(false)}>
            <Icon name="x" />
          </button>
        </div>
        <nav aria-label="Main">
          <NavItems toReview={toReview} onPick={() => setMenu(false)} />
        </nav>
        {syncNote && <div className="foot">{syncNote}</div>}
      </div>

      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to="/pots" replace />} />
          <Route path="/pots" element={<PotsHome />} />
          <Route path="/pots/:potId" element={<PotDetail />} />
          <Route path="/to-review" element={<ToReview />} />
          <Route path="/to-sort" element={<Navigate to="/to-review" replace />} />
          <Route path="/live-setup" element={<LiveSetup />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/transactions" element={<Transactions />} />
          <Route path="/budgeting" element={<Budgeting />} />
          <Route path="/labelling" element={<Labelling />} />
          <Route path="/rules" element={<Navigate to="/labelling" replace />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/welcome" element={<Welcome />} />
          <Route path="/account" element={<Account />} />
          {is_owner && <Route path="/owner" element={<Owner />} />}
          <Route path="*" element={<Navigate to="/pots" replace />} />
        </Routes>
      </main>
    </div>
  );
}
