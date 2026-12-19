import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deleteConversation,
  getConversation,
  listConversations,
} from "../src/controllers/chat.controller.js";
import Conversation from "../src/models/Conversation.js";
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

test("conversation history queries are restricted to the signed-in user and organization", async () => {
  const originalFindOne = Conversation.findOne;
  const originalFindOneAndDelete = Conversation.findOneAndDelete;
  let capturedReadFilter;
  let capturedDeleteFilter;
  Conversation.findOne = (filter) => {
    capturedReadFilter = filter;
    return { select() { return this; }, async lean() { return null; } };
  };
  Conversation.findOneAndDelete = (filter) => {
    capturedDeleteFilter = filter;
    return { select() { return this; }, async lean() { return null; } };
  };

  const readResponse = createResponse();
  const deleteResponse = createResponse();
  try {
    await getConversation({
      params: { id: "507f1f77bcf86cd799439011" },
      organizationId: "trusted-org",
      user: { id: "user-a" },
    }, readResponse);
    await deleteConversation({
      params: { id: "507f1f77bcf86cd799439011" },
      organizationId: "trusted-org",
      user: { id: "user-a" },
    }, deleteResponse);
  } finally {
    Conversation.findOne = originalFindOne;
    Conversation.findOneAndDelete = originalFindOneAndDelete;
  }

  const expectedFilter = {
    _id: "507f1f77bcf86cd799439011",
    organizationId: "trusted-org",
    userId: "user-a",
  };
  assert.deepEqual(capturedReadFilter, expectedFilter);
  assert.deepEqual(capturedDeleteFilter, expectedFilter);
  assert.equal(readResponse.statusCode, 404);
  assert.equal(deleteResponse.statusCode, 404);
});

test("conversation listing returns only the current user's conversations", async () => {
  const originalFind = Conversation.find;
  let capturedFilter;
  Conversation.find = (filter) => {
    capturedFilter = filter;
    return {
      select() { return this; },
      sort() { return this; },
      limit() { return this; },
      async lean() { return []; },
    };
  };
  const response = createResponse();
  try {
    await listConversations({
      organizationId: "trusted-org",
      user: { id: "user-a" },
    }, response);
  } finally {
    Conversation.find = originalFind;
  }

  assert.deepEqual(capturedFilter, {
    organizationId: "trusted-org",
    userId: "user-a",
  });
  assert.deepEqual(response.body.data.conversations, []);
});

test("conversation messages are serialized with citations and bounded history", async () => {
  const originalConversationFindOne = Conversation.findOne;
  const originalMessageFind = Message.find;
  const originalMessageCount = Message.countDocuments;
  const conversationId = "507f1f77bcf86cd799439011";
  let capturedConversationFilter;
  let capturedMessageFilter;
  Conversation.findOne = (filter) => {
    capturedConversationFilter = filter;
    return {
      select() {
        return this;
      },
      async lean() {
        return {
          _id: conversationId,
          title: "Policy question",
          createdAt: new Date("2026-01-01T00:00:00Z"),
          updatedAt: new Date("2026-01-01T00:01:00Z"),
        };
      },
    };
  };
  Message.find = (filter) => {
    capturedMessageFilter = filter;
    return {
      select() { return this; },
      sort() { return this; },
      limit() { return this; },
      async lean() {
        return [
          {
            _id: { toString: () => "message-b" },
            role: "assistant",
            content: "The policy allows leave [E1].",
            evidenceStatus: "supported",
            citations: [{
              documentId: { toString: () => "document-a" },
              documentName: "policy.pdf",
              pageNumber: 3,
              excerpt: "Employees receive paid leave.",
            }],
            createdAt: new Date("2026-01-01T00:02:00Z"),
          },
          {
            _id: { toString: () => "message-a" },
            role: "user",
            content: "What is the leave policy?",
            evidenceStatus: "unverified",
            citations: [],
            createdAt: new Date("2026-01-01T00:01:00Z"),
          },
        ];
      },
    };
  };
  Message.countDocuments = async () => 201;

  const response = createResponse();
  try {
    await getConversation({
      params: { id: conversationId },
      organizationId: "trusted-org",
      user: { id: "user-a" },
    }, response);
  } finally {
    Conversation.findOne = originalConversationFindOne;
    Message.find = originalMessageFind;
    Message.countDocuments = originalMessageCount;
  }

  assert.deepEqual(capturedConversationFilter, {
    _id: conversationId,
    organizationId: "trusted-org",
    userId: "user-a",
  });
  assert.deepEqual(capturedMessageFilter, { conversationId });
  assert.equal(response.body.data.truncated, true);
  assert.deepEqual(response.body.data.messages.map((message) => message.role), [
    "user",
    "assistant",
  ]);
  assert.equal(response.body.data.messages[1].citations[0].id, "E1");
  assert.equal(response.body.data.messages[1].citations[0].documentName, "policy.pdf");
});
