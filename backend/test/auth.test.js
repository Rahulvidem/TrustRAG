import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { after, test } from "node:test";
import app from "../src/app.js";
import { config } from "../src/config/env.js";
import {
  authorizeRoles,
  requireOrganization,
} from "../src/middleware/auth.js";

const accessTestApp = express();
accessTestApp.get(
  "/admin",
  (req, _res, next) => {
    req.user = { role: req.get("x-test-role"), organizationId: "trusted-org" };
    next();
  },
  authorizeRoles("organization_admin", "super_admin"),
  (_req, res) => res.status(200).json({ success: true }),
);
accessTestApp.get(
  "/organization",
  (req, _res, next) => {
    req.user = { role: "employee", organizationId: "trusted-org" };
    next();
  },
  requireOrganization,
  (req, res) => res.status(200).json({ organizationId: req.organizationId }),
);
accessTestApp.get(
  "/unscoped",
  (req, _res, next) => {
    req.user = { role: "employee", organizationId: null };
    next();
  },
  requireOrganization,
  (_req, res) => res.sendStatus(200),
);

const server = app.listen(0);
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test("registration validates input and does not grant a role from client data", async () => {
  const originalMongoUri = config.mongoUri;
  const originalJwtSecret = config.jwtSecret;
  config.mongoUri = "";
  config.jwtSecret = "";

  try {
    const invalidPassword = await request(baseUrl)
      .post("/api/auth/register")
      .send({
        name: "Test User",
        email: "test@example.com",
        password: "short",
        organizationName: "Example Org",
        role: "super_admin",
        organizationId: "attacker-controlled",
      });

    assert.equal(invalidPassword.status, 400);
    assert.match(invalidPassword.body.message, /at least 12 characters/);

    const unconfiguredAuth = await request(baseUrl)
      .post("/api/auth/register")
      .send({
        name: "Test User",
        email: "test@example.com",
        password: "long-enough-password",
        organizationName: "Example Org",
        role: "super_admin",
        organizationId: "attacker-controlled",
      });

    assert.equal(unconfiguredAuth.status, 503);
    assert.match(unconfiguredAuth.body.message, /not configured/);
  } finally {
    config.mongoUri = originalMongoUri;
    config.jwtSecret = originalJwtSecret;
  }
});

test("login rejects malformed credentials and protected profile requires a session", async () => {
  const invalidLogin = await request(baseUrl)
    .post("/api/auth/login")
    .send({ email: "not-an-email", password: "guess" });
  assert.equal(invalidLogin.status, 400);

  const profile = await request(baseUrl).get("/api/auth/me");
  assert.equal(profile.status, 401);
});

test("role authorization denies employees from admin routes", async () => {
  const denied = await request(accessTestApp)
    .get("/admin")
    .set("x-test-role", "employee");
  const allowed = await request(accessTestApp)
    .get("/admin")
    .set("x-test-role", "organization_admin");

  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200);
});

test("organization scope comes from authenticated user context", async () => {
  const scoped = await request(accessTestApp).get("/organization");
  const unscoped = await request(accessTestApp).get("/unscoped");

  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.organizationId, "trusted-org");
  assert.equal(unscoped.status, 403);
});

test("authentication rejects untrusted request origins", async () => {
  const response = await request(baseUrl)
    .post("/api/auth/logout")
    .set("Origin", "https://untrusted.example");

  assert.equal(response.status, 403);
});

test("logout clears the HTTP-only same-site session cookie", async () => {
  const response = await request(baseUrl)
    .post("/api/auth/logout")
    .set("Origin", "http://localhost:5173");
  const setCookie = response.headers["set-cookie"]?.[0] || "";

  assert.equal(response.status, 200);
  assert.match(setCookie, /trustrag_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.match(setCookie, /Path=\//i);
});
