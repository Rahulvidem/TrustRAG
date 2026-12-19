# Deployment and release (Phase 18)

This guide describes the production topology, configuration, and release gates for TrustRAG. It is provider-agnostic: no production hosting target, domain, DNS, or production credentials are configured in this repository, so writing this guide does not deploy the application.

## Render setup notes

Render is the selected target. The source is in the private GitHub repository `Rahulvidem/TrustRAG`, but this workspace has no root `render.yaml` Blueprint yet.

- Connect the GitHub repository to Render, then add a Render [Blueprint](https://render.com/docs/blueprint-spec.md) at the repository root when the service plan and domain are decided. Keep all secret values out of the Blueprint; enter them in Render's environment settings.
- Run the AI service as a Render [private service](https://render.com/docs/private-services) so only the backend can reach it. Bind it to the private interface and do not give it public ingress.
- Render filesystems are ephemeral by default. The current backend stores PDFs under `backend/storage`; preserving uploads across deploys requires a [persistent disk](https://render.com/docs/disks) mounted at that directory. Render documents persistent disks as a paid-service feature.
- Render's Free plan supports web services and static sites, but not private services. Free web services also spin down after inactivity and lose local files when they restart or redeploy. A Free-only deployment therefore cannot provide this guide's private-AI topology or durable uploads; do not expose the AI service publicly just to avoid paid services.
- The session cookie is `SameSite=Strict`. Keep frontend and API on the same origin or on HTTPS subdomains of one owned site with exact credentialed CORS settings; test sign-in in a real browser before launch.
- MongoDB, durable Qdrant, embedding/LLM endpoints, and production SMTP still need separate approved providers/configuration. Review Render's service plan and expected charges before applying a Blueprint.

## Production topology

- **Frontend:** build `frontend/dist` and serve it from an HTTPS static host. Configure SPA fallback to `index.html`. Vite's `/api` proxy is development-only; production must route `/api/*` to the backend through a same-site reverse proxy, or set `VITE_API_BASE_URL` at build time.
- **Backend:** run the Express service with a supported Node.js LTS release. It serves the authenticated API and owns document authorization, chat persistence, and private uploaded files.
- **AI service:** run FastAPI on a private service network. It must be reachable by the backend but must not have public ingress. Set `AI_SERVICE_ENV=production` to disable its interactive API documentation.
- **Database:** use a managed MongoDB replica set. Access-control updates use transactions, so a standalone MongoDB deployment is not a production substitute.
- **Vector store and model providers:** use private, authenticated Qdrant and approved OpenAI-compatible embedding and chat endpoints. Keep model and vector-store traffic off the public internet where possible.
- **SMTP:** use an approved production SMTP provider. Mailpit is local-only and does not deliver email externally.

## Production prerequisites

1. Select the hosting provider, configure DNS and TLS, and decide whether the frontend and API share one site. Same-site deployment is recommended: the session cookie is HTTP-only, `SameSite=Strict`, and secure when `NODE_ENV=production`.
2. Configure exact `CORS_ORIGIN` values and `FRONTEND_URL`. `FRONTEND_URL` is used to create password-reset links. Do not use wildcard origins with credentialed sessions.
3. Configure MongoDB with backups and transaction support. Verify registration, login, reset, audit writes, and concurrent administrator updates against the actual replica set.
4. Provide durable private storage for `backend/storage`. Uploaded source files are not stored in MongoDB or object storage. Start with one backend instance unless all instances share that persistent directory and the deployment also provides a shared rate-limit store.
5. Configure Qdrant persistence, authentication, and network access. The Qdrant collection dimension must match `EMBEDDING_DIMENSION`; changing embedding models or dimensions requires a deliberate re-index plan.
6. Configure an approved embedding endpoint and LLM. Hosted providers receive document text or retrieved excerpts and questions; confirm data-processing approval before sending organization content.
7. Configure production SMTP and verify delivery to a test mailbox, including reset-link expiry and one-time use.
8. Store all secrets in the hosting platform's secret manager. Never commit `.env` files or put secrets in `VITE_*` variables.

## Environment configuration

Use the checked-in templates as the variable-name source: `backend/.env.example` and `ai-service/.env.example`.

| Service | Required production settings |
| --- | --- |
| Backend | `NODE_ENV=production`, `PORT`, `MONGODB_URI`, a random `JWT_SECRET` of at least 32 bytes, exact `CORS_ORIGIN`, `FRONTEND_URL`, private `AI_SERVICE_URL`, and a strong `AI_SERVICE_API_KEY` shared only with the AI service. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and SMTP credentials when required by the provider. |
| AI service | `AI_SERVICE_ENV=production`, a private-reachable `AI_SERVICE_HOST`/`AI_SERVICE_PORT`, the same strong `AI_SERVICE_API_KEY`, `EMBEDDING_API_URL`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSION`, `QDRANT_URL`, `QDRANT_COLLECTION`, `LLM_API_URL`, and `LLM_MODEL`. Set provider API keys and `QDRANT_API_KEY` only when required. |
| Frontend | `VITE_API_BASE_URL` is optional for same-origin `/api` routing. It is embedded in the built JavaScript and is public; do not place secrets in it. |

For containers, bind the AI service to an interface reachable on the private service network (commonly `0.0.0.0` inside the container), then restrict ingress at the network layer. Do not expose Qdrant or the AI service directly to users.

The upload API accepts up to 10 files per request and 20 MiB per file. Configure reverse-proxy request limits for the maximum aggregate upload (about 200 MiB plus multipart overhead), or lower the application limits before deployment.

## Build and release checks

Run these checks from the repository root before each release:

```bash
set -e

cd backend
npm ci
npm test
npm audit

cd ../frontend
npm ci
npm run lint
npm run build
npm audit

cd ../ai-service
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
.venv/bin/pip check
.venv/bin/pip-audit
```

Install the AI service's production dependencies from `requirements.txt`; keep test and audit tools from `requirements-dev.txt` out of the production runtime where practical. Deploy the AI service and its private dependencies first, then the backend, then the frontend. Publish only the frontend build output, not source `.env` files or private storage.

## Post-deployment smoke test

- Confirm backend `/api/health` reports the database connected. Confirm AI-service `/health` responds; this is a liveness check, not proof that Qdrant, embeddings, or the LLM work.
- Register a disposable organization, sign in, and verify secure session cookies and logout.
- Request a password reset; verify delivery, expiry, one-time use, and that an old session is rejected after reset.
- As an administrator, upload a small valid PDF and confirm `processed`; ask a source-grounded question and inspect its citation. Upload a malformed `.pdf` and confirm rejection without a stored document.
- Verify an unsupported question is withheld, a prompt-injection fixture cannot override instructions, and conflicting numeric sources cause abstention.
- Verify an employee cannot access documents, conversations, dashboard counts, or audit events outside their authorized scope.
- Delete the disposable document and verify both its private file and organization-scoped Qdrant vectors are removed.
- Check dashboard/history and verify there are no unexpected browser errors. Remove only the disposable test organization and fixtures using the approved retention process.

## Operations, backup, and rollback

- Back up MongoDB, Qdrant, and the persistent `backend/storage` volume. Exercise a restore before production use; restoring only MongoDB does not restore source PDFs or vectors.
- Monitor service health, request failures, upload-processing failures, SMTP delivery, disk usage, and model-provider errors. Do not log passwords, reset tokens, API keys, or document contents.
- Record the exact frontend build and backend/AI service revisions for each release. Keep a known-good prior release and take database/vector/storage backups before changing models, embedding dimensions, or schemas.
- Roll back application artifacts together when an API contract changes. Restore data from the coordinated backup if a release has changed persisted state incompatibly.
- The current backend uses local private-file storage and the default in-memory rate limiter. Multi-instance deployment requires shared durable storage and a shared rate-limit store; those integrations are not provided here.

## Current release evidence and remaining gates

The current local verification is recorded in the root [README](./README.md). Local automated tests, dependency audits, browser flows, and local MongoDB/Qdrant/Ollama integrations pass. Production deployment is still gated on a selected provider/domain, production secrets, a replica-set database, real SMTP delivery, durable production storage, approved model/vector endpoints, and a representative private retrieval benchmark. Do not treat local test credentials, Mailpit, or local model endpoints as production configuration.
