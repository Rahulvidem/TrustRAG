import assert from "node:assert/strict";
import { test } from "node:test";
import { AuditLog, Document, Message, Organization, User } from "../src/models/index.js";

async function getValidationError(document) {
  try {
    await document.validate();
    return undefined;
  } catch (error) {
    return error;
  }
}

test("user schema requires a password hash and keeps it out of normal queries", async () => {
  const user = new User({
    name: "Test User",
    email: "test@example.com",
    passwordHash: "hashed-password",
    role: "employee",
  });

  assert.equal(await getValidationError(user), undefined);
  assert.equal(User.schema.path("passwordHash").options.select, false);
  assert.equal(User.schema.path("sessionVersion").options.select, false);
  assert.equal(User.schema.path("passwordResetTokenHash").options.select, false);
  assert.equal(User.schema.path("passwordResetExpiresAt").options.select, false);
  assert.ok(User.schema.indexes().some(
    ([fields, options]) => fields.passwordResetTokenHash === 1 && options.sparse,
  ));
  assert.ok(User.schema.indexes().some(([fields, options]) => fields.email === 1 && options.unique));
});

test("document schema requires organization and private storage metadata", async () => {
  const missingScope = new Document({
    originalName: "policy.pdf",
    storageKey: "private/policy.pdf",
    fileType: "pdf",
    fileSize: 123,
  });

  const invalidType = new Document({
    organizationId: "507f1f77bcf86cd799439011",
    uploadedBy: "507f1f77bcf86cd799439012",
    originalName: "policy.txt",
    storageKey: "private/policy.txt",
    fileType: "txt",
    fileSize: 123,
  });

  const missingScopeError = await getValidationError(missingScope);
  const invalidTypeError = await getValidationError(invalidType);

  assert.ok(missingScopeError.errors.organizationId);
  assert.ok(missingScopeError.errors.uploadedBy);
  assert.ok(invalidTypeError.errors.fileType);
  assert.ok(Document.schema.indexes().some(([fields]) => fields.organizationId === 1 && fields.processingStatus === 1));
});

test("evidence and audit schemas restrict their enumerated states", async () => {
  const validEvidenceStatuses = [
    "supported",
    "unsupported",
    "contradictory",
    "no_evidence",
  ];
  const validMessages = validEvidenceStatuses.map((evidenceStatus) => new Message({
    conversationId: "507f1f77bcf86cd799439011",
    role: "assistant",
    content: `Answer with ${evidenceStatus} evidence status`,
    evidenceStatus,
  }));
  const message = new Message({
    conversationId: "507f1f77bcf86cd799439011",
    role: "system",
    content: "Unexpected role",
  });
  const auditLog = new AuditLog({
    organizationId: "507f1f77bcf86cd799439011",
    action: "read",
    resourceType: "document",
    outcome: "unknown",
  });
  const organization = new Organization({ name: "Example Org" });

  const messageError = await getValidationError(message);
  const auditError = await getValidationError(auditLog);

  assert.ok(messageError.errors.role);
  assert.ok(auditError.errors.outcome);
  assert.deepEqual(
    await Promise.all(validMessages.map(getValidationError)),
    validEvidenceStatuses.map(() => undefined),
  );
  assert.equal(await getValidationError(organization), undefined);
});
