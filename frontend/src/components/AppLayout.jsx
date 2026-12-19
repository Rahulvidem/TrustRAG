import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/useAuth.js";
import { getApiError } from "../services/api.js";

const navigation = [
  {
    label: "WORKSPACE",
    items: [
      { to: "/", label: "Dashboard", icon: "grid", end: true },
      { to: "/assistant", label: "AI Assistant", icon: "spark" },
      { to: "/documents", label: "Documents", icon: "file" },
      { to: "/history", label: "Chat history", icon: "clock" },
    ],
  },
  {
    label: "ADMINISTRATION",
    items: [
      { to: "/users", label: "Users & roles", icon: "users", roles: ["super_admin", "organization_admin"] },
      { to: "/audit", label: "Audit logs", icon: "shield", roles: ["super_admin", "organization_admin"] },
      { to: "/settings", label: "Settings", icon: "settings" },
    ],
  },
];

const titles = {
  "/": ["Dashboard", "Your organization's knowledge at a glance"],
  "/assistant": ["AI Assistant", "Ask questions grounded in your documents"],
  "/documents": ["Documents", "Manage and process your knowledge sources"],
  "/history": ["Chat history", "Review your previous conversations"],
  "/users": ["Users & roles", "Manage access to your workspace"],
  "/audit": ["Audit logs", "Review security-relevant workspace activity"],
  "/settings": ["Settings", "Manage your profile and workspace preferences"],
};

function Icon({ name }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    spark: <><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" /><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z" /></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h8" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2Z" /></>,
  };

  return (
    <svg aria-hidden="true" className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [title, subtitle] = titles[location.pathname] || titles["/"];
  const visibleNavigation = navigation
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.roles || item.roles.includes(user?.role)),
    }))
    .filter((group) => group.items.length > 0);

  async function handleSignOut() {
    setSignOutError("");
    try {
      await signOut();
      navigate("/login", { replace: true });
    } catch (error) {
      setSignOutError(getApiError(error));
    }
  }

  return (
    <div className="app-shell">
      {menuOpen && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <NavLink className="brand" to="/" onClick={() => setMenuOpen(false)}>
          <span className="brand-mark">T</span>
          <span>Trust<span className="brand-accent">RAG</span></span>
        </NavLink>

        <div className="workspace-switcher">
          <span className="workspace-avatar">W</span>
          <span className="workspace-copy"><strong>Workspace</strong><small>Knowledge system</small></span>
          <span className="chevron">⌄</span>
        </div>

        {visibleNavigation.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="nav-heading">{group.label}</p>
            <nav aria-label={group.label}>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
                  onClick={() => setMenuOpen(false)}
                >
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>
          </div>
        ))}

        <div className="sidebar-bottom">
          <div className="secure-note"><span className="secure-dot" /> Secure workspace</div>
          <div className="account-link">
            <span className="account-avatar">{user?.name?.slice(0, 1).toUpperCase() || "U"}</span>
            <span><strong>{user?.name || "Signed in"}</strong><small>{user?.role?.replaceAll("_", " ") || "Account"}</small></span>
            <button type="button" className="signout-button" onClick={handleSignOut}>Sign out</button>
          </div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button className="menu-toggle" type="button" aria-label="Open navigation" onClick={() => setMenuOpen(true)}>
            <span /><span /><span />
          </button>
          <div className="breadcrumbs"><span>TrustRAG</span><span className="crumb-separator">/</span><strong>{title}</strong></div>
          <div className="topbar-actions">
            <span className="api-indicator"><i /> API integration ready</span>
            <button className="topbar-signin" type="button" onClick={handleSignOut}>Sign out</button>
          </div>
        </header>
        <main className="page-content">
          <div className="page-heading">
            <div><p className="eyebrow">KNOWLEDGE WORKSPACE</p><h1>{title}</h1><p className="page-subtitle">{subtitle}</p></div>
          </div>
          {signOutError && <div className="notice notice-error" role="alert">{signOutError}</div>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default AppLayout;
