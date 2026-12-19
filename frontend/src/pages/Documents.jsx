import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, EmptyState, LoadingState } from "../components/ApiState.jsx";
import { useAuth } from "../context/useAuth.js";
import api, { getApiError, getPayload } from "../services/api.js";

const pageSize = 20;
const maximumUploadBytes = 20 * 1024 * 1024;
const maximumUploadFiles = 10;

function fileSize(bytes) {
  if (typeof bytes !== "number") return "Size unavailable";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Documents() {
  const inputRef = useRef(null);
  const { user } = useAuth();
  const [documents, setDocuments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: pageSize, total: 0, pages: 0 });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/documents", { params: { page: pagination.page, limit: pageSize }, signal: controller.signal })
      .then((response) => {
        const payload = getPayload(response);
        setDocuments(Array.isArray(payload) ? payload : payload.documents ?? payload.items ?? []);
        setPagination(payload.pagination || { page: pagination.page, limit: pageSize, total: 0, pages: 0 });
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(getApiError(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload, pagination.page]);

  const visibleDocuments = useMemo(() => documents.filter((document) => {
    const name = document.originalName || document.name || "";
    const matchesSearch = name.toLowerCase().includes(search.toLowerCase());
    const status = String(document.processingStatus || "").toLowerCase();
    return matchesSearch && (statusFilter === "all" || status === statusFilter);
  }), [documents, search, statusFilter]);

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || uploading) return;
    if (files.length > maximumUploadFiles) {
      setError(`Upload at most ${maximumUploadFiles} files at a time.`);
      return;
    }
    const invalidFiles = files.filter((file) => !/\.(pdf|docx)$/i.test(file.name));
    if (invalidFiles.length) {
      setError(`Only PDF and DOCX files are supported. Unsupported: ${invalidFiles.map((file) => file.name).join(", ")}`);
      return;
    }
    const oversizedFile = files.find((file) => file.size > maximumUploadBytes);
    if (oversizedFile) {
      setError(`"${oversizedFile.name}" exceeds the 20 MB per-file limit.`);
      return;
    }

    setError("");
    setNotice("");
    setUploading(true);
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));

    try {
      await api.post("/documents/upload", formData);
      setNotice(`${files.length} file${files.length === 1 ? "" : "s"} uploaded. Processing status will update when the API reports it.`);
      setLoading(true);
      setPagination((current) => ({ ...current, page: 1 }));
      setReload((value) => value + 1);
    } catch (requestError) {
      setError(getApiError(requestError));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function deleteDocument(document) {
    const id = document.id || document._id;
    if (!id) {
      setError("This document is missing its server ID and cannot be deleted.");
      return;
    }
    if (!window.confirm(`Delete "${document.originalName || document.name || "this document"}"? This cannot be undone.`)) return;
    setError("");
    try {
      await api.delete(`/documents/${encodeURIComponent(id)}`);
      setNotice("Document deleted.");
      setLoading(true);
      setReload((value) => value + 1);
    } catch (requestError) {
      setError(getApiError(requestError));
    }
  }

  function refresh() {
    setError("");
    setLoading(true);
    setReload((value) => value + 1);
  }

  const canManageDocuments = user?.role === "organization_admin";

  return (
    <div className="page-stack">
      {canManageDocuments && (
        <section className="surface-card upload-card">
          <div className="section-title-row"><div><h2>Add documents</h2><p>PDF and DOCX files are privately stored on the server for processing.</p></div><span className="secure-label"><span className="secure-dot" /> Private storage</span></div>
          <div
            className={`drop-zone${dragging ? " is-dragging" : ""}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); uploadFiles(event.dataTransfer.files); }}
          >
            <span className="upload-icon" aria-hidden="true">↑</span>
            <strong>Drag files here, or <button className="inline-button" type="button" disabled={uploading} onClick={() => inputRef.current?.click()}>browse</button></strong>
            <span>PDF or DOCX · up to 20 MB each · 10 files per upload</span>
            <input ref={inputRef} className="visually-hidden" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple onChange={(event) => uploadFiles(event.target.files)} />
            {uploading && <span className="upload-progress"><span className="spinner" /> Uploading files…</span>}
          </div>
        </section>
      )}

      {(error || notice) && <div className={`notice ${error ? "notice-error" : "notice-success"}`} role={error ? "alert" : "status"}><span>{error || notice}</span>{error && <button className="text-button" type="button" onClick={() => setError("")}>Dismiss</button>}</div>}

      <section className="surface-card">
        <div className="section-title-row documents-heading"><div><h2>Knowledge base</h2><p>{loading ? "Loading documents…" : `${pagination.total} document${pagination.total === 1 ? "" : "s"}`}</p></div></div>
        <div className="toolbar">
          <label className="search-field"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search documents" aria-label="Search documents" /></label>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter by processing status">
            <option value="all">All statuses</option><option value="uploaded">Uploaded</option><option value="processing">Processing</option><option value="processed">Processed</option><option value="failed">Failed</option>
          </select>
          <button className="button button-secondary" type="button" onClick={refresh} disabled={loading}>Refresh</button>
        </div>

        {error && !documents.length ? <ApiError message={error} onRetry={refresh} /> : loading ? <LoadingState label="Loading documents..." /> : visibleDocuments.length === 0 ? (
          <EmptyState title={documents.length ? "No matching documents" : "Your knowledge base is empty"} description={documents.length ? "Try another search or status filter." : "Upload a PDF or DOCX above. Files will appear here after the API accepts them."} icon="▤" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>DOCUMENT</th><th>SIZE</th><th>ADDED</th><th>STATUS</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>
                {visibleDocuments.map((document) => {
                  const name = document.originalName || document.name || "Untitled document";
                  const status = document.processingStatus || "Unknown";
                  return (
                    <tr key={document.id || document._id || name}>
                      <td><span className="document-cell"><span className={`file-badge ${name.toLowerCase().endsWith(".pdf") ? "pdf-badge" : ""}`}>{name.toLowerCase().endsWith(".pdf") ? "PDF" : "DOC"}</span><span className="row-main"><strong>{name}</strong><small>{document.uploadedBy?.name || document.uploaderName || "—"}</small></span></span></td>
                      <td>{fileSize(document.fileSize)}</td>
                      <td>{document.createdAt ? new Date(document.createdAt).toLocaleDateString() : "—"}</td>
                      <td><span className={`status-pill status-${String(status).toLowerCase()}`}>{status}</span>{document.processingError && <small className="table-error">{document.processingError}</small>}</td>
                      <td>{canManageDocuments && <button className="icon-button danger-icon" type="button" aria-label={`Delete ${name}`} onClick={() => deleteDocument(document)}>×</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pagination.pages > 1 && <div className="pagination-controls"><span>Page {pagination.page} of {pagination.pages}</span><div><button className="button button-secondary" type="button" disabled={loading || pagination.page <= 1} onClick={() => setPagination((current) => ({ ...current, page: current.page - 1 }))}>Previous</button><button className="button button-secondary" type="button" disabled={loading || pagination.page >= pagination.pages} onClick={() => setPagination((current) => ({ ...current, page: current.page + 1 }))}>Next</button></div></div>}
      </section>
    </div>
  );
}

export default Documents;
