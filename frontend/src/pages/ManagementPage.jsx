import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, EmptyState, LoadingState } from "../components/ApiState.jsx";
import { useAuth } from "../context/useAuth.js";
import api, { getApiError, getPayload } from "../services/api.js";

const pageConfig = {
  history: { title: "Your conversations", description: "Only conversations returned for your account are shown here.", endpoint: "/chat/conversations", listKey: "conversations" },
  users: { title: "Workspace members", description: "Manage workspace access and roles.", endpoint: "/users", listKey: "users" },
  audit: { title: "Recent events", description: "Events are loaded from the audit API; sensitive values should never be logged.", endpoint: "/audit-logs", listKey: "logs" },
};

function getList(payload, key) {
  if (Array.isArray(payload)) return payload;
  return payload?.[key] || payload?.items || [];
}

function requestPageData(type, signal) {
  if (type === "settings") {
    return api.get("/auth/me", { signal }).then((response) => ({
      profile: getPayload(response).user || getPayload(response),
    }));
  }
  const config = pageConfig[type];
  return api.get(config.endpoint, { signal }).then((response) => ({
    items: getList(getPayload(response), config.listKey),
  }));
}

function ManagementPage({ type }) {
  const [items, setItems] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [showAddUser, setShowAddUser] = useState(false);
  const [saving, setSaving] = useState(false);
  const { user: currentUser } = useAuth();
  const config = pageConfig[type];

  useEffect(() => {
    const controller = new AbortController();
    requestPageData(type, controller.signal)
      .then((result) => {
        if (type === "settings") setProfile(result.profile);
        else setItems(result.items);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(getApiError(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [type]);

  async function loadData() {
    try {
      const result = await requestPageData(type);
      if (type === "settings") setProfile(result.profile);
      else setItems(result.items);
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setLoading(false);
    }
  }

  function refresh() {
    setError("");
    setLoading(true);
    loadData();
  }

  async function createUser(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await api.post("/users", {
        name: formData.get("name"),
        email: formData.get("email"),
        password: formData.get("password"),
        role: formData.get("role"),
      });
      setNotice("Member created.");
      setShowAddUser(false);
      setLoading(true);
      loadData();
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function updateUser(user, changes) {
    const id = user.id || user._id;
    if (!id) return setError("This member is missing a server ID.");
    setError("");
    try {
      await api.patch(`/users/${encodeURIComponent(id)}`, changes);
      setItems((current) => current.map((item) => (item.id || item._id) === id ? { ...item, ...changes } : item));
      setNotice("Member updated.");
    } catch (requestError) {
      setError(getApiError(requestError));
    }
  }

  async function deleteConversation(conversation) {
    const id = conversation.id || conversation._id;
    if (!id) return setError("This conversation is missing its server ID.");
    setError("");
    try {
      await api.delete(`/chat/conversations/${encodeURIComponent(id)}`);
      setItems((current) => current.filter((item) => (item.id || item._id) !== id));
      setNotice("Conversation deleted.");
    } catch (requestError) {
      setError(getApiError(requestError));
    }
  }

  if (type === "settings") {
    return (
      <div className="page-stack">
        <section className="surface-card settings-card">
          <div className="section-title-row"><div><h2>Profile</h2><p>Personal account details returned by the authenticated API.</p></div></div>
          {error && <ApiError message={error} onRetry={refresh} />}
          {loading ? <LoadingState label="Loading profile..." /> : profile ? (
            <dl className="settings-list">
              <div><dt>Name</dt><dd>{profile.name || "—"}</dd></div>
              <div><dt>Email</dt><dd>{profile.email || "—"}</dd></div>
              <div><dt>Role</dt><dd>{profile.role || "—"}</dd></div>
              <div><dt>Organization</dt><dd>{profile.organization?.name || profile.organizationName || "—"}</dd></div>
            </dl>
          ) : !error && <EmptyState title="Profile unavailable" description="Sign in and connect the backend to load profile details." icon="◎" />}
        </section>
        <section className="surface-card settings-card">
          <div className="section-title-row"><div><h2>AI and security configuration</h2><p>Provider secrets must stay on the server and are not displayed here.</p></div></div>
          <div className="settings-info"><span className="secure-dot" /><span><strong>Managed securely on the server</strong><small>AI provider settings and security policies will be configurable through authorized backend APIs.</small></span></div>
        </section>
      </div>
    );
  }

  const filteredItems = items.filter((item) => {
    const searchText = type === "history"
      ? item.title || ""
      : type === "users"
        ? `${item.name || ""} ${item.email || ""} ${item.role || ""}`
        : `${item.action || ""} ${item.resourceType || ""} ${item.user?.name || item.userName || ""}`;
    return searchText.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div className="page-stack">
      <section className="surface-card">
        <div className="section-title-row"><div><h2>{config.title}</h2><p>{config.description}</p></div>{type === "users" && <button className="button button-primary" type="button" onClick={() => setShowAddUser(true)}>+ Add member</button>}</div>
        {error && <ApiError message={error} onRetry={refresh} />}
        {notice && <div className="notice notice-success" role="status">{notice}</div>}
        {type !== "audit" && <label className="search-field management-search"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${type === "users" ? "members" : "conversations"}`} aria-label={`Search ${type}`} /></label>}
        {loading ? <LoadingState /> : filteredItems.length === 0 ? <EmptyState title={type === "history" ? "No conversations yet" : type === "users" ? "No members found" : "No audit events"} description={error ? "Connect the backend to load live data." : "There is no matching server data to display."} icon={type === "history" ? "◷" : type === "users" ? "◎" : "⌕"} /> : (
          <div className="table-wrap">
            {type === "history" ? (
              <div className="conversation-table">
                {filteredItems.map((item) => {
                  const id = item.id || item._id;
                  return <div className="conversation-row" key={id}><span className="conversation-icon">◷</span><div className="row-main"><strong>{item.title || "New conversation"}</strong><small>{item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "Date unavailable"}</small></div><Link className="button button-secondary" to="/assistant" state={{ conversationId: id }}>Open</Link><button className="text-button danger-text" type="button" onClick={() => deleteConversation(item)}>Delete</button></div>;
                })}
              </div>
            ) : type === "users" ? (
              <table className="data-table"><thead><tr><th>NAME</th><th>EMAIL</th><th>ROLE</th><th>STATUS</th></tr></thead><tbody>
                {filteredItems.map((user) => {
                  const isCurrentUser = (user.id || user._id) === currentUser?.id;
                  return <tr key={user.id || user._id}><td><strong>{user.name || "—"}</strong></td><td>{user.email || "—"}</td><td><select className="role-select" value={user.role || "employee"} aria-label={`Role for ${user.name || user.email}`} disabled={isCurrentUser} onChange={(event) => updateUser(user, { role: event.target.value })}>{user.role === "super_admin" && <option value="super_admin">Super admin</option>}<option value="organization_admin">Organization admin</option><option value="employee">Employee</option></select></td><td><button className={`status-toggle ${user.isActive === false ? "inactive" : "active"}`} type="button" disabled={isCurrentUser} onClick={() => updateUser(user, { isActive: user.isActive === false })}>{user.isActive === false ? "Inactive" : "Active"}</button></td></tr>;
                })}
              </tbody></table>
            ) : (
              <table className="data-table"><thead><tr><th>EVENT</th><th>ACTOR</th><th>RESOURCE</th><th>OUTCOME</th><th>DATE</th></tr></thead><tbody>
                {filteredItems.map((item) => <tr key={item.id || item._id}><td><strong>{item.action || "—"}</strong></td><td>{item.user?.name || item.userName || "—"}</td><td>{item.resourceType || "—"}</td><td><span className={`status-pill status-${String(item.outcome || "unknown").toLowerCase()}`}>{item.outcome || "Unknown"}</span></td><td>{item.createdAt ? new Date(item.createdAt).toLocaleString() : "—"}</td></tr>)}
              </tbody></table>
            )}
          </div>
        )}
      </section>
      {showAddUser && <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setShowAddUser(false); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="add-user-title"><div className="section-title-row"><div><h2 id="add-user-title">Add workspace member</h2><p>Share the initial password with the member using a secure channel.</p></div><button className="icon-button" type="button" aria-label="Close" onClick={() => setShowAddUser(false)}>×</button></div><form className="form-stack" onSubmit={createUser}><label>Full name<input name="name" required minLength={2} maxLength={120} autoComplete="name" /></label><label>Email address<input name="email" type="email" required autoComplete="email" /></label><label>Initial password<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" /><small className="field-hint">At least 12 characters. Members can reset it from the sign-in page.</small></label><label>Role<select name="role" defaultValue="employee"><option value="employee">Employee</option><option value="organization_admin">Organization admin</option></select></label><div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setShowAddUser(false)}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Adding…" : "Add member"}</button></div></form></section></div>}
    </div>
  );
}

export default ManagementPage;
