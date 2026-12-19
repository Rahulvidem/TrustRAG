import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "../src/config/env.js";
import {
  cleanupUpload,
  deleteDocument,
} from "../src/controllers/documents.controller.js";
import Document from "../src/models/Document.js";

test("document deletion preserves metadata when vector cleanup is unavailable", async () => {
  const originalFindOne = Document.findOne;
  const originalDeleteOne = Document.deleteOne;
  const originalFetch = globalThis.fetch;
  const originalKey = config.aiServiceApiKey;
  const originalUrl = config.aiServiceUrl;
  let deleteCalls = 0;
  let requestedUrl;

  Document.findOne = () => ({
    select: async () => ({
      _id: "507f1f77bcf86cd799439011",
      storageKey: "private.pdf",
      processingStatus: "processed",
    }),
  });
  Document.deleteOne = async () => {
    deleteCalls += 1;
    return { deletedCount: 1 };
  };
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  globalThis.fetch = async (url) => {
    requestedUrl = url;
    return new Response(null, { status: 503 });
  };

  try {
    await assert.rejects(
      deleteDocument({
        params: { id: "507f1f77bcf86cd799439011" },
        organizationId: "507f1f77bcf86cd799439012",
        user: { id: "507f1f77bcf86cd799439013" },
      }, {}),
      (error) => error.status === 503,
    );

    assert.equal(
      requestedUrl,
      "http://127.0.0.1:8000/internal/v1/documents/delete",
    );
    assert.equal(deleteCalls, 0);
  } finally {
    Document.findOne = originalFindOne;
    Document.deleteOne = originalDeleteOne;
    globalThis.fetch = originalFetch;
    config.aiServiceApiKey = originalKey;
    config.aiServiceUrl = originalUrl;
  }
});

test("upload rollback removes indexed vectors before document metadata", async () => {
  const originalDeleteMany = Document.deleteMany;
  const originalFetch = globalThis.fetch;
  const originalKey = config.aiServiceApiKey;
  const originalUrl = config.aiServiceUrl;
  const cleanupOrder = [];

  Document.deleteMany = async () => {
    cleanupOrder.push("metadata");
  };
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  globalThis.fetch = async (url, options) => {
    cleanupOrder.push("vectors");
    assert.equal(
      url,
      "http://127.0.0.1:8000/internal/v1/documents/delete",
    );
    assert.deepEqual(JSON.parse(options.body), {
      organization_id: "507f1f77bcf86cd799439012",
      document_id: "507f1f77bcf86cd799439011",
    });
    return Response.json({
      document_id: "507f1f77bcf86cd799439011",
      removed: true,
    });
  };

  try {
    await cleanupUpload(
      [],
      ["private.pdf"],
      true,
      [{
        _id: "507f1f77bcf86cd799439011",
        organizationId: "507f1f77bcf86cd799439012",
        processingStatus: "processed",
      }],
    );

    assert.deepEqual(cleanupOrder, ["vectors", "metadata"]);
  } finally {
    Document.deleteMany = originalDeleteMany;
    globalThis.fetch = originalFetch;
    config.aiServiceApiKey = originalKey;
    config.aiServiceUrl = originalUrl;
  }
});

test("upload rollback retains metadata when vector cleanup fails", async () => {
  const originalDeleteMany = Document.deleteMany;
  const originalFetch = globalThis.fetch;
  const originalKey = config.aiServiceApiKey;
  const originalUrl = config.aiServiceUrl;
  let metadataDeleteCalls = 0;

  Document.deleteMany = async () => {
    metadataDeleteCalls += 1;
  };
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  globalThis.fetch = async () => new Response(null, { status: 503 });

  try {
    await assert.rejects(
      cleanupUpload(
        [],
        ["private.pdf"],
        true,
        [{
          _id: "507f1f77bcf86cd799439011",
          organizationId: "507f1f77bcf86cd799439012",
          processingStatus: "processed",
        }],
      ),
      (error) => error.status === 503,
    );

    assert.equal(metadataDeleteCalls, 0);
  } finally {
    Document.deleteMany = originalDeleteMany;
    globalThis.fetch = originalFetch;
    config.aiServiceApiKey = originalKey;
    config.aiServiceUrl = originalUrl;
  }
});
