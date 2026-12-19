import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, EmptyState, LoadingState } from "../components/ApiState.jsx";
import api, { getApiError, getPayload } from "../services/api.js";

const metrics = [
  { key: "totalDocuments", label: "Total documents", icon: "▤", tone: "blue" },
  { key: "processedDocuments", label: "Processed", icon: "✓", tone: "green" },
  { key: "failedDocuments", label: "Processing failed", icon: "!", tone: "amber" },
  { key: "totalQuestions", label: "Questions asked", icon: "✳", tone: "violet" },
  { key: "totalUsers", label: "Workspace users", icon: "◎", tone: "cyan" },
];

function listFrom(payload, key) {
  if (Array.isArray(payload)) return payload;
  return payload?.[key] ?? payload?.items ?? [];
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

function Dashboard() {
  const [stats, setStats] = useState(null);
  const [activity, setActivity] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    Promise.allSettled([
      api.get("/dashboard/stats", { signal: controller.signal }),
      api.get("/dashboard/activity", { params: { limit: 5 }, signal: controller.signal }),
      api.get("/documents", { params: { limit: 5 }, signal: controller.signal }),
    ]).then(([statsResult, activityResult, documentsResult]) => {
      if (controller.signal.aborted) return;
      const nextErrors = {};

      if (statsResult.status === "fulfilled") {
        setStats(getPayload(statsResult.value));
      } else {
        nextErrors.stats = getApiError(statsResult.reason);
      }

      if (activityResult.status === "fulfilled") {
        setActivity(listFrom(getPayload(activityResult.value), "activity"));
      } else {
        nextErrors.activity = getApiError(activityResult.reason);
      }

      if (documentsResult.status === "fulfilled") {
        setDocuments(listFrom(getPayload(documentsResult.value), "documents").slice(0, 5));
      } else {
        nextErrors.documents = getApiError(documentsResult.reason);
      }

      setErrors(nextErrors);
      setLoading(false);
    });

    return () => controller.abort();
  }, [reload]);

  function refresh() {
    setErrors({});
    setLoading(true);
    setReload((value) => value + 1);
  }

  return (
    <div className="page-stack">
      {errors.stats && <ApiError message={errors.stats} onRetry={refresh} />}

      <section className="metrics-grid" aria-label="Workspace statistics">
        {metrics.map((metric) => (
          <article className="metric-card" key={metric.key}>
            <div className="metric-top"><span>{metric.label}</span><span className={`metric-icon ${metric.tone}`}>{metric.icon}</span></div>
            <strong className="metric-value">{loading ? "…" : stats?.[metric.key] ?? "—"}</strong>
            <span className="metric-caption">{stats ? "Live workspace data" : "Waiting for API data"}</span>
          </article>
        ))}
      </section>

      <section className="welcome-panel">
        <div className="welcome-copy">
          <p className="eyebrow">TRUSTED KNOWLEDGE, ONE QUESTION AWAY</p>
          <h2>Find answers grounded in your documents.</h2>
          <p>Ask a question and TrustRAG will use authorized workspace sources to help you find the evidence.</p>
          <Link className="button button-primary" to="/assistant">Open AI Assistant <span aria-hidden="true">→</span></Link>
        </div>
        <div className="welcome-visual" aria-hidden="true">
          <span className="visual-orbit orbit-one" /><span className="visual-orbit orbit-two" />
          <span className="visual-core">T</span><span className="visual-node node-one">▤</span><span className="visual-node node-two">✳</span><span className="visual-node node-three">✓</span>
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="surface-card">
          <div className="section-title-row"><div><h2>Recent documents</h2><p>Latest files added to your workspace</p></div><Link className="subtle-link" to="/documents">View all <span aria-hidden="true">→</span></Link></div>
          {errors.documents ? <ApiError message={errors.documents} /> : loading ? <LoadingState label="Loading documents..." /> : documents.length === 0 ? (
            <EmptyState title="No documents yet" description="Uploaded and processed documents will appear here." icon="▤" />
          ) : (
            <div className="compact-list">
              {documents.map((document) => (
                <div className="compact-row" key={document.id || document._id}>
                  <span className="file-badge">{String(document.fileType || document.originalName || "").toLowerCase().includes("pdf") ? "PDF" : "DOC"}</span>
                  <span className="row-main"><strong>{document.originalName || document.name || "Untitled document"}</strong><small>{formatDate(document.createdAt || document.uploadedAt)}</small></span>
                  <span className={`status-pill status-${String(document.processingStatus || "unknown").toLowerCase()}`}>{document.processingStatus || "Unknown"}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="surface-card">
          <div className="section-title-row"><div><h2>Recent activity</h2><p>Security and workspace events</p></div><Link className="subtle-link" to="/audit">Audit logs <span aria-hidden="true">→</span></Link></div>
          {errors.activity ? <ApiError message={errors.activity} /> : loading ? <LoadingState label="Loading activity..." /> : activity.length === 0 ? (
            <EmptyState title="No activity to show" description="Workspace activity will appear here when available." icon="◷" />
          ) : (
            <div className="activity-list">
              {activity.map((item, index) => (
                <div className="activity-row" key={item.id || item._id || `${item.action}-${index}`}>
                  <span className="activity-dot" />
                  <div><strong>{item.action || item.description || "Workspace event"}</strong><small>{item.userName || item.user?.name || "User"} · {formatDate(item.createdAt)}</small></div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default Dashboard;
