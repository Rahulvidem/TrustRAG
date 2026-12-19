import assert from "node:assert/strict";
import request from "supertest";
import { test } from "node:test";
import app from "../src/app.js";
import {
  getDashboardActivity,
  getDashboardStats,
} from "../src/controllers/dashboard.controller.js";
import AuditLog from "../src/models/AuditLog.js";
import Document from "../src/models/Document.js";
import User from "../src/models/User.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("employee dashboard counts only documents and questions in the employee scope", async () => {
  const originalDocumentCount = Document.countDocuments;
  const originalAuditCount = AuditLog.countDocuments;
  const originalUserCount = User.countDocuments;
  const documentFilters = [];
  let questionFilter;
  let userCountCalls = 0;
  const counts = [3, 2, 1];

  Document.countDocuments = async (filter) => {
    documentFilters.push(filter);
    return counts.shift();
  };
  AuditLog.countDocuments = async (filter) => {
    questionFilter = filter;
    return 4;
  };
  User.countDocuments = async () => {
    userCountCalls += 1;
    return 8;
  };

  try {
    const response = createResponse();
    await getDashboardStats({
      organizationId: "org-a",
      user: { id: "user-a", organizationId: "org-a", role: "employee" },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.data, {
      totalDocuments: 3,
      processedDocuments: 2,
      failedDocuments: 1,
      totalQuestions: 4,
      totalUsers: null,
    });
    assert.deepEqual(documentFilters[0], {
      organizationId: "org-a",
      $or: [
        { uploadedBy: "user-a" },
        { "permissions.userIds": "user-a" },
        { "permissions.roles": "employee" },
      ],
    });
    assert.equal(documentFilters[1].processingStatus, "processed");
    assert.equal(documentFilters[2].processingStatus, "failed");
    assert.deepEqual(questionFilter, {
      organizationId: "org-a",
      action: "chat.ask",
      userId: "user-a",
    });
    assert.equal(userCountCalls, 0);
  } finally {
    Document.countDocuments = originalDocumentCount;
    AuditLog.countDocuments = originalAuditCount;
    User.countDocuments = originalUserCount;
  }
});

test("organization admin dashboard includes active member totals", async () => {
  const originalDocumentCount = Document.countDocuments;
  const originalAuditCount = AuditLog.countDocuments;
  const originalUserCount = User.countDocuments;
  let userFilter;

  Document.countDocuments = async () => 0;
  AuditLog.countDocuments = async () => 0;
  User.countDocuments = async (filter) => {
    userFilter = filter;
    return 5;
  };

  try {
    const response = createResponse();
    await getDashboardStats({
      organizationId: "org-a",
      user: { id: "admin-a", organizationId: "org-a", role: "organization_admin" },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.data.totalUsers, 5);
    assert.deepEqual(userFilter, {
      organizationId: "org-a",
      isActive: true,
    });
  } finally {
    Document.countDocuments = originalDocumentCount;
    AuditLog.countDocuments = originalAuditCount;
    User.countDocuments = originalUserCount;
  }
});

test("dashboard activity is organization-scoped and private to employees", async () => {
  const originalFind = AuditLog.find;
  let filter;
  let selectedFields;
  let requestedLimit;
  AuditLog.find = (query) => {
    filter = query;
    const result = {
      select(fields) {
        selectedFields = fields;
        return this;
      },
      populate() {
        return this;
      },
      sort() {
        return this;
      },
      limit(value) {
        requestedLimit = value;
        return this;
      },
      async lean() {
        return [{
          _id: "507f1f77bcf86cd799439011",
          action: "document.upload",
          userId: { name: "Member" },
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        }];
      },
    };
    return result;
  };

  try {
    const response = createResponse();
    await getDashboardActivity({
      organizationId: "org-a",
      user: { id: "user-a", role: "employee" },
      query: { limit: "5" },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(filter, { organizationId: "org-a", userId: "user-a" });
    assert.equal(selectedFields, "userId action createdAt");
    assert.equal(requestedLimit, 5);
    assert.deepEqual(response.body.data.activity[0], {
      id: "507f1f77bcf86cd799439011",
      action: "document.upload",
      userName: "Member",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
  } finally {
    AuditLog.find = originalFind;
  }
});

test("dashboard activity rejects out-of-range limits and requires authentication", async () => {
  const originalFind = AuditLog.find;
  let findCalled = false;
  AuditLog.find = () => {
    findCalled = true;
    return assert.fail("Invalid limits must be rejected before querying activity.");
  };

  try {
    const response = createResponse();
    await getDashboardActivity({
      organizationId: "org-a",
      user: { id: "admin-a", role: "organization_admin" },
      query: { limit: "11" },
    }, response);
    assert.equal(response.statusCode, 400);
    assert.equal(findCalled, false);

    const unauthorized = await request(app).get("/api/dashboard/stats");
    assert.equal(unauthorized.status, 401);
  } finally {
    AuditLog.find = originalFind;
  }
});
