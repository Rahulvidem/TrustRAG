import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { test } from "node:test";
import { config } from "../src/config/env.js";
import {
  requestPasswordReset,
  resetPassword,
} from "../src/controllers/auth.controller.js";
import { requireAuthentication } from "../src/middleware/auth.js";
import User from "../src/models/User.js";
import {
  isPasswordResetEmailConfigured,
  sendPasswordResetEmail,
} from "../src/services/passwordResetEmail.js";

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

async function withConfig(values, callback) {
  const originalValues = Object.fromEntries(
    Object.keys(values).map((key) => [key, config[key]]),
  );
  Object.assign(config, values);
  try {
    await callback();
  } finally {
    Object.assign(config, originalValues);
  }
}

test("password-reset requests send only a short-lived hashed token and hide account existence", async () => {
  const originalFindOne = User.findOne;
  const user = {
    _id: "507f1f77bcf86cd799439011",
    email: "member@example.com",
    name: "Member",
    isActive: true,
    organizationId: null,
    async save() {},
  };
  let shouldFindUser = true;
  let emailPayload;
  let savedTokenHash;
  let savedExpiresAt;

  User.findOne = async () => {
    if (!shouldFindUser) return null;
    return user;
  };
  user.save = async function save() {
    savedTokenHash = this.passwordResetTokenHash;
    savedExpiresAt = this.passwordResetExpiresAt;
  };

  try {
    await withConfig({
      mongoUri: "mongodb://configured",
      jwtSecret: "j".repeat(32),
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: "mailer",
      smtpPassword: "mail-password",
      smtpFrom: "TrustRAG <no-reply@example.com>",
      frontendUrl: "https://trustrag.example.com",
    }, async () => {
      const existingResponse = createResponse();
      await requestPasswordReset({
        body: { email: " MEMBER@example.com " },
      }, existingResponse, {
        sendEmail: async (payload) => {
          emailPayload = payload;
        },
      });

      const token = new URL(emailPayload.resetUrl).pathname.split("/").at(-1);
      assert.equal(existingResponse.statusCode, 200);
      assert.equal(
        existingResponse.body.data.message,
        "If an active account matches that email, a password reset link will be sent.",
      );
      assert.equal(emailPayload.email, "member@example.com");
      assert.equal(emailPayload.name, "Member");
      assert.equal(savedTokenHash, createHash("sha256").update(token).digest("hex"));
      assert.notEqual(savedTokenHash, token);
      assert.ok(savedExpiresAt.getTime() > Date.now());
      assert.ok(savedExpiresAt.getTime() <= Date.now() + 30 * 60 * 1000);

      shouldFindUser = false;
      const unknownResponse = createResponse();
      await requestPasswordReset({
        body: { email: "unknown@example.com" },
      }, unknownResponse, {
        sendEmail: async () => assert.fail("Unknown accounts must not receive email."),
      });

      assert.deepEqual(unknownResponse.body, existingResponse.body);
    });
  } finally {
    User.findOne = originalFindOne;
  }
});

test("password reset updates the password once and invalidates prior sessions", async () => {
  const originalFindOne = User.findOne;
  const originalUpdateOne = User.updateOne;
  const rawToken = "A".repeat(43);
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  let updateFilter;
  let updateDocument;

  User.findOne = async (filter) => {
    assert.equal(filter.passwordResetTokenHash, tokenHash);
    assert.ok(filter.passwordResetExpiresAt.$gt instanceof Date);
    return {
      _id: "507f1f77bcf86cd799439011",
      organizationId: null,
      isActive: true,
    };
  };
  User.updateOne = async (filter, update) => {
    updateFilter = filter;
    updateDocument = update;
    return { modifiedCount: 1 };
  };

  try {
    await withConfig({
      mongoUri: "mongodb://configured",
      jwtSecret: "j".repeat(32),
    }, async () => {
      const response = createResponse();
      await resetPassword({
        body: { token: rawToken, password: "A-new-secure-password" },
      }, response);

      assert.equal(response.statusCode, 200);
      assert.equal(updateFilter.passwordResetTokenHash, tokenHash);
      assert.equal(updateDocument.$unset.passwordResetTokenHash, 1);
      assert.equal(updateDocument.$unset.passwordResetExpiresAt, 1);
      assert.equal(updateDocument.$inc.sessionVersion, 1);
      assert.equal(
        await bcrypt.compare("A-new-secure-password", updateDocument.$set.passwordHash),
        true,
      );
    });
  } finally {
    User.findOne = originalFindOne;
    User.updateOne = originalUpdateOne;
  }
});

test("reset links are one-time and rejected when expired or already used", async () => {
  const originalFindOne = User.findOne;
  const originalUpdateOne = User.updateOne;
  let updateCalls = 0;
  let tokenFound = false;
  User.findOne = async () => tokenFound ? ({
    _id: "507f1f77bcf86cd799439011",
    organizationId: null,
    isActive: true,
  }) : null;
  User.updateOne = async () => {
    updateCalls += 1;
    return { modifiedCount: 0 };
  };

  try {
    await withConfig({
      mongoUri: "mongodb://configured",
      jwtSecret: "j".repeat(32),
    }, async () => {
      const expiredResponse = createResponse();
      await resetPassword({
        body: { token: "A".repeat(43), password: "A-new-secure-password" },
      }, expiredResponse);

      assert.equal(expiredResponse.statusCode, 400);
      assert.match(expiredResponse.body.message, /invalid or expired/);
      assert.equal(updateCalls, 0);

      tokenFound = true;
      const usedResponse = createResponse();
      await resetPassword({
        body: { token: "A".repeat(43), password: "A-new-secure-password" },
      }, usedResponse);

      assert.equal(usedResponse.statusCode, 400);
      assert.match(usedResponse.body.message, /invalid or expired/);
      assert.equal(updateCalls, 1);
    });
  } finally {
    User.findOne = originalFindOne;
    User.updateOne = originalUpdateOne;
  }
});

test("forgot-password requires SMTP configuration without looking up an account", async () => {
  const originalFindOne = User.findOne;
  User.findOne = async () => assert.fail("SMTP must be checked before account lookup.");

  try {
    await withConfig({
      mongoUri: "mongodb://configured",
      jwtSecret: "j".repeat(32),
      smtpHost: "",
      smtpFrom: "",
      smtpUser: "",
      smtpPassword: "",
    }, async () => {
      const response = createResponse();
      await requestPasswordReset({
        body: { email: "member@example.com" },
      }, response);

      assert.equal(response.statusCode, 503);
      assert.match(response.body.message, /not configured/);
    });
  } finally {
    User.findOne = originalFindOne;
  }
});

test("password-reset SMTP mail uses configured sender and escapes account names", async () => {
  const messages = [];
  const transporter = {
    async sendMail(message) {
      messages.push(message);
    },
  };

  await withConfig({
    smtpHost: "smtp.example.com",
    smtpPort: 465,
    smtpSecure: true,
    smtpUser: "mailer",
    smtpPassword: "mail-password",
    smtpFrom: "TrustRAG <no-reply@example.com>",
  }, async () => {
    assert.equal(isPasswordResetEmailConfigured(), true);
    await sendPasswordResetEmail({
      email: "member@example.com",
      name: "<Member>",
      resetUrl: "https://trustrag.example.com/reset-password/abc",
    }, { transporter });

    assert.equal(messages[0].from, "TrustRAG <no-reply@example.com>");
    assert.equal(messages[0].to, "member@example.com");
    assert.match(messages[0].html, /&lt;Member&gt;/);
    assert.match(messages[0].text, /reset-password\/abc/);
  });
});

test("password reset invalidates existing authenticated sessions", async () => {
  const originalFindById = User.findById;

  User.findById = () => ({
    select() {
      return this;
    },
    async lean() {
      return {
        _id: "507f1f77bcf86cd799439011",
        name: "Member",
        email: "member@example.com",
        role: "employee",
        organizationId: "507f1f77bcf86cd799439012",
        isActive: true,
        sessionVersion: 1,
      };
    },
  });

  try {
    await withConfig({ jwtSecret: "j".repeat(32) }, async () => {
      const response = createResponse();
      let nextCalled = false;
      await requireAuthentication({
        cookies: {
          [config.sessionCookieName]: jwt.sign(
            { sub: "507f1f77bcf86cd799439011", sessionVersion: 0 },
            config.jwtSecret,
          ),
        },
      }, response, () => {
        nextCalled = true;
      });

      assert.equal(response.statusCode, 401);
      assert.equal(nextCalled, false);
    });
  } finally {
    User.findById = originalFindById;
  }
});
