import assert from "node:assert/strict";
import request from "supertest";
import { after, test } from "node:test";
import app from "../src/app.js";

const server = app.listen(0);
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test("conversation history, user management, and audit APIs require authentication", async () => {
  const responses = await Promise.all([
    request(baseUrl).get("/api/chat/conversations"),
    request(baseUrl).get("/api/users"),
    request(baseUrl).get("/api/audit-logs"),
  ]);

  for (const response of responses) {
    assert.equal(response.status, 401);
    assert.equal(response.body.success, false);
  }
});
