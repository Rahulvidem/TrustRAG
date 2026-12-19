import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Document from "../models/Document.js";
import Message from "../models/Message.js";
import { config } from "../config/env.js";
import { getReadableDocumentFilter } from "../services/documentAccess.js";
import { askAiQuestion } from "../services/aiChatClient.js";
import { recordAuditEvent } from "../services/auditLog.js";

const maximumAuthorizedDocuments = 1000;
const maximumConversations = 100;
const maximumMessagesPerConversation = 200;

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function serializeConversation(conversation) {
  return {
    id: conversation._id.toString(),
    title: conversation.title,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  };
}

function serializeMessage(message) {
  return {
    id: message._id.toString(),
    role: message.role,
    content: message.content,
    citations: message.citations.map((citation, index) => ({
      id: `E${index + 1}`,
      documentId: citation.documentId.toString(),
      documentName: citation.documentName,
      pageNumber: citation.pageNumber,
      excerpt: citation.excerpt,
    })),
    evidenceStatus: message.evidenceStatus,
    createdAt: message.createdAt,
  };
}

export async function askQuestion(request, response) {
  const question = typeof request.body?.question === "string"
    ? request.body.question.replace(/\s+/g, " ").trim()
    : "";
  if (!question || question.length > 2000) {
    respondError(response, 400, "Question must contain between 1 and 2000 characters.");
    return;
  }

  const requestedConversationId = request.body?.conversationId;
  if (
    requestedConversationId !== undefined
    && requestedConversationId !== null
    && (
      typeof requestedConversationId !== "string"
      || !mongoose.isValidObjectId(requestedConversationId)
    )
  ) {
    respondError(response, 404, "Conversation not found.");
    return;
  }

  let conversation = null;
  if (requestedConversationId) {
    conversation = await Conversation.findOne({
      _id: requestedConversationId,
      userId: request.user.id,
      organizationId: request.organizationId,
    });
    if (!conversation) {
      respondError(response, 404, "Conversation not found.");
      return;
    }
  }

  if (Buffer.byteLength(config.aiServiceApiKey, "utf8") < 32) {
    respondError(
      response,
      503,
      "AI chat is not configured. Set a strong AI_SERVICE_API_KEY on the backend.",
    );
    return;
  }

  const documents = await Document.find({
    ...getReadableDocumentFilter(request.user),
    processingStatus: "processed",
  })
    .select("_id originalName")
    .limit(maximumAuthorizedDocuments + 1)
    .lean();

  if (documents.length > maximumAuthorizedDocuments) {
    respondError(
      response,
      413,
      "This search includes more than 1000 accessible documents. Narrow document access before asking.",
    );
    return;
  }

  let result;
  if (documents.length === 0) {
    result = {
      answer: "There are no processed documents you are authorized to search.",
      evidence: [],
      evidence_status: "no_evidence",
    };
  } else {
    const authorizedDocuments = documents.map((document) => ({
      id: document._id.toString(),
      name: document.originalName,
    }));
    result = await askAiQuestion({
      organizationId: request.organizationId,
      authorizedDocumentIds: authorizedDocuments.map((document) => document.id),
      question,
    });
  }

  if (typeof result.answer !== "string" || result.answer.length > 20000) {
    respondError(response, 502, "The AI chat service returned an invalid answer.");
    return;
  }

  const authorizedDocumentNames = new Map(
    documents.map((document) => [document._id.toString(), document.originalName]),
  );
  const citations = result.evidence.flatMap((evidence) => {
    const documentName = authorizedDocumentNames.get(evidence.document_id);
    if (!documentName) {
      return [];
    }

    return [{
      documentId: evidence.document_id,
      documentName,
      pageNumber: evidence.page_number,
      excerpt: evidence.text.slice(0, 2000),
    }];
  });

  const isNewConversation = !conversation;
  if (isNewConversation) {
    conversation = new Conversation({
      userId: request.user.id,
      organizationId: request.organizationId,
      title: question.slice(0, 200),
    });
  }

  await conversation.save();
  await Message.insertMany([
    {
      conversationId: conversation._id,
      role: "user",
      content: question,
    },
    {
      conversationId: conversation._id,
      role: "assistant",
      content: result.answer,
      citations,
      evidenceStatus: result.evidence_status,
    },
  ]);
  conversation.updatedAt = new Date();
  await conversation.save();
  await recordAuditEvent({
    organizationId: request.organizationId,
    userId: request.user.id,
    action: "chat.ask",
    resourceType: "conversation",
    resourceId: conversation._id,
  });

  response.status(200).json({
    success: true,
    data: {
      conversationId: conversation._id.toString(),
      answer: result.answer,
      citations: citations.map((citation, index) => ({
        ...citation,
        id: `E${index + 1}`,
      })),
      evidenceStatus: result.evidence_status,
    },
  });
}

export async function listConversations(request, response) {
  const conversations = await Conversation.find({
    organizationId: request.organizationId,
    userId: request.user.id,
  })
    .select("title createdAt updatedAt")
    .sort({ updatedAt: -1, _id: -1 })
    .limit(maximumConversations)
    .lean();

  response.status(200).json({
    success: true,
    data: { conversations: conversations.map(serializeConversation) },
  });
}

export async function getConversation(request, response) {
  if (!mongoose.isValidObjectId(request.params.id)) {
    respondError(response, 404, "Conversation not found.");
    return;
  }

  const conversation = await Conversation.findOne({
    _id: request.params.id,
    organizationId: request.organizationId,
    userId: request.user.id,
  }).select("title createdAt updatedAt").lean();
  if (!conversation) {
    respondError(response, 404, "Conversation not found.");
    return;
  }

  const [messages, messageCount] = await Promise.all([
    Message.find({ conversationId: conversation._id })
      .select("role content citations evidenceStatus createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(maximumMessagesPerConversation)
      .lean(),
    Message.countDocuments({ conversationId: conversation._id }),
  ]);

  response.status(200).json({
    success: true,
    data: {
      conversation: serializeConversation(conversation),
      messages: messages.reverse().map(serializeMessage),
      truncated: messageCount > maximumMessagesPerConversation,
    },
  });
}

export async function deleteConversation(request, response) {
  if (!mongoose.isValidObjectId(request.params.id)) {
    respondError(response, 404, "Conversation not found.");
    return;
  }

  const conversation = await Conversation.findOneAndDelete({
    _id: request.params.id,
    organizationId: request.organizationId,
    userId: request.user.id,
  }).select("_id").lean();
  if (!conversation) {
    respondError(response, 404, "Conversation not found.");
    return;
  }

  await Message.deleteMany({ conversationId: conversation._id });
  await recordAuditEvent({
    organizationId: request.organizationId,
    userId: request.user.id,
    action: "conversation.delete",
    resourceType: "conversation",
    resourceId: conversation._id,
  });

  response.status(200).json({
    success: true,
    data: { message: "Conversation deleted." },
  });
}

export { maximumConversations, maximumMessagesPerConversation };
