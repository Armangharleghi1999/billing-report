import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { fetchStatus } from "./api/labelling";
import Budgeting from "./pages/Budgeting";
import Dashboard from "./pages/Dashboard";
import LiveSetup from "./pages/pots/LiveSetup";
import PotDetail from "./pages/pots/PotDetail";
import PotsHome from "./pages/pots/PotsHome";
import ToReview, { LABELS_CHANGED } from "./pages/pots/ToReview";
import Labelling from "./pages/Labelling";
import Settings from "./pages/Settings";
import Transactions from "./pages/Transactions";
import Upload from "./pages/Upload";

const navGroups = [
  {
    label: "Live pots",
    items: [
      { to: "/pots", label: "Pots" },
      { to: "/to-review", label: "To review" },
      { to: "/live-setup", label: "Setup & accounts" },
    ],
  },
  {
    label: "History",
    items: [
      { to: "/dashboard", label: "Dashboard" },
      { to: "/upload", label: "Upload" },
      { to: "/transactions", label: "Transactions" },
      { to: "/budgeting", label: "Budgeting" },
      { to: "/labelling", label: "Labelling" },
      { to: "/settings", label: "Settings" },
    ],
  },
];

/** How many payments wait in To review, kept fresh as you label things. */
function useToReviewCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  const location = useLocation();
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
  }, [location.pathname]);
  return count;
}

export default function App() {
  const toReview = useToReviewCount();
  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      {/* Sidebar */}
      <nav
        style={{
          width: 220,
          background: "var(--bg-card)",
          borderRight: "1px solid var(--border)",
          padding: "24px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          flexShrink: 0,
        }}
      >
        <h1
          style={{
            fontSize: 18,
            fontWeight: 700,
            marginBottom: 12,
            color: "var(--primary)",
          }}
        >
          Spending Visualiser
        </h1>
        {navGroups.map((group) => (
          <div key={group.label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div className="nav-group">{group.label}</div>
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                style={({ isActive }) => ({
                  display: "block",
                  padding: "10px 14px",
                  borderRadius: "var(--radius)",
                  color: isActive ? "#fff" : "var(--text-muted)",
                  background: isActive ? "var(--primary)" : "transparent",
                  fontWeight: isActive ? 600 : 400,
                  fontSize: 14,
                  transition: "all 0.15s",
                })}
              >
                {item.label}
                {item.to === "/to-review" && toReview ? (
                  <span className="nav-badge" aria-label={`${toReview} waiting`}>
                    {toReview}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {/* Main content */}
      <main style={{ flex: 1, padding: "32px 40px", overflowY: "auto" }}>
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
        </Routes>
      </main>
    </div>
  );
}
