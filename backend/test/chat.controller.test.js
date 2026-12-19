import assert from "node:assert/strict";
import { test } from "node:test";
import { askQuestion } from "../src/controllers/chat.controller.js";
import { config } from "../src/config/env.js";
import AuditLog from "../src/models/AuditLog.js";
import Conversation from "../src/models/Conversation.js";
import Document from "../src/models/Document.js";
import Message from "../src/models/Message.js";

function createResponse() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function stubChatPersistence() {
  const originalSave = Conversation.prototype.save;
  const originalInsertMany = Message.insertMany;
  const originalAuditCreate = AuditLog.create;
  const insertedMessages = [];
  const auditEvents = [];
  Conversation.prototype.save = async function save() { return this; };
  Message.insertMany = async (messages) => {
    insertedMessages.push(...messages);
    return messages;
  };
  AuditLog.create = async (event) => {
    auditEvents.push(event);
    return event;
  };

  const restore = () => {
    Conversation.prototype.save = originalSave;
    Message.insertMany = originalInsertMany;
    AuditLog.create = originalAuditCreate;
  };
  restore.insertedMessages = insertedMessages;
  restore.auditEvents = auditEvents;
  return restore;
}

test("chat authorization query uses the authenticated organization and permissions", async () => {
  const originalFind = Document.find;
  const originalKey = config.aiServiceApiKey;
  const restorePersistence = stubChatPersistence();
  let capturedFilter;
  config.aiServiceApiKey = "a".repeat(32);
  Document.find = (filter) => {
    capturedFilter = filter;
    return {
      select() { return this; },
      limit() { return this; },
      async lean() { return []; },
    };
  };

  const response = createResponse();
  try {
    await askQuestion(
      {
        body: {
          question: "What is the policy?",
          organizationId: "attacker-org",
          authorizedDocumentIds: ["attacker-doc"],
        },
        organizationId: "trusted-org",
        user: {
          id: "user-a",
          organizationId: "trusted-org",
          role: "employee",
        },
      },
      response,
    );
  } finally {
    Document.find = originalFind;
    config.aiServiceApiKey = originalKey;
    restorePersistence();
  }

  assert.deepEqual(capturedFilter, {
    organizationId: "trusted-org",
    $or: [
      { uploadedBy: "user-a" },
      { "permissions.userIds": "user-a" },
      { "permissions.roles": "employee" },
    ],
    processingStatus: "processed",
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.evidenceStatus, "no_evidence");
});

test("chat sends trusted scope to AI and maps only authorized evidence to citations", async () => {
  const originalFind = Document.find;
  const originalKey = config.aiServiceApiKey;
  const originalUrl = config.aiServiceUrl;
  const originalFetch = globalThis.fetch;
  const restorePersistence = stubChatPersistence();
  const documentId = "507f1f77bcf86cd799439011";
  let capturedFilter;
  let capturedAiRequest;
  config.aiServiceApiKey = "a".repeat(32);
  config.aiServiceUrl = "http://127.0.0.1:8000";
  Document.find = (filter) => {
    capturedFilter = filter;
    return {
      select() { return this; },
      limit() { return this; },
      async lean() {
        return [{ _id: { toString: () => documentId }, originalName: "policy.pdf" }];
      },
    };
  };
  globalThis.fetch = async (url, options) => {
    capturedAiRequest = { url, options };
    return Response.json({
      answer: "The policy provides 20 days [E1].",
      evidence: [
        {
          evidence_id: "E1",
          document_id: documentId,
          page_number: 4,
          chunk_index: 0,
          text: "20 days of leave",
        },
      ],
      evidence_status: "supported",
    });
  };

  const response = createResponse();
  try {
    await askQuestion(
      {
        body: {
          question: "What is the policy?",
          organizationId: "attacker-org",
          authorizedDocumentIds: ["attacker-doc"],
        },
        organizationId: "trusted-org",
        user: {
          id: "user-a",
          organizationId: "trusted-org",
          role: "organization_admin",
        },
      },
      response,
    );
  } finally {
    Document.find = originalFind;
    config.aiServiceApiKey = originalKey;
    config.aiServiceUrl = originalUrl;
    globalThis.fetch = originalFetch;
    restorePersistence();
  }

  assert.equal(capturedFilter.organizationId, "trusted-org");
  assert.equal(capturedAiRequest.url, "http://127.0.0.1:8000/internal/v1/chat/ask");
  assert.deepEqual(JSON.parse(capturedAiRequest.options.body), {
    organization_id: "trusted-org",
    authorized_document_ids: [documentId],
    question: "What is the policy?",
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.body.data.conversationId, /^[a-f\d]{24}$/i);
  assert.deepEqual(restorePersistence.insertedMessages.map((message) => message.role), [
    "user",
    "assistant",
  ]);
  assert.equal(restorePersistence.auditEvents[0].action, "chat.ask");
  assert.deepEqual(response.body.data.citations, [{
    id: "E1",
    documentId,
    documentName: "policy.pdf",
    pageNumber: 4,
    excerpt: "20 days of leave",
  }]);
});
