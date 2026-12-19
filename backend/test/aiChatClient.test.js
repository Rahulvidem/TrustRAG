import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "../src/config/env.js";
import { askAiQuestion } from "../src/services/aiChatClient.js";

test("backend sends only its authenticated organization and authorized document scope", async () => {
  const originalConfig = {
    aiServiceApiKey: config.aiServiceApiKey,
    aiServiceUrl: config.aiServiceUrl,
  };
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  let captured;
  try {
    const result = await askAiQuestion(
      {
        organizationId: "trusted-org",
        authorizedDocumentIds: ["doc-a"],
        question: "What is the policy?",
      },
      {
        fetchImpl: async (url, options) => {
          captured = { url, options };
          return Response.json({
            answer: "The policy says 20 days [E1].",
            evidence: [{
              evidence_id: "E1",
              document_id: "doc-a",
              page_number: 2,
              chunk_index: 0,
              text: "20 days",
            }],
            evidence_status: "supported",
          });
        },
      },
    );

    assert.equal(captured.url, "http://127.0.0.1:8000/internal/v1/chat/ask");
    assert.equal(captured.options.headers["X-Internal-Service-Key"], "a".repeat(32));
    assert.deepEqual(JSON.parse(captured.options.body), {
      organization_id: "trusted-org",
      authorized_document_ids: ["doc-a"],
      question: "What is the policy?",
    });
    assert.equal(result.evidence[0].document_id, "doc-a");
  } finally {
    config.aiServiceApiKey = originalConfig.aiServiceApiKey;
    config.aiServiceUrl = originalConfig.aiServiceUrl;
  }
});

test("backend refuses a weak service key without sending a request", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "short";
  try {
    await assert.rejects(
      askAiQuestion(
        {
          organizationId: "org-a",
          authorizedDocumentIds: ["doc-a"],
          question: "Question?",
        },
        { fetchImpl: async () => assert.fail("No request should be sent.") },
      ),
      /at least 32 bytes/,
    );
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});

test("backend rejects malformed AI-service responses", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "a".repeat(32);
  try {
    await assert.rejects(
      askAiQuestion(
        {
          organizationId: "org-a",
          authorizedDocumentIds: ["doc-a"],
          question: "Question?",
        },
        { fetchImpl: async () => Response.json({ answer: "Missing evidence shape" }) },
      ),
      /invalid response/,
    );
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});

test("backend rejects AI evidence with invalid source metadata", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "a".repeat(32);
  try {
    await assert.rejects(
      askAiQuestion(
        {
          organizationId: "org-a",
          authorizedDocumentIds: ["doc-a"],
          question: "Question?",
        },
        {
          fetchImpl: async () => Response.json({
            answer: "Answer",
            evidence: [{
              evidence_id: "E1",
              document_id: "doc-a",
              page_number: 0,
              chunk_index: 0,
              text: "invalid page",
            }],
            evidence_status: "unverified",
          }),
        },
      ),
      /invalid response/,
    );
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});

test("backend rejects citations outside the authenticated document scope", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "a".repeat(32);
  try {
    await assert.rejects(
      askAiQuestion(
        {
          organizationId: "org-a",
          authorizedDocumentIds: ["doc-a"],
          question: "Question?",
        },
        {
          fetchImpl: async () => Response.json({
            answer: "Answer [E1].",
            evidence: [{
              evidence_id: "E1",
              document_id: "doc-other",
              page_number: 2,
              chunk_index: 0,
              text: "not authorized",
            }],
            evidence_status: "supported",
          }),
        },
      ),
      /invalid response/,
    );
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});

test("backend accepts a contradiction response only with authorized source evidence", async () => {
  const originalKey = config.aiServiceApiKey;
  config.aiServiceApiKey = "a".repeat(32);
  try {
    const result = await askAiQuestion(
      {
        organizationId: "org-a",
        authorizedDocumentIds: ["doc-a", "doc-b"],
        question: "How many leave days?",
      },
      {
        fetchImpl: async () => Response.json({
          answer: "Conflicting sources; answer withheld.",
          evidence: [
            {
              evidence_id: "E1",
              document_id: "doc-a",
              page_number: 2,
              chunk_index: 0,
              text: "20 leave days",
            },
            {
              evidence_id: "E2",
              document_id: "doc-b",
              page_number: 3,
              chunk_index: 1,
              text: "30 leave days",
            },
          ],
          evidence_status: "contradictory",
        }),
      },
    );

    assert.equal(result.evidence_status, "contradictory");
    assert.equal(result.evidence.length, 2);
  } finally {
    config.aiServiceApiKey = originalKey;
  }
});
