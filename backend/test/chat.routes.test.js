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

test("chat ask route requires an authenticated organization member", async () => {
  const response = await request(baseUrl)
    .post("/api/chat/ask")
    .send({ question: "What is the policy?" });

  assert.equal(response.status, 401);
  assert.equal(response.body.success, false);
});
