import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { createUser, updateUser } from "../src/controllers/users.controller.js";
import AuditLog from "../src/models/AuditLog.js";
import Organization from "../src/models/Organization.js";
import User from "../src/models/User.js";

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

function createQuery(value) {
  return {
    session() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
}

function stubOrganizationTransaction() {
  const originalStartSession = mongoose.startSession;
  const originalOrganizationUpdate = Organization.updateOne;
  let organizationLock;
  const session = {
    async withTransaction(callback) {
      return callback();
    },
    async endSession() {},
  };
  mongoose.startSession = async () => session;
  Organization.updateOne = async (...args) => {
    organizationLock = args;
    return { matchedCount: 1 };
  };

  const restore = () => {
    mongoose.startSession = originalStartSession;
    Organization.updateOne = originalOrganizationUpdate;
  };
  restore.getOrganizationLock = () => organizationLock;
  return restore;
}

test("user creation hashes credentials and uses only the authenticated organization", async () => {
  const originalCreate = User.create;
  const originalAuditCreate = AuditLog.create;
  const restoreTransaction = stubOrganizationTransaction();
  let capturedUser;
  let capturedAudit;
  let createOptions;
  let auditOptions;
  User.create = async (users, options) => {
    capturedUser = users[0];
    createOptions = options;
    return [{
      _id: { toString: () => "507f1f77bcf86cd799439011" },
      ...users[0],
      isActive: true,
    }];
  };
  AuditLog.create = async (events, options) => {
    capturedAudit = events[0];
    auditOptions = options;
    return events;
  };

  const response = createResponse();
  try {
    await createUser({
      body: {
        name: " New Member ",
        email: "MEMBER@example.com",
        password: "a-strong-initial-password",
        role: "employee",
        organizationId: "attacker-org",
      },
      organizationId: "trusted-org",
      user: { id: "admin-a" },
    }, response);
  } finally {
    User.create = originalCreate;
    AuditLog.create = originalAuditCreate;
    restoreTransaction();
  }

  assert.equal(response.statusCode, 201);
  assert.equal(capturedUser.name, "New Member");
  assert.equal(capturedUser.email, "member@example.com");
  assert.equal(capturedUser.organizationId, "trusted-org");
  assert.notEqual(capturedUser.passwordHash, "a-strong-initial-password");
  assert.equal(response.body.data.user.passwordHash, undefined);
  assert.equal(capturedAudit.action, "user.create");
  assert.equal(capturedAudit.organizationId, "trusted-org");
  assert.equal(createOptions.session, auditOptions.session);
});

test("user creation refuses super-admin grants and short initial passwords", async () => {
  const response = createResponse();
  await createUser({
    body: {
      name: "Member",
      email: "member@example.com",
      password: "a-strong-initial-password",
      role: "super_admin",
    },
    organizationId: "trusted-org",
    user: { id: "admin-a" },
  }, response);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /employee or organization-admin/);

  const shortPasswordResponse = createResponse();
  await createUser({
    body: {
      name: "Member",
      email: "member@example.com",
      password: "short",
    },
    organizationId: "trusted-org",
    user: { id: "admin-a" },
  }, shortPasswordResponse);

  assert.equal(shortPasswordResponse.statusCode, 400);
  assert.match(shortPasswordResponse.body.message, /at least 12 characters/);
});

test("user updates are organization-scoped and protect the final active administrator", async () => {
  const originalFindOne = User.findOne;
  const originalCountDocuments = User.countDocuments;
  const originalAuditCreate = AuditLog.create;
  const restoreTransaction = stubOrganizationTransaction();
  const organizationAdmin = {
    _id: { toString: () => "507f1f77bcf86cd799439011" },
    role: "organization_admin",
    isActive: true,
    async save() {},
  };
  let capturedFilter;
  User.findOne = (filter) => {
    capturedFilter = filter;
    return createQuery(organizationAdmin);
  };
  User.countDocuments = () => createQuery(0);
  AuditLog.create = async (event) => event;

  const response = createResponse();
  try {
    await updateUser({
      params: { id: "507f1f77bcf86cd799439011" },
      body: { isActive: false },
      organizationId: "trusted-org",
      user: { id: "admin-b" },
    }, response);
  } finally {
    User.findOne = originalFindOne;
    User.countDocuments = originalCountDocuments;
    AuditLog.create = originalAuditCreate;
    restoreTransaction();
  }

  assert.deepEqual(capturedFilter, {
    _id: "507f1f77bcf86cd799439011",
    organizationId: "trusted-org",
  });
  assert.equal(response.statusCode, 409);
  assert.match(response.body.message, /at least one active administrator/);
  assert.equal(organizationAdmin.isActive, true);
  assert.deepEqual(restoreTransaction.getOrganizationLock().slice(0, 2), [
    { _id: "trusted-org" },
    { $inc: { accessControlVersion: 1 } },
  ]);
});

test("users cannot disable their own account", async () => {
  const originalFindOne = User.findOne;
  const restoreTransaction = stubOrganizationTransaction();
  User.findOne = () => createQuery({
    _id: { toString: () => "507f1f77bcf86cd799439011" },
    role: "organization_admin",
    isActive: true,
  });
  const response = createResponse();
  try {
    await updateUser({
      params: { id: "507f1f77bcf86cd799439011" },
      body: { isActive: false },
      organizationId: "trusted-org",
      user: { id: "507f1f77bcf86cd799439011" },
    }, response);
  } finally {
    User.findOne = originalFindOne;
    restoreTransaction();
  }

  assert.equal(response.statusCode, 409);
  assert.match(response.body.message, /cannot change or disable your own access/);
});

test("user access updates and their audit records share an organization transaction", async () => {
  const originalFindOne = User.findOne;
  const originalAuditCreate = AuditLog.create;
  const restoreTransaction = stubOrganizationTransaction();
  const targetUser = {
    _id: { toString: () => "507f1f77bcf86cd799439011" },
    name: "Member",
    email: "member@example.com",
    role: "employee",
    isActive: true,
    async save(options) {
      this.savedWithSession = options.session;
    },
  };
  let auditOptions;
  User.findOne = () => createQuery(targetUser);
  AuditLog.create = async (documents, options) => {
    auditOptions = options;
    return documents;
  };
  const response = createResponse();
  try {
    await updateUser({
      params: { id: "507f1f77bcf86cd799439011" },
      body: { role: "organization_admin" },
      organizationId: "trusted-org",
      user: { id: "admin-b", role: "organization_admin" },
    }, response);
  } finally {
    User.findOne = originalFindOne;
    AuditLog.create = originalAuditCreate;
    restoreTransaction();
  }

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.user.role, "organization_admin");
  assert.ok(targetUser.savedWithSession);
  assert.equal(auditOptions.session, targetUser.savedWithSession);
});

test("organization admins cannot change super-admin accounts", async () => {
  const originalFindOne = User.findOne;
  const restoreTransaction = stubOrganizationTransaction();
  User.findOne = () => createQuery({
    _id: { toString: () => "507f1f77bcf86cd799439011" },
    role: "super_admin",
    isActive: true,
  });
  const response = createResponse();
  try {
    await updateUser({
      params: { id: "507f1f77bcf86cd799439011" },
      body: { isActive: false },
      organizationId: "trusted-org",
      user: { id: "admin-a", role: "organization_admin" },
    }, response);
  } finally {
    User.findOne = originalFindOne;
    restoreTransaction();
  }

  assert.equal(response.statusCode, 403);
  assert.match(response.body.message, /Only a super administrator/);
});
