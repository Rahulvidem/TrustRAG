import fs from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import Document from "../models/Document.js";
import { config } from "../config/env.js";
import { getReadableDocumentFilter } from "../services/documentAccess.js";
import {
  getStoredFilePath,
  inspectDocumentFile,
  removeUploadFiles,
} from "../services/documentStorage.js";
import {
  processStoredDocument,
  removeIndexedDocument,
} from "../services/aiDocumentProcessor.js";
import { recordAuditEvent } from "../services/auditLog.js";

const defaultPageSize = 20;
const maximumPageSize = 100;

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? defaultPageSize : Number(query.limit);
  const skip = (page - 1) * limit;

  if (
    !Number.isSafeInteger(page)
    || page < 1
    || !Number.isSafeInteger(limit)
    || limit < 1
    || limit > maximumPageSize
    || !Number.isSafeInteger(skip)
  ) {
    return null;
  }

  return { page, limit, skip };
}

function safeOriginalName(originalName) {
  return path.basename(originalName.replaceAll("\\", "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 255);
}

function serializeDocument(document, uploaderName) {
  const uploaderId = document.uploadedBy?._id || document.uploadedBy;
  return {
    id: document._id.toString(),
    originalName: document.originalName,
    fileType: document.fileType,
    fileSize: document.fileSize,
    processingStatus: document.processingStatus,
    processingError: document.processingError,
    uploadedBy: uploaderName
      ? { id: uploaderId?.toString(), name: uploaderName }
      : uploaderId?.toString(),
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

async function cleanupUpload(
  files,
  storageKeys,
  shouldRemoveRecords,
  documents = [],
) {
  if (shouldRemoveRecords && storageKeys.length > 0) {
    for (const document of documents) {
      if (document.processingStatus !== "uploaded") {
        await removeIndexedDocument({
          _id: document._id,
          organizationId: document.organizationId,
        });
      }
    }

    await Document.deleteMany({ storageKey: { $in: storageKeys } });
  }

  await removeUploadFiles(files);
}

export async function uploadDocuments(request, response) {
  const files = request.files || [];
  if (files.length === 0) {
    respondError(response, 400, "Choose at least one PDF or DOCX file to upload.");
    return;
  }

  const storageKeys = files.map((file) => file.filename);
  let metadataInsertAttempted = false;
  let createdDocuments = [];

  try {
    const inspectedFiles = await Promise.all(files.map(async (file) => ({
      file,
      ...(await inspectDocumentFile(file)),
    })));

    for (const { file } of inspectedFiles) {
      file.storagePath = getStoredFilePath(file.filename);
      await fs.rename(file.path, file.storagePath);
    }

    const documents = inspectedFiles.map(({ file, fileType }) => ({
      organizationId: request.organizationId,
      uploadedBy: request.user.id,
      originalName: safeOriginalName(file.originalname),
      storageKey: file.filename,
      fileType,
      fileSize: file.size,
      processingStatus: "uploaded",
      permissions: {
        userIds: [],
        roles: ["organization_admin", "employee"],
      },
    }));

    metadataInsertAttempted = true;
    createdDocuments = await Document.insertMany(documents, { ordered: true });

    if (!config.aiServiceApiKey) {
      for (const document of createdDocuments) {
        document.processingError = "AI_SERVICE_API_KEY is not configured; document is stored but not indexed.";
        await document.save();
      }
    } else if (Buffer.byteLength(config.aiServiceApiKey, "utf8") < 32) {
      for (const document of createdDocuments) {
        document.processingStatus = "failed";
        document.processingError = "AI_SERVICE_API_KEY must be at least 32 bytes.";
        await document.save();
      }
    } else {
      await Promise.all(createdDocuments.map(async (document) => {
        document.processingStatus = "processing";
        await document.save();

        try {
          await processStoredDocument(document);
          document.processingStatus = "processed";
          document.processingError = "";
        } catch (processingError) {
          document.processingStatus = "failed";
          document.processingError = processingError.message.slice(0, 1000);
          console.error(
            "Document processing failed.",
            processingError.status || processingError.name || "Error",
          );
        }

        await document.save();
      }));
    }

  } catch (error) {
    await cleanupUpload(
      files,
      storageKeys,
      metadataInsertAttempted,
      createdDocuments,
    );
    throw error;
  }

  await Promise.all(createdDocuments.map((document) => recordAuditEvent({
    organizationId: request.organizationId,
    userId: request.user.id,
    action: "document.upload",
    resourceType: "document",
    resourceId: document._id,
  })));

  response.status(201).json({
    success: true,
    data: {
      documents: createdDocuments.map((document) => serializeDocument(document, request.user.name)),
    },
  });
}

export async function listDocuments(request, response) {
  const pagination = parsePagination(request.query);
  if (!pagination) {
    respondError(response, 400, `Page must be a positive integer and limit must be between 1 and ${maximumPageSize}.`);
    return;
  }

  const filter = getReadableDocumentFilter(request.user);
  const [documents, total] = await Promise.all([
    Document.find(filter)
      .select("originalName fileType fileSize processingStatus processingError uploadedBy createdAt updatedAt")
      .populate("uploadedBy", "name")
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    Document.countDocuments(filter),
  ]);

  response.status(200).json({
    success: true,
    data: {
      documents: documents.map((document) => serializeDocument(document, document.uploadedBy?.name)),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        pages: Math.ceil(total / pagination.limit),
      },
    },
  });
}

export async function getDocument(request, response) {
  if (!mongoose.isValidObjectId(request.params.id)) {
    respondError(response, 404, "Document not found.");
    return;
  }

  const filter = {
    ...getReadableDocumentFilter(request.user),
    _id: request.params.id,
  };
  const document = await Document.findOne(filter)
    .select("originalName fileType fileSize processingStatus processingError uploadedBy createdAt updatedAt")
    .populate("uploadedBy", "name")
    .lean();

  if (!document) {
    respondError(response, 404, "Document not found.");
    return;
  }

  response.status(200).json({
    success: true,
    data: {
      document: serializeDocument(document, document.uploadedBy?.name),
    },
  });
}

export async function deleteDocument(request, response) {
  if (!mongoose.isValidObjectId(request.params.id)) {
    respondError(response, 404, "Document not found.");
    return;
  }

  const document = await Document.findOne({
    _id: request.params.id,
    organizationId: request.organizationId,
  }).select("_id storageKey processingStatus");

  if (!document) {
    respondError(response, 404, "Document not found.");
    return;
  }

  if (document.processingStatus === "processing") {
    respondError(response, 409, "Wait for document processing to finish before deleting it.");
    return;
  }

  if (document.processingStatus !== "uploaded") {
    await removeIndexedDocument({
      _id: document._id,
      organizationId: request.organizationId,
    });
  }

  const deleted = await Document.deleteOne({
    _id: document._id,
    organizationId: request.organizationId,
  });

  if (deleted.deletedCount !== 1) {
    respondError(response, 404, "Document not found.");
    return;
  }

  try {
    await fs.rm(getStoredFilePath(document.storageKey), { force: true });
  } catch (error) {
    console.error("Document record was deleted but private file cleanup failed.", error.code || error.name);
    respondError(response, 500, "Document metadata was deleted, but private file cleanup failed. Contact an administrator.");
    return;
  }

  await recordAuditEvent({
    organizationId: request.organizationId,
    userId: request.user.id,
    action: "document.delete",
    resourceType: "document",
    resourceId: document._id,
  });

  response.status(200).json({
    success: true,
    data: { message: "Document deleted." },
  });
}

export { cleanupUpload, parsePagination, safeOriginalName };
