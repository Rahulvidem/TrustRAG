import assert from "node:assert/strict";
import { after, test } from "node:test";
import request from "supertest";
import app from "../src/app.js";

const server = app.listen(0);
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test("document listing requires an authenticated organization member", async () => {
  const response = await request(baseUrl).get("/api/documents");

  assert.equal(response.status, 401);
  assert.equal(response.body.success, false);
});

test("document upload checks authentication before processing multipart files", async () => {
  const response = await request(baseUrl)
    .post("/api/documents/upload")
    .attach("files", Buffer.from("%PDF-1.7"), "policy.pdf");

  assert.equal(response.status, 401);
  assert.equal(response.body.success, false);
});
