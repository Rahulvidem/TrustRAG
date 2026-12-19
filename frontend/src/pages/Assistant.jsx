import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api, { getApiError, getPayload } from "../services/api.js";

function Assistant() {
  const location = useLocation();
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [failedConversationId, setFailedConversationId] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const requestedConversationId = location.state?.conversationId;
  const evidenceStatusLabels = {
    no_evidence: "No evidence",
    supported: "Source-supported (rule-based)",
    unsupported: "Could not verify; answer withheld",
    contradictory: "Conflicting sources; answer withheld",
  };
  const loadingConversation = Boolean(
    requestedConversationId
    && conversationId !== requestedConversationId
    && failedConversationId !== requestedConversationId,
  );
  const requestedConversationLoaded = !requestedConversationId
    || conversationId === requestedConversationId;
  const visibleMessages = requestedConversationLoaded ? messages : [];
  const visibleHistoryTruncated = requestedConversationLoaded && historyTruncated;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/chat/conversations", { signal: controller.signal })
      .then((response) => {
        setConversations(getPayload(response).conversations || []);
        setHistoryError("");
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setHistoryError(getApiError(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingHistory(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!requestedConversationId) return undefined;
    const controller = new AbortController();
    api.get(`/chat/conversations/${encodeURIComponent(requestedConversationId)}`, {
      signal: controller.signal,
    })
      .then((response) => {
        const data = getPayload(response);
        setConversationId(data.conversation.id);
        setMessages(data.messages || []);
        setHistoryTruncated(Boolean(data.truncated));
        setFailedConversationId(null);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          setFailedConversationId(requestedConversationId);
          setError(getApiError(requestError));
        }
      });
    return () => controller.abort();
  }, [requestedConversationId]);

  async function submitQuestion(event) {
    event.preventDefault();
    const text = question.trim();
    if (!text || sending) return;
    setError("");
    setQuestion("");
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", content: text }]);
    setSending(true);
    try {
      const response = await api.post("/chat/ask", { question: text, conversationId });
      const answer = getPayload(response);
      setConversationId(answer.conversationId || conversationId);
      setMessages((current) => [...current, {
        id: crypto.randomUUID(),
        role: "assistant",
        content: answer.answer || answer.content || "The API returned no answer.",
        citations: answer.citations || [],
        evidenceStatus: answer.evidenceStatus,
      }]);
      try {
        const conversationsResponse = await api.get("/chat/conversations");
        setConversations(getPayload(conversationsResponse).conversations || []);
        setHistoryError("");
      } catch (historyRequestError) {
        setHistoryError(getApiError(historyRequestError));
      }
    } catch (requestError) {
      const message = getApiError(requestError);
      setError(message);
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: "assistant", content: message, isError: true }]);
    } finally {
      setSending(false);
    }
  }

  function startConversation() {
    navigate("/assistant", { replace: true, state: null });
    setConversationId(null);
    setMessages([]);
    setError("");
    setHistoryTruncated(false);
    setFailedConversationId(null);
  }

  function openConversation(id) {
    setError("");
    setFailedConversationId(null);
    navigate("/assistant", { state: { conversationId: id } });
  }

  return (
    <div className="assistant-layout">
      <aside className="assistant-history surface-card">
        <div className="section-title-row"><div><h2>Conversations</h2><p>Your recent questions</p></div><button className="icon-button" type="button" onClick={startConversation} aria-label="Start new conversation">+</button></div>
        {historyError && <p className="chat-inline-error" role="alert">{historyError}</p>}
        {loadingHistory ? <p className="muted small-copy">Loading conversations…</p> : conversations.length === 0 ? (
          <p className="muted small-copy">Your saved conversations will appear here.</p>
        ) : (
          <div className="conversation-list">
            {conversations.map((conversation) => (
              <button
                className={`conversation-item${conversation.id === conversationId ? " selected" : ""}`}
                key={conversation.id}
                type="button"
                onClick={() => openConversation(conversation.id)}
              >
                <span className="conversation-icon">◷</span>
                <span><strong>{conversation.title}</strong><small>{new Date(conversation.updatedAt).toLocaleString()}</small></span>
              </button>
            ))}
          </div>
        )}
      </aside>

      <section className="chat-panel surface-card">
        <div className="chat-heading"><div className="assistant-avatar">✳</div><div><h2>TrustRAG Assistant</h2><p>Answers should be grounded in authorized documents</p></div><span className="evidence-label"><span className="secure-dot" /> Evidence first</span></div>
        <div className="chat-content">
          {loadingConversation ? <p className="muted small-copy">Loading conversation…</p> : visibleMessages.length === 0 ? (
            <div className="chat-welcome"><div className="welcome-spark">✳</div><h2>What would you like to know?</h2><p>Ask a question about information in your organization's documents. Answers and sources will be provided by the connected API.</p><div className="suggestion-list"><span>Try asking about a policy</span><span>Find a process or procedure</span><span>Summarize a document</span></div></div>
          ) : (
            <div className="message-list">{visibleHistoryTruncated && <p className="muted small-copy">Showing the latest 200 messages in this conversation.</p>}{visibleMessages.map((message) => (
              <article className={`chat-message ${message.role}${message.isError ? " message-error" : ""}`} key={message.id}>
                <span className="message-avatar">{message.role === "user" ? "You" : "T"}</span>
                <div className="message-body"><span className="message-author">{message.role === "user" ? "You" : "TrustRAG"}</span><p>{message.content}</p>
                  {message.role === "assistant" && message.evidenceStatus && <span className={`evidence-status ${String(message.evidenceStatus).toLowerCase()}`}>{evidenceStatusLabels[message.evidenceStatus] || message.evidenceStatus}</span>}
                  {message.citations?.length > 0 && <div className="citation-list"><strong>Sources</strong>{message.citations.map((citation, index) => <div className="citation" key={citation.id || `${citation.documentId}-${index}`}><span className="file-badge">{citation.documentName || citation.originalName || "DOC"}</span><span>{citation.pageNumber ? `Page ${citation.pageNumber}` : "Page unavailable"}{citation.excerpt && <small>{citation.excerpt}</small>}</span></div>)}</div>}
                </div>
              </article>
            ))}{sending && <div className="thinking-row"><span className="spinner" /> Searching authorized sources…</div>}<div ref={endRef} /></div>
          )}
        </div>
        {error && <div className="chat-inline-error" role="alert">{error}</div>}
        <form className="chat-composer" onSubmit={submitQuestion}>
          <label className="visually-hidden" htmlFor="question">Ask your question</label>
          <textarea id="question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question about your documents…" rows={1} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
          <button className="send-button" type="submit" disabled={!question.trim() || sending} aria-label="Send question">↑</button>
          <small>TrustRAG can make mistakes. Check cited sources for important decisions.</small>
        </form>
      </section>
    </div>
  );
}

export default Assistant;
