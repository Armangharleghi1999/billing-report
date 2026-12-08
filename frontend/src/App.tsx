import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import Budgeting from "./pages/Budgeting";
import Dashboard from "./pages/Dashboard";
import LiveSetup from "./pages/pots/LiveSetup";
import PotDetail from "./pages/pots/PotDetail";
import PotsHome from "./pages/pots/PotsHome";
import ToSort from "./pages/pots/ToSort";
import Rules from "./pages/Rules";
import Settings from "./pages/Settings";
import Transactions from "./pages/Transactions";
import Upload from "./pages/Upload";

const navGroups = [
  {
    label: "Live pots",
    items: [
      { to: "/pots", label: "Pots" },
      { to: "/to-sort", label: "To sort" },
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
      { to: "/rules", label: "Rules & Categories" },
      { to: "/settings", label: "Settings" },
    ],
  },
];

export default function App() {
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
          <Route path="/to-sort" element={<ToSort />} />
          <Route path="/live-setup" element={<LiveSetup />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/transactions" element={<Transactions />} />
          <Route path="/budgeting" element={<Budgeting />} />
          <Route path="/rules" element={<Rules />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>
    </div>
  );
}
