# TrustRAG

TrustRAG is a secure, evidence-grounded enterprise knowledge system with a React workspace, Express API, FastAPI RAG service, MongoDB persistence, and authenticated access controls.

## Current status

- Frontend routes and responsive UI are in place for the dashboard, documents, assistant, chat history, users, audit logs, settings, and account forms.
- Frontend data views use the API and show loading, empty, and error states. They do not use fabricated dashboard or document data.
- The Express API provides health checks, shared error handling, CORS, security headers, and request rate limiting.
- The dashboard uses organization-scoped API routes for live document/question/member statistics and recent activity; employees only receive their own activity and document-visible counts.
- MongoDB connection configuration and initial Mongoose models are present. Local end-to-end testing used MongoDB 7; production requires a configured replica-set database (for example, Atlas) with transaction support.
- Registration creates a new organization and its first organization-admin account. Client-submitted roles and organization IDs are ignored.
- Login uses a short-lived, HTTP-only, same-site session cookie. Protected APIs reload the active user and role from MongoDB; browser route guards are only a UI convenience, not server authorization.
- Forgot-password requests use a generic response to avoid account enumeration. Reset tokens are random, hashed at rest, expire after 30 minutes, can be used once, and invalidate existing sessions. SMTP settings are required to deliver reset links.
- Registration/login require `MONGODB_URI` and a strong `JWT_SECRET`. Until configured, authentication returns an explicit service-unavailable error.
- PDF/DOCX upload endpoints use private storage under `backend/storage` (not served by Express), verify file signatures/OOXML structure, enforce 20 MB per file and 10 files per request, and scope document queries to the authenticated organization and permissions.
- Organization administrators can upload/delete; employees can only list/read documents allowed by their organization and document permissions. Deletion removes the matching organization/document vectors before Mongo metadata or the private file; cleanup failures leave the document available for retry. Upload rollback follows the same ordering.
- A Python FastAPI AI-service foundation provides public liveness and shared-key-protected internal routes. Phase 8 adds bounded PDF/DOCX text extraction and overlapping text chunks; PDF page citations are preserved, while DOCX page numbers remain unknown rather than being guessed.
- Extraction accepts authenticated multipart requests at `/internal/v1/documents/extract`; it caps uploads at 20 MB, rejects encrypted/scanned-without-text PDFs, invalid DOCX archives, and excessive DOCX expansion.
- Phase 9 adds a configurable OpenAI-compatible embedding client and Qdrant indexing with organization/document/page payloads. Re-indexing replaces stale chunks for that document without touching another organization.
- Phase 10 adds an internal semantic + keyword retrieval endpoint with reciprocal-rank fusion. Searches require an organization and an explicit allowlist of authorized document IDs; the endpoint is protected by the AI-service key and is not exposed to the browser.
- Phase 11 adds an OpenAI-compatible LLM integration and `/api/chat/ask`. The Express backend derives accessible, processed document IDs from the authenticated user and organization before calling the protected AI service; the AI service retrieves evidence and asks the configured model to answer only from it.
- Phase 12 validates citation labels against retrieved chunks, checks organization/document IDs and page references, and applies a conservative 0.8 lexical-overlap check to each answer sentence. Unsupported claims cause the answer to be withheld. This rule-based check is a baseline—not a guarantee of factual correctness—and the UI labels supported answers as rule-based. Empty retrieval returns a no-evidence response without calling the LLM.
- Phase 13 strengthens abstention: each answer claim must be supported by one cited passage (not a blend of unrelated snippets), and conflicting numeric or negated claims in topically matching retrieved passages trigger a conflict response with the relevant sources.
- Phase 14 treats retrieved text as untrusted, detects common instruction-override, prompt-disclosure, and role-impersonation patterns, and removes suspicious passages before LLM generation. If all retrieved passages are suspicious, the service abstains. Detection is heuristic and does not replace authenticated document-level access controls.
- Phase 15 persists user-owned, organization-scoped chat conversations and citations; adds authenticated member listing, creation, role/status updates, and audit-log APIs; and records successful authentication, chat, user, and document-management events without logging passwords or question text. Initial member passwords must be shared through a separate secure channel. Role assignment cannot grant super-admin access, users cannot disable themselves, and the final active organization administrator cannot be removed.
- Phase 16 adds a repeatable retrieval-evaluation runner for a labeled JSONL benchmark. It reports Recall@K, Precision@K, MRR@K, and unauthorized-result counts, with optional quality thresholds. Scores require a representative dataset and configured services; no benchmark score is assumed or fabricated.
- Phase 17 completes regression and dependency checks and makes member access updates and their audit records transactional, serializing concurrent role/status changes per organization to preserve the last-active-administrator rule.
- The phase review also closed a data-retention gap: document deletion and upload rollback now remove Qdrant vectors using both organization and document IDs before deleting source metadata or files.
- When a strong `AI_SERVICE_API_KEY` is configured on the backend, accepted uploads call extraction then indexing and update processing status. Without a key, files remain `uploaded` with a clear explanation and are not sent to the AI service; a weak configured key marks processing as failed.
- The default embedding endpoint is local Ollama (`nomic-embed-text`); Qdrant defaults to local `http://127.0.0.1:6333`. Start/configure those services before expecting documents to reach `processed`. If you change to a hosted embedding provider, document text will be sent to that provider; use an organization-approved endpoint.
- The default LLM endpoint is local Ollama (`llama3.1`). A hosted LLM receives the question and retrieved document excerpts; use only an organization-approved endpoint.
- SMTP-backed password reset is implemented; local delivery was tested with Mailpit, while production delivery still requires valid SMTP configuration.
- Phase 18 deployment and release guidance is in [DEPLOYMENT.md](./DEPLOYMENT.md). No production hosting target or credentials are configured, so no production deployment is claimed.

## Phase tracker

The 18-phase implementation has been reviewed against the current code and automated checks. The checklist below distinguishes code/test coverage from external integrations that cannot be confirmed without local service credentials and representative data.

## Phase review checklist

| Phase | Scope reviewed | Result |
| --- | --- | --- |
| 1–3 | Frontend, API, database, and authentication foundations | [x] Code present; frontend build/lint and backend tests pass. Local MongoDB connectivity is verified; production Atlas is not. |
| 4–6 | MongoDB models, authentication/RBAC (including password reset), and private upload/storage | [x] Code and regression tests pass. Local MongoDB/Mailpit flows were tested; production replica-set and SMTP delivery are not verified. |
| 7 | AI-service foundation and internal authentication | [x] Protected API and service tests pass. |
| 8 | PDF/DOCX extraction and chunking | [x] AI-service tests pass; live provider integration is not required for extraction tests. |
| 9 | Embeddings, Qdrant indexing, and document deletion | [x] AI-service tests cover tenant-scoped indexing/deletion; local Qdrant/Ollama indexing was verified with a synthetic PDF. |
| 10 | Hybrid retrieval and authorization filters | [x] Automated retrieval tests pass; no production dataset score is claimed. |
| 11 | RAG chat and provider integration | [x] AI/backend regression tests and a local Ollama/Qdrant browser chat flow pass; hosted providers are not verified. |
| 12 | Citation and evidence validation | [x] Regression tests include PDF line-wrap handling; rule-based support checks are not a guarantee of factual correctness. |
| 13 | Contradiction detection and abstention | [x] Regression tests pass. |
| 14 | Prompt-injection handling | [x] AI-service tests pass; detection remains heuristic. |
| 15 | Conversations, user administration, and audit history | [x] Backend tests and local MongoDB conversation persistence pass. Replica-set transaction behavior still needs live verification. |
| 16 | Retrieval evaluation runner | [x] Metric/runner tests pass. Run against a private representative JSONL dataset before relying on a score. |
| 17 | Regression, dependency, and access-control hardening | [x] Backend/AI/frontend checks and dependency audits pass; concurrent Mongo transactions still need live replica-set verification. |
| 18 | Deployment and release documentation | [x] Provider-agnostic release guide and production gates documented in [DEPLOYMENT.md](./DEPLOYMENT.md); production deployment itself remains unconfigured. |

### Verification completed

- [x] Backend test suite: 60 tests pass.
- [x] Password-reset tests cover token hashing/expiry, account-enumeration response, one-time use, session invalidation, and SMTP message safety.
- [x] AI-service test suite: 82 tests pass; `pip check` and `pip-audit` pass.
- [x] Frontend production build and lint pass.
- [x] Local browser smoke test: registration, password reset, dashboard, PDF upload/index, cited RAG answers, unsupported-question abstention, chat-history reload, and malformed-PDF rejection.
- [x] The conflicting-threshold regression is covered by a focused test and verified through the authenticated chat API and browser UI; the prompt-injection marker was withheld and its suspicious source excluded.
- [x] Local mobile smoke test covered seven core routes without horizontal overflow or page errors.
- [x] Backend and frontend `npm audit` report no known vulnerabilities.
- [x] `pip-audit` reports no known AI-service dependency vulnerabilities.
- [x] Document deletion and upload rollback retain source metadata/files when scoped Qdrant cleanup fails.
- [x] Local Ollama embedding/chat and Qdrant were exercised end to end using a synthetic document.

### Still required before production

- [ ] Select the production host/domain, configure TLS/reverse proxy, and provision provider-managed secrets.
- [ ] Configure a production MongoDB replica set and verify persistence, audit writes, concurrent transactions, backup, and restore.
- [ ] Configure production SMTP and verify reset-link delivery/expiry with a test mailbox.
- [ ] Provision durable private document storage, Qdrant, and approved embedding/LLM endpoints; verify access controls and restore.
- [ ] Run retrieval evaluation with a representative private benchmark.
- [ ] Execute the post-deployment smoke test in [DEPLOYMENT.md](./DEPLOYMENT.md) after a hosting target is selected.

No secrets or database credentials are required in chat; set them only in your local ignored `backend/.env`.

## Local development

Use Node.js 20.19+ (or 22.12+) and npm.

### Backend

```bash
cd backend
npm install
cp .env.example .env
```

For local development only, MongoDB and Mailpit can run in loopback-bound Docker containers:

```bash
docker run -d --name trustrag-local-mongodb --restart unless-stopped \
  -p 127.0.0.1:27017:27017 \
  -v trustrag-local-mongo-data:/data/db \
  mongo:7.0 --bind_ip_all
docker run -d --name trustrag-local-mailpit --restart unless-stopped \
  -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 \
  axllent/mailpit:latest
```

Mailpit captures reset emails locally at `http://127.0.0.1:8025`; it does not deliver them externally. These unauthenticated containers are bound to loopback and must not be used as production services.

Set `MONGODB_URI` and `JWT_SECRET` in `backend/.env`. Generate a random secret locally, for example with `openssl rand -hex 32`. To deliver password-reset links, also set `FRONTEND_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`. Use the settings provided by your approved SMTP service; `SMTP_SECURE=true` is typically used with port 465, while port 587 typically uses `false` with STARTTLS. Never commit `.env` or share credentials in chat. The API can start without these values for health-check development, but authentication and database features will remain unavailable.

```bash
npm run dev
```

The API listens on `http://localhost:5050` by default. Check `http://localhost:5050/api/health`.

### AI service

```bash
cd ai-service
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade 'pip>=26.2,<27'
.venv/bin/python -m pip install -r requirements-dev.txt
cp .env.example .env
```

Set a locally generated random `AI_SERVICE_API_KEY` in `ai-service/.env` and the same value in `backend/.env` before using protected internal routes. The public liveness endpoint is `http://127.0.0.1:8000/health`; internal operations require the shared key in the `X-Internal-Service-Key` header.

Run Qdrant on loopback with persistent local storage:

```bash
docker run -d --name trustrag-local-qdrant --restart unless-stopped \
  -p 127.0.0.1:6333:6333 -p 127.0.0.1:6334:6334 \
  -v trustrag-local-qdrant-data:/qdrant/storage \
  qdrant/qdrant:latest
```

Ensure Ollama is running locally, then pull the default models with `ollama pull nomic-embed-text` and `ollama pull llama3.1`. Update `EMBEDDING_API_URL`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION`, `QDRANT_URL`, `LLM_API_URL`, and `LLM_MODEL` in the ignored `ai-service/.env` when using different services. Set `LLM_API_KEY` only when your configured provider requires it.

```bash
.venv/bin/python -m app.main
```

Run its tests with `.venv/bin/python -m pytest -q`.

The internal extraction endpoint is `POST /internal/v1/documents/extract` with a multipart `file` field. It returns extracted chunks and their source page number where available. DOCX does not reliably encode printed page numbers, so those are returned as `null`.

The authenticated frontend submits questions to `POST /api/chat/ask`. The backend—not the browser—determines the user's document access and sends that scope to the internal AI service. Conversations and citations are stored by the backend and can be reopened from chat history. Conversation lists and messages are limited to the authenticated user and organization.

### Retrieval evaluation

Create a **private** JSONL benchmark with one case per line. Each case must include a unique `case_id`, `organization_id`, `authorized_document_ids`, `question`, and at least one labeled `relevant_chunks` entry (`document_id` and `chunk_index`). Labels must reference chunks already indexed in Qdrant and within that case's authorized document list.

```json
{"case_id":"leave-policy-01","organization_id":"<org-id>","authorized_document_ids":["<doc-id>"],"question":"How many leave days are provided?","relevant_chunks":[{"document_id":"<doc-id>","chunk_index":4}]}
```

With the AI service, Qdrant, and embedding endpoint running, evaluate the real retrieval route:

```bash
.venv/bin/python -m app.evaluation.run \
  --dataset /secure/path/retrieval-benchmark.jsonl \
  --top-k 8 \
  --fail-under-recall 0.8 \
  --fail-under-mrr 0.7
```

The runner uses the `AI_SERVICE_API_KEY` from `ai-service/.env`, prints aggregate and per-case ranking metrics (not document excerpts), and exits nonzero if a threshold fails or any result falls outside the case's authorized document IDs. Questions and document IDs are sent to the configured AI-service endpoint; keep benchmark files private and use only an approved endpoint.

### Frontend

In another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` requests to the local backend. Set `VITE_API_BASE_URL` only when using a different API origin.

## Checks

```bash
cd backend && npm test
cd backend && npm audit
cd frontend && npm run build && npm run lint
cd frontend && npm audit
cd ai-service && .venv/bin/python -m pytest -q
cd ai-service && .venv/bin/pip-audit
```

Production password-reset delivery requires an approved SMTP provider; configure and verify it before release.
