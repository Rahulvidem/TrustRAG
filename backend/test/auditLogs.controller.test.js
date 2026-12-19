import assert from "node:assert/strict";
import { test } from "node:test";
import { listAuditLogs } from "../src/controllers/auditLogs.controller.js";
import AuditLog from "../src/models/AuditLog.js";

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

test("audit history is organization-scoped and paginated without sensitive values", async () => {
  const originalFind = AuditLog.find;
  const originalCountDocuments = AuditLog.countDocuments;
  let capturedFilter;
  let capturedLimit;
  AuditLog.find = (filter) => {
    capturedFilter = filter;
    return {
      select() { return this; },
      populate() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit(limit) {
        capturedLimit = limit;
        return this;
      },
      async lean() {
        return [{
          _id: { toString: () => "log-a" },
          userId: { _id: { toString: () => "user-a" }, name: "Admin" },
          action: "user.create",
          resourceType: "user",
          resourceId: "user-b",
          outcome: "success",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        }];
      },
    };
  };
  AuditLog.countDocuments = async () => 1;

  const response = createResponse();
  try {
    await listAuditLogs({
      organizationId: "trusted-org",
      query: { page: "1", limit: "25" },
    }, response);
  } finally {
    AuditLog.find = originalFind;
    AuditLog.countDocuments = originalCountDocuments;
  }

  assert.deepEqual(capturedFilter, { organizationId: "trusted-org" });
  assert.equal(capturedLimit, 25);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.data.logs[0].user, {
    id: "user-a",
    name: "Admin",
  });
  assert.equal("password" in response.body.data.logs[0], false);
  assert.equal(response.body.data.pagination.total, 1);
});

test("audit history rejects invalid pagination", async () => {
  const response = createResponse();
  await listAuditLogs({
    organizationId: "trusted-org",
    query: { page: "0" },
  }, response);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.message, /positive integer/);
});
