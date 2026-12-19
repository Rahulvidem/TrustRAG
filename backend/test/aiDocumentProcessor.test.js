import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { config } from "../src/config/env.js";
import {
  processStoredDocument,
  removeIndexedDocument,
} from "../src/services/aiDocumentProcessor.js";

let storageDirectory;
let originalConfig;
const document = {
  _id: "507f1f77bcf86cd799439011",
  organizationId: "507f1f77bcf86cd799439012",
  storageKey: "private-document.pdf",
  originalName: "policy.pdf",
};

before(async () => {
  storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trustrag-ai-client-"));
  originalConfig = {
    aiServiceApiKey: config.aiServiceApiKey,
    aiServiceUrl: config.aiServiceUrl,
    storageDirectory: config.storageDirectory,
  };
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  config.storageDirectory = storageDirectory;
  await fs.writeFile(path.join(storageDirectory, document.storageKey), "%PDF-test");
});

after(async () => {
  config.aiServiceApiKey = originalConfig.aiServiceApiKey;
  config.aiServiceUrl = originalConfig.aiServiceUrl;
  config.storageDirectory = originalConfig.storageDirectory;
  await fs.rm(storageDirectory, { recursive: true, force: true });
});

test("backend sends stored document to extraction and indexes returned chunks", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/extract")) {
      assert.equal(options.headers["X-Internal-Service-Key"], "a".repeat(32));
      const file = options.body.get("file");
      assert.equal(file.name, "policy.pdf");
      assert.equal(await file.text(), "%PDF-test");
      return Response.json({
        page_count: 2,
        chunks: [{ chunk_index: 0, page_number: 2, text: "evidence" }],
      });
    }

    return Response.json({
      document_id: document._id,
      indexed_chunks: 1,
      collection: "trustrag_documents_v1",
    });
  };

  const result = await processStoredDocument(document, { fetchImpl });
  const indexingPayload = JSON.parse(calls[1].options.body);

  assert.equal(result.chunkCount, 1);
  assert.equal(result.pageCount, 2);
  assert.equal(calls.length, 2);
  assert.equal(indexingPayload.organization_id, document.organizationId);
  assert.equal(indexingPayload.document_id, document._id);
  assert.equal(indexingPayload.chunks[0].page_number, 2);
});

test("backend does not index when AI extraction fails", async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    return new Response("internal details", { status: 422 });
  };

  await assert.rejects(
    processStoredDocument(document, { fetchImpl }),
    /extraction service returned HTTP 422/,
  );
  assert.equal(callCount, 1);
});

test("backend refuses a weak internal key before reading or sending private files", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "short";
  try {
    await assert.rejects(
      processStoredDocument(document, {
        fetchImpl: async () => assert.fail("The AI service must not be called."),
      }),
      /AI_SERVICE_API_KEY is not configured/,
    );
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});

test("backend sends organization-scoped vector deletion to the internal AI endpoint", async () => {
  let call;
  await removeIndexedDocument(document, {
    fetchImpl: async (url, options) => {
      call = { url, options };
      return Response.json({ document_id: document._id, removed: true });
    },
  });

  assert.equal(
    call.url,
    "http://127.0.0.1:8000/internal/v1/documents/delete",
  );
  assert.equal(call.options.headers["X-Internal-Service-Key"], "a".repeat(32));
  assert.deepEqual(JSON.parse(call.options.body), {
    organization_id: document.organizationId,
    document_id: document._id,
  });
});

test("backend keeps document deletion fail-closed when vector cleanup fails", async () => {
  await assert.rejects(
    removeIndexedDocument(document, {
      fetchImpl: async () => new Response(null, { status: 503 }),
    }),
    (error) => error.status === 503
      && /document was not deleted/.test(error.message),
  );
});

test("backend requires an explicit vector-removal confirmation", async () => {
  await assert.rejects(
    removeIndexedDocument(document, {
      fetchImpl: async () => Response.json({ document_id: document._id }),
    }),
    (error) => error.status === 503
      && /did not confirm document vector removal/.test(error.message),
  );
});
